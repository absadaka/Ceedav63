import { Router, type IRouter } from "express";
import rateLimit from "express-rate-limit";
import { SendContactEnquiryBody, SendContactEnquiryResponse } from "@workspace/api-zod";
import { sendPlatformEmail } from "../services/email";

const router: IRouter = Router();
const limiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: "Too many enquiries. Please try again later or email info@ceeda.me." },
});
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (c) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
}[c]!));

router.post("/contact", limiter, async (req, res): Promise<void> => {
  const parsed = SendContactEnquiryBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Please check your details and enter a message of at least 10 characters." });
    return;
  }
  const input = parsed.data;
  if (!input.consent || !input.name.trim() || !input.subject.trim() ||
      input.message.trim().length < 10 || /[\r\n]/.test(input.email + input.subject)) {
    res.status(400).json({ error: "Please complete the required fields and agree to being contacted." });
    return;
  }
  if (input.website) {
    res.json(SendContactEnquiryResponse.parse({ success: true }));
    return;
  }
  try {
    const fields = [
      ["Name", input.name], ["Email", input.email], ["Phone", input.phone || "Not provided"],
      ["Workshop", input.workshop || "Not provided"], ["Subject", input.subject],
    ];
    const result = await sendPlatformEmail({
      to: "info@ceeda.me",
      replyTo: input.email,
      subject: `Website enquiry: ${input.subject.trim()}`,
      html: `<h1>New website enquiry</h1>${fields.map(([key, value]) =>
        `<p><strong>${key}:</strong> ${escapeHtml(value)}</p>`).join("")}<h2>Message</h2><p style="white-space:pre-wrap">${escapeHtml(input.message)}</p>`,
    });
    if (!result.success) {
      req.log.warn("Contact enquiry email was not accepted");
      res.status(503).json({ error: "Your message could not be sent right now. Please try again or email info@ceeda.me directly." });
      return;
    }
    res.json(SendContactEnquiryResponse.parse({ success: true }));
  } catch {
    req.log.error("Contact enquiry email failed");
    res.status(503).json({ error: "Your message could not be sent. Please try again or email info@ceeda.me directly." });
  }
});

export default router;
