import { z } from "zod";

const text = z.string();
const id = text.trim().min(1);
const number = z.number().finite();
// PostgreSQL numeric columns are decimal strings, not JS numbers. Do not use
// parseFloat/coercion here: e.g. "12 AED", "", and "Infinity" must not pass.
const decimal = text.regex(/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/)
  .refine(value => Number.isFinite(Number(value)));
const nullableText = text.nullable();
const object = z.object;

const part = object({
  id, description: text, qty: decimal, unit_price: decimal, line_total: decimal,
  part_number: nullableText,
}).passthrough();
const line = object({
  id, description: text, type: text, qty: decimal, unit_price: decimal,
  discount: decimal, line_total: decimal,
}).passthrough();
const payment = object({
  id, method: text, amount: decimal, reference: nullableText, paid_at: text,
}).passthrough();
const amounts = {
  subtotal: decimal, discount: decimal, tax_rate: decimal,
  tax_amount: decimal, total: decimal,
};
const note = object({
  id, note: text, type: text, created_by_name: nullableText, created_at: text,
  // NoteMediaGallery deliberately handles old notes with null/{} attachments.
  media: z.union([
    z.array(object({ url: text, kind: z.enum(["image", "video"]) }).passthrough()),
    object({}).strict(),
  ]).nullish(),
}).passthrough();

// parseCheckIn on the server supports historical partial records. Validate
// fields only when present, especially collections used with .map/.join, rather
// than applying today's complete check-in submission schema to saved records.
const checkIn = object({
  version: number.optional(),
  checkedInAt: text.optional(), recordedAt: text.optional(),
  mileage: z.union([decimal, number]).optional(),
  levelKind: text.optional(), levelPercent: number.nullish(),
  concern: text.optional(), notes: text.optional(), termsText: text.optional(),
  services: z.array(text).nullish(),
  damage: z.array(object({
    x: number, y: number, type: text,
    note: text.optional(), photo: text.nullish(),
  }).passthrough()).nullish(),
  photos: z.array(text).nullish(),
  signature: object({
    mode: text.optional(), name: text.optional(), image: text.nullish(),
  }).passthrough().nullish(),
}).passthrough().nullable();

/** Focused rendering contract, not the write/API model. Unknown fields are
 * retained and the fetcher returns the original response without coercion,
 * stripping, or filling missing collections with misleading empty arrays. */
export const jobDetailResponseSchema = object({
  job: object({
    id, ref: text, seq: number, type: nullableText, status: text, priority: text,
    bay: nullableText, started_at: nullableText, completed_at: nullableText, qc_at: nullableText,
    // Mileage can contain legacy display formatting (e.g. "12,000").
    mileage_in: nullableText, mileage_out: nullableText, vehicle_mileage: nullableText,
    scheduled_date: nullableText, customer_concern: nullableText, technician_note: nullableText,
    qc_note: nullableText, internal_note: nullableText, cancellation_note: nullableText,
    created_at: text, updated_at: text,
    client_id: nullableText, client_name: nullableText, client_phone: nullableText, client_email: nullableText,
    vehicle_id: nullableText, plate_number: nullableText, make: nullableText, model: nullableText,
    year: nullableText, color: nullableText, vin: nullableText, fuel_type: nullableText,
    advisor_id: nullableText, advisor_name: nullableText, advisor_phone: nullableText,
    technician_id: nullableText, technician_name: nullableText, qc_by: nullableText, qc_by_name: nullableText,
    quotation_id: nullableText, booking_id: nullableText, source_inspection_id: nullableText,
  }).passthrough(),
  statusHistory: z.array(object({
    id, from_status: nullableText, to_status: text, note: nullableText,
    created_at: text, changed_by_name: nullableText,
  }).passthrough()),
  assignments: z.array(object({
    id, technician_id: id, technician_name: nullableText, technician_email: nullableText,
    is_lead: text, notes: nullableText, assigned_at: text, released_at: nullableText,
  }).passthrough()),
  timeLogs: z.array(object({
    id, started_at: text, ended_at: nullableText, minutes: number.nullable(), notes: nullableText,
  }).passthrough()),
  totalMinutes: number,
  parts: z.array(part),
  photos: z.array(object({
    id, url: text, caption: nullableText, photo_type: text, created_at: text,
  }).passthrough()),
  quotation: object({
    id, ref: text, status: text, ...amounts,
    approved_at: nullableText, rejected_at: nullableText, sent_at: nullableText,
    advance_type: text, advance_value: decimal.nullable(), advance_amount: decimal.nullable(),
    advance_paid: text, advance_paid_at: nullableText, advance_stripe_url: nullableText,
  }).passthrough().nullable(),
  quotationOutOfSync: z.boolean(),
  quotationChanges: z.array(text),
  quoteLineItems: z.array(line),
  quoteAdvancePayments: z.array(payment),
  quoteTotalPaid: number,
  quoteBalance: number,
  inspectionParts: z.array(part),
  inspectionTechNote: nullableText,
  inspectionRef: nullableText,
  inspectionWorkflow: z.enum(["submitted", "manual", "in_progress", "awaiting_acceptance"]).nullable(),
  workDispatch: object({ sent_at: text, sent_by: nullableText }).passthrough().nullable(),
  checkIn,
  handover: object({
    version: z.literal(1), keysReturned: z.literal(true), conditionConfirmed: z.literal(true).optional(),
    rating: number, feedback: text, recordedAt: text, recordedBy: text, recordedByName: nullableText,
  }).passthrough().nullable(),
  deliveryFeedback: object({
    rating: number, feedback: text, submittedAt: text, handoverAt: text,
  }).passthrough().nullable(),
  comebackLinks: z.array(object({
    direction: z.enum(["parent", "child"]), jobId: id, ref: text, reason: text,
  }).passthrough()),
  workSummary: nullableText,
  inspectionSummary: nullableText,
  techNotes: z.array(note),
  reportNotes: z.array(note),
  invoices: z.array(object({
    id, ref: text, status: text, ...amounts, paid_amount: decimal,
    advance_from_quotation: decimal, notes: nullableText,
    due_at: nullableText, sent_at: nullableText, paid_at: nullableText,
    created_at: text, stripe_payment_url: nullableText,
    lineItems: z.array(line),
    payments: z.array(payment),
  }).passthrough()),
}).passthrough();
