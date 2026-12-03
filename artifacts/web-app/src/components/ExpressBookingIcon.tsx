import { Zap } from "lucide-react";

/** Legacy Express booking types are displayed as Express throughout Bookings. */
export function ExpressBookingIcon({ type, compact = false }: { type?: string | null; compact?: boolean }) {
  if (!["express_job", "quick_repair", "inspection"].includes(type ?? "")) return null;
  return (
    <span role="img" aria-label="Express booking" title="Express booking" className="inline-flex shrink-0 align-middle">
      <Zap aria-hidden="true" className={compact ? "h-3 w-3" : "h-4 w-4"} stroke="#a63c00" fill="#FF5C00" />
    </span>
  );
}
