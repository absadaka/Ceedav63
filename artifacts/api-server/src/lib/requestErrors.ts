/** Body-parser errors happen before route validation; do not turn them into 500s. */
export function isPayloadTooLarge(error: unknown): boolean {
  return typeof error === "object" && error !== null &&
    "type" in error && error.type === "entity.too.large";
}
