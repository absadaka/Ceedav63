// Lightweight PostHog wrapper — safe to call even when PostHog wasn't
// initialised (no VITE_POSTHOG_KEY). All web-app conversion events go
// through here so event names stay consistent.

import posthog, { type CaptureOptions } from "posthog-js";

const enabled = () => Boolean(import.meta.env.VITE_POSTHOG_KEY);

/** Capture a custom event with optional properties. */
export function trackEvent(event: string, properties?: Record<string, unknown>, options?: CaptureOptions) {
  if (!enabled()) return;
  try {
    posthog.capture(event, properties, options);
  } catch {
    /* analytics must never break the app */
  }
}

/** Identify the current user (call after login / signup). */
export function identifyUser(
  email: string,
  properties?: Record<string, unknown>,
) {
  if (!enabled() || !email) return;
  try {
    posthog.identify(email, { email, ...properties });
  } catch {
    /* ignore */
  }
}

/** Reset the analytics identity (call on logout). */
export function resetAnalytics() {
  if (!enabled()) return;
  try {
    posthog.reset();
  } catch {
    /* ignore */
  }
}
