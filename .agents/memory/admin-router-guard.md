---
name: Admin router guard pattern
description: When admin Express router is mounted at /api, its global router.use() guard runs for ALL /api/* routes unless explicitly scoped to /admin/* paths.
---

## Rule
When an Express router is mounted at `/api` (not `/api/admin`), a `router.use()` guard inside that router sees `req.path` relative to the mount point. A guard like `if (!path.startsWith("/admin/auth/")) return requirePlatformAdmin(...)` will block `/api/dashboard`, `/api/bookings`, etc.

**Fix**: Always add an early-exit for non-admin paths first:
```js
router.use(async (req, res, next) => {
  if (!req.path.startsWith("/admin/")) return next(); // ← required
  if (req.path.startsWith("/admin/auth/") || req.path === "/admin/seed-super-admin") return next();
  return requirePlatformAdmin(req, res, next);
});
```

**Why:** The admin router in this project is mounted at `/api` (before the tenant middleware) so it can share the same `/api` prefix. Without the `/admin/` path guard, every non-admin tenant route gets a 401 from `requirePlatformAdmin`.

**How to apply:** Any time a router with a global `router.use()` guard is mounted at a path broader than the routes it owns.
