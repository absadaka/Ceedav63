export const INVOICE_SYNC_REQUIRED = "The invoice has changed. Sync it with the latest details before continuing.";

export interface SyncLine {
  description: string;
  qty: string | number;
  unit_price: string | number;
  line_total: string | number;
  discount?: string | number | null;
  part_number?: string | null;
  type?: string | null;
  notes?: string | null;
}

function cents(value: string | number | null | undefined): number {
  return Math.round(Number(value ?? 0) * 100);
}

/** Compare copied content, not database IDs, timestamps or numeric formatting. */
export function invoiceNeedsSync(
  invoice: { subtotal: string | number | null; total: string | number | null; tax_amount: string | number | null; discount: string | number | null; tax_rate: string | number | null },
  actual: SyncLine[],
  expected: SyncLine[],
): boolean {
  const signature = (line: SyncLine) => JSON.stringify([
    line.description, cents(line.qty), cents(line.unit_price), cents(line.discount),
    cents(line.line_total), line.part_number || null, line.type ?? "labour", line.notes || null,
  ]);
  const left = actual.map(signature).sort();
  const right = expected.map(signature).sort();
  if (left.length !== right.length || left.some((line, i) => line !== right[i])) return true;
  const subtotal = expected.reduce((sum, line) => sum + cents(line.line_total), 0);
  const taxable = Math.max(0, subtotal - cents(invoice.discount));
  const tax = Math.round(taxable * Number(invoice.tax_rate ?? 5) / 100);
  return cents(invoice.subtotal) !== subtotal || cents(invoice.tax_amount) !== tax
    || cents(invoice.total) !== taxable + tax;
}
