import { useQuery } from "@tanstack/react-query";
import type { WorkshopCategoryContext } from "@workspace/api-client-react";
import { fetchWithAuth } from "@/lib/api";
import { getTenantSlug } from "@/lib/tenant";

/**
 * Shared workshop context for catalogues, bookings, check-in, Job Cards,
 * quotations, invoices and inventory. This read does not require manager access.
 */
export function useWorkshopCategories(slug = getTenantSlug()) {
  return useQuery<WorkshopCategoryContext>({
    queryKey: ["workshop-categories", slug],
    queryFn: async () => {
      const response = await fetchWithAuth(`/api/workshop/categories?tenant=${encodeURIComponent(slug)}`);
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Could not load workshop categories.");
      return body;
    },
    enabled: !!slug,
    staleTime: 60_000,
    refetchOnWindowFocus: true,
  });
}
