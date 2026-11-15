import { useEffect, useRef, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Edit, Check, X, Save, Plus, GripVertical, Globe, FlaskConical } from "lucide-react";
import {
  DndContext,
  PointerSensor,
  KeyboardSensor,
  useSensor,
  useSensors,
  closestCenter,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  rectSortingStrategy,
  verticalListSortingStrategy,
  sortableKeyboardCoordinates,
  useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { ScrollArea } from "@/components/ui/scroll-area";
import { cn } from "@/lib/utils";

const API = "/api";

function useAuthHeaders(): Record<string, string> {
  return {};
}

type Plan = {
  id: string;
  plan_key: string;
  name: string;
  monthly_price: string | null;
  annual_price: string | null;
  description: string;
  features: string[];
  badge: string | null;
  sort_order: number;
  is_active: boolean;
  is_trial: boolean;
  visible_countries: string[];
  tenants: number;
};

type FeatureItem = { id: string; text: string };

const PLAN_COLORS: Record<string, string> = {
  starter: "bg-gray-100 text-gray-700",
  professional: "bg-primary/10 text-primary",
  enterprise: "bg-purple-100 text-purple-700",
};

// ISO 3166-1 alpha-2 country list (comprehensive)
const COUNTRIES: { code: string; name: string }[] = [
  { code: "AE", name: "United Arab Emirates" },
  { code: "SA", name: "Saudi Arabia" },
  { code: "KW", name: "Kuwait" },
  { code: "QA", name: "Qatar" },
  { code: "BH", name: "Bahrain" },
  { code: "OM", name: "Oman" },
  { code: "EG", name: "Egypt" },
  { code: "JO", name: "Jordan" },
  { code: "LB", name: "Lebanon" },
  { code: "IQ", name: "Iraq" },
  { code: "YE", name: "Yemen" },
  { code: "SY", name: "Syria" },
  { code: "PS", name: "Palestine" },
  { code: "MA", name: "Morocco" },
  { code: "TN", name: "Tunisia" },
  { code: "DZ", name: "Algeria" },
  { code: "LY", name: "Libya" },
  { code: "SD", name: "Sudan" },
  { code: "PK", name: "Pakistan" },
  { code: "IN", name: "India" },
  { code: "BD", name: "Bangladesh" },
  { code: "PH", name: "Philippines" },
  { code: "TR", name: "Turkey" },
  { code: "IR", name: "Iran" },
  { code: "GB", name: "United Kingdom" },
  { code: "US", name: "United States" },
  { code: "CA", name: "Canada" },
  { code: "AU", name: "Australia" },
  { code: "DE", name: "Germany" },
  { code: "FR", name: "France" },
  { code: "IT", name: "Italy" },
  { code: "ES", name: "Spain" },
  { code: "NL", name: "Netherlands" },
  { code: "SE", name: "Sweden" },
  { code: "NO", name: "Norway" },
  { code: "CH", name: "Switzerland" },
  { code: "SG", name: "Singapore" },
  { code: "MY", name: "Malaysia" },
  { code: "ID", name: "Indonesia" },
  { code: "NG", name: "Nigeria" },
  { code: "KE", name: "Kenya" },
  { code: "ZA", name: "South Africa" },
  { code: "GH", name: "Ghana" },
  { code: "ET", name: "Ethiopia" },
  { code: "TZ", name: "Tanzania" },
  { code: "UG", name: "Uganda" },
  { code: "BR", name: "Brazil" },
  { code: "MX", name: "Mexico" },
  { code: "AR", name: "Argentina" },
  { code: "CO", name: "Colombia" },
  { code: "JP", name: "Japan" },
  { code: "CN", name: "China" },
  { code: "KR", name: "South Korea" },
  { code: "RU", name: "Russia" },
  { code: "UA", name: "Ukraine" },
  { code: "PL", name: "Poland" },
].sort((a, b) => a.name.localeCompare(b.name));

const COUNTRY_MAP: Record<string, string> = Object.fromEntries(COUNTRIES.map((c) => [c.code, c.name]));

let _featureIdCounter = 0;
function newFeatureId() {
  _featureIdCounter += 1;
  return `f_${Date.now().toString(36)}_${_featureIdCounter}`;
}

/* ───────────────────────────────────────────────────────────
   Country Multi-Select Picker
─────────────────────────────────────────────────────────── */
function CountryPicker({
  value,
  onChange,
}: {
  value: string[];
  onChange: (v: string[]) => void;
}) {
  const [open, setOpen] = useState(false);

  function toggle(code: string) {
    if (value.includes(code)) onChange(value.filter((c) => c !== code));
    else onChange([...value, code]);
  }

  return (
    <div className="space-y-1.5">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            className="w-full flex items-center gap-2 h-8 px-3 rounded-md border border-input bg-background text-sm text-left hover:bg-muted/50 transition-colors"
          >
            <Globe className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
            {value.length === 0 ? (
              <span className="text-muted-foreground">All countries (global)</span>
            ) : (
              <span className="truncate">{value.length} countr{value.length === 1 ? "y" : "ies"} selected</span>
            )}
          </button>
        </PopoverTrigger>
        <PopoverContent className="w-64 p-0" align="start">
          <Command>
            <CommandInput placeholder="Search countries…" className="h-8 text-sm" />
            <CommandList>
              <CommandEmpty>No country found.</CommandEmpty>
              <CommandGroup>
                <ScrollArea className="h-52">
                  {COUNTRIES.map((c) => (
                    <CommandItem
                      key={c.code}
                      value={c.name}
                      onSelect={() => toggle(c.code)}
                      className="flex items-center gap-2 cursor-pointer text-sm py-1.5"
                    >
                      <div className={cn(
                        "flex h-4 w-4 items-center justify-center rounded-sm border border-primary shrink-0",
                        value.includes(c.code) ? "bg-primary text-primary-foreground" : "opacity-50"
                      )}>
                        {value.includes(c.code) && <Check className="h-3 w-3" />}
                      </div>
                      <span className="font-mono text-[10px] text-muted-foreground w-6 shrink-0">{c.code}</span>
                      <span className="truncate">{c.name}</span>
                    </CommandItem>
                  ))}
                </ScrollArea>
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>

      {value.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {value.map((code) => (
            <span
              key={code}
              className="inline-flex items-center gap-0.5 text-[10px] bg-muted rounded px-1.5 py-0.5"
            >
              <span className="font-mono font-semibold">{code}</span>
              <button type="button" onClick={() => toggle(code)} className="text-muted-foreground hover:text-destructive ml-0.5">
                <X className="w-2.5 h-2.5" />
              </button>
            </span>
          ))}
          <button
            type="button"
            onClick={() => onChange([])}
            className="text-[10px] text-muted-foreground hover:text-destructive underline"
          >
            clear all
          </button>
        </div>
      )}
    </div>
  );
}

