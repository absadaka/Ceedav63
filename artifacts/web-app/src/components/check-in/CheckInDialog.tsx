import { useEffect, useRef, useState, type ReactNode, type PointerEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CarFront, Check, Gauge, LockKeyhole, PenLine, ShieldCheck, Wrench, BatteryCharging } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { getTenantSlug } from "@/lib/tenant";
import { toast } from "sonner";
import { lowerMileage, MileageOverrideFields } from "@/components/MileageOverrideFields";
import type { JobCheckInInput, CheckInAttachment } from "@workspace/api-client-react";
import { VehicleDiagram, type DamageMark } from "./VehicleDiagram";
import { CheckInAssignmentForm } from "./CheckInAssignmentForm";
import { checkInPrefill } from "@/lib/checkInPrefill";
import { useWorkshopCategories } from "@/hooks/useWorkshopCategories";
import { commonCheckInServices } from "@workspace/api-zod/starter-catalog";
import "./check-in.css";

const API = import.meta.env.BASE_URL.replace(/\/$/, "");
export const checkInUrl = (id: string) => `${API}/api/jobs/${id}/check-in?tenant=${encodeURIComponent(getTenantSlug())}`;
async function json(url: string, init?: RequestInit) {
  const response = await fetch(url, { cache: "no-store", ...init });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || `Request failed (${response.status}). Please retry.`);
  return result;
}
export function Section({ title, number, icon, children }: { title: string; number?: string; icon?: ReactNode; children: ReactNode }) {
  return <section className="checkin-card p-4">
    <h3 className="checkin-section-title mb-3">{number && <span className="checkin-step">{number}</span>}{icon}{title}</h3>
    {children}
  </section>;
}
function BookingValue({ label, value }: { label: string; value?: string | null }) {
  return <div className="min-w-0 rounded-lg border border-slate-200 bg-slate-50/60 px-3 py-2">
    <dt className="text-[9px] font-semibold uppercase tracking-wide text-slate-500">{label}</dt>
    <dd className="mt-1 break-words text-[11px] font-semibold text-slate-800">{value || <span className="text-slate-400">Not provided — update the booking</span>}</dd>
  </div>;
}
function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block min-w-0"><span className="checkin-label">{label}</span>{children}</label>;
}

export function CheckInDialog({ jobId, open, onOpenChange, onSuccess }: { jobId: string; open: boolean; onOpenChange: (v: boolean) => void; onSuccess?: () => void }) {
  const [busy, setBusy] = useState(false);
  const [assigning, setAssigning] = useState(false);
  useEffect(() => { if (!open) { setAssigning(false); setBusy(false); } }, [open, jobId]);
  const finish = (saved = false) => {
    // Closing without saving must never look like a silent success.
    if (!saved) toast.info("Check-in saved. Bay and technician are not assigned yet — use Edit on Vehicle & Job Details to assign them.");
    onSuccess?.(); onOpenChange(false);
  };
  // Mount a fresh form for each opening; booking data is always fetched, never editable here.
  return <Dialog open={open} onOpenChange={v => { if (!busy) { if (!v && assigning) finish(); else onOpenChange(v); } }}>
    <DialogContent className={`checkin-scope checkin-production ${assigning ? "checkin-assignment" : "sm:max-w-[1180px]"}`} onInteractOutside={e => e.preventDefault()}>
      {open && (assigning
        ? <CheckInAssignmentForm jobId={jobId} onDone={finish} onBusy={setBusy} />
        : <CheckInForm key={jobId} jobId={jobId} onClose={() => onOpenChange(false)} onSuccess={() => setAssigning(true)} onBusy={setBusy} />)}
    </DialogContent>
  </Dialog>;
}

