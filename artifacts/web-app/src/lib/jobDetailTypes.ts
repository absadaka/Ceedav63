/** JSON response from GET /api/jobs/:id. Timestamps are serialized strings,
 * while PostgreSQL numeric columns (amounts and quantities) remain strings. */
export interface JobDetail {
  id: string; ref: string; seq: number; type: string | null; status: string; priority: string;
  bay: string | null; started_at: string | null; completed_at: string | null; qc_at: string | null;
  mileage_in: string | null; mileage_out: string | null; scheduled_date: string | null;
  customer_concern: string | null; technician_note: string | null;
  qc_note: string | null; internal_note: string | null; cancellation_note: string | null;
  created_at: string; updated_at: string;
  client_id: string | null; client_name: string | null; client_phone: string | null; client_email: string | null;
  vehicle_id: string | null; plate_number: string | null; make: string | null; model: string | null;
  year: string | null; color: string | null; vin: string | null; fuel_type: string | null;
  vehicle_mileage: string | null;
  advisor_id: string | null; advisor_name: string | null; advisor_phone: string | null;
  technician_id: string | null; technician_name: string | null;
  qc_by: string | null; qc_by_name: string | null;
  quotation_id: string | null; booking_id: string | null; source_inspection_id: string | null;
}

export interface StatusHistoryEntry {
  id: string; from_status: string | null; to_status: string;
  note: string | null; created_at: string; changed_by_name: string | null;
}
export interface Assignment {
  id: string; technician_id: string; technician_name: string | null;
  technician_email: string | null; is_lead: string;
  notes: string | null; assigned_at: string; released_at: string | null;
}
export interface TimeLog {
  id: string; job_id: string; tenant_id: string; technician_id: string | null; started_at: string;
  ended_at: string | null; minutes: number | null; notes: string | null; created_at: string;
}
export interface Part {
  id: string; job_id: string; tenant_id: string; catalog_item_id: string | null;
  sort_order: number; part_number: string | null; added_by: string | null;
  description: string; qty: string; unit_price: string; line_total: string; created_at: string;
}
export interface Photo {
  id: string; job_id: string; tenant_id: string; uploaded_by: string | null;
  url: string; caption: string | null; photo_type: string; created_at: string;
}
export interface NoteMedia {
  url: string;
  kind: "image" | "video";
}
export interface TechNote {
  id: string; note: string; type: string; media: NoteMedia[];
  created_by: string | null; created_by_name: string | null; created_at: string;
}

export interface JobQuotation {
  id: string; tenant_id: string; seq: number; ref: string;
  booking_id: string | null; client_id: string | null; vehicle_id: string | null; advisor_id: string | null;
  status: "draft" | "sent" | "viewed" | "approved" | "rejected" | "expired";
  estimated_hours: string | null;
  subtotal: string; discount: string; tax_rate: string; tax_amount: string; total: string;
  notes: string | null; internal_note: string | null;
  expires_at: string | null; sent_at: string | null; approved_at: string | null; rejected_at: string | null;
  converted_job_id: string | null;
  advance_type: string; advance_value: string | null; advance_amount: string | null;
  advance_stripe_url: string | null; advance_stripe_session_id: string | null;
  advance_paid: string; advance_paid_at: string | null;
  created_at: string; updated_at: string; created_by: string | null; updated_by: string | null;
}
interface DocumentLine {
  id: string; catalog_item_id: string | null; sort_order: number;
  description: string; type: string; qty: string; unit_price: string; discount: string; line_total: string;
  part_number: string | null; notes: string | null;
}
export interface QuoteLineItem extends DocumentLine {
  quotation_id: string;
}
export interface InvoiceLineItem extends DocumentLine {
  invoice_id: string;
}
export interface QuoteAdvancePayment {
  id: string; quotation_id: string; tenant_id: string; amount: string; method: string;
  reference: string | null; note: string | null; paid_at: string; recorded_by: string | null; created_at: string;
}
export interface InvoicePayment {
  id: string; tenant_id: string; invoice_id: string;
  method: "cash" | "card" | "bank_transfer" | "online_link" | "insurance";
  amount: string; reference: string | null; notes: string | null; paid_at: string;
  created_by: string | null; created_at: string;
}
export interface JobInvoice {
  id: string; ref: string;
  status: "draft" | "sent" | "partial" | "paid" | "overdue" | "void";
  subtotal: string; discount: string; tax_rate: string; tax_amount: string; total: string;
  paid_amount: string; advance_from_quotation: string; notes: string | null;
  due_at: string | null; sent_at: string | null; paid_at: string | null; created_at: string;
  stripe_payment_url: string | null;
  lineItems: InvoiceLineItem[];
  payments: InvoicePayment[];
}

export interface DetailData {
  job: JobDetail;
  statusHistory: StatusHistoryEntry[];
  assignments: Assignment[];
  timeLogs: TimeLog[];
  inspectionWorkflow: "submitted" | "manual" | "in_progress" | "awaiting_acceptance" | null;
  totalMinutes: number;
  parts: Part[];
  photos: Photo[];
  quotation: JobQuotation | null;
  quotationOutOfSync: boolean;
  quotationChanges: string[];
  workDispatch: { sent_at: string; sent_by: string | null } | null;
  quoteLineItems: QuoteLineItem[];
  quoteAdvancePayments: QuoteAdvancePayment[];
  quoteTotalPaid: number;
  quoteBalance: number;
  inspectionParts: Part[];
  inspectionTechNote: string | null;
  inspectionRef: string | null;
  // The check-in parser accepts legacy JSON records without a complete schema.
  checkIn: unknown;
  handover: {
    version: 1; conditionConfirmed?: true; keysReturned: true;
    rating: number; feedback: string; recordedAt: string; recordedBy: string; recordedByName: string | null;
  } | null;
  deliveryFeedback: { rating: number; feedback: string; submittedAt: string; handoverAt: string } | null;
  comebackLinks: Array<{ direction: "parent" | "child"; jobId: string; ref: string; reason: string }>;
  workSummary: string | null;
  inspectionSummary: string | null;
  techNotes: TechNote[];
  reportNotes: TechNote[];
  invoices: JobInvoice[];
}
