import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { AlertCircle, Edit3, FlaskConical, Globe, GripVertical, Infinity as InfinityIcon, Pencil, Save, Users } from "lucide-react";
import { toast } from "sonner";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { findAllowance, iconFor, type ContentFeature } from "@/lib/pricing-content";
import type { Plan } from "./CreatePlanDialog";
import { updatePlan } from "./pricing-api";
import { FeatureListEditor, stripIds, withIds, type EditableFeature } from "./FeatureListEditor";

const money = (v: string | null) => (v === null || v === "" ? null : Number(v));

function ActiveSwitch({ plan, onChanged, disabled }: { plan: Plan; onChanged: () => void; disabled?: boolean }) {
  const m = useMutation({
    mutationFn: () => updatePlan(plan.id, { is_active: !plan.is_active }),
    onError: (e: Error) => toast.error(e.message), onSuccess: onChanged,
  });
  return (
    <label className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
      {plan.is_active ? "Live" : "Hidden"}
      <Switch checked={plan.is_active} disabled={disabled || m.isPending} onCheckedChange={() => m.mutate()} data-testid={`switch-active-${plan.plan_key}`} />
    </label>
  );
}

function Meta({ plan }: { plan: Plan }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
      <span className="inline-flex items-center gap-1" data-testid={`text-tenants-${plan.plan_key}`}><Users className="w-3 h-3" />{plan.tenants} tenant{plan.tenants !== 1 ? "s" : ""}</span>
      <span className="inline-flex items-center gap-1" data-testid={`text-job-limit-${plan.plan_key}`}>
        {plan.monthly_job_limit == null ? "Unlimited jobs" : `${plan.monthly_job_limit} jobs/month limit`}
      </span>
      {plan.is_trial && <span className="inline-flex items-center gap-1 text-amber-600"><FlaskConical className="w-3 h-3" />Trial</span>}
      <span className="inline-flex items-center gap-1"><Globe className="w-3 h-3" />{plan.visible_countries?.length ? plan.visible_countries.slice(0, 4).join(", ") + (plan.visible_countries.length > 4 ? ` +${plan.visible_countries.length - 4}` : "") : "Global"}</span>
    </div>
  );
}

