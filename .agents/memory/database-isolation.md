---
name: Supabase development isolation
description: User-selected provider and safety constraints for separating preview from production
---

Keep development and production on separate Supabase projects. Do not switch development to Replit's managed database without asking.

**Why:** The user explicitly changed their initial development-provider choice to Supabase. Isolation is meant to avoid both test writes to customer records and competition for the production connection budget, not to migrate production to another provider.

**How to apply:** Preserve the production secret; obtain any new development connection through secure entry. Use repository schema and fictional fixtures, never production customer data. Do not create paid capacity without explicit approval.

Do not assume the historical migrations can initialize a fresh database.

**Why:** The legacy history was built alongside direct schema pushes; a fresh migration run failed because an ALTER referenced a table never created earlier in that history.

**How to apply:** Use the guarded empty-development bootstrap rather than copying a production database or changing the production migration journal. Changes to production schema remain separately authorized work.

Development contains a one-time, explicitly authorized workshop snapshot with real customer details. This authorization is an exception for that copy, not permission for future production exports or refreshes.

**Why:** The user requested a production-backed test workshop and explicitly chose real details rather than anonymization. Treating the whole development database as fictional or disposable could now expose or destroy customer data.

**How to apply:** Preserve the existing test copy, require fresh approval for reimports or resets, and keep public demo platform-admin access disabled. Never assume a real-data snapshot permits copying passwords, sessions, integration credentials, or sending messages to its real recipients.

Tenant ownership must be verified separately from foreign-key validity when inspecting or copying related records.

**Why:** Existing production data includes a vehicle owned by one workshop linked to a customer owned by another. Blindly following foreign keys would cross the user's authorized account boundary.

**How to apply:** Follow required ownership links for child records, not author/assignee links. Do not fetch another workshop's customer to satisfy a relationship; isolate such a link explicitly in the authorized test copy and report it without modifying production.
