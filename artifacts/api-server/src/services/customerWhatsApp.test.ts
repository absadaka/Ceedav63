import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
const mock=vi.hoisted(()=>({query:vi.fn(),context:vi.fn(),current:vi.fn(),send:vi.fn()}));
vi.mock("@workspace/db",()=>({pool:{query:mock.query}}));
vi.mock("./customerEmails.js",()=>({
  getCustomerEmailContext:mock.context,isCurrentCustomerEmail:mock.current,customerEmailId:(s:string)=>`stable-${s}`,
}));
vi.mock("./birdClient.js",()=>({sendBirdWhatsApp:mock.send}));
vi.mock("./email.js",()=>({baseTemplate:()=>""}));
vi.mock("../lib/logger.js",()=>({logger:{warn:vi.fn()}}));
import { queueCustomerWhatsApp, drainCustomerWhatsApp, whatsAppRecipient, whatsAppEnabled, queueWhatsAppReminders } from "./customerWhatsApp.js";
const context={id:"b",tenant_id:"t",client_id:"c",client_name:"Demo",email:null,shop_name:"Example",
  ref:"BK-001",status:"pending",phone:"+971 50 000 0000",whatsapp:null,whatsapp_enabled:true,
  scheduled_at:new Date("2099-10-06T06:00:00Z"),vehicle_info:"Demo Car",notifications:{}};
const input={event:"booking_received" as const,kind:"booking" as const,id:"b",tenantId:"t",version:"created"};
beforeEach(()=>{
  vi.stubEnv("REPLIT_DEPLOYMENT","1");
  vi.clearAllMocks();mock.query.mockReset();mock.send.mockReset();
  vi.stubEnv("NODE_ENV","production");vi.stubEnv("BIRD_ACCESS_KEY","bk_eu1_test");vi.stubEnv("BIRD_WHATSAPP_SENDER","+971500000000");
  mock.context.mockResolvedValue(context);mock.current.mockReturnValue(true);
});
afterEach(()=>vi.unstubAllEnvs());
describe("customer WhatsApp queue",()=>{
  it("uses a WhatsApp address first, then phone, without requiring an email",async()=>{
    expect(whatsAppRecipient({...context,whatsapp:"whatsapp:+971511111111"})).toBe("+971511111111");
    expect(whatsAppRecipient(context)).toBe("+971500000000");
    expect(whatsAppRecipient({...context,phone:"0500000000"})).toBe("+971500000000");
    expect(whatsAppRecipient({...context,phone:"not a phone"})).toBeUndefined();
    mock.query.mockResolvedValueOnce({rowCount:1});
    expect(await queueCustomerWhatsApp(input)).toBe(true);
    expect(mock.query.mock.calls[0][0]).toContain("ON CONFLICT(id) DO NOTHING");
    expect(mock.query.mock.calls[0][1][4]).toBe("+971500000000");
  });
  it("respects channel and per-event opt-outs",()=>{
    expect(whatsAppEnabled({...context,whatsapp_enabled:false},"vehicle_ready")).toBe(false);
    expect(whatsAppEnabled({...context,notifications:{vehicle_ready:{whatsapp:false}}},"vehicle_ready")).toBe(false);
  });
  it("does not enqueue or deliver messages in preview",async()=>{
    vi.stubEnv("NODE_ENV","development");
    expect(await queueCustomerWhatsApp(input)).toBe(false);
    await drainCustomerWhatsApp();
    expect(mock.query).not.toHaveBeenCalled();expect(mock.send).not.toHaveBeenCalled();
  });
  it("scans confirmed appointments within 24 hours independently of email recipients",async()=>{
    mock.query.mockResolvedValueOnce({rows:[]});
    const now=new Date("2026-10-04T10:00:00Z");
    await queueWhatsAppReminders(now);
    expect(mock.query.mock.calls[0][0]).not.toContain("c.email");
    expect(mock.query.mock.calls[0][0]).toContain("NOT EXISTS");
    expect(mock.query.mock.calls[0][1][1].getTime()-now.getTime()).toBe(86_400_000);
  });
});
const row={id:"m",tenant_id:"t",related_type:"booking",related_id:"b",event:"booking_received",
  to_address:"+971500000000",body:"Demo",error:JSON.stringify({customerWhatsApp:1,attempts:1,nextAttemptAt:0,
    template:{slug:"ceeda_booking_received",parameters:["Demo","Example","BK-001","Tomorrow","Demo Car"]}})};
describe("WhatsApp delivery leases",()=>{
  it("passes a persistent provider idempotency key and logs accepted delivery",async()=>{
    mock.query.mockResolvedValueOnce({rows:[row]}).mockResolvedValueOnce({rowCount:1});
    mock.send.mockResolvedValueOnce({id:"wam-1"});
    await drainCustomerWhatsApp();
    expect(mock.query.mock.calls[0][0]).toContain("FOR UPDATE SKIP LOCKED");
    expect(mock.send).toHaveBeenCalledWith(row.to_address,row.body,expect.objectContaining({idempotencyKey:"m"}));
    expect(mock.query.mock.calls[1][0]).toContain("status='sent'");
  });
  it("holds messages for template approval without exhausting retries",async()=>{
    mock.query.mockResolvedValueOnce({rows:[row]}).mockResolvedValueOnce({rowCount:1});
    mock.send.mockRejectedValueOnce(new Error("whatsapp_template_not_approved:ceeda_booking_received"));
    await drainCustomerWhatsApp();
    expect(mock.query.mock.calls[1][1][2]).toBe("awaiting_template");
    expect(JSON.parse(mock.query.mock.calls[1][1][3]).attempts).toBe(0);
  });
  it("skips cancelled/rescheduled or disabled messages before calling Bird",async()=>{
    mock.query.mockResolvedValueOnce({rows:[row]}).mockResolvedValueOnce({rowCount:1});
    mock.current.mockReturnValue(false);
    await drainCustomerWhatsApp();
    expect(mock.send).not.toHaveBeenCalled();
    expect(mock.query.mock.calls[1][0]).toContain("status='skipped'");
  });
});