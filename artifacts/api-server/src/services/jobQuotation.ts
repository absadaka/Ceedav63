import { and, asc, eq, sql } from "drizzle-orm";
import { db, catalogItemsTable, jobPartsTable, jobsTable, quotationsTable, quoteLineItemsTable, tenantSettingsTable } from "@workspace/db";
import { itemChanges, record, recalculate, snapshot as revisionSnapshot } from "./quotationRevision.js";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Part = typeof jobPartsTable.$inferSelect;
type Line = typeof quoteLineItemsTable.$inferSelect;
type CatalogItem = typeof catalogItemsTable.$inferSelect;

const key = (value?: string | null) => (value ?? "").trim().toLowerCase();
const sameItem = (part: Pick<Part, "description" | "part_number">, line: Pick<Line, "description" | "part_number">) =>
  key(part.description) === key(line.description) && key(part.part_number) === key(line.part_number);

/** Inspection items that already have a quotation line, matched one-for-one so repeated items are not merged. */
export function missingQuotationItems(parts: Part[], lines: Line[]): Part[] {
  const available = lines.filter(line => line.type !== "discount" && Number(line.line_total) >= 0);
  return parts.filter(part => {
    const index = available.findIndex(line => sameItem(part, line));
    if (index < 0) return true;
    available.splice(index, 1);
    return false;
  });
}

/** Catalogue price: the selected catalogue item first, then SKU/part number, then the exact name. */
export function catalogMatch(part: Part, catalog: CatalogItem[]): CatalogItem | undefined {
  return (part.catalog_item_id ? catalog.find(item => item.id === part.catalog_item_id) : undefined)
    ?? (part.part_number ? catalog.find(item => key(item.sku) && key(item.sku) === key(part.part_number)) : undefined)
    ?? catalog.find(item => key(item.name) === key(part.description));
}

export function quotationLine(part: Part, catalog: CatalogItem[], quotationId: string, sortOrder: number) {
  const matched = catalogMatch(part, catalog);
  // Unmatched items keep any price already set on the inspection item instead of silently becoming free.
  const unitPrice = matched ? matched.unit_price : part.unit_price ?? "0.00";
  return {
    quotation_id: quotationId, sort_order: sortOrder, catalog_item_id: matched?.id ?? null,
    type: matched?.type ?? "labour", description: part.description, part_number: part.part_number ?? null,
    qty: part.qty, unit_price: unitPrice, line_total: (Number(part.qty) * Number(unitPrice)).toFixed(2),
  };
}

/**
 * Creates the job's draft quotation from its inspection items, or adds only the items an existing
 * quotation does not yet contain. Used by both the technician's inspection submission and the manager's
 * Move to Estimation action so both produce the same quotation.
 */
export async function ensureInspectionQuotation(tx: Tx, tenantId: string, jobId: string, actor?: string) {
  const [job] = await tx.select().from(jobsTable)
    .where(and(eq(jobsTable.id, jobId), eq(jobsTable.tenant_id, tenantId))).for("update");
  if (!job) throw Object.assign(new Error("Job not found"), { status: 404 });
  const parts = await tx.select().from(jobPartsTable)
    .where(and(eq(jobPartsTable.job_id, jobId), eq(jobPartsTable.tenant_id, tenantId)))
    .orderBy(asc(jobPartsTable.sort_order), asc(jobPartsTable.created_at), asc(jobPartsTable.id));
  const catalog = await tx.select().from(catalogItemsTable)
    .where(and(eq(catalogItemsTable.tenant_id, tenantId), eq(catalogItemsTable.is_active, true)));

  let [quote] = job.quotation_id ? await tx.select().from(quotationsTable)
    .where(and(eq(quotationsTable.id, job.quotation_id), eq(quotationsTable.tenant_id, tenantId))).for("update") : [];

  if (!quote) {
    // Same per-tenant reference lock as other quotation creation paths.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${tenantId}))`);
    const [{ seq }] = await tx.select({ seq: sql<number>`cast(coalesce(max(seq), 0) + 1 as int)` })
      .from(quotationsTable).where(eq(quotationsTable.tenant_id, tenantId));
    const [settings] = await tx.select({ pct: tenantSettingsTable.default_tax_pct }).from(tenantSettingsTable)
      .where(eq(tenantSettingsTable.tenant_id, tenantId)).limit(1);
    [quote] = await tx.insert(quotationsTable).values({
      tenant_id: tenantId, seq, ref: `QT-${new Date().getFullYear()}-${String(seq).padStart(4, "0")}`,
      client_id: job.client_id ?? undefined, vehicle_id: job.vehicle_id ?? undefined, advisor_id: job.advisor_id ?? undefined,
      tax_rate: settings?.pct ?? "5.00", status: "draft", notes: null,
    }).returning();
    if (parts.length) await tx.insert(quoteLineItemsTable).values(parts.map((part, index) => quotationLine(part, catalog, quote.id, index)));
    await recalculate(tx, quote);
    await tx.update(jobsTable).set({ quotation_id: quote.id, updated_at: new Date() }).where(eq(jobsTable.id, job.id));
    const [fresh] = await tx.select().from(quotationsTable).where(eq(quotationsTable.id, quote.id));
    return { quotation: fresh, created: true, added: parts.length };
  }

  const before = await revisionSnapshot(tx, quote);
  const missing = missingQuotationItems(parts, before.lines);
  if (!missing.length) return { quotation: quote, created: false, added: 0 };
  let sortOrder = Math.max(-1, ...before.lines.map(line => line.sort_order ?? 0)) + 1;
  await tx.insert(quoteLineItemsTable).values(missing.map(part => quotationLine(part, catalog, quote.id, sortOrder++)));
  await recalculate(tx, quote);
  const after = await revisionSnapshot(tx, quote);
  // Added scope revokes any earlier customer approval and is recorded in the revision history.
  await record(tx, tenantId, [job.id], before, itemChanges(before.lines, after.lines), actor);
  const [fresh] = await tx.select().from(quotationsTable).where(eq(quotationsTable.id, quote.id));
  return { quotation: fresh, created: false, added: missing.length };
}
