import { useEffect } from "react";
import { Loader2 } from "lucide-react";

const SESSION_KEY = "ceeda_session";
const ADMIN_SESSION_KEY = "admin_user";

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

const PLATFORM_ROLES = ["platform_admin", "platform_support", "platform_finance", "platform_readonly"];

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
      const base64 = encoded.replace(/-/g, "+").replace(/_/g, "/");
      const json   = decodeURIComponent(
        atob(base64)
          .split("")
          .map((c) => "%" + c.charCodeAt(0).toString(16).padStart(2, "0"))
          .join("")
      );
      const session = JSON.parse(json) as {
        userId: string;
        sessionToken: string;
        tenantSlug: string;
        tenantId: string;
        name: string;
        email: string;
        role: string;
        avatarUrl?: string;
        tenantName?: string;
      };

      if (!session.sessionToken) {
        window.location.replace("/auth?google_error=" + encodeURIComponent("Sign-in failed. Please try again."));
        return;
      }

      // Platform admin/staff → sign into the admin console
      if (PLATFORM_ROLES.includes(session.role)) {
        localStorage.setItem(ADMIN_SESSION_KEY, JSON.stringify({
          id:           session.userId,
          name:         session.name,
          email:        session.email,
          role:         session.role,
        }));
        window.location.replace("/admin-console/");
        return;
      }

      // Tenant user → sign into the workshop app
      localStorage.setItem(SESSION_KEY, JSON.stringify({
        sessionToken:  session.sessionToken,
        tenantSlug:    session.tenantSlug,
        tenantId:      session.tenantId,
        name:          session.name,
        email:         session.email,
        role:          session.role,
        avatarUrl:     session.avatarUrl,
        tenantName:    session.tenantName,
      }));

      const dest = session.tenantSlug
        ? `/dashboard?tenant=${session.tenantSlug}`
        : "/auth?google_error=" + encodeURIComponent("Your account is not linked to any workshop. Contact your administrator.");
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
