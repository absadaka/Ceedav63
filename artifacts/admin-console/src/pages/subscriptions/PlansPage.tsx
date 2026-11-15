import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { DndContext, PointerSensor, KeyboardSensor, useSensor, useSensors, closestCenter, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, arrayMove, rectSortingStrategy, sortableKeyboardCoordinates } from "@dnd-kit/sortable";
import { AlertCircle, Plus, RotateCw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { CreatePlanDialog, type Plan } from "@/components/plans/CreatePlanDialog";
import { PlanEditDialog } from "@/components/plans/PlanEditDialog";
import { EnterpriseFeaturesDialog } from "@/components/plans/EnterpriseFeaturesDialog";
import { EnterpriseCard, PaidPlanCard, SharedFeaturesPanel } from "@/components/plans/PlanPreviewCards";
import { PLANS_KEY, usePricingContent, useSaveContent } from "@/components/plans/pricing-api";
import { isPaid, resolveContent } from "@/lib/pricing-content";

type Editor = { kind: "plan"; id: string } | { kind: "enterprise"; id: string } | { kind: "shared" } | null;

async function fetchPlans(): Promise<{ plans: Plan[] }> {
  const r = await fetch("/api/admin/plans", { credentials: "include" });
  if (!r.ok) throw new Error(`Could not load plans (${r.status})`);
  return r.json();
}

function ErrorBox({ title, message, onRetry, testId }: { title: string; message: string; onRetry: () => void; testId: string }) {
  return (
    <div className="rounded-2xl border border-destructive/30 bg-destructive/5 p-5 flex items-center gap-4" data-testid={testId}>
      <AlertCircle className="w-5 h-5 text-destructive shrink-0" />
      <div className="flex-1"><p className="font-semibold text-sm">{title}</p><p className="text-[12.5px] text-muted-foreground">{message}</p></div>
      <Button size="sm" variant="outline" className="gap-1.5" onClick={onRetry} data-testid={`${testId}-retry`}><RotateCw className="w-3.5 h-3.5" />Retry</Button>
    </div>
  );
}

export default function PlansPage() {
  const qc = useQueryClient();
  const [editor, setEditor] = useState<Editor>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [ordered, setOrdered] = useState<Plan[]>([]);
  const prevRef = useRef<Plan[] | null>(null);
  const saveContent = useSaveContent();

  const plansQ = useQuery({ queryKey: PLANS_KEY, queryFn: fetchPlans });
  const contentQ = usePricingContent();

  const reorder = useMutation({
    mutationFn: async (ids: string[]) => {
      const r = await fetch("/api/admin/plans/reorder", { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "include", body: JSON.stringify({ ids }) });
      if (!r.ok) { const b = await r.json().catch(() => ({})); throw new Error(b.error || `Reorder failed (${r.status})`); }
      return r.json();
    },
    onError: (e: Error) => { if (prevRef.current) setOrdered(prevRef.current); toast.error(e.message); },
    onSettled: () => { prevRef.current = null; qc.invalidateQueries({ queryKey: PLANS_KEY }); },
  });

  useEffect(() => {
    if (plansQ.data?.plans && !reorder.isPending) setOrdered(plansQ.data.plans);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plansQ.data?.plans]);

  const allPlans = plansQ.data?.plans ?? [];
  const paid = ordered.filter((p) => isPaid(p) && p.is_active);
  const custom = ordered.filter((p) => !isPaid(p) && p.is_active);
  const hidden = ordered.filter((p) => !p.is_active);
  const resolved = useMemo(() => resolveContent(allPlans, contentQ.data), [allPlans, contentQ.data]);
  const names = paid.map((p) => p.name).join(", ").replace(/, ([^,]*)$/, " and $1");
  const featuredKey = paid.some((p) => p.plan_key === "professional") ? "professional" : paid[paid.length - 1]?.plan_key;

  const contentReady = contentQ.isSuccess;
  const locked = editor !== null || showCreate || !contentReady;
  const enterprisePlan = editor?.kind === "enterprise" ? allPlans.find((p) => p.id === editor.id) : undefined;
  const editingPlan = editor?.kind === "plan" ? allPlans.find((p) => p.id === editor.id) : undefined;

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  function onDragEnd(e: DragEndEvent) {
    const { active, over } = e;
    if (!over || active.id === over.id) return;
    const a = ordered.findIndex((p) => p.id === active.id), b = ordered.findIndex((p) => p.id === over.id);
    if (a < 0 || b < 0) return;
    const next = arrayMove(ordered, a, b);
    prevRef.current = ordered; setOrdered(next);
    reorder.mutate(next.map((p) => p.id));
  }
  const refreshPlans = () => qc.invalidateQueries({ queryKey: PLANS_KEY });

  return (
    <div className="space-y-6 pb-10">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="page-title">Plans and public pricing</h1>
          <p className="text-sm text-muted-foreground mt-0.5 max-w-2xl">
            Arranged exactly like the public pricing page. Edit plan cards, the shared feature panel and the Enterprise row separately.
          </p>
        </div>
        <div className="flex items-center gap-3">
          {reorder.isPending && <span className="text-xs text-muted-foreground" data-testid="status-reorder">Saving order...</span>}
          {editor && <span className="text-xs text-primary font-medium" data-testid="status-editing-lock">One editor open. Others are locked.</span>}
          <Button size="sm" className="gap-1.5" onClick={() => setShowCreate(true)} disabled={locked} data-testid="button-new-plan"><Plus className="w-3.5 h-3.5" />New plan</Button>
        </div>
      </div>

      {plansQ.isError && <ErrorBox title="Plans failed to load" message={(plansQ.error as Error).message} onRetry={() => plansQ.refetch()} testId="status-plans-error" />}
      {contentQ.isError && <ErrorBox title="Pricing content failed to load" message={`${(contentQ.error as Error).message}. Editing is disabled so nothing is overwritten.`} onRetry={() => contentQ.refetch()} testId="status-content-error" />}

      <div className="rounded-[28px] border border-border bg-background/60 p-4 sm:p-8 space-y-5">
        <p className="text-center text-[10px] font-semibold uppercase tracking-[.14em] text-muted-foreground">Public pricing preview</p>

        {plansQ.isLoading ? (
          <div className="grid md:grid-cols-2 gap-4 max-w-[760px] mx-auto">
            {[0, 1].map((i) => <div key={i} className="h-[380px] rounded-2xl border border-border bg-muted/40 animate-pulse" />)}
          </div>
        ) : paid.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border p-10 text-center max-w-[760px] mx-auto" data-testid="status-no-paid-plans">
            <p className="font-semibold">No paid plans yet</p>
            <p className="text-sm text-muted-foreground mt-1">Create a plan with a monthly price to show a pricing card.</p>
          </div>
        ) : (
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
            <SortableContext items={paid.map((p) => p.id)} strategy={rectSortingStrategy}>
              <div className={cn("grid gap-4 mx-auto", paid.length === 1 ? "max-w-sm" : paid.length === 2 ? "md:grid-cols-2 max-w-[760px]" : "md:grid-cols-2 xl:grid-cols-3 max-w-[1100px]")}>
                {paid.map((p) => (
                  <PaidPlanCard key={p.id} plan={p} extras={resolved.perPlan[p.plan_key] ?? []} featured={paid.length > 1 && p.plan_key === featuredKey}
                    locked={locked} dragEnabled={!locked && !reorder.isPending}
                    onEdit={() => setEditor({ kind: "plan", id: p.id })} onChanged={refreshPlans} />
                ))}
              </div>
            </SortableContext>
          </DndContext>
        )}

        <div className="max-w-[960px] mx-auto">
          {contentQ.isLoading ? <div className="h-64 rounded-3xl bg-muted/40 animate-pulse" /> : (
            <SharedFeaturesPanel shared={resolved.shared} legacy={resolved.sharedIsLegacy} names={names}
              editing={editor?.kind === "shared"} locked={locked}
              onStart={() => setEditor({ kind: "shared" })} onCancel={() => setEditor(null)}
              onSave={async (list) => {
                await saveContent(allPlans, (c) => ({ ...c, shared_features: list }));
                toast.success("Shared features saved.");
                setEditor(null);
              }} />
          )}
        </div>

        {custom.length > 0 && (
          <div className="max-w-[960px] mx-auto space-y-3">
            <p className="text-[10px] font-bold uppercase tracking-[.12em] text-muted-foreground pl-1">Enterprise and custom plans (own feature lists, not shared)</p>
            {custom.map((p) => (
              <EnterpriseCard key={p.id} plan={p} features={resolved.perPlan[p.plan_key] ?? []} locked={locked}
                onEdit={() => setEditor({ kind: "plan", id: p.id })} onEditFeatures={() => setEditor({ kind: "enterprise", id: p.id })} onChanged={refreshPlans} />
            ))}
          </div>
        )}
      </div>

      {hidden.length > 0 && (
        <details className="group rounded-2xl border border-dashed border-border bg-muted/30" data-testid="section-hidden-plans">
          <summary className="cursor-pointer list-none flex items-center justify-between px-5 py-3.5 text-sm font-semibold" data-testid="button-toggle-hidden-plans">
            <span>Hidden plans <span className="ml-1 text-muted-foreground font-normal">({hidden.length}) not shown on public pricing</span></span>
            <span className="text-xs text-muted-foreground group-open:hidden">Show</span><span className="text-xs text-muted-foreground hidden group-open:inline">Hide</span>
          </summary>
          <div className="px-5 pb-5 grid md:grid-cols-2 xl:grid-cols-3 gap-4">
            {hidden.map((p) => isPaid(p) ? (
              <PaidPlanCard key={p.id} plan={p} extras={resolved.perPlan[p.plan_key] ?? []} featured={false} locked={locked} dragEnabled={false}
                onEdit={() => setEditor({ kind: "plan", id: p.id })} onChanged={refreshPlans} />
            ) : (
              <div key={p.id} className="md:col-span-2 xl:col-span-3">
                <EnterpriseCard plan={p} features={resolved.perPlan[p.plan_key] ?? []} locked={locked}
                  onEdit={() => setEditor({ kind: "plan", id: p.id })} onEditFeatures={() => setEditor({ kind: "enterprise", id: p.id })} onChanged={refreshPlans} />
              </div>
            ))}
          </div>
        </details>
      )}

      {editingPlan && (
        <PlanEditDialog plan={editingPlan} plans={allPlans} extras={resolved.perPlan[editingPlan.plan_key] ?? []} shared={resolved.shared}
          onClose={() => setEditor(null)} />
      )}

      {enterprisePlan && (
        <EnterpriseFeaturesDialog plan={enterprisePlan} plans={allPlans} features={resolved.perPlan[enterprisePlan.plan_key] ?? []}
          onClose={() => setEditor(null)} />
      )}

      <CreatePlanDialog open={showCreate} onClose={() => setShowCreate(false)}
        onCreated={() => { setShowCreate(false); refreshPlans(); }} />
    </div>
  );
}
