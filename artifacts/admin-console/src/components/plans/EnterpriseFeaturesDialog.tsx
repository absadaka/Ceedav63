import { useState } from "react";
import { AlertCircle, Building2, Save } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import type { ContentFeature } from "@/lib/pricing-content";
import type { Plan } from "./CreatePlanDialog";
import { FeatureListEditor, stripIds, withIds, type EditableFeature } from "./FeatureListEditor";
import { useSaveContent } from "./pricing-api";

/** Dedicated editor for Enterprise features. Writes only plan_features[plan_key]; all other keys are preserved. */
export function EnterpriseFeaturesDialog({ plan, plans, features, onClose }: {
  plan: Plan; plans: Plan[]; features: ContentFeature[]; onClose: () => void;
}) {
  const saveContent = useSaveContent();
  const [items, setItems] = useState<EditableFeature[]>(() => withIds(features));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setSaving(true); setError(null);
    try {
      const list = stripIds(items);
      await saveContent(plans, (c) => ({ ...c, plan_features: { ...c.plan_features, [plan.plan_key]: list } }));
      toast.success(`${plan.name} features saved.`);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save Enterprise features.");
    } finally { setSaving(false); }
  }

  return (
    <Dialog open onOpenChange={(v) => !v && !saving && onClose()}>
      <DialogContent className="max-w-xl max-h-[90vh] overflow-y-auto p-0 gap-0" data-testid={`dialog-enterprise-features-${plan.plan_key}`}>
        <DialogHeader className="px-6 pt-6 pb-4 border-b border-border">
          <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-primary"><Building2 className="w-3.5 h-3.5" />Enterprise features</div>
          <DialogTitle className="text-xl">{plan.name} feature list</DialogTitle>
          <DialogDescription>Shown only on the {plan.name} row. Not part of the shared paid-plan features.</DialogDescription>
        </DialogHeader>
        <div className="px-6 py-5">
          <div className="rounded-xl border border-primary/25 bg-primary/[.03] p-3">
            <FeatureListEditor items={items} onChange={setItems} prefix="enterprise-feature" placeholder="e.g. Dedicated account manager" />
          </div>
        </div>
        <div className="px-6 py-4 border-t border-border flex items-center gap-3">
          {error ? <p className="flex-1 flex items-start gap-1.5 text-[12.5px] text-destructive" data-testid="status-enterprise-save-error"><AlertCircle className="w-4 h-4 shrink-0 mt-px" />{error}</p> : <span className="flex-1" />}
          <Button variant="outline" onClick={onClose} disabled={saving} data-testid="button-cancel-enterprise-features">Cancel</Button>
          <Button onClick={save} disabled={saving} className="gap-1.5" data-testid="button-save-enterprise-features"><Save className="w-3.5 h-3.5" />{saving ? "Saving..." : "Save Enterprise features"}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
