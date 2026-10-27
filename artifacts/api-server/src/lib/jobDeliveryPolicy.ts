export class JobDeliveryBlocked extends Error {
  constructor(public code: string, message: string) { super(message); }
}

export function requirePaidDeliveryInvoice(invoice: { status: string } | undefined, needsSync = false) {
  if (!invoice) throw new JobDeliveryBlocked("invoice_required", "Create and fully pay an invoice before delivering this vehicle.");
  if (needsSync) throw new JobDeliveryBlocked("invoice_needs_sync", "The invoice has changed. Sync it with the latest details before continuing.");
  if (invoice.status !== "paid") throw new JobDeliveryBlocked("invoice_unpaid", "The invoice must be paid before delivering the vehicle.");
}
