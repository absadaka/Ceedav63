import { and, eq } from "drizzle-orm";
import { db, invoicesTable, invoiceLineItemsTable, jobPartsTable, quotationsTable, quoteLineItemsTable } from "@workspace/db";
import { invoiceNeedsSync } from "./invoiceSyncComparison.js";

/** Mirrors the existing explicit Sync action: job parts, then quotation lines. */
export async function checkInvoiceNeedsSync(
  invoice: Pick<typeof invoicesTable.$inferSelect, "id" | "job_id" | "quotation_id" | "subtotal" | "total" | "discount" | "tax_rate" | "tax_amount">,
  tenantId: string,
  queryDb: Pick<typeof db, "select"> = db,
): Promise<boolean> {
  // Standalone invoices are edited directly and have no service-job sync requirement.
  if (!invoice.job_id) return false;
  const actual = await queryDb.select().from(invoiceLineItemsTable)
    .where(eq(invoiceLineItemsTable.invoice_id, invoice.id));
  if (invoice.job_id) {
    const parts = await queryDb.select().from(jobPartsTable)
      .where(and(eq(jobPartsTable.job_id, invoice.job_id), eq(jobPartsTable.tenant_id, tenantId)));
    if (parts.length) {
      // Job parts do not carry invoice line classification or line notes.
      // A quotation-created labour line is not stale merely because Sync calls it "part".
      const billed = actual.map(line => ({ ...line, type: "part", notes: null }));
      return invoiceNeedsSync(invoice, billed, parts.map(part => ({
        ...part, type: "part", discount: "0", notes: null,
      })));
    }
  }
  if (invoice.quotation_id) {
    const [quotation] = await queryDb.select({ id: quotationsTable.id }).from(quotationsTable)
      .where(and(eq(quotationsTable.id, invoice.quotation_id), eq(quotationsTable.tenant_id, tenantId))).limit(1);
    if (!quotation) throw new Error("Linked quotation not found");
    const lines = await queryDb.select().from(quoteLineItemsTable)
      .where(eq(quoteLineItemsTable.quotation_id, quotation.id));
    return invoiceNeedsSync(invoice, actual, lines);
  }
  // With no quotation, deleting all job parts also requires clearing old lines.
  return invoiceNeedsSync(invoice, actual, []);
}
