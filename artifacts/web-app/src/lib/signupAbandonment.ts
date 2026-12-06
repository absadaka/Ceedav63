export const SIGNUP_STEP_NAMES = [
  "account", "shop_type", "business", "team_size", "locale", "services", "launch",
] as const;

type ExitReason = "cancel" | "page_unload" | "navigation";
type Capture = (
  event: string,
  properties: Record<string, unknown>,
  options: { transport: "sendBeacon"; send_instantly: true },
) => void;

/** One event per wizard visit, without retaining any form fields. */
export function createSignupAbandonmentTracker(capture: Capture) {
  let step = 1;
  let sent = false;
  let completed = false;
  let oauthRedirect = false;
  return {
    setStep(value: number) { step = value; },
    complete() { completed = true; },
    redirectToOAuth() { oauthRedirect = true; },
    restore() { sent = false; oauthRedirect = false; },
    abandon(reason: ExitReason) {
      if (sent || completed || oauthRedirect || step < 1 || step > SIGNUP_STEP_NAMES.length) return;
      sent = true;
      capture("signup_abandoned", {
        step,
        step_name: SIGNUP_STEP_NAMES[step - 1],
        reason,
      }, { transport: "sendBeacon", send_instantly: true });
    },
  };
}
