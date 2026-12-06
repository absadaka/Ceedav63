export function quotationDetailFixture() {
  return {
    quotation: {
      id: "quote-1", ref: "QUO-RETRY", status: "draft",
      created_at: "2026-12-06T10:00:00.000Z",
      subtotal: "100.00", tax_rate: "5.00", tax_amount: "5.00", total: "105.00",
      notes: "Original quotation notes",
    },
    lineItems: [{
      id: "line-1", description: "Oil service", type: "labour",
      qty: "1.00", unit_price: "100.00", line_total: "100.00",
    }],
    advancePayments: [{ id: "payment-1", amount: "20.00" }],
    approvalChanges: [],
    totalPaid: 20, balance: 85,
  };
}
