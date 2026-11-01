import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

export function mileageValue(value: unknown): number | null {
  if (value === null || value === undefined || String(value).trim() === "") return null;
  const number = Number(String(value).replace(/,/g, ""));
  return Number.isFinite(number) ? number : null;
}
export function lowerMileage(value: string, ...previous: unknown[]) {
  const next = mileageValue(value);
  return next !== null && previous.some(old => { const number = mileageValue(old); return number !== null && next < number; });
}
export function MileageOverrideFields({ id, enabled, reason, onEnabledChange, onReasonChange }: {
  id: string; enabled: boolean; reason: string;
  onEnabledChange: (value: boolean) => void; onReasonChange: (value: string) => void;
}) {
  return <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 space-y-3 text-sm text-amber-950">
    <p>This reading is below recorded mileage. A correction applies to this job only; the vehicle’s highest recorded mileage will not be lowered.</p>
    <label htmlFor={`${id}-override`} className="flex items-start gap-2 font-medium">
      <input id={`${id}-override`} type="checkbox" checked={enabled} onChange={event => onEnabledChange(event.target.checked)} className="mt-1" />
      Override the lower job reading
    </label>
    {enabled && <div className="space-y-1.5">
      <Label htmlFor={`${id}-override-reason`}>Reason for mileage correction *</Label>
      <Textarea id={`${id}-override-reason`} value={reason} maxLength={2000} onChange={event => onReasonChange(event.target.value)} placeholder="Explain why the lower reading is correct…" />
    </div>}
  </div>;
}
