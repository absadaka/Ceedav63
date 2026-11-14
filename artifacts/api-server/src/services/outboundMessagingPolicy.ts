/** Explicit preview opt-in; never changes production or payment safety gates. */
export function outboundMessagingEnabled(): boolean {
  return process.env.REPLIT_DEPLOYMENT === "1" ||
    process.env.DEVELOPMENT_OUTBOUND_MESSAGING === "1";
}

/** Preview opt-in must never enable background customer notification queues. */
export function automatedMessagingEnabled(): boolean {
  return process.env.REPLIT_DEPLOYMENT === "1" && process.env.NODE_ENV === "production";
}
