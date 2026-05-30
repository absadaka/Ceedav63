import { useEffect } from "react";
import { Loader2 } from "lucide-react";

const SESSION_KEY = "ceeda_session";

function errorMessage(code: string): string {
  const map: Record<string, string> = {
    google_cancelled:    "Google sign-in was cancelled.",
    google_token:        "Failed to verify your Google account. Please try again.",
    google_userinfo:     "Could not retrieve your Google profile. Please try again.",
    google_no_account:   "No account found for this Google address. Please sign in with your email and password first, then Google will be linked automatically.",
    account_deactivated: "Your account has been deactivated. Contact your administrator.",
    tenant_not_found:    "Workshop not found.",
    tenant_suspended:    "This workshop account has been suspended.",
    not_a_member:        "This Google account is not a member of this workshop.",
    invalid_state:       "Invalid request. Please try again.",
    server_error:        "An unexpected error occurred. Please try again.",
  };
  return map[code] ?? "Sign-in failed. Please try again.";
}

export default function GoogleCallbackPage() {
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const encoded = params.get("session");
    const error   = params.get("error");

    if (error || !encoded) {
      const msg = errorMessage(error ?? "unknown");
      window.location.replace(`/auth?google_error=${encodeURIComponent(msg)}`);
      return;
    }

    try {
      // base64url → base64 → JSON (browser-native atob)
      const base64 = encoded.replace(/-/g, "+").replace(/_/g, "/");
      const json   = decodeURIComponent(
        atob(base64)
          .split("")
          .map((c) => "%" + c.charCodeAt(0).toString(16).padStart(2, "0"))
          .join("")
      );
      const session = JSON.parse(json) as {
        userId: string;
        tenantSlug: string;
        tenantId: string;
        name: string;
        email: string;
        role: string;
        avatarUrl?: string;
        tenantName?: string;
      };

      localStorage.setItem(SESSION_KEY, JSON.stringify(session));

      const dest = session.tenantSlug
        ? `/dashboard?tenant=${session.tenantSlug}`
        : "/dashboard";
      window.location.replace(dest);
    } catch {
      window.location.replace("/auth?google_error=" + encodeURIComponent("Failed to complete sign-in."));
    }
  }, []);

  return (
    <div className="h-screen flex items-center justify-center bg-white">
      <div className="text-center">
        <Loader2 className="w-8 h-8 text-primary animate-spin mx-auto mb-3" />
        <p className="text-sm text-muted-foreground">Completing Google sign-in…</p>
      </div>
    </div>
  );
}
