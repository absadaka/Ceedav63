export interface JobNoteAttachment {
  url: string;
  kind: "image" | "video";
}

/**
 * Older notes can contain {} instead of [] in their JSONB media column.
 * Normalize the response without rewriting customer records.
 */
export function normalizeJobNoteMedia(media: unknown): JobNoteAttachment[] {
  if (!Array.isArray(media)) return [];
  return media.filter((item): item is JobNoteAttachment =>
    !!item && typeof item === "object" &&
    typeof item.url === "string" && item.url.trim().length > 0 &&
    (item.kind === "image" || item.kind === "video"),
  ).map(({ url, kind }) => ({ url, kind }));
}
