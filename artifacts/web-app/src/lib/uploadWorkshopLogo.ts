import { fetchWithAuth } from "./api";
import { getSession } from "@/hooks/useAuth";

/** Shared by signup and Settings; requires the workshop owner's authenticated session. */
export async function uploadWorkshopLogo(file: File, tenantSlug: string): Promise<string> {
  const tenant = encodeURIComponent(tenantSlug);
  const prepared = await fetchWithAuth(`/api/storage/uploads/request-url?tenant=${tenant}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: file.name, size: file.size, contentType: file.type }),
  });
  const permit = await prepared.json();
  if (!prepared.ok) throw new Error(permit.error ?? "Could not prepare your logo upload.");

  const uploaded = await fetch(permit.uploadURL, {
    method: "PUT",
    headers: { "Content-Type": file.type },
    body: file,
  });
  if (!uploaded.ok) throw new Error("Could not upload your logo. Please retry.");

  const saved = await fetchWithAuth(`/api/settings/logo?tenant=${tenant}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ logoPath: permit.objectPath }),
  });
  const result = await saved.json();
  if (!saved.ok || typeof result.logo_url !== "string") {
    throw new Error(result.error ?? "Could not save your workshop logo.");
  }
  const session = getSession();
  if (session?.tenantSlug === tenantSlug) {
    localStorage.setItem("ceeda_session", JSON.stringify({ ...session, tenantLogoUrl: result.logo_url }));
    window.dispatchEvent(new Event("ceeda:branding-changed"));
  }
  return result.logo_url;
}
