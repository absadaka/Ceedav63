import { sql } from "drizzle-orm";
import { pgTable, uuid, text, primaryKey, check } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { tenantsTable } from "./platform";

export const tenantShopCategoriesTable = pgTable("tenant_shop_categories", {
  tenant_id: uuid("tenant_id").notNull().references(() => tenantsTable.id, { onDelete: "cascade" }),
  category_key: text("category_key").notNull(),
}, table => [
  primaryKey({ columns: [table.tenant_id, table.category_key] }),
  check("tenant_shop_categories_key_check", sql`${table.category_key} IN (
    'general_auto_repair', 'auto_mechanical', 'bodywork_painting', 'tires_wheel_services',
    'electrical_battery', 'car_care_detailing', 'ev_hybrid_specialists',
    'mobile_mechanics', 'motorcycle_repair'
  )`),
]);
export const insertTenantShopCategorySchema = createInsertSchema(tenantShopCategoriesTable);
export type TenantShopCategory = typeof tenantShopCategoriesTable.$inferSelect;
