import { recordWebsiteVisitor } from "@workspace/api-client-react";

let inFlight: Promise<void> | undefined;
let recorded = false;

/** One first-visit request per browser load. The server deduplicates across loads. */
export function recordPublicWebsiteVisit(): Promise<void> {
  if (!import.meta.env.PROD || recorded || navigator.doNotTrack === "1"
    || (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl) {
    return Promise.resolve();
  }
  if (inFlight) return inFlight;
  const query = new URLSearchParams(window.location.search);
  // Only explicit campaign fields; never forward a full URL, OAuth code, email, token or IP.
  const referrer = (() => {
    try { return new URL(document.referrer).origin; } catch { return undefined; }
  })();
  inFlight = recordWebsiteVisitor({
    page: window.location.pathname.slice(0, 250), referrer,
    source: query.get("utm_source")?.slice(0, 100) ?? undefined,
    medium: query.get("utm_medium")?.slice(0, 100) ?? undefined,
    campaign: query.get("utm_campaign")?.slice(0, 100) ?? undefined,
  }, { credentials: "include" }).then(() => { recorded = true; }).catch(() => {
    // Keep the website usable, and retry on a subsequent public layout mount.
    recorded = false;
  }).finally(() => { inFlight = undefined; });
  return inFlight;
}