function CheckInForm({ jobId, onClose, onSuccess, onBusy }: { jobId: string; onClose: () => void; onSuccess?: () => void; onBusy: (v: boolean) => void }) {
  const qc = useQueryClient();
  const categories = useWorkshopCategories();
  const services = commonCheckInServices(categories.data?.categories?.map(category => category.key) ?? []);
  const query = useQuery({
    queryKey: ["check-in-form", getTenantSlug(), jobId],
    queryFn: async () => {
      const [detail, options] = await Promise.all([
        json(`${API}/api/jobs/${jobId}?tenant=${encodeURIComponent(getTenantSlug())}`),
        json(checkInUrl(jobId)),
      ]);
      const booking = detail.job?.booking_id
        ? await json(`${API}/api/bookings/${detail.job.booking_id}?tenant=${encodeURIComponent(getTenantSlug())}`)
        : null;
      return { job: detail.job, booking: booking?.booking, ...options };
    },
    staleTime: 0, refetchOnWindowFocus: false,
  });
  const [mileage, setMileage] = useState("");
  const [mileageOverride, setMileageOverride] = useState(false);
  const [mileageOverrideReason, setMileageOverrideReason] = useState("");
  const [level, setLevel] = useState("");
  const [arrival, setArrival] = useState(() => {
    const now = new Date(); return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  });
  const [concern, setConcern] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [notes, setNotes] = useState("");
  const [marks, setMarks] = useState<DamageMark[]>([]);
  const [markPhotos, setMarkPhotos] = useState<Record<number, File>>({});
  const [photos, setPhotos] = useState<File[]>([]);
  const [valuables, setValuables] = useState(false);
  const [terms, setTerms] = useState(false);
  const [showTerms, setShowTerms] = useState(false);
  const [tab, setTab] = useState<"diagram" | "photos">("diagram");
  const [mode, setMode] = useState<"drawn" | "typed">("drawn");
  const [name, setName] = useState("");
  const [hasDrawing, setHasDrawing] = useState(false);
  const [pending, setPending] = useState(false);
  const [saveProgress, setSaveProgress] = useState("Saving check-in…");
  const [error, setError] = useState("");
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const uploads = useRef(new WeakMap<File, CheckInAttachment>());
  const signatureFile = useRef<File | null>(null);
  const initialized = useRef(false);
  const [prefilled, setPrefilled] = useState(false);
  useEffect(() => {
    // Wait for fresh data on every opening; never overwrite edits on refetch.
    if (initialized.current || query.isFetching || !query.isSuccess || !query.data?.job) return;
    const defaults = checkInPrefill(query.data.job, query.data.booking);
    setMileage(defaults.mileage);
    setConcern(defaults.concern);
    initialized.current = true;
    setPrefilled(true);
  }, [query.data, query.isFetching, query.isSuccess]);
  const job = query.data?.job;
  const electric = /^electric$|^ev$|battery.?electric/i.test(job?.fuel_type || "");
  const invalidLevel = level !== "" && (!Number.isInteger(Number(level)) || Number(level) < 0 || Number(level) > 100);
  const point = (e: PointerEvent<HTMLCanvasElement>) => {
    const c = e.currentTarget, r = c.getBoundingClientRect();
    return { x: (e.clientX - r.left) * c.width / r.width, y: (e.clientY - r.top) * c.height / r.height };
  };
  const clear = () => {
    canvas.current?.getContext("2d")?.clearRect(0, 0, 900, 190);
    setName(""); setHasDrawing(false); signatureFile.current = null;
  };
  const validFile = (file: File) => {
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 10 * 1024 * 1024) {
      setError("Use JPEG, PNG or WebP images up to 10 MB."); return false;
    }
    return true;
  };
  async function upload(file: File): Promise<CheckInAttachment> {
    const previous = uploads.current.get(file);
    if (previous) return previous;
    const ticket = await json(`${API}/api/jobs/${jobId}/check-in/uploads?tenant=${encodeURIComponent(getTenantSlug())}`, { method: "POST" });
    const result = await fetch(ticket.uploadURL, { method: "PUT", headers: { "Content-Type": file.type }, body: file });
    if (!result.ok) throw new Error("An image could not be uploaded. Please retry.");
    const attachment = { path: ticket.objectPath, ticket: ticket.ticket };
    uploads.current.set(file, attachment);
    return attachment;
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (pending) return;
    setError("");
    if (invalidLevel || !mileage.trim() || !Number.isInteger(Number(mileage)) || Number(mileage) < 0 || Number(mileage) > 99999999) return setError("Enter valid arrival mileage and a fuel/charge percentage from 0 to 100.");
    if (lowerMileage(mileage, job.mileage_in, job.vehicle_mileage) && (!mileageOverride || !mileageOverrideReason.trim())) return setError("Confirm the mileage override and enter a reason before recording a lower reading.");
    if (!concern.trim() || !valuables || !terms || (mode === "typed" ? name.trim().length < 2 : !hasDrawing)) return setError("Complete service requirements, both customer confirmations and the customer signature.");
    setPending(true);
    setSaveProgress("Preparing check-in…");
    onBusy(true);
    try {
      if (mode === "drawn") {
        if (!signatureFile.current) {
          const blob = await new Promise<Blob>((resolve, reject) => canvas.current?.toBlob(b => b ? resolve(b) : reject(new Error("Please draw the signature again.")), "image/png"));
          signatureFile.current = new File([blob], "customer-signature.png", { type: "image/png" });
        }
      }
      const files = [...new Set([
        ...photos, ...marks.flatMap(mark => markPhotos[mark.id] ? [markPhotos[mark.id]] : []),
        ...(mode === "drawn" && signatureFile.current ? [signatureFile.current] : []),
      ])];
      let completed = 0;
      if (files.length) setSaveProgress(`Uploading files (0/${files.length})…`);
      // All attachment categories share the same bounded upload queue.
      for (let offset = 0; offset < files.length; offset += 4) {
        const results = await Promise.allSettled(files.slice(offset, offset + 4).map(async file => {
          await upload(file);
          setSaveProgress(`Uploading files (${++completed}/${files.length})…`);
        }));
        const failed = results.find(result => result.status === "rejected");
        if (failed?.status === "rejected") throw failed.reason;
      }
      const attached = (file: File) => {
        const attachment = uploads.current.get(file);
        if (!attachment) throw new Error("An image is not uploaded yet. Please retry.");
        return attachment;
      };
      const signature: JobCheckInInput["signature"] = mode === "typed"
        ? { mode: "typed", name: name.trim() }
        : { mode: "drawn", image: attached(signatureFile.current!) };
      const payload: JobCheckInInput = {
        mileage: Number(mileage), levelPercent: level === "" ? null : Number(level),
        mileage_override: mileageOverride, mileage_override_reason: mileageOverrideReason.trim(),
        expected_mileage_in: job.mileage_in ?? null, expected_vehicle_mileage: job.vehicle_mileage ?? null,
        checkedInAt: new Date(arrival).toISOString(), concern: concern.trim(), services: selected, notes: notes.trim(),
        valuablesAccepted: true, termsAccepted: true, termsVersion: query.data.terms.version,
        signature, photos: photos.map(attached),
        damage: marks.map(mark => ({
          x: mark.x, y: mark.y, type: mark.type as JobCheckInInput["damage"][number]["type"], note: mark.note,
          ...(markPhotos[mark.id] ? { photo: attached(markPhotos[mark.id]) } : {}),
        })),
      };
      setSaveProgress("Saving check-in…");
      await json(checkInUrl(jobId), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      toast.success("Vehicle checked in. Assign the technician and bay in the next step.");
      onSuccess?.();
      // The record is committed. Refresh other screens without delaying assignment.
      void Promise.all([
        ...["jobs", "jobs-kanban", "inspections-kanban", "bookings", "dashboard"].map(key => [key]),
        ["job", jobId], ["job-check-in-record", jobId],
      ].map(queryKey => qc.invalidateQueries({ queryKey }))).catch(() => {
        toast.warning("Check-in is saved. Refresh the job if its details have not updated.");
      });
    } catch (err) { setError(err instanceof Error ? err.message : "Check-in could not be saved. Please retry."); }
    finally { setPending(false); onBusy(false); }
  }
  const header = <DialogHeader className="checkin-dialog-header">
    <DialogTitle className="ci-display text-2xl">Vehicle Check-In</DialogTitle>
    <DialogDescription>Capture service requirements and vehicle condition. Booking details are read-only.</DialogDescription>
  </DialogHeader>;
  if (query.isLoading) return <>{header}<p className="p-6">Loading booking details…</p></>;
  if (query.isError || !job) return <>{header}<div role="alert" className="p-6"><p>{query.error?.message || "Could not load this job."}</p><button className="checkin-outline mt-3" onClick={() => query.refetch()}>Retry</button></div></>;
  if (!prefilled) return <>{header}<p className="p-6">Loading booking details…</p></>;
  const initialStage = job.type === "express_job" ? job.status === "waiting" : job.status === "new";
  if (query.data.record || !initialStage) return <>{header}<div className="p-6"><p>{query.data.record ? "This vehicle already has a saved check-in. Close this dialog to view the recorded check-in." : "This job has moved beyond initial check-in. Close this dialog and refresh the job to see its latest stage."}</p><button className="checkin-outline mt-3" onClick={onClose}>Close</button></div></>;
  return <form onSubmit={submit} className="checkin-form">
    {header}
    <div className="checkin-dialog-body">
    <fieldset disabled={pending} className="m-0 min-w-0 border-0 p-0">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <span className="text-xs text-slate-500">{job.ref} · {job.type === "express_job" ? "Complete initial check-in" : "New › Check In"}</span>
        <Field label="Check-in Date & Time"><input aria-label="Check-in Date & Time" type="datetime-local" required className="checkin-input" value={arrival} onChange={e => setArrival(e.target.value)} /></Field>
      </div>
      <div className="ci-mobile-stack grid grid-cols-[minmax(0,.88fr)_minmax(0,1.12fr)] items-start gap-3">
        <div className="grid min-w-0 gap-3">
          <Section number="1" title="Customer Details">
            <p className="mb-2 flex items-center gap-1 text-[10px] text-slate-500"><LockKeyhole size={12} /> {job.booking_id ? "Fetched from booking" : "Fetched from linked customer"} · read only</p>
            <dl className="grid grid-cols-2 gap-2">
              <div className="col-span-2"><BookingValue label="Customer name" value={job.client_name} /></div>
              <BookingValue label="Phone number" value={job.client_phone} /><BookingValue label="Email" value={job.client_email} />
            </dl>
          </Section>
          <Section number="2" title="Vehicle Details" icon={<CarFront size={15} className="text-blue-600" />}>
            <p className="mb-2 flex items-center gap-1 text-[10px] text-slate-500"><LockKeyhole size={12} /> {job.booking_id ? "Vehicle details from booking" : "Linked vehicle details"} · read only</p>
            <dl className="grid grid-cols-2 gap-2">
              {[["Make", job.make], ["Model", job.model], ["Year", job.year], ["Color", job.color], ["License plate", job.plate_number], ["VIN", job.vin], ["Fuel type", job.fuel_type], ["Last recorded mileage", job.vehicle_mileage ? `${job.vehicle_mileage} km` : null]].map(([label, value]) => <BookingValue key={label} label={label!} value={value} />)}
            </dl>
            <div className="mt-3 border-t pt-3">
              <h4 className="mb-2 text-xs font-semibold">Arrival readings</h4>
              <div className="ci-mobile-stack grid grid-cols-2 gap-3">
                <Field label="Mileage at check-in (km) *"><input aria-label="Mileage at check-in (km)" className="checkin-input" type="number" required min="0" max="99999999" step="1" value={mileage} onChange={e => setMileage(e.target.value)} placeholder="Enter current mileage" /></Field>
                <div>
                  <Field label={electric ? "Battery charge (%)" : "Fuel level (%)"}><div className="flex items-center gap-2">{electric ? <BatteryCharging size={17} /> : <Gauge size={17} />}<input aria-label={electric ? "Battery charge (%)" : "Fuel level (%)"} className="checkin-input" type="number" min="0" max="100" step="1" value={level} onChange={e => setLevel(e.target.value)} aria-invalid={invalidLevel} placeholder="0–100" /></div></Field>
                  <div className="mt-2 flex flex-wrap gap-1">{[["Empty", 0], ["¼", 25], ["½", 50], ["¾", 75], ["Full", 100]].map(([label, value]) => <button type="button" key={label} className="checkin-chip !px-2 !py-1 !text-[9px]" aria-pressed={level === String(value)} onClick={() => setLevel(String(value))}>{electric ? `${value}%` : label}</button>)}</div>
                  <div role="progressbar" aria-label={electric ? "Battery charge" : "Fuel level"} aria-valuemin={0} aria-valuemax={100} aria-valuenow={level !== "" && !invalidLevel ? Number(level) : undefined} className="mt-2 h-1.5 overflow-hidden rounded bg-slate-200"><div className="h-full bg-blue-600 transition-all" style={{ width: `${invalidLevel ? 0 : Number(level)}%` }} /></div>
                  {invalidLevel && <p role="alert" className="mt-1 text-xs text-red-600">Enter a whole number from 0 to 100.</p>}
                </div>
              </div>
              {lowerMileage(mileage, job.mileage_in, job.vehicle_mileage) && (
                <MileageOverrideFields id="checkin-mileage" enabled={mileageOverride} reason={mileageOverrideReason}
                  onEnabledChange={setMileageOverride} onReasonChange={setMileageOverrideReason} />
              )}
            </div>
          </Section>
          <Section number="3" title="Service Requirements" icon={<Wrench size={15} className="text-blue-600" />}>
            <Field label="Describe the issue / service required *"><textarea aria-label="Service requirements" className="checkin-textarea" required maxLength={500} value={concern} onChange={e => setConcern(e.target.value)} /></Field>
            <p className="mt-1 text-right text-[9px] text-slate-400">{concern.length}/500</p>
            <p className="checkin-label mt-3">Common Services (optional)</p>
            {categories.isLoading && <p className="text-xs text-slate-500">Loading workshop suggestions…</p>}
            {categories.isError && <p className="text-xs text-slate-500">Could not load workshop suggestions. You can still describe the required service above. <button type="button" className="underline" onClick={() => categories.refetch()}>Retry</button></p>}
            <div className="flex flex-wrap gap-1.5" data-testid="checkin-common-services">{[...new Set([...services, ...selected, "Other"])].map(service => <button type="button" key={service} className="checkin-chip" aria-pressed={selected.includes(service)} data-active={selected.includes(service)} onClick={() => {
              if (!selected.includes(service) && selected.length >= 20) { toast.error("Choose up to 20 common services, or describe additional work above."); return; }
              setSelected(s => s.includes(service) ? s.filter(v => v !== service) : [...s, service]);
            }}>{selected.includes(service) && <Check size={12} />}{service}</button>)}</div>
            <div className="mt-3"><Field label="Additional Notes (optional)"><textarea className="checkin-textarea" maxLength={3000} value={notes} onChange={e => setNotes(e.target.value)} /></Field></div>
          </Section>
        </div>
        <div className="grid min-w-0 gap-3">
          <Section number="4" title="Vehicle Condition" icon={<CarFront size={15} className="text-blue-600" />}>
            <p className="mb-2 text-[10px] text-slate-500">Mark existing damage, scratches or notable condition.</p>
            <div className="mb-3 flex gap-3 border-b text-xs">{(["diagram", "photos"] as const).map(t => <button type="button" key={t} aria-pressed={tab === t} className={`px-2 py-2 ${tab === t ? "border-b-2 border-blue-600 text-blue-700" : "text-slate-500"}`} onClick={() => setTab(t)}>{t === "diagram" ? "Diagram" : "Photos (optional)"}</button>)}</div>
            {tab === "diagram" ? <VehicleDiagram marks={marks} onAdd={(x, y, type) => { if (marks.length < 50) setMarks(m => [...m, { id: Date.now(), x, y, type, note: "" }]); }} onRemove={id => { setMarks(m => m.filter(v => v.id !== id)); setMarkPhotos(p => { const n = { ...p }; delete n[id]; return n; }); }} onNote={(id, note) => setMarks(m => m.map(v => v.id === id ? { ...v, note: note.slice(0, 1000) } : v))} onPhoto={(id, file) => { if (validFile(file)) { setMarkPhotos(p => ({ ...p, [id]: file })); setMarks(m => m.map(v => v.id === id ? { ...v, photoName: file.name } : v)); } }} /> : <div className="space-y-2 rounded-lg border border-dashed p-4 text-xs">
              <input aria-label="Vehicle condition photos" type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={e => { const files = Array.from(e.target.files || []); if (files.every(validFile)) setPhotos(p => [...p, ...files].slice(0, 20)); e.target.value = ""; }} />
              <p className="text-slate-500">Up to 20 images, 10 MB each. Uploaded privately when check-in is completed.</p>
              {photos.map((file, i) => <div key={i} className="flex items-center justify-between gap-2"><span className="truncate">{file.name}</span><button type="button" className="text-red-600" aria-label={`Remove photo ${i + 1}`} onClick={() => setPhotos(p => p.filter((_, n) => n !== i))}>Remove</button></div>)}
            </div>}
          </Section>
          <Section title="Valuables Confirmation" icon={<ShieldCheck size={16} className="text-blue-600" />}>
            <label className="flex items-start gap-2 text-[11px]"><input aria-label="Valuables confirmation" type="checkbox" required checked={valuables} onChange={e => setValuables(e.target.checked)} /><span><b>I confirm there are no valuable items left inside the vehicle.</b><span className="mt-1 block text-[10px] text-slate-500">The customer has removed personal belongings and valuables.</span></span></label>
          </Section>
          <Section title="Terms and Conditions" icon={<ShieldCheck size={16} className="text-blue-600" />}>
            <label className="flex items-start gap-2 text-[11px]"><input aria-label="Accept terms and conditions" type="checkbox" required checked={terms} onChange={e => setTerms(e.target.checked)} /><b>I agree to the check-in terms and authorization.</b></label>
            <button type="button" className="mt-2 text-[10px] text-blue-700 underline" onClick={() => setShowTerms(v => !v)}>{showTerms ? "Hide Terms & Conditions" : "View Terms & Conditions"}</button>
            {showTerms && <p className="mt-2 text-xs leading-relaxed text-slate-600">{query.data.terms.text}</p>}
          </Section>
          <Section title="Customer Signature" icon={<PenLine size={16} className="text-blue-600" />}>
            <div className="mb-3 flex border-b">{(["drawn", "typed"] as const).map(m => <button type="button" key={m} className={`w-1/2 py-2 text-xs ${mode === m ? "border-b-2 border-blue-600 text-blue-700" : ""}`} onClick={() => { clear(); setMode(m); }}>{m === "drawn" ? "Draw Signature" : "Type Name"}</button>)}</div>
            {mode === "typed" ? <input aria-label="Typed customer signature" className="checkin-input" placeholder="Enter customer name as signature" maxLength={150} value={name} onChange={e => setName(e.target.value)} /> : <canvas ref={canvas} width={900} height={190} aria-label="Draw customer signature" className="h-24 w-full touch-none rounded-lg border bg-white" onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); drawing.current = true; const ctx = e.currentTarget.getContext("2d"), p = point(e); if (ctx) { ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineWidth = 2.5; ctx.lineCap = "round"; ctx.strokeStyle = "#192133"; } }} onPointerMove={e => { if (!drawing.current) return; const ctx = e.currentTarget.getContext("2d"), p = point(e); ctx?.lineTo(p.x, p.y); ctx?.stroke(); setHasDrawing(true); signatureFile.current = null; }} onPointerUp={() => { drawing.current = false; }} onPointerCancel={() => { drawing.current = false; }} />}
            <button type="button" className="checkin-outline mt-2 !px-2 !py-1 !text-[10px]" onClick={clear}>Clear signature</button>
            <p className="mt-2 text-[9px] text-slate-400">The customer must sign or enter their name. No signature is prefilled.</p>
          </Section>
        </div>
      </div>
    </fieldset>
    </div>
    <div className="checkin-dialog-footer">
      {error && <p role="alert" className="mb-2 w-full text-sm text-red-600">{error}</p>}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-sm text-[10px] text-slate-500">{job.type === "express_job" ? "Next: record services, parts and notes, then Complete Job." : "Next: Checked-in — assign the technician and bay after this step."}</p>
        <div className="flex gap-2"><button type="button" className="checkin-outline" disabled={pending} onClick={onClose}>Cancel</button><button type="submit" className="checkin-primary" disabled={pending}><Check size={14} /><span role={pending ? "status" : undefined}>{pending ? saveProgress : "Complete Check-In"}</span></button></div>
      </div>
    </div>
  </form>;
}
