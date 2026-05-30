import { useEffect } from "react";
import { useParams } from "wouter";
import { authService } from "@/lib/auth";

export default function LogoutPage() {
  const params = useParams<{ tenant: string }>();
  const tenantSlug = params.tenant ?? "";

  useEffect(() => {
    authService.signOut().then(() => {
      window.location.replace(tenantSlug ? `/${tenantSlug}/login` : "/login");
    });
  }, [tenantSlug]);

  return null;
}
