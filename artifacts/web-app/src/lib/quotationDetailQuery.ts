import { z } from "zod";

const text = z.string();
const id = text.trim().min(1);
const decimal = text.regex(/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/)
  .refine(value => Number.isFinite(Number(value)));
const optionalText = text.nullish();

/** Read boundary only: preserve server values and extra fields, never replace
 * broken financial collections with empty arrays or coerce invalid amounts. */
export const quotationDetailSchema = z.object({
  quotation: z.object({
    id, ref: text, status: text, created_at: text,
    subtotal: decimal, tax_rate: decimal, tax_amount: decimal, total: decimal,
    client_id: optionalText, client_name: optionalText, client_phone: optionalText,
    vehicle_id: optionalText, plate_number: optionalText,
    vehicle_make: optionalText, vehicle_model: optionalText,
    vehicle_year: z.union([text, z.number().finite()]).nullish(),
    vehicle_mileage: optionalText, notes: optionalText, internal_note: optionalText,
    advance_type: optionalText, advance_value: decimal.nullish(),
    advance_amount: decimal.nullish(), advance_paid: optionalText,
    advance_paid_at: optionalText, advance_stripe_url: optionalText,
  }).passthrough(),
  lineItems: z.array(z.object({
    id, description: text, type: text, qty: decimal,
    unit_price: decimal, line_total: decimal, part_number: optionalText,
  }).passthrough()),
  advancePayments: z.array(z.object({
    id, amount: decimal,
  }).passthrough()),
  approvalChanges: z.array(text).optional(),
}).passthrough();

export type QuotationDetail = z.infer<typeof quotationDetailSchema>;

export class QuotationDetailLoadError extends Error {
  constructor(public status: number, message: string) {
    super(message);
    this.name = "QuotationDetailLoadError";
  }
}

export async function fetchQuotationDetail(url: string, signal?: AbortSignal): Promise<QuotationDetail> {
  const response = await fetch(url, { signal, cache: "no-store" });
  if (!response.ok) {
    const message = response.status === 404 ? "This quotation could not be found."
      : response.status === 401 ? "Your session has expired. Sign in again to open this quotation."
      : response.status === 403 ? "You do not have permission to open this quotation."
      : "The server could not load this quotation. Please try again.";
    throw new QuotationDetailLoadError(response.status, message);
  }
  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new QuotationDetailLoadError(502, "The server returned an incomplete response. Please try again.");
  }
  if (!quotationDetailSchema.safeParse(data).success) {
    throw new QuotationDetailLoadError(502, "The server returned incomplete quotation details. Please try again.");
  }
  return data as QuotationDetail;
}
