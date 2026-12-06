import { and, asc, eq } from "drizzle-orm";
import { db, jobsTable, jobPartsTable, jobNotesTable, quotationsTable, quoteLineItemsTable, usersTable } from "@workspace/db";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Item = { id: string; description: string; qty: string; unit_price: string; part_number?: string | null; discount?: string | null; type?: string };
type Quote = typeof quotationsTable.$inferSelect;
export class QuotationRevisionError extends Error {
  constructor(message: string, public status = 409) { super(message); }
}
const number = (value: unknown) => Number(value ?? 0).toFixed(2);
async function requireApprovedInspectionEditor(tx: Tx, quote: Quote, tenantId: string, actor?: string) {
  if (quote.status !== "approved" && !quote.approved_at) return;
  const [user] = actor ? await tx.select({role:usersTable.role}).from(usersTable)
    .where(and(eq(usersTable.id,actor),eq(usersTable.tenant_id,tenantId))) : [];
  if (!user || !["owner","admin"].includes(user.role)) {
    throw new QuotationRevisionError("Inspection is approved. Only an Admin or Owner can change it.",403);
  }
}
const itemKey = (item: Item) => JSON.stringify([item.description, item.part_number ?? "", number(item.qty), number(item.unit_price), number(item.discount), item.type ?? ""]);
export function itemChanges(before: Item[], after: Item[]): string[] {
  const unmatched = [...before];
  const pairs = after.map(item => {
    let index = unmatched.findIndex(previous => previous.id === item.id);
    if (index < 0) index = unmatched.findIndex(previous => previous.description === item.description && (previous.part_number ?? "") === (item.part_number ?? ""));
    return { item, previous: index < 0 ? undefined : unmatched.splice(index, 1)[0] };
  });
  const changes: string[] = [];
  for (const item of unmatched) changes.push(`Removed: ${item.description} (quantity ${Number(item.qty)}, unit price ${number(item.unit_price)}).`);
  for (const { item, previous } of pairs) {
    if (!previous) changes.push(`Added: ${item.description} (quantity ${Number(item.qty)}, unit price ${number(item.unit_price)}${Number(item.unit_price) === 0 ? "; zero-priced item" : ""}).`);
    else if (itemKey(previous) !== itemKey(item)) {
      const fields: string[] = [];
      if (previous.description !== item.description) fields.push(`description “${previous.description}” → “${item.description}”`);
      if (number(previous.qty) !== number(item.qty)) fields.push(`quantity ${Number(previous.qty)} → ${Number(item.qty)}`);
      if (number(previous.unit_price) !== number(item.unit_price)) fields.push(`unit price ${number(previous.unit_price)} → ${number(item.unit_price)}`);
      if ((previous.part_number ?? "") !== (item.part_number ?? "")) fields.push(`part number ${previous.part_number || "none"} → ${item.part_number || "none"}`);
      if (number(previous.discount) !== number(item.discount)) fields.push(`discount ${number(previous.discount)} → ${number(item.discount)}`);
      if (previous.type !== item.type) fields.push(`type ${previous.type} → ${item.type}`);
      changes.push(`Changed ${item.description}: ${fields.join("; ")}.`);
    }
  }
  return changes;
}
export function quotationItemsMatch(parts: Item[], lines: Item[]) {
  const fingerprint = (items: Item[]) => items.map(item => JSON.stringify([item.description.trim().toLowerCase(), number(item.qty), (item.part_number ?? "").trim().toLowerCase()])).sort();
  const a = fingerprint(parts), b = fingerprint(lines.filter(line => line.type !== "discount" && Number(line.qty) * Number(line.unit_price) - Number(line.discount ?? 0) >= 0));
  return a.length === b.length && a.every((value, index) => value === b[index]);
}
export function approvalChanges(notes: { note: string; type?: string }[], quotationId: string) {
  const revisions = notes.flatMap(note => {
    try {
      const value = JSON.parse(note.note);
      return note.type === "quotation_revision" && value.quotationId === quotationId && Array.isArray(value.changes) ? [value] : [];
    } catch { return []; }
  });
  const lastApproval = revisions.map(revision => revision.wasApproved).lastIndexOf(true);
  return lastApproval < 0 ? [] : revisions.slice(lastApproval).flatMap(revision => revision.changes).filter((change): change is string => typeof change === "string");
}
export async function snapshot(tx: Tx, quote: Quote) {
  const lines = await tx.select().from(quoteLineItemsTable).where(eq(quoteLineItemsTable.quotation_id, quote.id)).orderBy(asc(quoteLineItemsTable.sort_order), asc(quoteLineItemsTable.id));
  return { quote, lines };
}
export async function recalculate(tx: Tx, quote: Quote) {
  const lines = await tx.select().from(quoteLineItemsTable).where(eq(quoteLineItemsTable.quotation_id, quote.id));
  const subtotal = lines.reduce((sum, line) => sum + Number(line.line_total), 0);
  const taxable = Math.max(0, subtotal - Number(quote.discount));
  const tax = Number((taxable * Number(quote.tax_rate) / 100).toFixed(2));
  await tx.update(quotationsTable).set({ subtotal: subtotal.toFixed(2), tax_amount: tax.toFixed(2), total: (taxable + tax).toFixed(2) }).where(eq(quotationsTable.id, quote.id));
}
export async function record(tx: Tx, tenantId: string, jobIds: string[], before: Awaited<ReturnType<typeof snapshot>>, changes: string[], actor?: string) {
  const [quote] = await tx.select().from(quotationsTable).where(eq(quotationsTable.id, before.quote.id));
  if (number(before.quote.discount) !== number(quote.discount)) changes.push(`Quotation discount ${number(before.quote.discount)} → ${number(quote.discount)}.`);
  if (number(before.quote.tax_rate) !== number(quote.tax_rate)) changes.push(`Tax rate ${number(before.quote.tax_rate)}% → ${number(quote.tax_rate)}%.`);
  if (!changes.length) {
    // A save without a content change must not revoke customer consent.
    if (before.quote.status !== "draft") await tx.update(quotationsTable).set({
      status: before.quote.status, approved_at: before.quote.approved_at, sent_at: before.quote.sent_at,
      rejected_at: before.quote.rejected_at, updated_at: before.quote.updated_at,
    }).where(eq(quotationsTable.id, quote.id));
    return;
  }
  await tx.update(quotationsTable).set({
    status: "draft", approved_at: null, rejected_at: null, sent_at: null, updated_at: new Date(),
  }).where(and(eq(quotationsTable.id, quote.id), eq(quotationsTable.tenant_id, tenantId)));
  for (const jobId of jobIds) await tx.insert(jobNotesTable).values({
    job_id: jobId, tenant_id: tenantId, type: "quotation_revision", created_by: actor ?? null,
    note: JSON.stringify({ quotationId: quote.id, wasApproved: before.quote.status === "approved", changes,
      previouslyApprovedAt: before.quote.approved_at, previousQuotation: {
        id: before.quote.id, ref: before.quote.ref, subtotal: before.quote.subtotal,
        discount: before.quote.discount, tax_rate: before.quote.tax_rate, total: before.quote.total, lines: before.lines,
      } }),
  });
}
/** Locks match the work-start guard: job first, then quotation. */
export async function withJobQuoteRevision<T>(jobId: string, tenantId: string, actor: string | undefined, mutate: (tx: Tx, context: {
  job: typeof jobsTable.$inferSelect; quote: Quote | null;
}) => Promise<T>, options: { additionOnly?: boolean; tx?: Tx } = {}): Promise<T> {
  const run = async (tx: Tx) => {
    const [job] = await tx.select().from(jobsTable).where(and(eq(jobsTable.id, jobId), eq(jobsTable.tenant_id, tenantId))).for("update");
    if (!job) throw new QuotationRevisionError("Job not found", 404);
    if (!job.quotation_id) return mutate(tx, { job, quote: null });
    const [quote] = await tx.select().from(quotationsTable).where(and(eq(quotationsTable.id, job.quotation_id), eq(quotationsTable.tenant_id, tenantId))).for("update");
    if (!quote) throw new QuotationRevisionError("Linked quotation not found", 404);
    await requireApprovedInspectionEditor(tx, quote, tenantId, actor);
    const before = await snapshot(tx, quote);
    // Add-only callers insert their corresponding quote line themselves. They
    // cannot delete/change existing items, so do not re-read and re-insert every
    // old line as the general edit/delete repair path must do.
    const partsBefore = options.additionOnly ? [] : await tx.select().from(jobPartsTable).where(and(eq(jobPartsTable.job_id, jobId), eq(jobPartsTable.tenant_id, tenantId))).orderBy(asc(jobPartsTable.sort_order), asc(jobPartsTable.id));
    // Existing item/total synchronization may now update the revised draft.
    if (quote.status !== "draft") await tx.update(quotationsTable).set({ status: "draft", approved_at: null }).where(eq(quotationsTable.id, quote.id));
    const result = await mutate(tx, { job, quote });
    const partsAfter = options.additionOnly ? [] : await tx.select().from(jobPartsTable).where(and(eq(jobPartsTable.job_id, jobId), eq(jobPartsTable.tenant_id, tenantId))).orderBy(asc(jobPartsTable.sort_order), asc(jobPartsTable.id));
    // Description-only edits previously failed to find the old quote line.
    const available = [...before.lines];
    for (const old of partsBefore) {
      const index = available.findIndex(line => line.description === old.description && (line.part_number ?? "") === (old.part_number ?? ""));
      const line = index < 0 ? undefined : available.splice(index, 1)[0];
      const next = partsAfter.find(part => part.id === old.id);
      if (line && !next) {
        await tx.delete(quoteLineItemsTable).where(eq(quoteLineItemsTable.id, line.id));
        continue;
      }
      // Legacy description-based delete could remove a different duplicate.
      // Retain the original identity and details of every untouched quote line.
      if (line && next) await tx.insert(quoteLineItemsTable).values(line).onConflictDoNothing();
      if (line && next && itemKey(next) !== itemKey(old)) {
        const price = number(next.unit_price) !== number(old.unit_price) ? next.unit_price : line.unit_price;
        await tx.update(quoteLineItemsTable).set({
          description: next.description, part_number: next.part_number, qty: next.qty, unit_price: price,
          line_total: (Number(next.qty) * Number(price) - Number(line.discount ?? 0)).toFixed(2),
        }).where(eq(quoteLineItemsTable.id, line.id));
      }
    }
    await recalculate(tx, quote);
    const after = await snapshot(tx, quote);
    const changes = itemChanges(partsBefore, partsAfter);
    const quoteChanges = itemChanges(before.lines, after.lines);
    await record(tx, tenantId, [jobId], before, quoteChanges.length ? quoteChanges : changes, actor);
    return result;
  };
  return options.tx ? run(options.tx) : db.transaction(run);
}
/** Includes quotation-editor add/edit/delete and explicit sync operations. */
export async function withQuoteRevision<T>(quotationId: string, tenantId: string, actor: string | undefined, mutate: (tx: Tx) => Promise<T>): Promise<T> {
  return db.transaction(async tx => {
    const jobs = await tx.select().from(jobsTable).where(and(eq(jobsTable.quotation_id, quotationId), eq(jobsTable.tenant_id, tenantId))).orderBy(asc(jobsTable.id)).for("update");
    const [quote] = await tx.select().from(quotationsTable).where(and(eq(quotationsTable.id, quotationId), eq(quotationsTable.tenant_id, tenantId))).for("update");
    if (!quote) throw new QuotationRevisionError("Quotation not found", 404);
    await requireApprovedInspectionEditor(tx, quote, tenantId, actor);
    const before = await snapshot(tx, quote);
    const result = await mutate(tx);
    const after = await snapshot(tx, quote);
    // The quotation editor is also an item editor. Keep the job's scope in step
    // with additions/removals/quantity changes before asking for fresh consent.
    const relevant = (line: Item) => line.type !== "discount" && Number(line.qty) * Number(line.unit_price) - Number(line.discount ?? 0) >= 0;
    for (const job of jobs) {
      const parts = await tx.select().from(jobPartsTable).where(and(eq(jobPartsTable.job_id, job.id), eq(jobPartsTable.tenant_id, tenantId))).orderBy(asc(jobPartsTable.sort_order), asc(jobPartsTable.id));
      const available = [...parts];
      const oldLines = before.lines.filter(relevant);
      const remaining = [...oldLines];
      const partForLine = new Map<string, typeof parts[number]>();
      for (const line of oldLines) {
        const index = available.findIndex(part => part.description === line.description && (part.part_number ?? "") === (line.part_number ?? ""));
        if (index >= 0) partForLine.set(line.id, available.splice(index, 1)[0]);
      }
      let sortOrder = Math.max(0, ...parts.map(part => part.sort_order ?? 0));
      for (const line of after.lines.filter(relevant)) {
        let index = remaining.findIndex(old => old.id === line.id);
        if (index < 0) index = remaining.findIndex(old => old.description === line.description && (old.part_number ?? "") === (line.part_number ?? ""));
        const old = index < 0 ? undefined : remaining.splice(index, 1)[0];
        const part = old ? partForLine.get(old.id) : undefined;
        if (old && itemKey(old) === itemKey(line)) continue;
        const values = { description: line.description, part_number: line.part_number, qty: line.qty,
          unit_price: line.unit_price, line_total: (Number(line.qty) * Number(line.unit_price)).toFixed(2) };
        if (part) await tx.update(jobPartsTable).set(values).where(eq(jobPartsTable.id, part.id));
        else await tx.insert(jobPartsTable).values({ ...values, job_id: job.id, tenant_id: tenantId, sort_order: ++sortOrder, added_by: actor ?? null });
      }
      for (const old of remaining) {
        const part = partForLine.get(old.id);
        if (part) await tx.delete(jobPartsTable).where(eq(jobPartsTable.id, part.id));
      }
    }
    await record(tx, tenantId, jobs.map(job => job.id), before, itemChanges(before.lines, after.lines), actor);
    return result;
  });
}

