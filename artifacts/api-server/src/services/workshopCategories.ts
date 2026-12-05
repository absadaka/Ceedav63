import { db, tenantShopCategoriesTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { RegisterWorkshopBody } from "@workspace/api-zod";
import { LEGACY_SHOP_CATEGORY_KEYS, WORKSHOP_CATEGORIES, type ShopCategoryKey } from "@workspace/api-zod/workshop-categories";

/** Validate new multi-selection without silently accepting unknown or empty keys. */
export function parseSignupCategories(shop: { categories?: unknown; type?: unknown }): ShopCategoryKey[] {
  if (shop.categories !== undefined) {
    const parsed = RegisterWorkshopBody.shape.shop.shape.categories.safeParse(shop.categories);
    if (!parsed.success || !parsed.data?.length || new Set(parsed.data).size !== parsed.data.length) {
      throw Object.assign(new Error("Select one or more valid workshop categories, without duplicates."), { status: 400 });
    }
    return parsed.data;
  }
  // Existing clients used one shop.type; preserve that input contract during rollout.
  if (typeof shop.type === "string" && Object.hasOwn(LEGACY_SHOP_CATEGORY_KEYS, shop.type)) {
    return [LEGACY_SHOP_CATEGORY_KEYS[shop.type]];
  }
  throw Object.assign(new Error("Select at least one workshop category."), { status: 400 });
}

/** Call with the verified tenant ID, never a client-provided tenant identifier. */
export async function workshopCategoriesForTenant(tenantId: string) {
  const selections = await db.select({ key: tenantShopCategoriesTable.category_key })
    .from(tenantShopCategoriesTable).where(eq(tenantShopCategoriesTable.tenant_id, tenantId));
  const selected = new Set(selections.map(row => row.key));
  return WORKSHOP_CATEGORIES.filter(category => selected.has(category.key));
}
