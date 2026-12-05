import { createContext, useContext, type ReactNode } from "react";
import { useWorkshopCategories } from "@/hooks/useWorkshopCategories";

const Context = createContext<ReturnType<typeof useWorkshopCategories> | null>(null);

/** Every tenant module shares the same authenticated, refreshable metadata. */
export function WorkshopCategoryProvider({ slug, children }: { slug?: string; children: ReactNode }) {
  const categories = useWorkshopCategories(slug);
  return <Context.Provider value={categories}>{children}</Context.Provider>;
}

export function useWorkshopCategoryContext() {
  const context = useContext(Context);
  if (!context) throw new Error("Workshop category context requires the tenant workspace.");
  return context;
}
