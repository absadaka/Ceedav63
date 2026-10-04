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

Workspace template creation and Meta submission need the Bird dashboard unless a newer documented management API is available. The regional public OpenAPI surface inspected for this project exposed template listing and reading, not creation or submission.

**Why:** Legacy template-management endpoints do not work with the regional API generation, and its public template endpoints were read-only.

**How to apply:** Recheck current Bird documentation before provisioning templates programmatically. Supply exact slugs, English language, utility category, numbered body variables and fictional examples for dashboard submission; do not claim approval merely because application templates exist.