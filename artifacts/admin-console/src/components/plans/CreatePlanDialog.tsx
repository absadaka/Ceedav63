import { useState } from "react";
import { Check, X, Save, Plus, GripVertical, Globe, FlaskConical } from "lucide-react";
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
  verticalListSortingStrategy,
  sortableKeyboardCoordinates,
  useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { ScrollArea } from "@/components/ui/scroll-area";
import { cn } from "@/lib/utils";
import { priceError } from "@/lib/pricing-content";

const API = "/api";


export type Plan = {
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
  /** Enforced jobs per month; null = unlimited. */
  monthly_job_limit: number | null;
  tenants: number;
};

type FeatureItem = { id: string; text: string };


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
export function CountryPicker({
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
export function CreatePlanDialog({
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
    const pe = priceError("Monthly price", monthly) ?? priceError("Annual price", annual);
    if (pe) { toast.error(pe); return; }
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
              <Input type="number" value={monthly} onChange={(e) => setMonthly(e.target.value)} placeholder="Free / 0" min={0} className="mt-1 h-8 text-sm" data-testid="input-create-monthly" />
            </div>
            <div>
              <label className="text-[11px] font-medium text-muted-foreground uppercase tracking-wide">Annual ($)</label>
              <Input type="number" value={annual} onChange={(e) => setAnnual(e.target.value)} placeholder="Optional" min={0} className="mt-1 h-8 text-sm" data-testid="input-create-annual" />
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