export function PaidPlanCard({ plan, extras, featured, locked, dragEnabled, onEdit, onChanged }: {
  plan: Plan; extras: ContentFeature[]; featured: boolean; locked: boolean; dragEnabled: boolean;
  onEdit: () => void; onChanged: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: plan.id, disabled: !dragEnabled });
  const price = money(plan.monthly_price);
  const annual = money(plan.annual_price);
  const allowance = findAllowance(plan);
  return (
    <article ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition, zIndex: isDragging ? 20 : undefined }}
      data-testid={`card-plan-${plan.plan_key}`}
      className={cn("relative flex flex-col rounded-2xl bg-card p-6 transition-shadow",
        featured ? "border border-primary/70 shadow-[0_18px_50px_-24px_hsl(var(--primary)/.5)]" : "border border-border",
        !plan.is_active && "opacity-60", isDragging && "shadow-2xl")}>
      <div className="flex items-start justify-between gap-2">
        {plan.badge ? (
          <span className={cn("text-[10px] font-bold uppercase tracking-[.08em] px-2.5 py-1 rounded-md",
            featured ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground")} data-testid={`text-badge-${plan.plan_key}`}>{plan.badge}</span>
        ) : <span className="text-[10px] uppercase tracking-wider text-muted-foreground/60 py-1">No badge</span>}
        <div className="flex items-center gap-1">
          <ActiveSwitch plan={plan} onChanged={onChanged} disabled={locked} />
          {dragEnabled && (
            <button type="button" {...attributes} {...listeners} aria-label="Drag to reorder" data-testid={`handle-plan-${plan.plan_key}`}
              className="ml-1 p-1 rounded text-muted-foreground hover:bg-muted cursor-grab active:cursor-grabbing touch-none"><GripVertical className="w-4 h-4" /></button>
          )}
        </div>
      </div>
      <h3 className="mt-3 text-[21px] font-bold tracking-tight" data-testid={`text-plan-name-${plan.plan_key}`}>{plan.name}</h3>
      <p className="mt-1 text-[13px] text-muted-foreground leading-relaxed min-h-[2.5em]">{plan.description || <em className="opacity-60">No description</em>}</p>
      <div className="mt-5 flex items-baseline gap-1.5">
        <span className="text-[38px] font-bold tabular-nums leading-none tracking-[-0.04em]" data-testid={`text-price-${plan.plan_key}`}>${price}</span>
        <span className="text-[13px] text-muted-foreground">/ month</span>
        {annual !== null && <span className="ml-auto text-[11px] text-muted-foreground">${annual}/mo annually</span>}
      </div>
      <div className="mt-3 flex items-center gap-3 rounded-xl border border-border bg-muted/50 px-3.5 py-3" data-testid={`text-allowance-${plan.plan_key}`}>
        <span className="grid place-items-center w-8 h-8 rounded-lg bg-primary/10 text-primary text-[13px] font-bold shrink-0">
          {allowance ? (/unlimited/i.test(allowance) ? <InfinityIcon className="w-4 h-4" /> : allowance.match(/\d[\d,]*/)?.[0] ?? "--") : "--"}
        </span>
        <p className={cn("text-[14px] font-bold leading-tight", !allowance && "text-muted-foreground font-medium")}>{allowance ?? "No job allowance set"}</p>
      </div>
      <div className="mt-4 flex-1">
        <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground mb-2">Plan-specific extras</p>
        {extras.length === 0 ? (
          <p className="text-[12px] text-muted-foreground/80">None. Only shared features apply.</p>
        ) : (
          <ul className="space-y-2">
            {extras.map((f, i) => { const I = iconFor(f.icon); return (
              <li key={i} className="flex items-center gap-2 text-[13px]"><I className="w-4 h-4 text-primary shrink-0" />{f.text}</li>
            ); })}
          </ul>
        )}
      </div>
      <Meta plan={plan} />
      <Button variant={featured ? "default" : "outline"} className="mt-4 gap-1.5" onClick={onEdit} disabled={locked} data-testid={`button-edit-plan-${plan.plan_key}`}>
        <Edit3 className="w-3.5 h-3.5" />Edit {plan.name}
      </Button>
    </article>
  );
}

