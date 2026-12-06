import { useEffect, useRef, useState, type PointerEvent } from "react";
import { CheckCircle2, PenLine, Star, Truck } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { getTenantSlug } from "@/lib/tenant";

const API = import.meta.env.BASE_URL.replace(/\/$/, "");

export interface HandoverPayload {
  conditionConfirmed?: true; keysReturned: true;
  rating: number; feedback: string; signature: string;
}

const CHECKS = [
  { key: "conditionConfirmed", label: "Vehicle condition confirmed", hint: "The customer inspected the vehicle and accepts its condition." },
  { key: "keysReturned", label: "Keys returned", hint: "All keys and remotes were handed back." },
] as const;
type CheckKey = typeof CHECKS[number]["key"];

/** Signed handover checklist shown when a Job Card's vehicle is delivered. */
export function DeliveryHandoverDialog({ open, invoicePaid, pending, onClose, onSubmit, express = false }: {
  open: boolean; invoicePaid: boolean; pending: boolean;
  express?: boolean;
  onClose: () => void; onSubmit: (payload: HandoverPayload) => void;
}) {
  const [checks, setChecks] = useState<Record<CheckKey, boolean>>({ conditionConfirmed: false, keysReturned: false });
  const [rating, setRating] = useState(0);
  const [feedback, setFeedback] = useState("");
  const [signed, setSigned] = useState(false);
  const [error, setError] = useState("");
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);

  useEffect(() => {
    if (!open) return;
    setChecks({ conditionConfirmed: false, keysReturned: false });
    setRating(0); setFeedback(""); setSigned(false); setError("");
  }, [open]);

  const point = (e: PointerEvent<HTMLCanvasElement>) => {
    const c = e.currentTarget, r = c.getBoundingClientRect();
    return { x: (e.clientX - r.left) * c.width / r.width, y: (e.clientY - r.top) * c.height / r.height };
  };
  const clear = () => { const c = canvas.current; c?.getContext("2d")?.clearRect(0, 0, c.width, c.height); setSigned(false); };
  const ready = (express || checks.conditionConfirmed) && checks.keysReturned && rating > 0 && signed;

  const submit = () => {
    if (!invoicePaid) return setError("The invoice must be paid before delivering the vehicle.");
    if (!ready || !canvas.current) return setError("Tick every check, choose a customer rating and collect the customer's signature.");
    setError("");
    onSubmit({ ...(express ? {} : { conditionConfirmed: true as const }), keysReturned: true, rating, feedback: feedback.trim(), signature: canvas.current.toDataURL("image/png") });
  };

  return (
    <Dialog open={open} onOpenChange={v => { if (!v && !pending) onClose(); }}>
      <DialogContent className="max-w-lg max-h-[92vh] overflow-y-auto" data-testid="dialog-delivery-handover">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Truck className="w-5 h-5 text-[#161aff]" />Deliver the Vehicle</DialogTitle>
          <DialogDescription>Complete the handover with the customer. The job card is completed once everything below is done.</DialogDescription>
        </DialogHeader>

        <div className="space-y-2">
          {CHECKS.filter(check => !express || check.key !== "conditionConfirmed").map(({ key, label, hint }) => {
            return (
              <label key={key} className={cn("flex items-start gap-3 rounded-lg border p-3 cursor-pointer transition-colors", checks[key] ? "border-[#161aff]/50 bg-[#161aff]/5" : "border-border")}>
                <Checkbox className="mt-0.5" checked={checks[key]} disabled={pending} data-testid={`check-${key}`}
                  onCheckedChange={v => setChecks(c => ({ ...c, [key]: v === true }))} />
                <span>
                  <span className="block text-sm font-medium">{label}</span>
                  <span className="block text-xs text-muted-foreground">{hint}</span>
                </span>
              </label>
            );
          })}
        </div>

        <div className="rounded-lg border p-3 space-y-2">
          <p className="text-sm font-medium">Customer feedback</p>
          <div className="flex items-center gap-1" role="radiogroup" aria-label="Customer rating from 1 to 5">
            {[1, 2, 3, 4, 5].map(n => (
              <button key={n} type="button" role="radio" aria-checked={rating === n} aria-label={`${n} out of 5`} disabled={pending}
                onClick={() => setRating(n)} data-testid={`rating-${n}`}
                className="p-1 rounded hover:bg-amber-50">
                <Star className={cn("w-7 h-7", n <= rating ? "fill-amber-400 text-amber-400" : "text-slate-300")} />
              </button>
            ))}
            <span className="ml-2 text-xs text-muted-foreground">{rating ? `${rating} / 5` : "Choose 1–5"}</span>
          </div>
          <Textarea rows={2} maxLength={1000} placeholder="Customer comments (optional)" value={feedback} disabled={pending}
            onChange={e => setFeedback(e.target.value)} className="resize-none text-sm" />
        </div>

        <div className="rounded-lg border p-3 space-y-2">
          <p className="text-sm font-medium flex items-center gap-1.5"><PenLine className="w-4 h-4 text-[#161aff]" />Customer signature</p>
          <canvas ref={canvas} width={900} height={220} aria-label="Customer signature" data-testid="canvas-handover-signature"
            className="h-28 w-full touch-none rounded-lg border bg-white"
            onPointerDown={e => {
              if (pending) return;
              e.currentTarget.setPointerCapture(e.pointerId); drawing.current = true;
              const ctx = e.currentTarget.getContext("2d"), p = point(e);
              if (ctx) { ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineWidth = 3; ctx.lineCap = "round"; ctx.lineJoin = "round"; ctx.strokeStyle = "#192133"; }
            }}
            onPointerMove={e => { if (!drawing.current) return; const ctx = e.currentTarget.getContext("2d"), p = point(e); ctx?.lineTo(p.x, p.y); ctx?.stroke(); setSigned(true); }}
            onPointerUp={() => { drawing.current = false; }} onPointerCancel={() => { drawing.current = false; }} />
          <div className="flex items-center justify-between">
            <p className="text-[11px] text-muted-foreground">The customer signs to confirm the handover.</p>
            <Button type="button" variant="ghost" size="sm" className="h-7 text-xs" onClick={clear} disabled={pending}>Clear</Button>
          </div>
        </div>

        {error && <p className="text-sm text-red-600">{error}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={pending}>Cancel</Button>
          <Button onClick={submit} disabled={!ready || pending} className={cn("gap-1.5", express
            ? "bg-[#ff5c00] hover:bg-[#e65300] border-[#ff5c00] text-[#2d1000]"
            : "bg-[#161aff] hover:bg-[#1014cc] border-[#161aff] text-white")} data-testid="button-complete-delivery">
            <CheckCircle2 className="w-4 h-4" />{pending ? "Completing…" : "Complete Delivery"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SignatureImage({ jobId }: { jobId: string }) {
  const [url, setUrl] = useState(""); const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true, objectUrl = "";
    const controller = new AbortController();
    fetch(`${API}/api/jobs/${jobId}/handover/signature?tenant=${encodeURIComponent(getTenantSlug())}`, { signal: controller.signal })
      .then(r => { if (!r.ok) throw new Error(); return r.blob(); })
      .then(b => { if (active) { objectUrl = URL.createObjectURL(b); setUrl(objectUrl); } })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [jobId]);
  if (failed) return <span className="text-xs text-muted-foreground">Signature unavailable</span>;
  return url ? <img src={url} alt="Customer signature" className="max-h-20 rounded border bg-white object-contain" /> : <span className="text-xs text-muted-foreground">Loading signature…</span>;
}

/** Read-only summary of the signed handover on a delivered Job Card. */
export function DeliveryHandoverRecord({ jobId, record, showSignature, feedback }: {
  jobId: string; showSignature: boolean;
  feedback?: { rating: number; feedback: string; submittedAt: string } | null;
  record: { conditionConfirmed?: boolean; rating: number; feedback: string; recordedAt: string; recordedByName: string | null };
}) {
  return (
    <div className="rounded-xl border border-green-200 bg-green-50/60 p-4 space-y-2 text-sm" data-testid="delivery-handover-record">
      <p className="font-semibold text-green-900 flex items-center gap-1.5"><CheckCircle2 className="w-4 h-4" />Vehicle handover</p>
      <ul className="text-green-900 text-xs space-y-0.5">
        {record.conditionConfirmed && <li>✓ Vehicle condition confirmed</li>}<li>✓ Keys returned</li>
      </ul>
      <div className="flex items-center gap-1">
        {[1, 2, 3, 4, 5].map(n => <Star key={n} className={cn("w-4 h-4", n <= record.rating ? "fill-amber-400 text-amber-400" : "text-slate-300")} />)}
        <span className="ml-1 text-xs text-muted-foreground">Customer rating {record.rating}/5</span>
      </div>
      {record.feedback && <p className="text-sm whitespace-pre-wrap">“{record.feedback}”</p>}
      {feedback && <div className="border-t border-green-200 pt-2 space-y-1" data-testid="delivery-email-feedback">
        <p className="font-medium">Post-delivery feedback · Overall experience {feedback.rating}/5</p>
        {feedback.feedback && <p className="whitespace-pre-wrap">{feedback.feedback}</p>}
        <p className="text-xs text-muted-foreground">Submitted by the customer {new Date(feedback.submittedAt).toLocaleString("en-AE")}</p>
      </div>}
      {showSignature && <SignatureImage jobId={jobId} />}
      <p className="text-[11px] text-muted-foreground">
        Delivered {new Date(record.recordedAt).toLocaleString("en-AE", { dateStyle: "medium", timeStyle: "short" })}{record.recordedByName ? ` by ${record.recordedByName}` : ""}
      </p>
    </div>
  );
}
