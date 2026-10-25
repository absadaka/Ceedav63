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
