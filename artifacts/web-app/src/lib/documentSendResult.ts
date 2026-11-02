import type { DocumentChannelResult } from "@workspace/api-client-react";

export function formatDocumentSendResult(results: DocumentChannelResult[]) {
  return results.map(result => {
    const label = result.channel === "whatsapp" ? "WhatsApp" : "Email";
    return result.success ? `Sent by ${label} ✓` : `${label} failed: ${result.error || "Unknown error"}`;
  }).join(" · ");
}
