import { useState, useEffect, useRef } from "react";
import { useParams, useLocation } from "wouter";
import { Mail, CheckCircle2, Loader2, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import TenantAuthShell from "./TenantAuthShell";
import { resolveTenant, type TenantInfo } from "@/lib/tenant";
import { authService } from "@/lib/auth";
import { getSession } from "@/hooks/useAuth";
import { Input } from "@/components/ui/input";

type Status = "verifying" | "success" | "error" | "resent";

export default function VerifyEmailPage() {
  const params = useParams<{ tenant: string }>();
  const tenantSlug = params.tenant ?? "";

  const [tenant, setTenant] = useState<TenantInfo | null>(null);
  const [status, setStatus] = useState<Status>("verifying");
  const [email, setEmail] = useState(getSession()?.email ?? "");
  const [destination, setDestination] = useState(`/${encodeURIComponent(tenantSlug)}/login`);
  const [error, setError] = useState("");
  const verification = useRef<ReturnType<typeof authService.verifyEmail> | null>(null);

  useEffect(() => {
    resolveTenant(tenantSlug).then(setTenant);
    // Auto-verify from token in URL
    const token = new URLSearchParams(window.location.search).get("token");
    if (token) {
      verification.current ??= authService.verifyEmail(token);
      verification.current
        .then(result => { setDestination(result.redirectTo ?? "/auth"); setStatus("success"); window.history.replaceState(null, "", window.location.pathname); })
        .catch(() => setStatus("error"));
    } else {
      // No token — show "check your email" state
      setStatus("resent");
    }
  }, [tenantSlug]);

  const resend = async () => {
    if (!email) { setError("Enter your account email first."); return; }
    const response = await fetch("/api/auth/resend-verification", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, tenantSlug }),
    });
    if (!response.ok) { setError("Please wait a moment and try again."); return; }
    setError("");
    setStatus("resent");
  };

  return (
    <TenantAuthShell tenant={tenant} backToLogin>
      <div className="text-center py-4">
        {status === "verifying" && (
          <>
            <Loader2 className="w-10 h-10 text-primary animate-spin mx-auto mb-4" />
            <p className="text-base font-semibold text-foreground mb-1">Verifying your email…</p>
            <p className="text-sm text-muted-foreground">Just a moment</p>
          </>
        )}
        {status === "success" && (
          <>
            <div className="w-12 h-12 rounded-full bg-green-50 border border-green-200 flex items-center justify-center mx-auto mb-4">
              <CheckCircle2 className="w-6 h-6 text-green-600" />
            </div>
            <p className="text-base font-semibold text-foreground mb-2">Email verified</p>
            <p className="text-sm text-muted-foreground mb-5">Your email has been confirmed. You can now sign in.</p>
            <Button onClick={() => window.location.href = destination} className="gap-2">
              Continue to your workshop
            </Button>
          </>
        )}
        {status === "error" && (
          <>
            <div className="w-12 h-12 rounded-full bg-red-50 border border-red-200 flex items-center justify-center mx-auto mb-4">
              <XCircle className="w-6 h-6 text-destructive" />
            </div>
            <p className="text-base font-semibold text-foreground mb-2">Link expired or invalid</p>
            <p className="text-sm text-muted-foreground leading-relaxed mb-5">
              This verification link has expired or already been used. Request a new one.
            </p>
            <Button variant="outline" onClick={resend} className="gap-2">
              <Mail className="w-4 h-4" /> Resend verification email
            </Button>
          </>
        )}
        {status === "resent" && (
          <>
            <div className="w-12 h-12 rounded-full bg-blue-50 border border-blue-200 flex items-center justify-center mx-auto mb-4">
              <Mail className="w-6 h-6 text-blue-600" />
            </div>
            <p className="text-base font-semibold text-foreground mb-2">Check your inbox</p>
            <p className="text-sm text-muted-foreground leading-relaxed mb-1">
              Request a verification link for{" "}
              <span className="font-medium text-foreground">{email}</span>.
            </p>
            <p className="text-xs text-muted-foreground mt-4">
              Didn't get it?{" "}
              <button onClick={resend} className="text-primary hover:underline">
                Resend
              </button>
            </p>
          </>
        )}
        {(status === "error" || status === "resent") && <Input aria-label="Account email" type="email" className="mt-4" value={email} onChange={event => setEmail(event.target.value)} placeholder="Your account email" />}
        {error && <p role="alert" className="text-sm text-destructive mt-3">{error}</p>}
      </div>
    </TenantAuthShell>
  );
}
