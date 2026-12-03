import { createRoot } from "react-dom/client";
import App from "./App";
import AppErrorBoundary from "./components/AppErrorBoundary";
import "./index.css";
import { getSession } from "@/hooks/useAuth";
import posthog from "posthog-js";

// Initialise PostHog analytics (only when the key is provided)
const POSTHOG_KEY  = import.meta.env.VITE_POSTHOG_KEY  as string | undefined;
const POSTHOG_HOST = import.meta.env.VITE_POSTHOG_HOST as string | undefined;
if (POSTHOG_KEY) {
  posthog.init(POSTHOG_KEY, {
    api_host: POSTHOG_HOST ?? "https://eu.i.posthog.com",
    person_profiles: "identified_only",
    capture_pageview: true,
    capture_pageleave: true,
  });

  // Identify returning logged-in users so New vs Returning is accurate
  const existing = getSession();
  if (existing?.email) {
    posthog.identify(existing.email, {
      email: existing.email,
      name: existing.name,
      role: existing.role,
      tenant_slug: existing.tenantSlug,
    });
  }
}

/* ─────────────────────────────────────────────────────────────────────────
   Global fetch interceptor: automatically injects x-session-token header and
   ensures tenant slug is present on every API call.
   ──────────────────────────────────────────────────────────────────────── */
const _origFetch = window.fetch;

const PUBLIC_PATHS = [
  "/api/healthz",
  "/api/plans",
  "/api/stripe/",
  "/api/auth/",
  "/api/onboarding",
  "/api/tenants/",
  "/api/payment-success",
  "/api/advance-success",
  "/api/website-visitors",
];

const isTenantScoped = (url: string) => {
  // Accept relative paths (/api/...) and absolute same-origin URLs
  const isRelative = url.startsWith("/");
  const isSameOrigin = url.startsWith(window.location.origin);
  if (!isRelative && !isSameOrigin) return false;
  if (!url.includes("/api/")) return false;
  return PUBLIC_PATHS.every((p) => !url.includes(p));
};

window.fetch = async (input, init) => {
  let urlStr: string;
  if (typeof input === "string") {
    urlStr = input;
  } else if (input instanceof URL) {
    urlStr = input.toString();
  } else if (input instanceof Request) {
    urlStr = input.url;
  } else {
    return _origFetch(input, init);
  }
  if (!isTenantScoped(urlStr)) return _origFetch(input, init);

  const session = getSession();
  const headers = new Headers(init?.headers);

  if (session?.sessionToken) {
    headers.set("x-session-token", session.sessionToken);
  }

  // Ensure tenant slug is present in query params
  const urlObj = new URL(urlStr, window.location.origin);
  if (!urlObj.searchParams.has("tenant")) {
    const slug = session?.tenantSlug || urlObj.searchParams.get("tenant");
    if (slug) urlObj.searchParams.set("tenant", slug);
  }

  const response = await _origFetch(urlObj.toString(), {
    ...init,
    headers,
  });

  // Starter plan monthly job limit: notify the global dialog, return the
  // original response untouched so callers keep their own error handling.
  if (response.status === 402) {
    response
      .clone()
      .json()
      .then((payload: unknown) => {
        const code = payload && typeof payload === "object" ? (payload as { code?: string }).code : undefined;
        if (code === "job_limit_reached") {
          window.dispatchEvent(new CustomEvent("ceeda-job-limit", { detail: payload }));
        } else if (code === "trial_expired") {
          window.dispatchEvent(new CustomEvent("ceeda-trial-expired", { detail: payload }));
        }
      })
      .catch(() => {});
  }

  return response;
};

createRoot(document.getElementById("root")!).render(<AppErrorBoundary><App /></AppErrorBoundary>);
