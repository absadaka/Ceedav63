---
name: Bird regional messaging API
description: Bird API generation and WhatsApp delivery constraints that must remain consistent in Ceeda messaging work.
---

Use Bird's regional Platform API with bearer authentication when the access key has a `bk_eu1_` or `bk_us1_` prefix. Do not combine these keys with legacy `api.bird.com/workspaces/.../channels/...` routes or `AccessKey` authentication.

**Why:** Bird maintains two API generations. Regional keys authenticate successfully against the newer `/v1/sms/messages` and `/v1/whatsapp/messages` endpoints but legacy workspace/channel requests return misleading 404 responses.

**How to apply:** Derive the regional host from the key prefix. Treat SMS as transactional unless a flow explicitly has another category. Free-form WhatsApp requires an open 24-hour service window; business-initiated notifications need approved templates.