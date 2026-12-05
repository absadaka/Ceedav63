---
name: Customer email policy
description: Workshop template style, collection notices, and production-only automation constraints
---

New workshop-customer emails should match the existing simple workshop-branded layout.

**Why:** The user explicitly asked for simple templates matching the earlier emails.

**How to apply:** Reuse the shared email wrapper instead of creating a separate visual theme.

Send the customer a thank-you email only after the vehicle is delivered and the customer signs the delivery note. Include the shop's social media and ask for overall experience feedback from 1 to 5.

**Why:** The user explicitly requested this at the last signed delivery step, not at work completion or payment.

**How to apply:** Use the workshop's own saved social links and keep production-only automation safeguards. Save emailed feedback separately from the signed handover so a later rating cannot rewrite what the customer signed.

Low post-delivery experience alerts must be opt-in, workshop-scoped internal alerts with a configurable threshold, duplicate prevention and a link to the original job. Never automatically contact the customer or post these alerts to CEEDA platform Slack.

**Why:** The user explicitly requested private manager follow-up alerts, not customer messaging or platform notifications.

**How to apply:** Keep alerts about email feedback separate from the customer's signed handover record and preserve the workshop boundary.

WhatsApp customer notifications cover the same booking, appointment-reminder and vehicle-collection events. Approval is for quotations only; invoice messages include payment links, not a new invoice approval step.

**Why:** The user asked for matching WhatsApp notifications and explicitly chose "Use quotation approval only" when asked about invoices.

**How to apply:** Keep signed quotation approve/reject links in WhatsApp messages and preserve invoice payment as a separate flow. Respect each workshop's channel and event switches.

Vehicle collection emails belong when the work is done, not when an invoice is created or paid. Appointment reminders default to 24 hours before confirmed appointments unless the user changes that timing.

**Why:** The user requested the collection notice at the work-done stage; the reminder timing was an implementation default because no timing was specified.

**How to apply:** Preserve the distinction between completed work, payment, and actual vehicle collection. Skip obsolete reminders after cancellation, rescheduling, or check-in.

Automated customer-email queues must not be populated or drained by development/preview activity.

**Why:** Testing contains copied real customer details; automatic messages could reach customers unintentionally.

**How to apply:** Keep production gating at both enqueue and delivery boundaries. Timed reminders also need an always-on worker or a separate scheduled runner: Autoscale traffic-driven wakeups do not guarantee a reminder deadline. Do not replace the live web app with a non-HTTP scheduled deployment.

Manual email and WhatsApp sending in testing is allowed through an explicit development-only opt-in; background notifications remain production-only.

**Why:** The user requested enabling email and WhatsApp in testing, after the risk of contacting actual recipients was explained.

**How to apply:** Preserve the opt-in separately from automation and payment safety. Automated test fixtures must never send to real providers, even when the running preview permits manual sends.

Document sharing must send only the explicitly selected Email and/or WhatsApp channels, never implicitly default to both. Each selected channel gets its own outcome and persistent attempt history, including missing recipients and provider failures.

**Why:** The user requested channel-specific Share behaviour, a combined partial-success toast, and “Sent history” on invoice and quotation pages.

**How to apply:** Require channel selection at the API boundary as well as in every caller. Store the attempt before contacting the provider. “Sent” means provider acceptance, not confirmed delivery or reading. Keep uncertain attempts pending rather than automatically retrying and risking duplicate customer messages. Sharing must not reset a paid invoice or an approved quotation.