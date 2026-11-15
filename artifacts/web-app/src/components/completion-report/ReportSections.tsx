import { useState, type ReactNode } from "react";
import { Wrench, Layers, ClipboardList, AlertTriangle, Plus, Trash2, Check, Minus, X, Info } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/utils";
import {
  uid, INSPECTION_PRESETS, FINDING_PRESETS,
  type ReportBody, type TaskStatus, type PartStatus, type InspectionStatus, type Severity, type Timing, type Envelope,
} from "@/lib/completionReport";

export type Patch = (fn: (b: ReportBody) => ReportBody) => void;

export function ReportVisibility({ body, patch, ro, section }: { body: ReportBody; patch: Patch; ro: boolean; section: keyof NonNullable<ReportBody["visibility"]> }) {
  return <label className="flex items-center gap-2 text-xs font-medium text-slate-600"
    title={ro ? "Visibility is locked with this report version. Create an amendment to change an approved report." : "Uncheck to hide this section from the customer PDF and summary. Details remain saved internally."}>
    <Checkbox checked={body.visibility?.[section] !== false} disabled={ro} data-testid={`report-show-${section}`}
      onCheckedChange={checked => patch(b => ({ ...b, visibility: { ...b.visibility, [section]: checked === true } }))} />
    Show in customer report
  </label>;
}

export function SectionCard({ icon, title, hint, action, children, testId, collapsed = false }: { icon: ReactNode; title: string; hint?: string; action?: ReactNode; children: ReactNode; testId: string; collapsed?: boolean }) {
  return (
    <section data-testid={testId} className="rounded-2xl border border-slate-200/80 bg-white/90 shadow-[0_1px_2px_rgba(15,23,42,0.04)] p-4 sm:p-5 sm:pl-4">
      <div className="flex gap-3 sm:gap-4">
        <div className="hidden sm:flex w-9 shrink-0 justify-center pt-0.5 text-primary">{icon}</div>
        <div className="flex-1 min-w-0 space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="flex items-center gap-2"><span className="sm:hidden text-primary">{icon}</span>
              <div><h3 className="text-[15px] font-bold text-slate-900">{title}</h3>{hint && !collapsed && <p className="text-xs text-slate-500 mt-0.5">{hint}</p>}</div></div>
            {action}
          </div>
          <div hidden={collapsed} data-testid={`${testId}-content`} className={collapsed ? "hidden" : "space-y-3"}>{children}</div>
        </div>
      </div>
    </section>
  );
}

export const TONE = {
  good: "bg-emerald-50 text-emerald-700 border-emerald-200",
  warn: "bg-amber-50 text-amber-800 border-amber-200",
  bad: "bg-red-50 text-red-700 border-red-200",
  mute: "bg-slate-100 text-slate-600 border-slate-200",
};

