import { useEffect } from "react";
import { useParams } from "wouter";
import { authService } from "@/lib/auth";
import { getSession } from "@/hooks/useAuth";

export default function LogoutPage() {
  const params = useParams<{ tenant: string }>();
  const tenantSlug = params.tenant || getSession()?.tenantSlug || "";

  useEffect(() => {
    authService.signOut().then(() => {
      window.location.replace(tenantSlug ? `/${encodeURIComponent(tenantSlug)}/login` : "/auth");
    });
  }, [tenantSlug]);

  return null;
}
