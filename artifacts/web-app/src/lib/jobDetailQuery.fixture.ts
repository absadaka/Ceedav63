import type { DetailData } from "./jobDetailTypes";

const at = "2026-12-06T10:00:00.000Z";

/** A complete wire response, including PostgreSQL decimal strings. */
export function fullJobDetail(): DetailData {
  const line = {
    id: "line-1", catalog_item_id: null, sort_order: 0,
    description: "Service", type: "service", qty: "1.00", unit_price: "100.00",
    discount: "0.00", line_total: "100.00", part_number: null, notes: null,
  };
  const part = {
    id: "part-1", job_id: "job-test", tenant_id: "tenant-1", catalog_item_id: null,
    sort_order: 0, part_number: null, added_by: null,
    description: "Service", qty: "1.00", unit_price: "100.00", line_total: "100.00", created_at: at,
  };
  const note = {
    id: "note-1", note: "Work completed", type: "report", media: [],
    created_by: null, created_by_name: null, created_at: at,
  };
  return {
    job: {
      id: "job-test", ref: "JOB-001", seq: 1, type: "service_job", status: "new", priority: "normal",
      bay: null, started_at: null, completed_at: null, qc_at: null,
      mileage_in: "12,000", mileage_out: null, scheduled_date: null,
      customer_concern: null, technician_note: null, qc_note: null, internal_note: null, cancellation_note: null,
      created_at: at, updated_at: at,
      client_id: null, client_name: null, client_phone: null, client_email: null,
      vehicle_id: null, plate_number: null, make: null, model: null, year: null,
      color: null, vin: null, fuel_type: null, vehicle_mileage: null,
      advisor_id: null, advisor_name: null, advisor_phone: null, technician_id: null, technician_name: null,
      qc_by: null, qc_by_name: null, quotation_id: "quote-1", booking_id: null, source_inspection_id: null,
    },
    statusHistory: [{
      id: "history-1", from_status: null, to_status: "new", note: null, created_at: at, changed_by_name: null,
    }],
    assignments: [{
      id: "assignment-1", technician_id: "tech-1", technician_name: null, technician_email: null,
      is_lead: "true", notes: null, assigned_at: at, released_at: null,
    }],
    timeLogs: [{
      id: "log-1", job_id: "job-test", tenant_id: "tenant-1", technician_id: null,
      started_at: at, ended_at: null, minutes: null, notes: null, created_at: at,
    }],
    totalMinutes: 0, parts: [part], inspectionParts: [part],
    photos: [{
      id: "photo-1", job_id: "job-test", tenant_id: "tenant-1", uploaded_by: null,
      url: "/objects/photo", caption: null, photo_type: "general", created_at: at,
    }],
    quotation: {
      id: "quote-1", tenant_id: "tenant-1", seq: 1, ref: "QUO-001",
      booking_id: null, client_id: null, vehicle_id: null, advisor_id: null,
      status: "draft", estimated_hours: null,
      subtotal: "100.00", discount: "0.00", tax_rate: "5.00", tax_amount: "5.00", total: "105.00",
      notes: null, internal_note: null, expires_at: null, sent_at: null, approved_at: null, rejected_at: null,
      converted_job_id: null, advance_type: "none", advance_value: null, advance_amount: null,
      advance_stripe_url: null, advance_stripe_session_id: null, advance_paid: "false", advance_paid_at: null,
      created_at: at, updated_at: at, created_by: null, updated_by: null,
    },
    quotationOutOfSync: false, quotationChanges: ["Added service"],
    quoteLineItems: [{ ...line, quotation_id: "quote-1" }],
    quoteAdvancePayments: [{
      id: "advance-1", quotation_id: "quote-1", tenant_id: "tenant-1", amount: "10.00",
      method: "cash", reference: null, note: null, paid_at: at, recorded_by: null, created_at: at,
    }],
    quoteTotalPaid: 10, quoteBalance: 95,
    inspectionTechNote: null, inspectionRef: null, inspectionWorkflow: null,
    workDispatch: { sent_at: at, sent_by: null },
    checkIn: {
      version: 1, recordedAt: at, checkedInAt: at, mileage: 12000, levelKind: "fuel", levelPercent: 50,
      concern: "Service", services: ["Service"], notes: "", termsText: "Authorization",
      damage: [{ x: 10, y: 20, type: "Scratch", note: "", photo: null }],
      photos: ["/objects/photo"], signature: { mode: "typed", name: "Customer" },
    },
    handover: {
      version: 1, conditionConfirmed: true, keysReturned: true,
      rating: 5, feedback: "", recordedAt: at, recordedBy: "staff-1", recordedByName: null,
    },
    deliveryFeedback: { rating: 5, feedback: "", submittedAt: at, handoverAt: at },
    comebackLinks: [{ direction: "child", jobId: "comeback-1", ref: "JOB-002", reason: "Follow-up" }],
    workSummary: null, inspectionSummary: null, techNotes: [note], reportNotes: [note],
    invoices: [{
      id: "invoice-1", ref: "INV-001", status: "draft",
      subtotal: "100.00", discount: "0.00", tax_rate: "5.00", tax_amount: "5.00", total: "105.00",
      paid_amount: "10.00", advance_from_quotation: "10.00", notes: null,
      due_at: null, sent_at: null, paid_at: null, created_at: at, stripe_payment_url: null,
      lineItems: [{ ...line, invoice_id: "invoice-1" }],
      payments: [{
        id: "payment-1", tenant_id: "tenant-1", invoice_id: "invoice-1",
        method: "cash", amount: "10.00", reference: null, notes: null,
        paid_at: at, created_by: null, created_at: at,
      }],
    }],
  };
}