function Seg<T extends string>({ value, options, onChange, disabled, testId }: { value: T; options: { v: T; label: string; tone: string }[]; onChange: (v: T) => void; disabled?: boolean; testId: string }) {
  return (
    <div role="radiogroup" className="flex flex-wrap gap-1">
      {options.map(o => (
        <button key={o.v} type="button" role="radio" aria-checked={value === o.v} disabled={disabled} data-testid={`${testId}-${o.v}`}
          onClick={() => onChange(o.v)}
          className={cn("rounded-full border px-2.5 py-1 text-xs font-semibold transition-colors disabled:opacity-60",
            value === o.v ? o.tone : "bg-white text-slate-500 border-slate-200 hover:border-slate-300")}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

const TASK_OPTS: { v: TaskStatus; label: string; tone: string }[] = [
  { v: "completed", label: "Completed", tone: TONE.good }, { v: "partial", label: "Partially completed", tone: TONE.warn }, { v: "not_completed", label: "Not completed", tone: TONE.bad }];

export function TasksSection({ body, patch, ro }: { body: ReportBody; patch: Patch; ro: boolean }) {
  const [draft, setDraft] = useState("");
  const add = () => { if (!draft.trim()) return; patch(b => ({ ...b, tasks: [...b.tasks, { id: uid(), source_id: null, description: draft.trim(), status: "completed", reason: "" }] })); setDraft(""); };
  return (
    <SectionCard testId="section-tasks" icon={<Wrench className="w-5 h-5" />} title="Work Performed" hint="Pre-filled from the approved quotation. Mark what was actually done.">
      {body.tasks.length === 0 && <p className="text-sm text-slate-500 rounded-lg bg-slate-50 p-3">No tasks yet. Add the work you performed below.</p>}
      <ul className="space-y-2">
        {body.tasks.map((t, i) => (
          <li key={t.id} className="rounded-lg bg-slate-50 border border-slate-100 p-2.5 space-y-2" data-testid={`row-task-${i}`}>
            <div className="flex items-start gap-2.5">
              <span className={cn("mt-0.5 grid place-items-center w-5 h-5 rounded shrink-0", t.status === "completed" ? "bg-primary text-white" : t.status === "partial" ? "bg-amber-400 text-white" : "border-2 border-slate-300 bg-white")}>
                {t.status === "completed" ? <Check className="w-3.5 h-3.5" /> : t.status === "partial" ? <Minus className="w-3.5 h-3.5" /> : null}
              </span>
              {ro || t.source_id ? <p className="flex-1 text-sm font-medium text-slate-800 break-words">{t.description}</p> :
                <Input className="h-8 flex-1 bg-white" maxLength={500} value={t.description} aria-label="Task description" data-testid={`input-task-${i}`}
                  onChange={e => patch(b => ({ ...b, tasks: b.tasks.map(x => x.id === t.id ? { ...x, description: e.target.value } : x) }))} />}
              {!ro && <button type="button" aria-label="Remove task" data-testid={`button-remove-task-${i}`} className="text-slate-400 hover:text-red-600" onClick={() => patch(b => ({ ...b, tasks: b.tasks.filter(x => x.id !== t.id), photos: b.photos.map(p => p.related_id === t.id ? { ...p, related_id: null } : p) }))}><Trash2 className="w-4 h-4" /></button>}
            </div>
            <div className="pl-7 space-y-2">
              <Seg testId={`seg-task-${i}`} value={t.status} options={TASK_OPTS} disabled={ro} onChange={v => patch(b => ({ ...b, tasks: b.tasks.map(x => x.id === t.id ? { ...x, status: v } : x) }))} />
              {t.status !== "completed" && <Textarea rows={2} maxLength={2000} disabled={ro} placeholder="Reason (required) — why was this not fully completed?" value={t.reason} data-testid={`input-task-reason-${i}`}
                className={cn("bg-white text-sm", !t.reason.trim() && "border-amber-300")}
                onChange={e => patch(b => ({ ...b, tasks: b.tasks.map(x => x.id === t.id ? { ...x, reason: e.target.value } : x) }))} />}
            </div>
          </li>
        ))}
      </ul>
      {!ro && body.tasks.length < 100 && <form className="flex gap-2" onSubmit={e => { e.preventDefault(); add(); }}>
        <Input placeholder="Add additional task performed…" maxLength={500} value={draft} onChange={e => setDraft(e.target.value)} data-testid="input-new-task" />
        <Button type="submit" variant="outline" disabled={!draft.trim()} data-testid="button-add-task"><Plus className="w-4 h-4 mr-1" />Add</Button>
      </form>}
    </SectionCard>
  );
}

const PART_OPTS: { v: PartStatus; label: string; tone: string }[] = [
  { v: "installed", label: "Installed", tone: TONE.good }, { v: "not_installed", label: "Not installed", tone: TONE.mute }, { v: "returned", label: "Returned", tone: TONE.warn }];

export function PartsSection({ body, patch, ro, catalog }: { body: ReportBody; patch: Patch; ro: boolean; catalog: Envelope["catalog"] }) {
  const [pick, setPick] = useState(""), [name, setName] = useState(""), [qty, setQty] = useState("1"), [unit, setUnit] = useState("");
  const add = () => {
    const q = Number(qty); if (!name.trim() || !Number.isFinite(q) || q < 0) return;
    patch(b => ({ ...b, parts: [...b.parts, { id: uid(), source_id: null, catalog_id: pick || null, name: name.trim(), quantity: q, unit: unit.trim(), status: "installed" }] }));
    setPick(""); setName(""); setQty("1"); setUnit("");
  };
  return (
    <SectionCard testId="section-parts" icon={<Layers className="w-5 h-5" />} title="Parts and Materials Used" hint="Confirm actual quantities and installation status.">
      <p className="flex gap-2 text-xs text-slate-600 rounded-lg bg-sky-50 border border-sky-100 p-2.5"><Info className="w-4 h-4 shrink-0 text-sky-600" />Recording parts here documents what was used. It does not change billing or inventory — a manager reconciles those separately.</p>
      {body.parts.length === 0 ? <p className="text-sm text-slate-500 rounded-lg bg-slate-50 p-3">No parts recorded on this job.</p> :
        <div className="rounded-lg border border-slate-200 overflow-hidden">
          <div className="hidden md:grid grid-cols-[1fr_150px_280px_32px] gap-3 bg-slate-100 px-3 py-2 text-xs font-bold text-slate-700"><span>Item</span><span>Actual quantity</span><span>Status</span><span /></div>
          {body.parts.map((p, i) => (
            <div key={p.id} data-testid={`row-part-${i}`} className="grid md:grid-cols-[1fr_150px_280px_32px] gap-2 md:gap-3 items-center px-3 py-2.5 border-t first:border-t-0 border-slate-100">
              {ro || p.source_id ? <span className="text-sm font-medium text-slate-800 break-words">{p.name}</span> :
                <Input className="h-8" maxLength={500} value={p.name} aria-label="Part name" onChange={e => patch(b => ({ ...b, parts: b.parts.map(x => x.id === p.id ? { ...x, name: e.target.value } : x) }))} />}
              <div className="flex gap-1.5">
                <Input className="h-8 w-20" type="number" min={0} max={99999} step="0.01" disabled={ro} value={String(p.quantity)} aria-label="Actual quantity" data-testid={`input-part-qty-${i}`}
                  onChange={e => { const q = Number(e.target.value); patch(b => ({ ...b, parts: b.parts.map(x => x.id === p.id ? { ...x, quantity: Number.isFinite(q) ? Math.min(99999, Math.max(0, q)) : 0 } : x) })); }} />
                <Input className="h-8 w-16" placeholder="unit" maxLength={30} disabled={ro} value={p.unit} aria-label="Unit"
                  onChange={e => patch(b => ({ ...b, parts: b.parts.map(x => x.id === p.id ? { ...x, unit: e.target.value } : x) }))} />
              </div>
              <Seg testId={`seg-part-${i}`} value={p.status} options={PART_OPTS} disabled={ro} onChange={v => patch(b => ({ ...b, parts: b.parts.map(x => x.id === p.id ? { ...x, status: v } : x) }))} />
              {!ro ? <button type="button" aria-label="Remove part" data-testid={`button-remove-part-${i}`} className="text-slate-400 hover:text-red-600 justify-self-end" onClick={() => patch(b => ({ ...b, parts: b.parts.filter(x => x.id !== p.id) }))}><Trash2 className="w-4 h-4" /></button> : <span />}
            </div>
          ))}
        </div>}
      {!ro && body.parts.length < 100 && <form className="grid gap-2 sm:grid-cols-[1fr_1fr_90px_80px_auto]" onSubmit={e => { e.preventDefault(); add(); }}>
        <select className="h-9 rounded-md border bg-white px-2 text-sm" value={pick} data-testid="select-part-catalog"
          onChange={e => { setPick(e.target.value); setName(catalog.find(c => c.id === e.target.value)?.name || ""); }}>
          <option value="">Custom part / material</option>
          {catalog.map(c => <option key={c.id} value={c.id}>{c.type === "part" ? "Part" : "Service"} · {c.name}</option>)}
        </select>
        <Input placeholder="Part name" maxLength={500} value={name} onChange={e => setName(e.target.value)} data-testid="input-new-part" />
        <Input type="number" min={0} step="0.01" aria-label="Quantity" value={qty} onChange={e => setQty(e.target.value)} data-testid="input-new-part-qty" />
        <Input placeholder="Unit" maxLength={30} value={unit} onChange={e => setUnit(e.target.value)} />
        <Button type="submit" variant="outline" disabled={!name.trim()} data-testid="button-add-part"><Plus className="w-4 h-4 mr-1" />Add part</Button>
      </form>}
    </SectionCard>
  );
}

const INSP_OPTS: { v: InspectionStatus; label: string; tone: string }[] = [
  { v: "good", label: "Good", tone: TONE.good }, { v: "attention", label: "Needs attention", tone: TONE.warn }, { v: "critical", label: "Critical", tone: TONE.bad },
  { v: "not_inspected", label: "Not inspected", tone: TONE.mute }, { v: "not_applicable", label: "N/A", tone: TONE.mute }];

export function InspectionSection({ body, patch, ro }: { body: ReportBody; patch: Patch; ro: boolean }) {
  const [custom, setCustom] = useState("");
  const missing = INSPECTION_PRESETS.filter(n => !body.inspections.some(i => i.name.toLowerCase() === n.toLowerCase()));
  const add = (n: string) => { if (!n.trim() || body.inspections.length >= 50) return; patch(b => ({ ...b, inspections: [...b.inspections, { id: uid(), name: n.trim(), status: "not_inspected", reading: null, unit: "", comments: "" }] })); };
  return (
    <SectionCard testId="section-inspections" collapsed={body.visibility?.inspections === false} icon={<ClipboardList className="w-5 h-5" />} title="Inspection Results" hint="Configurable checklist. Add readings and comments where measured." action={<ReportVisibility body={body} patch={patch} ro={ro} section="inspections" />}>
      <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
        {body.inspections.map((x, i) => {
          const tone = INSP_OPTS.find(o => o.v === x.status)!;
          return (
            <div key={x.id} data-testid={`card-inspection-${i}`} className="rounded-xl border border-slate-200 bg-white p-3 space-y-2">
              <div className="flex items-start justify-between gap-2">
                <p className="font-semibold text-sm text-slate-800 break-words">{x.name}</p>
                <div className="flex items-center gap-1.5"><span className={cn("rounded-full border px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap", tone.tone)}>{tone.label}</span>
                  {!ro && <button type="button" aria-label={`Remove ${x.name}`} className="text-slate-400 hover:text-red-600" onClick={() => patch(b => ({ ...b, inspections: b.inspections.filter(y => y.id !== x.id) }))}><X className="w-4 h-4" /></button>}</div>
              </div>
              <Seg testId={`seg-inspection-${i}`} value={x.status} options={INSP_OPTS} disabled={ro} onChange={v => patch(b => ({ ...b, inspections: b.inspections.map(y => y.id === x.id ? { ...y, status: v } : y) }))} />
              <div className="flex gap-1.5">
                <Input className="h-8" type="number" step="any" placeholder="Reading" disabled={ro} value={x.reading ?? ""} aria-label={`${x.name} reading`} data-testid={`input-inspection-reading-${i}`}
                  onChange={e => { const v = e.target.value === "" ? null : Number(e.target.value); patch(b => ({ ...b, inspections: b.inspections.map(y => y.id === x.id ? { ...y, reading: v !== null && Number.isFinite(v) ? v : null } : y) })); }} />
                <Input className="h-8 w-24" placeholder="mm, V, %" maxLength={30} disabled={ro} value={x.unit} aria-label={`${x.name} unit`}
                  onChange={e => patch(b => ({ ...b, inspections: b.inspections.map(y => y.id === x.id ? { ...y, unit: e.target.value } : y) }))} />
              </div>
              <Input className="h-8" placeholder="Comments" maxLength={2000} disabled={ro} value={x.comments} aria-label={`${x.name} comments`}
                onChange={e => patch(b => ({ ...b, inspections: b.inspections.map(y => y.id === x.id ? { ...y, comments: e.target.value } : y) }))} />
            </div>
          );
        })}
      </div>
      {!ro && body.inspections.length < 50 && <div className="flex flex-wrap gap-2 items-center">
        {missing.map(n => <button key={n} type="button" onClick={() => add(n)} data-testid={`button-add-inspection-${n}`} className="rounded-full border border-dashed border-slate-300 px-2.5 py-1 text-xs text-slate-600 hover:border-primary hover:text-primary"><Plus className="inline w-3 h-3 mr-0.5" />{n}</button>)}
        <form className="flex gap-1.5" onSubmit={e => { e.preventDefault(); add(custom); setCustom(""); }}>
          <Input className="h-8 w-44" placeholder="Custom check" maxLength={100} value={custom} onChange={e => setCustom(e.target.value)} data-testid="input-custom-inspection" />
          <Button size="sm" variant="outline" type="submit" disabled={!custom.trim()}>Add</Button>
        </form>
      </div>}
    </SectionCard>
  );
}

const SEV_OPTS: { v: Severity; label: string; tone: string }[] = [
  { v: "informational", label: "Informational", tone: "bg-sky-50 text-sky-700 border-sky-200" }, { v: "attention", label: "Attention", tone: TONE.warn }, { v: "critical", label: "Critical", tone: TONE.bad }];
const TIME_OPTS: { v: Timing; label: string; tone: string }[] = [
  { v: "immediate", label: "Immediate action", tone: TONE.bad }, { v: "next_service", label: "Next service", tone: TONE.mute }];

export function FindingsSection({ body, patch, ro }: { body: ReportBody; patch: Patch; ro: boolean }) {
  const [preset, setPreset] = useState("");
  const add = (d: string) => patch(b => ({ ...b, findings: [...b.findings, { id: uid(), description: d, severity: "attention", recommendation: "", timing: "next_service" }] }));
  return (
    <SectionCard testId="section-findings" collapsed={body.visibility?.findings === false} icon={<AlertTriangle className="w-5 h-5" />} title="Additional Findings" hint="Issues noticed outside the requested work, with your recommendation." action={<ReportVisibility body={body} patch={patch} ro={ro} section="findings" />}>
      {body.findings.length === 0 && <p className="text-sm text-slate-500 rounded-lg bg-slate-50 p-3">No additional findings recorded.</p>}
      {body.findings.map((f, i) => (
        <div key={f.id} data-testid={`card-finding-${i}`} className={cn("rounded-xl border p-3 space-y-2", f.severity === "critical" ? "bg-red-50/60 border-red-200" : f.severity === "attention" ? "bg-amber-50/70 border-amber-200" : "bg-sky-50/50 border-sky-100")}>
          <div className="flex gap-2">
            <Textarea rows={2} maxLength={2000} disabled={ro} className="bg-white text-sm" placeholder="Describe the finding" value={f.description} data-testid={`input-finding-${i}`}
              onChange={e => patch(b => ({ ...b, findings: b.findings.map(x => x.id === f.id ? { ...x, description: e.target.value } : x) }))} />
            {!ro && <button type="button" aria-label="Remove finding" className="text-slate-400 hover:text-red-600 self-start" onClick={() => patch(b => ({ ...b, findings: b.findings.filter(x => x.id !== f.id), photos: b.photos.map(p => p.related_id === f.id ? { ...p, related_id: null } : p) }))}><Trash2 className="w-4 h-4" /></button>}
          </div>
          <div className="flex flex-wrap gap-3">
            <Seg testId={`seg-finding-sev-${i}`} value={f.severity} options={SEV_OPTS} disabled={ro} onChange={v => patch(b => ({ ...b, findings: b.findings.map(x => x.id === f.id ? { ...x, severity: v } : x) }))} />
            <Seg testId={`seg-finding-time-${i}`} value={f.timing} options={TIME_OPTS} disabled={ro} onChange={v => patch(b => ({ ...b, findings: b.findings.map(x => x.id === f.id ? { ...x, timing: v } : x) }))} />
          </div>
          <Input className="bg-white h-8" maxLength={2000} disabled={ro} placeholder="Recommendation" value={f.recommendation}
            onChange={e => patch(b => ({ ...b, findings: b.findings.map(x => x.id === f.id ? { ...x, recommendation: e.target.value } : x) }))} />
          {!f.description.trim() && <p className="text-xs text-red-600">A description is required.</p>}
        </div>
      ))}
      {!ro && body.findings.length < 50 && <div className="flex flex-wrap gap-2">
        <select className="h-9 rounded-md border bg-white px-2 text-sm flex-1 min-w-[200px]" value={preset} onChange={e => setPreset(e.target.value)} data-testid="select-finding-preset">
          <option value="">Choose a predefined finding…</option>{FINDING_PRESETS.map(p => <option key={p}>{p}</option>)}
        </select>
        <Button variant="outline" disabled={!preset} onClick={() => { add(preset); setPreset(""); }} data-testid="button-add-preset-finding">Add selected</Button>
        <Button variant="outline" onClick={() => add("")} data-testid="button-add-custom-finding"><Plus className="w-4 h-4 mr-1" />Custom finding</Button>
      </div>}
    </SectionCard>
  );
}
