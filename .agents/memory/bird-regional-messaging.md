---
name: Bird regional messaging API
description: Bird API generation and WhatsApp delivery constraints that must remain consistent in Ceeda messaging work.
---

Use Bird's regional Platform API with bearer authentication when the access key has a `bk_eu1_` or `bk_us1_` prefix. Do not combine these keys with legacy `api.bird.com/workspaces/.../channels/...` routes or `AccessKey` authentication.

**Why:** Bird maintains two API generations. Regional keys authenticate successfully against the newer `/v1/sms/messages` and `/v1/whatsapp/messages` endpoints but legacy workspace/channel requests return misleading 404 responses.

**How to apply:** Derive the regional host from the key prefix. Treat SMS as transactional unless a flow explicitly has another category. Free-form WhatsApp requires an open 24-hour service window; business-initiated notifications need approved templates.

For WhatsApp, a number listed as `connected` is not necessarily a business-owned sender. Check its `scope`: `system` numbers are Bird-managed and cannot send free-form messages. Managed `bird_` templates must omit `from`; service messages and workspace-authored templates require a workspace-owned sender.

**Why:** Bird lists both managed and workspace-owned numbers together. A connected system number can still cause `E15019` when used as the sender of a service message.

**How to apply:** Inspect the numbers API's scope and conversation capability before changing sender configuration; never treat a connected status alone as proof of service-message eligibility.

Do not infer that template authoring is unavailable from missing write operations in the public OpenAPI schema. Bird's authoring guide and official CLI document regional template creation, draft language writes, validation and submission.

**Why:** The public schema inspected initially omitted write operations, but the official CLI's dry-run exposed working regional authoring endpoints. Assuming the schema was exhaustive incorrectly blocked automated provisioning.

**How to apply:** Follow https://bird.com/docs/guides/whatsapp/authoring-templates and use CLI dry-run for request contracts. Validate before submission; creation and validation alone do not contact Meta. Check live per-language approval after submitting.

Utility-template body variables and their examples must be named, not numbered. The send's parameters must carry those same names.

**Why:** Bird's current CLI create example still shows numbered utility placeholders, but the live validator rejects them. Validation responses are authoritative over stale examples.

**How to apply:** Use named variables consistently in the body, example values, and send payload. After editing a draft, give validation a new idempotency key tied to its revision/content, or an earlier validation result can be replayed.