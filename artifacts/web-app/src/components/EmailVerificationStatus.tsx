import { useMutation, useQuery } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";

const API = import.meta.env.BASE_URL.replace(/\/$/, "");
export default function EmailVerificationStatus() {
  const { user: session } = useAuth();
  const account = useQuery({
    queryKey: ["account-verification", session?.tenantSlug, session?.email],
    enabled: !!session, refetchInterval: 30_000, refetchOnWindowFocus: true,
    queryFn: async () => {
      const response = await fetch(`${API}/api/auth/account`, { headers: { "x-session-token": session!.sessionToken } });
      if (!response.ok) throw new Error("Unable to load verification status. Sign in again if your session expired.");
      return response.json();
    },
  });
  const resend = useMutation({
    mutationFn: async () => {
      const response = await fetch(`${API}/api/auth/resend-verification`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: account.data?.user.email, tenantSlug: session?.tenantSlug }),
      });
      if (!response.ok) throw new Error("Unable to request a verification email. Please retry shortly.");
    },
  });
  if (!session) return <p className="text-sm text-muted-foreground">Sign in to view your email verification status.</p>;
  return <section className="bg-background border border-border rounded-lg p-6 space-y-3">
    <h2 className="text-sm font-semibold">Email verification</h2>
    {account.isLoading ? <p>Loading verification status…</p> : account.error ? <p role="alert">{account.error.message}</p> : <>
      <p className="text-sm">{account.data?.user.email} · <strong>{account.data?.user.emailVerified ? "Verified" : "Unverified"}</strong></p>
      {!account.data?.user.emailVerified && <Button size="sm" variant="outline" disabled={resend.isPending || resend.isSuccess}
        onClick={() => resend.mutate()}>{resend.isPending ? "Sending…" : resend.isSuccess ? "Verification requested" : "Resend verification email"}</Button>}
      {resend.isSuccess && <p className="text-sm text-muted-foreground">If eligible, a verification link will be sent. Check your inbox and spam folder.</p>}
      {resend.error && <p role="alert" className="text-sm text-destructive">{resend.error.message}</p>}
    </>}
  </section>;
}