export async function getQuotationChanges(quotationId: string, tenantId: string) {
  const notes = await db.select({ note: jobNotesTable.note, type: jobNotesTable.type })
    .from(jobNotesTable).innerJoin(jobsTable, eq(jobNotesTable.job_id, jobsTable.id))
    .where(and(eq(jobsTable.quotation_id, quotationId), eq(jobNotesTable.tenant_id, tenantId), eq(jobNotesTable.type, "quotation_revision")))
    .orderBy(asc(jobNotesTable.created_at), asc(jobNotesTable.id));
  return approvalChanges(notes, quotationId);
}

export async function approveCurrentQuotation(quotationId: string, tenantId: string, customerVersion?: string | null) {
  return db.transaction(async tx => {
    const jobs = await tx.select().from(jobsTable).where(and(eq(jobsTable.quotation_id, quotationId), eq(jobsTable.tenant_id, tenantId))).orderBy(asc(jobsTable.id)).for("update");
    const [quote] = await tx.select().from(quotationsTable).where(and(eq(quotationsTable.id, quotationId), eq(quotationsTable.tenant_id, tenantId))).for("update");
    if (!quote) throw new QuotationRevisionError("Quotation not found", 404);
    if (customerVersion !== undefined) {
      if (!["sent", "viewed"].includes(quote.status) || (customerVersion !== null && String(quote.sent_at?.getTime()) !== customerVersion)) {
        throw new QuotationRevisionError("This quotation has changed. Please use the latest quotation sent by the workshop.");
      }
      if (customerVersion === null && jobs.length) {
        const notes = await tx.select({ id: jobNotesTable.id }).from(jobNotesTable)
          .where(and(eq(jobNotesTable.tenant_id, tenantId), eq(jobNotesTable.job_id, jobs[0].id), eq(jobNotesTable.type, "quotation_revision"))).limit(1);
        if (notes.length) throw new QuotationRevisionError("This quotation has changed. Please use the latest quotation sent by the workshop.");
      }
    }
    const lines = await tx.select().from(quoteLineItemsTable).where(eq(quoteLineItemsTable.quotation_id, quotationId));
    for (const job of jobs.filter(job => job.type === "service_job")) {
      const parts = await tx.select().from(jobPartsTable).where(and(eq(jobPartsTable.job_id, job.id), eq(jobPartsTable.tenant_id, tenantId)));
      if (!quotationItemsMatch(parts, lines)) throw new QuotationRevisionError("Sync the quotation with the current job items before obtaining customer approval.");
    }
    const [approved] = await tx.update(quotationsTable).set({ status: "approved", approved_at: new Date(), updated_at: new Date() }).where(eq(quotationsTable.id, quotationId)).returning();
    return approved;
  });
}