/* ───────────────────────────────────────────────────────────
   Create Plan Dialog
─────────────────────────────────────────────────────────── */
function CreatePlanDialog({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: () => void;
}) {
  const [name, setName] = useState("");
  const [monthly, setMonthly] = useState("");
  const [annual, setAnnual] = useState("");
  const [description, setDescription] = useState("");
  const [badge, setBadge] = useState("");
  const [isTrial, setIsTrial] = useState(true);
  const [countries, setCountries] = useState<string[]>([]);
  const [features, setFeatures] = useState<FeatureItem[]>([]);
  const [newFeature, setNewFeature] = useState("");
  const [saving, setSaving] = useState(false);

  const planKey = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");

  function reset() {
    setName(""); setMonthly(""); setAnnual(""); setDescription("");
    setBadge(""); setIsTrial(true); setCountries([]); setFeatures([]); setNewFeature("");
  }

  function handleClose() { reset(); onClose(); }

  function addFeature() {
    const t = newFeature.trim();
    if (!t) return;
    setFeatures([...features, { id: newFeatureId(), text: t }]);
    setNewFeature("");
  }

  async function handleCreate() {
    if (!name.trim()) { toast.error("Plan name is required."); return; }
    setSaving(true);
    try {
      const res = await fetch(`${API}/admin/plans`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          name: name.trim(),
          monthly_price: monthly === "" ? null : Number(monthly),
          annual_price: annual === "" ? null : Number(annual),
          description,
          features: features.map((f) => f.text),
          badge: badge || null,
          is_trial: isTrial,
          visible_countries: countries,
          is_active: true,
        }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || `Failed (${res.status})`);
      }
      toast.success("Plan created successfully.");
      reset();
      onCreated();
    } catch (err: any) {
      toast.error(err.message || "Could not create plan.");
    } finally {
      setSaving(false);
    }
  }

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  function handleFeatureDragEnd(e: DragEndEvent) {
    const { active, over } = e;
    if (!over || active.id === over.id) return;
    const oldIndex = features.findIndex((f) => f.id === active.id);
    const newIndex = features.findIndex((f) => f.id === over.id);
    if (oldIndex < 0 || newIndex < 0) return;
    setFeatures(arrayMove(features, oldIndex, newIndex));
  }

  return (
    <Dialog open={open} onOpenChange={(v) => !v && handleClose()}>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Create New Plan</DialogTitle>
        </DialogHeader>

        <div className="space-y-4 pt-1">
          <div>
            <label className="text-[11px] font-medium text-muted-foreground uppercase tracking-wide">Plan Name *</label>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Trial Plan" className="mt-1 h-8 text-sm" />
            {planKey && (
              <p className="text-[10px] text-muted-foreground mt-0.5">Key: <span className="font-mono">{planKey}</span></p>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-[11px] font-medium text-muted-foreground uppercase tracking-wide">Monthly ($)</label>
              <Input type="number" value={monthly} onChange={(e) => setMonthly(e.target.value)} placeholder="Free / 0" className="mt-1 h-8 text-sm" />
            </div>
            <div>
              <label className="text-[11px] font-medium text-muted-foreground uppercase tracking-wide">Annual ($)</label>
              <Input type="number" value={annual} onChange={(e) => setAnnual(e.target.value)} placeholder="Optional" className="mt-1 h-8 text-sm" />
            </div>
          </div>

          <div>
            <label className="text-[11px] font-medium text-muted-foreground uppercase tracking-wide">Description</label>
            <Textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={2} className="mt-1 text-sm resize-none" placeholder="Short description shown on the pricing page" />
          </div>

          <div>
            <label className="text-[11px] font-medium text-muted-foreground uppercase tracking-wide">Badge</label>
            <Input value={badge} onChange={(e) => setBadge(e.target.value)} placeholder="e.g. Limited Time" className="mt-1 h-8 text-sm" />
          </div>

          {/* Trial toggle */}
          <div className="flex items-center justify-between rounded-lg border border-border p-3">
            <div className="flex items-center gap-2">
              <FlaskConical className="w-4 h-4 text-amber-500" />
              <div>
                <p className="text-sm font-medium">Trial Plan</p>
                <p className="text-[11px] text-muted-foreground">Shows a "Trial" badge on the pricing page</p>
              </div>
            </div>
            <Switch checked={isTrial} onCheckedChange={setIsTrial} />
          </div>

          {/* Country visibility */}
          <div>
            <label className="text-[11px] font-medium text-muted-foreground uppercase tracking-wide block mb-1">
              Country Visibility
            </label>
            <p className="text-[11px] text-muted-foreground mb-1.5">
              Leave empty to show in all countries. Select specific countries to restrict visibility.
            </p>
            <CountryPicker value={countries} onChange={setCountries} />
          </div>

          {/* Features */}
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-[11px] font-medium text-muted-foreground uppercase tracking-wide">Features</label>
              <span className="text-[10px] text-muted-foreground">drag to reorder</span>
            </div>
            <p className="text-[11px] text-muted-foreground mb-1.5">Any feature containing "job(s) per month" (e.g. Up to 30 jobs per month) is shown as the plan&apos;s job allowance, wherever it sits in the list. Features listed on every paid plan appear in the shared "Everything you need is included" panel; features unique to this plan appear on its own pricing card.</p>
            <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleFeatureDragEnd}>
              <SortableContext items={features.map((f) => f.id)} strategy={verticalListSortingStrategy}>
                <div className="space-y-1">
                  {features.map((f) => (
                    <SortableFeatureRow key={f.id} id={f.id} label={f.text} onRemove={() => setFeatures(features.filter((x) => x.id !== f.id))} />
                  ))}
                </div>
              </SortableContext>
            </DndContext>
            <div className="flex gap-1.5 mt-1">
              <Input
                value={newFeature}
                onChange={(e) => setNewFeature(e.target.value)}
                placeholder="Add feature…"
                className="h-7 text-xs flex-1"
                onKeyDown={(e) => e.key === "Enter" && addFeature()}
              />
              <Button size="sm" variant="outline" className="h-7 px-2" onClick={addFeature}>
                <Plus className="w-3 h-3" />
              </Button>
            </div>
          </div>

          <div className="flex gap-2 pt-2">
            <Button className="flex-1 gap-1" onClick={handleCreate} disabled={saving}>
              <Save className="w-3 h-3" />{saving ? "Creating…" : "Create Plan"}
            </Button>
            <Button variant="outline" onClick={handleClose}>Cancel</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/* ───────────────────────────────────────────────────────────
   Main Page
─────────────────────────────────────────────────────────── */
export default function PlansPage() {
  const qc = useQueryClient();
  const authHeaders = useAuthHeaders();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [orderedPlans, setOrderedPlans] = useState<Plan[]>([]);
  const [showCreate, setShowCreate] = useState(false);
  const previousPlansRef = useRef<Plan[] | null>(null);

  const { data, isLoading } = useQuery<{ plans: Plan[] }>({
    queryKey: ["admin-plans"],
    queryFn: () =>
      fetch(`${API}/admin/plans`, { headers: authHeaders, credentials: "include" }).then((r) => r.json()),
  });

  useEffect(() => {
    if (data?.plans && !reorderMut.isPending) setOrderedPlans(data.plans);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data?.plans]);

  const reorderMut = useMutation({
    mutationFn: async (orderedIds: string[]) => {
      const res = await fetch(`${API}/admin/plans/reorder`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ ids: orderedIds }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || `Reorder failed (${res.status})`);
      }
      return res.json();
    },
    onError: (err: Error) => {
      if (previousPlansRef.current) setOrderedPlans(previousPlansRef.current);
      toast.error(err.message || "Could not save the new order. Please try again.");
    },
    onSettled: () => {
      previousPlansRef.current = null;
      qc.invalidateQueries({ queryKey: ["admin-plans"] });
    },
  });

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  function handleDragEnd(e: DragEndEvent) {
    const { active, over } = e;
    if (!over || active.id === over.id) return;
    const oldIndex = orderedPlans.findIndex((p) => p.id === active.id);
    const newIndex = orderedPlans.findIndex((p) => p.id === over.id);
    if (oldIndex < 0 || newIndex < 0) return;
    const next = arrayMove(orderedPlans, oldIndex, newIndex);
    previousPlansRef.current = orderedPlans;
    setOrderedPlans(next);
    reorderMut.mutate(next.map((p) => p.id));
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="page-title">Plans Catalog</h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            Manage subscription plans and pricing. Drag to reorder. Plans can be restricted to specific countries.
          </p>
        </div>
        <div className="flex items-center gap-3">
          {reorderMut.isPending && (
            <span className="text-xs text-muted-foreground">Saving order…</span>
          )}
          <Button size="sm" className="gap-1.5" onClick={() => setShowCreate(true)}>
            <Plus className="w-3.5 h-3.5" />
            New Plan
          </Button>
        </div>
      </div>

      {isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          {[1, 2, 3].map((i) => (
            <div key={i} className="bg-card border border-border rounded-xl h-64 animate-pulse" />
          ))}
        </div>
      ) : editingId ? (
        /* When editing, skip the outer DnD entirely so the inner feature DndContext
           inside EditPlanCard doesn't conflict with a parent DndContext. */
        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          {orderedPlans.map((plan) =>
            editingId === plan.id ? (
              <EditPlanCard
                key={plan.id}
                plan={plan}
                authHeaders={authHeaders}
                onDone={() => {
                  setEditingId(null);
                  qc.invalidateQueries({ queryKey: ["admin-plans"] });
                }}
                onCancel={() => setEditingId(null)}
              />
            ) : (
              <PlanCard
                key={plan.id}
                plan={plan}
                onEdit={() => setEditingId(plan.id)}
                authHeaders={authHeaders}
                onToggle={() => qc.invalidateQueries({ queryKey: ["admin-plans"] })}
              />
            )
          )}
        </div>
      ) : (
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
          <SortableContext items={orderedPlans.map((p) => p.id)} strategy={rectSortingStrategy}>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
              {orderedPlans.map((plan) => (
                <SortablePlanCard
                  key={plan.id}
                  plan={plan}
                  onEdit={() => setEditingId(plan.id)}
                  authHeaders={authHeaders}
                  onToggle={() => qc.invalidateQueries({ queryKey: ["admin-plans"] })}
                />
              ))}
            </div>
          </SortableContext>
        </DndContext>
      )}

      <CreatePlanDialog
        open={showCreate}
        onClose={() => setShowCreate(false)}
        onCreated={() => {
          setShowCreate(false);
          qc.invalidateQueries({ queryKey: ["admin-plans"] });
        }}
      />
    </div>
  );
}

