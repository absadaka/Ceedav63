// Compile with tsc --noEmit --strict. These assertions must not execute.
import type { DetailData, JobDetail, JobQuotation } from "../src/lib/jobDetailTypes";

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends
  (<T>() => T extends B ? 1 : 2) ? true : false;
type Assert<T extends true> = T;
type IsAny<T> = 0 extends (1 & T) ? true : false;

type ResponseIsTyped = Assert<Equal<IsAny<DetailData>, false>>;
type QuotationIsTyped = Assert<Equal<IsAny<NonNullable<DetailData["quotation"]>>, false>>;
type InvoiceIsTyped = Assert<Equal<IsAny<DetailData["invoices"][number]>, false>>;
type InvoiceLinesAreTyped = Assert<Equal<IsAny<DetailData["invoices"][number]["lineItems"][number]>, false>>;
type PaymentsAreTyped = Assert<Equal<IsAny<DetailData["invoices"][number]["payments"][number]>, false>>;
type NullableQuotation = Assert<Equal<DetailData["quotation"], JobQuotation | null>>;
type ApprovalDate = Assert<Equal<JobQuotation["approved_at"], string | null>>;
type SourceInspection = Assert<Equal<JobDetail["source_inspection_id"], string | null>>;
type VehicleMileage = Assert<Equal<JobDetail["vehicle_mileage"], string | null>>;
type DecimalAmount = Assert<Equal<DetailData["invoices"][number]["total"], string>>;
type PaidAmount = Assert<Equal<DetailData["quoteTotalPaid"], number>>;
type InspectionState = Assert<Equal<DetailData["inspectionWorkflow"],
  "submitted" | "manual" | "in_progress" | "awaiting_acceptance" | null>>;
type ReportAttachments = Assert<Equal<DetailData["reportNotes"][number]["media"][number]["kind"], "image" | "video">>;

// Misspellings and wrong wire-format assumptions must fail compilation.
// @ts-expect-error The API uses approved_at, not approvedAt.
type WrongApprovalField = JobQuotation["approvedAt"];
// @ts-expect-error The API uses source_inspection_id, not sourceInspectionId.
type WrongInspectionField = JobDetail["sourceInspectionId"];
// @ts-expect-error Invoice totals arrive as decimal strings, not numbers.
type WrongAmount = Assert<Equal<DetailData["invoices"][number]["total"], number>>;
// @ts-expect-error Quotation approval timestamps can be null.
type NonNullableApproval = Assert<Equal<JobQuotation["approved_at"], string>>;
