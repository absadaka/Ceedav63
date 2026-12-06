// Staging PUT URLs expire after 15 minutes. Leave a full day for interrupted
// uploads/retries before removing their reservation and any uploaded bytes.
export const EVIDENCE_RESERVATION_WINDOW = "24 hours";