/* ───────────────────────────────────────────────────────────
   Sortable plan card wrapper
─────────────────────────────────────────────────────────── */
function SortablePlanCard(props: {
  plan: Plan;
  onEdit: () => void;
  authHeaders: Record<string, string>;
  onToggle: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: props.plan.id });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
    zIndex: isDragging ? 10 : undefined,
  };

  return (
    <div ref={setNodeRef} style={style}>
      <PlanCard {...props} dragHandleProps={{ attributes, listeners }} />
    </div>
  );
}

function PlanCard({
  plan,
  onEdit,
  onToggle,
  dragHandleProps,
}: {
  plan: Plan;
  onEdit: () => void;
  authHeaders: Record<string, string>;
  onToggle: () => void;
  dragHandleProps?: { attributes: any; listeners: any };
}) {
  const toggleMut = useMutation({
    mutationFn: async () => {
      const res = await fetch(`${API}/admin/plans/${plan.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ is_active: !plan.is_active }),
      });
      if (!res.ok) throw new Error(`Toggle failed (${res.status})`);
      return res.json();
    },
    onError: (err: Error) => toast.error(err.message),
    onSuccess: onToggle,
  });

  const monthlyPrice = plan.monthly_price ? Number(plan.monthly_price) : null;
  const annualPrice = plan.annual_price ? Number(plan.annual_price) : null;

  return (
    <div className="bg-card border border-border rounded-xl overflow-hidden relative flex flex-col">
      {dragHandleProps && (
        <button
          type="button"
          {...dragHandleProps.attributes}
          {...dragHandleProps.listeners}
          aria-label="Drag to reorder plan"
          title="Drag to reorder"
          className="absolute top-3 left-3 z-10 inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground cursor-grab active:cursor-grabbing touch-none"
        >
          <GripVertical className="w-4 h-4" />
        </button>
      )}

      <div className="p-5 border-b border-border">
        <div className="flex items-center justify-between mb-2 pl-8">
          <div className="flex items-center gap-1.5 flex-wrap">
            <Badge
              variant="outline"
              className={cn("text-xs font-semibold capitalize", PLAN_COLORS[plan.plan_key] ?? "bg-gray-100 text-gray-700")}
            >
              {plan.name}
            </Badge>
            {plan.is_trial && (
              <Badge variant="outline" className="text-xs bg-amber-50 text-amber-700 border-amber-200 gap-1">
                <FlaskConical className="w-2.5 h-2.5" />
                Trial
              </Badge>
            )}
          </div>
          <Switch checked={plan.is_active} onCheckedChange={() => toggleMut.mutate()} />
        </div>

        <div className="flex items-baseline gap-1">
          {monthlyPrice !== null ? (
            <>
              <span className="text-3xl font-bold text-foreground tabular-nums">${monthlyPrice}</span>
              <span className="text-sm text-muted-foreground">/month</span>
            </>
          ) : (
            <span className="text-3xl font-bold text-foreground">Custom</span>
          )}
        </div>
        {annualPrice !== null && (
          <p className="text-xs text-muted-foreground mt-1">${annualPrice}/mo billed annually</p>
        )}
        <p className="text-xs text-muted-foreground mt-1">
          {plan.tenants} active tenant{plan.tenants !== 1 ? "s" : ""}
        </p>

        {/* Country restriction */}
        {(plan.visible_countries?.length ?? 0) > 0 && (
          <div className="mt-2 flex items-center gap-1 flex-wrap">
            <Globe className="w-3 h-3 text-muted-foreground shrink-0" />
            {plan.visible_countries.slice(0, 5).map((c) => (
              <span key={c} className="text-[10px] font-mono bg-muted px-1 py-0.5 rounded">{c}</span>
            ))}
            {plan.visible_countries.length > 5 && (
              <span className="text-[10px] text-muted-foreground">+{plan.visible_countries.length - 5}</span>
            )}
          </div>
        )}
      </div>

      <div className="p-5 space-y-2.5 flex-1">
        {plan.features.map((f, i) => (
          <div key={`${i}-${f}`} className="flex items-center gap-2 text-sm">
            <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
            <span className="text-foreground">{f}</span>
          </div>
        ))}
      </div>

      <div className="px-5 pb-4">
        <Button size="sm" variant="outline" className="w-full gap-1" onClick={onEdit}>
          <Edit className="w-3 h-3" />
          Edit plan
        </Button>
      </div>
    </div>
  );
}

/* ───────────────────────────────────────────────────────────
   Edit card with sortable feature list and new fields
─────────────────────────────────────────────────────────── */
function EditPlanCard({
  plan,
  authHeaders,
  onDone,
  onCancel,
}: {
  plan: Plan;
  authHeaders: Record<string, string>;
  onDone: () => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(plan.name);
  const [monthly, setMonthly] = useState(plan.monthly_price ?? "");
  const [annual, setAnnual] = useState(plan.annual_price ?? "");
  const [description, setDescription] = useState(plan.description);
  const [badge, setBadge] = useState(plan.badge ?? "");
  const [isTrial, setIsTrial] = useState(plan.is_trial);
  const [countries, setCountries] = useState<string[]>(plan.visible_countries ?? []);
  const [features, setFeatures] = useState<FeatureItem[]>(() =>
    plan.features.map((text) => ({ id: newFeatureId(), text }))
  );
  const [newFeature, setNewFeature] = useState("");
  const [saving, setSaving] = useState(false);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  async function handleSave() {
    setSaving(true);
    try {
      const res = await fetch(`${API}/admin/plans/${plan.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          name,
          monthly_price: monthly === "" ? null : Number(monthly),
          annual_price: annual === "" ? null : Number(annual),
          description,
          features: features.map((f) => f.text),
          badge: badge || null,
          is_trial: isTrial,
          visible_countries: countries,
        }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || `Save failed (${res.status})`);
      }
      onDone();
    } catch (err: any) {
      toast.error(err.message || "Could not save plan.");
    } finally {
      setSaving(false);
    }
  }

  function addFeature() {
    const trimmed = newFeature.trim();
    if (!trimmed) return;
    setFeatures([...features, { id: newFeatureId(), text: trimmed }]);
    setNewFeature("");
  }

  function handleFeatureDragEnd(e: DragEndEvent) {
    const { active, over } = e;
    if (!over || active.id === over.id) return;
    const oldIndex = features.findIndex((f) => f.id === active.id);
    const newIndex = features.findIndex((f) => f.id === over.id);
    if (oldIndex < 0 || newIndex < 0) return;
    setFeatures(arrayMove(features, oldIndex, newIndex));
  }

  return (
    <div className="bg-card border-2 border-primary rounded-xl overflow-hidden">
      <div className="p-5 border-b border-border space-y-3">
        <div className="flex items-center justify-between">
          <Badge variant="outline" className={cn("text-xs font-semibold capitalize", PLAN_COLORS[plan.plan_key] ?? "bg-gray-100 text-gray-700")}>
            {plan.plan_key}
          </Badge>
          <span className="text-[10px] text-primary font-medium">Editing</span>
        </div>

        <div>
          <label className="text-[11px] font-medium text-muted-foreground uppercase tracking-wide">Name</label>
          <Input value={name} onChange={(e) => setName(e.target.value)} className="mt-1 h-8 text-sm" />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="text-[11px] font-medium text-muted-foreground uppercase tracking-wide">Monthly ($)</label>
            <Input type="number" value={monthly} onChange={(e) => setMonthly(e.target.value)} placeholder="Custom" className="mt-1 h-8 text-sm" />
          </div>
          <div>
            <label className="text-[11px] font-medium text-muted-foreground uppercase tracking-wide">Annual ($)</label>
            <Input type="number" value={annual} onChange={(e) => setAnnual(e.target.value)} placeholder="Custom" className="mt-1 h-8 text-sm" />
          </div>
        </div>

        <div>
          <label className="text-[11px] font-medium text-muted-foreground uppercase tracking-wide">Description</label>
          <Textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={2} className="mt-1 text-sm resize-none" />
        </div>

        <div>
          <label className="text-[11px] font-medium text-muted-foreground uppercase tracking-wide">Badge</label>
          <Input value={badge} onChange={(e) => setBadge(e.target.value)} placeholder="e.g. Most popular" className="mt-1 h-8 text-sm" />
        </div>

        {/* Trial toggle */}
        <div className="flex items-center justify-between rounded-md border border-border px-3 py-2">
          <div className="flex items-center gap-2">
            <FlaskConical className="w-3.5 h-3.5 text-amber-500" />
            <span className="text-sm font-medium">Trial Plan</span>
          </div>
          <Switch checked={isTrial} onCheckedChange={setIsTrial} />
        </div>

        {/* Country visibility */}
        <div>
          <label className="text-[11px] font-medium text-muted-foreground uppercase tracking-wide block mb-1">
            Country Visibility
          </label>
          <CountryPicker value={countries} onChange={setCountries} />
        </div>
      </div>

      <div className="p-5 space-y-2">
        <div className="flex items-center justify-between">
          <label className="text-[11px] font-medium text-muted-foreground uppercase tracking-wide">Features</label>
          <span className="text-[10px] text-muted-foreground">drag to reorder</span>
        </div>
        <p className="text-[11px] text-muted-foreground mb-1.5">Any feature containing "job(s) per month" (e.g. Up to 30 jobs per month) is shown as the plan&apos;s job allowance, wherever it sits in the list. Features listed on every paid plan appear in the shared "Everything you need is included" panel; features unique to this plan appear on its own pricing card.</p>

        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleFeatureDragEnd}>
          <SortableContext items={features.map((f) => f.id)} strategy={verticalListSortingStrategy}>
            <div className="space-y-1">
              {features.map((f) => (
                <SortableFeatureRow key={f.id} id={f.id} label={f.text} onRemove={() => setFeatures(features.filter((x) => x.id !== f.id))} />
              ))}
            </div>
          </SortableContext>
        </DndContext>

        <div className="flex gap-1.5 mt-1">
          <Input
            value={newFeature}
            onChange={(e) => setNewFeature(e.target.value)}
            placeholder="Add feature…"
            className="h-7 text-xs flex-1"
            onKeyDown={(e) => e.key === "Enter" && addFeature()}
          />
          <Button size="sm" variant="outline" className="h-7 px-2" onClick={addFeature}>
            <Plus className="w-3 h-3" />
          </Button>
        </div>
      </div>

      <div className="px-5 pb-4 flex gap-2">
        <Button size="sm" className="flex-1 gap-1" onClick={handleSave} disabled={saving}>
          <Save className="w-3 h-3" />{saving ? "Saving…" : "Save"}
        </Button>
        <Button size="sm" variant="outline" onClick={onCancel}>Cancel</Button>
      </div>
    </div>
  );
}

function SortableFeatureRow({
  id,
  label,
  onRemove,
}: {
  id: string;
  label: string;
  onRemove: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      className="group flex items-center gap-1.5 text-sm py-1 px-1 -mx-1 rounded hover:bg-muted/40"
    >
      <button
        type="button"
        {...attributes}
        {...listeners}
        aria-label="Drag feature"
        className="text-muted-foreground/60 hover:text-foreground cursor-grab active:cursor-grabbing touch-none p-0.5"
      >
        <GripVertical className="w-3.5 h-3.5" />
      </button>
      <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
      <span className="flex-1 text-foreground truncate">{label}</span>
      <button
        type="button"
        onClick={onRemove}
        className="text-muted-foreground hover:text-destructive opacity-0 group-hover:opacity-100 transition-opacity"
        aria-label="Remove feature"
      >
        <X className="w-3 h-3" />
      </button>
    </div>
  );
}