export function SharedFeaturesPanel({ shared, legacy, names, editing, locked, onStart, onCancel, onSave }: {
  shared: ContentFeature[]; legacy: boolean; names: string; editing: boolean; locked: boolean;
  onStart: () => void; onCancel: () => void; onSave: (l: ContentFeature[]) => Promise<void>;
}) {
  const [items, setItems] = useState<EditableFeature[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setSaving(true); setError(null);
    try { await onSave(stripIds(items)); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not save shared features."); }
    finally { setSaving(false); }
  }

  return (
    <section className={cn("rounded-3xl border px-6 sm:px-10 py-8 transition-colors", editing ? "border-primary/50 bg-card ring-4 ring-primary/[.06]" : "border-border bg-muted/50")} data-testid="panel-shared-features">
      <div className="flex flex-col sm:flex-row sm:items-start gap-3">
        <div className="flex-1 text-center sm:text-left">
          <p className="text-[10px] font-bold uppercase tracking-[.1em] text-primary">Shared by all paid plans</p>
          <h2 className="text-[21px] font-bold mt-1">Everything you need is included</h2>
          <p className="text-[13px] text-muted-foreground mt-1">Shown once on the pricing page for {names || "every paid plan"}.</p>
          {legacy && !editing && (
            <p className="mt-2 inline-flex items-center gap-1.5 text-[11.5px] text-amber-700 bg-amber-50 border border-amber-200 rounded-md px-2 py-1" data-testid="status-shared-legacy">
              <AlertCircle className="w-3.5 h-3.5" />Derived from plan feature lists. Save once to manage it here.
            </p>
          )}
        </div>
        {!editing && (
          <Button variant="outline" className="gap-1.5 self-center sm:self-start" disabled={locked}
            onClick={() => { setItems(withIds(shared)); setError(null); onStart(); }} data-testid="button-edit-shared">
            <Pencil className="w-3.5 h-3.5" />Edit shared features
          </Button>
        )}
      </div>

      {editing ? (
        <div className="mt-6">
          <FeatureListEditor items={items} onChange={setItems} prefix="shared-feature" placeholder="e.g. Customer and vehicle CRM" />
          <div className="mt-5 flex items-center gap-3 border-t border-border pt-4">
            {error ? <p className="flex-1 flex items-center gap-1.5 text-[12.5px] text-destructive" data-testid="status-shared-save-error"><AlertCircle className="w-4 h-4" />{error}</p>
              : <span className="flex-1 text-[11.5px] text-muted-foreground">{items.length} feature{items.length !== 1 ? "s" : ""}</span>}
            <Button variant="outline" onClick={onCancel} disabled={saving} data-testid="button-cancel-shared">Cancel</Button>
            <Button onClick={save} disabled={saving} className="gap-1.5" data-testid="button-save-shared"><Save className="w-3.5 h-3.5" />{saving ? "Saving..." : "Save shared features"}</Button>
          </div>
        </div>
      ) : shared.length === 0 ? (
        <p className="mt-8 text-center text-[13px] text-muted-foreground" data-testid="status-shared-empty">No shared features yet.</p>
      ) : (
        <ul className="mt-7 grid sm:grid-cols-2 lg:grid-cols-3 gap-x-8 gap-y-4" data-testid="list-shared-features">
          {shared.map((f, i) => { const I = iconFor(f.icon); return (
            <li key={i} className="flex items-center gap-3 text-[13px] text-foreground/80" data-testid={`text-shared-feature-${i}`}>
              <span className="grid place-items-center w-7 h-7 rounded-lg bg-primary/[.08] text-primary shrink-0"><I className="w-3.5 h-3.5" /></span>{f.text}
            </li>
          ); })}
        </ul>
      )}
    </section>
  );
}

export function EnterpriseCard({ plan, features, locked, onEdit, onEditFeatures, onChanged }: {
  plan: Plan; features: ContentFeature[]; locked: boolean; onEdit: () => void; onEditFeatures: () => void; onChanged: () => void;
}) {
  return (
    <section className={cn("rounded-2xl border border-border bg-card px-6 py-6 flex flex-col md:flex-row md:items-center gap-5", !plan.is_active && "opacity-60")} data-testid={`card-custom-${plan.plan_key}`}>
      <div className="md:w-[30%] shrink-0">
        <p className="text-[10px] font-bold uppercase tracking-[.1em] text-primary">{plan.badge || "Custom pricing"}</p>
        <h3 className="text-[19px] font-bold mt-1" data-testid={`text-plan-name-${plan.plan_key}`}>{plan.name}</h3>
        <p className="text-[12.5px] text-muted-foreground mt-1 leading-relaxed">{plan.description}</p>
        {money(plan.monthly_price) !== null && <p className="text-[12px] font-semibold mt-1 tabular-nums" data-testid={`text-price-${plan.plan_key}`}>${money(plan.monthly_price)} / month</p>}
        <div className="mt-2"><Meta plan={plan} /></div>
      </div>
      <ul className="flex-1 flex flex-wrap gap-2" data-testid={`list-enterprise-features-${plan.plan_key}`}>
        {features.length === 0 && <li className="text-[12px] text-muted-foreground">No enterprise features yet.</li>}
        {features.map((f, i) => { const I = iconFor(f.icon); return (
          <li key={i} className="inline-flex items-center gap-1.5 rounded-full border border-border px-3 py-1 text-[11.5px] text-foreground/75"><I className="w-3 h-3 text-primary" />{f.text}</li>
        ); })}
      </ul>
      <div className="flex md:flex-col items-center md:items-end gap-3 shrink-0">
        <ActiveSwitch plan={plan} onChanged={onChanged} disabled={locked} />
        <Button variant="outline" className="gap-1.5" onClick={onEdit} disabled={locked} data-testid={`button-edit-enterprise-${plan.plan_key}`}>
          <Edit3 className="w-3.5 h-3.5" />Edit plan details
        </Button>
        <Button className="gap-1.5" onClick={onEditFeatures} disabled={locked} data-testid={`button-edit-enterprise-features-${plan.plan_key}`}>
          <Pencil className="w-3.5 h-3.5" />Edit Enterprise features
        </Button>
      </div>
    </section>
  );
}
