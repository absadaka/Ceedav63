import { createContext, useEffect, useRef, useState } from "react";
import { trackEvent } from "@/lib/analytics";
import { createSignupAbandonmentTracker } from "@/lib/signupAbandonment";

export const SignupExitContext = createContext({
  cancel: () => {},
  redirectToOAuth: () => {},
});

export function useSignupAbandonment(step: number) {
  const [tracker] = useState(() => createSignupAbandonmentTracker(trackEvent));
  const mounted = useRef(false);

  useEffect(() => { tracker.setStep(step); }, [step, tracker]);

  useEffect(() => {
    mounted.current = true;
    const onPageHide = () => tracker.abandon("page_unload");
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) tracker.restore();
    };
    // pagehide covers real document exits, including back/forward cache.
    // Visibility changes alone are not abandonment (tab switches, file pickers).
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      mounted.current = false;
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("pageshow", onPageShow);
      // SPA navigation does not unload the document. Defer to avoid counting
      // React StrictMode's effect cleanup/re-setup as a real wizard exit.
      queueMicrotask(() => {
        if (!mounted.current) tracker.abandon("navigation");
      });
    };
  }, [tracker]);

  return tracker;
}
