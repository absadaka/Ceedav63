import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { AlertCircle, Building2, FlaskConical, Infinity as InfinityIcon, Save, Layers } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { CountryPicker, type Plan } from "./CreatePlanDialog";
import { FeatureListEditor, stripIds, withIds, type EditableFeature } from "./FeatureListEditor";
import { PLANS_KEY, updatePlan, useSaveContent } from "./pricing-api";
import { findAllowance, isPaid, priceError, sanitize, type ContentFeature } from "@/lib/pricing-content";

const L = "text-[11px] font-semibold text-muted-foreground uppercase tracking-wider";

export function PlanEditDialog({ plan, plans, extras, shared, onClose }: {
  plan: Plan; plans: Plan[]; extras: ContentFeature[]; shared: ContentFeature[]; onClose: () => void;
}) {
  const qc = useQueryClient();
  const saveContent = useSaveContent();
  const paid = isPaid(plan);
  const [name, setName] = useState(plan.name);
  const [monthly, setMonthly] = useState<string>(plan.monthly_price ?? "");
  const [annual, setAnnual] = useState<string>(plan.annual_price ?? "");
  const [description, setDescription] = useState(plan.description ?? "");
  const [badge, setBadge] = useState(plan.badge ?? "");
  const [isTrial, setIsTrial] = useState(plan.is_trial);
  const [countries, setCountries] = useState<string[]>(plan.visible_countries ?? []);
  const [allowance, setAllowance] = useState(findAllowance(plan) ?? "");
  const [jobLimit, setJobLimit] = useState(plan.monthly_job_limit == null ? "" : String(plan.monthly_job_limit));
  const [items, setItems] = useState<EditableFeature[]>(() => withIds(extras));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const allowanceBad = paid && allowance.trim() !== "" && !/jobs?\s+per\s+month/i.test(allowance);
  const limitValue = jobLimit.trim() === "" ? null : Number(jobLimit);
  const limitBad = limitValue !== null && !(Number.isInteger(limitValue) && limitValue >= 1 && limitValue <= 100_000);
  // The pricing text must not promise a different number than the one enforced.
  const allowanceNumber = allowance.match(/\d[\d,]*/)?.[0]?.replace(/,/g, "");
  const allowanceMismatch = paid && !limitBad && allowance.trim() !== "" && (
    limitValue === null ? !!allowanceNumber && !/unlimited/i.test(allowance) : allowanceNumber !== String(limitValue)
  );

  function changeLimit(value: string) {
    setJobLimit(value);
    const n = value.trim() === "" ? null : Number(value);
    if (n === null) setAllowance("Unlimited jobs per month");
    else if (Number.isInteger(n) && n >= 1) setAllowance(`Up to ${n} jobs per month`);
  }

  async function save() {
    if (!name.trim()) { setError("Plan name is required."); return; }
    const pe = priceError("Monthly price", String(monthly)) ?? priceError("Annual price", String(annual));
    if (pe) { setError(pe); return; }
    if (limitBad) { setError("Monthly job limit must be a whole number from 1 to 100,000, or empty for unlimited."); return; }
    if (allowanceMismatch) { setError("The job allowance text must match the enforced monthly job limit."); return; }
    if (allowanceBad) { setError('Job allowance must include "jobs per month", e.g. "Up to 30 jobs per month".'); return; }
    setSaving(true); setError(null);
    try {
      const own = sanitize(stripIds(items));
      const nowPaid = isPaid({ plan_key: plan.plan_key, monthly_price: monthly, features: [] });
      const legacyFeatures = nowPaid
        ? [...(allowance.trim() ? [allowance.trim()] : []), ...shared.map((f) => f.text), ...own.map((f) => f.text)]
        : own.map((f) => f.text);
      await updatePlan(plan.id, {
        name: name.trim(),
        monthly_price: monthly === "" ? null : Number(monthly),
        annual_price: annual === "" ? null : Number(annual),
        description, badge: badge.trim() || null, is_trial: isTrial, visible_countries: countries,
        features: legacyFeatures,
        monthly_job_limit: limitValue,
      });
      await qc.invalidateQueries({ queryKey: PLANS_KEY });
      await saveContent(plans, (c) => ({ ...c, plan_features: { ...c.plan_features, [plan.plan_key]: own } }));
      toast.success(`${name.trim()} saved.`);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save plan.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(v) => !v && !saving && onClose()}>
      <DialogContent className="max-w-2xl max-h-[92vh] overflow-y-auto p-0 gap-0" data-testid={`dialog-edit-plan-${plan.plan_key}`}>
        <DialogHeader className="px-6 pt-6 pb-4 border-b border-border">
          <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-primary">
            {paid ? <Layers className="w-3.5 h-3.5" /> : <Building2 className="w-3.5 h-3.5" />}
            {paid ? "Paid plan" : "Enterprise / custom plan"}
            <span className="font-mono normal-case tracking-normal text-muted-foreground">{plan.plan_key}</span>
          </div>
          <DialogTitle className="text-xl">Edit {plan.name}</DialogTitle>
          <DialogDescription>Everything here appears on the public pricing page within about 30 seconds.</DialogDescription>
        </DialogHeader>

        <div className="px-6 py-5 grid sm:grid-cols-2 gap-4">
          <div className="sm:col-span-2 grid sm:grid-cols-[1fr_1fr] gap-4">
            <div><label className={L}>Plan name</label>
              <Input value={name} onChange={(e) => setName(e.target.value)} className="mt-1.5" data-testid="input-plan-name" /></div>
            <div><label className={L}>Badge</label>
              <Input value={badge} onChange={(e) => setBadge(e.target.value)} placeholder="For busy workshops" className="mt-1.5" data-testid="input-plan-badge" /></div>
          </div>
          <div><label className={L}>Monthly price ($)</label>
            <Input type="number" value={monthly} onChange={(e) => setMonthly(e.target.value)} placeholder="Empty = Custom / contact sales" className="mt-1.5 tabular-nums" data-testid="input-plan-monthly" /></div>
          <div><label className={L}>Annual price ($ / mo)</label>
            <Input type="number" value={annual} onChange={(e) => setAnnual(e.target.value)} placeholder="Optional" className="mt-1.5 tabular-nums" data-testid="input-plan-annual" /></div>
          <div className="sm:col-span-2"><label className={L}>Description</label>
            <Textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={2} className="mt-1.5 resize-none" data-testid="input-plan-description" /></div>
          <div><label className={`${L} block mb-1.5`}>Country visibility</label><CountryPicker value={countries} onChange={setCountries} /></div>
          <div className="flex items-center justify-between rounded-lg border border-border px-3 h-9 self-end">
            <span className="flex items-center gap-2 text-sm"><FlaskConical className="w-3.5 h-3.5 text-amber-500" />Trial plan</span>
            <Switch checked={isTrial} onCheckedChange={setIsTrial} data-testid="switch-plan-trial" />
          </div>
        </div>

        <div className="px-6 pb-5">
          <div className="rounded-xl border border-border bg-muted/40 p-4 grid sm:grid-cols-[180px_1fr] gap-4">
            <div>
              <label className={L} htmlFor="input-plan-job-limit">Monthly job limit</label>
              <div className="mt-2 flex items-center gap-2">
                <span className="grid place-items-center w-9 h-9 rounded-lg bg-primary/10 text-primary text-[13px] font-bold shrink-0">
                  {limitValue === null ? <InfinityIcon className="w-4 h-4" /> : limitBad ? "--" : limitValue}
                </span>
                <Input id="input-plan-job-limit" type="number" min={1} step={1} value={jobLimit} onChange={(e) => changeLimit(e.target.value)}
                  placeholder="Unlimited" className="bg-background tabular-nums" data-testid="input-plan-job-limit" />
              </div>
              <p className={`text-[11px] mt-1.5 ${limitBad ? "text-destructive" : "text-muted-foreground"}`}>
                {limitBad ? "Use a whole number from 1 to 100,000." : "Enforced for workshops on this plan. Empty = unlimited."}
              </p>
            </div>
            {paid && (
              <div>
                <label className={L} htmlFor="input-plan-allowance">Pricing page text</label>
                <Input id="input-plan-allowance" value={allowance} onChange={(e) => setAllowance(e.target.value)} placeholder="Up to 30 jobs per month" className="mt-2 bg-background" data-testid="input-plan-allowance" />
                {allowanceBad && <p className="text-[11px] text-destructive mt-1.5">Include the words "jobs per month".</p>}
                {!allowanceBad && allowanceMismatch && <p className="text-[11px] text-destructive mt-1.5" data-testid="text-allowance-mismatch">This text doesn't match the enforced limit.</p>}
                {!allowanceBad && !allowanceMismatch && <p className="text-[11px] text-muted-foreground mt-1.5">Updates automatically when you change the limit.</p>}
              </div>
            )}
          </div>
        </div>

        <div className="px-6 pb-5">
          <div className="flex items-baseline justify-between mb-2">
            <label className={L}>{paid ? `Extras only on ${plan.name}` : "Enterprise features"}</label>
            <span className="text-[11px] text-muted-foreground">Drag to reorder. Click a symbol to change it.</span>
          </div>
          {paid && (
            <p className="text-[12px] text-muted-foreground mb-2.5">
              The {shared.length} shared features are managed once in "Everything you need is included" and are not repeated here.
            </p>
          )}
          <div className={paid ? "" : "rounded-xl border border-primary/25 bg-primary/[.03] p-3"}>
            <FeatureListEditor items={items} onChange={setItems} prefix={paid ? "plan-extra" : "enterprise-feature"}
              placeholder={paid ? "e.g. Priority onboarding call" : "e.g. Dedicated account manager"} />
          </div>
        </div>

        <div className="sticky bottom-0 px-6 py-4 border-t border-border bg-background flex items-center gap-3">
          {error ? (
            <p className="flex-1 flex items-start gap-1.5 text-[12.5px] text-destructive" data-testid="status-plan-save-error">
              <AlertCircle className="w-4 h-4 shrink-0 mt-px" />{error}
            </p>
          ) : <span className="flex-1" />}
          <Button variant="outline" onClick={onClose} disabled={saving} data-testid="button-cancel-plan">Cancel</Button>
          <Button onClick={save} disabled={saving} className="gap-1.5" data-testid="button-save-plan">
            <Save className="w-3.5 h-3.5" />{saving ? "Saving..." : "Save plan"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
