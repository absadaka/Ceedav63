import { useRef, useState } from "react";
import { GripVertical, Plus, X } from "lucide-react";
import {
  DndContext, PointerSensor, KeyboardSensor, useSensor, useSensors, closestCenter, type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext, arrayMove, verticalListSortingStrategy, sortableKeyboardCoordinates, useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { ICONS, ICON_KEYS, iconFor, inferIcon, type ContentFeature } from "@/lib/pricing-content";

export type EditableFeature = ContentFeature & { id: string };

let seq = 0;
export const withIds = (l: ContentFeature[]): EditableFeature[] =>
  l.map((f) => ({ ...f, id: `cf_${++seq}` }));
export const stripIds = (l: EditableFeature[]): ContentFeature[] => l.map(({ text, icon }) => ({ text, icon }));

export function IconPicker({ value, onChange, testId }: { value: string; onChange: (k: string) => void; testId: string }) {
  const [open, setOpen] = useState(false);
  const Icon = iconFor(value);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" data-testid={testId} title={`Symbol: ${ICONS[value]?.label ?? value}`}
          className="grid place-items-center w-8 h-8 rounded-lg bg-primary/[.08] text-primary hover:bg-primary/15 ring-offset-1 focus-visible:ring-2 ring-primary/40 transition-colors shrink-0">
          <Icon className="w-4 h-4" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-[232px] p-2" align="start">
        <p className="px-1 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Feature symbol</p>
        <div className="grid grid-cols-5 gap-1">
          {ICON_KEYS.map((k) => {
            const I = ICONS[k].Icon;
            return (
              <button key={k} type="button" title={ICONS[k].label} data-testid={`${testId}-option-${k}`}
                onClick={() => { onChange(k); setOpen(false); }}
                className={cn("grid place-items-center h-9 rounded-md transition-colors",
                  k === value ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-primary/10 hover:text-primary")}>
                <I className="w-4 h-4" />
              </button>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function Row({ item, prefix, index, onChange, onRemove }: {
  item: EditableFeature; prefix: string; index: number;
  onChange: (f: EditableFeature) => void; onRemove: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: item.id });
  return (
    <div ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.6 : 1 }}
      className={cn("group flex items-center gap-2 rounded-lg border border-transparent px-1 py-1 hover:border-border hover:bg-card", isDragging && "bg-card border-border shadow-md z-10 relative")}
      data-testid={`row-${prefix}-${index}`}>
      <button type="button" {...attributes} {...listeners} aria-label="Drag to reorder" data-testid={`handle-${prefix}-${index}`}
        className="p-0.5 text-muted-foreground/50 hover:text-foreground cursor-grab active:cursor-grabbing touch-none">
        <GripVertical className="w-3.5 h-3.5" />
      </button>
      <IconPicker value={item.icon} onChange={(icon) => onChange({ ...item, icon })} testId={`button-icon-${prefix}-${index}`} />
      <Input value={item.text} onChange={(e) => onChange({ ...item, text: e.target.value })}
        className="h-8 text-[13px] flex-1 border-transparent bg-transparent shadow-none hover:border-input focus-visible:bg-background"
        data-testid={`input-${prefix}-${index}`} />
      <button type="button" onClick={onRemove} aria-label="Remove feature" data-testid={`button-remove-${prefix}-${index}`}
        className="p-1 rounded text-muted-foreground/60 hover:text-destructive hover:bg-destructive/10 transition-colors">
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}

export function FeatureListEditor({ items, onChange, prefix, placeholder = "Add a feature" }: {
  items: EditableFeature[]; onChange: (l: EditableFeature[]) => void; prefix: string; placeholder?: string;
}) {
  const [draft, setDraft] = useState("");
  const [draftIcon, setDraftIcon] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  function add() {
    const t = draft.trim();
    if (!t) return;
    onChange([...items, ...withIds([{ text: t, icon: draftIcon ?? inferIcon(t) }])]);
    setDraft(""); setDraftIcon(null);
    inputRef.current?.focus();
  }
  function onDragEnd(e: DragEndEvent) {
    const { active, over } = e;
    if (!over || active.id === over.id) return;
    const a = items.findIndex((f) => f.id === active.id), b = items.findIndex((f) => f.id === over.id);
    if (a >= 0 && b >= 0) onChange(arrayMove(items, a, b));
  }

  return (
    <div className="space-y-1.5">
      {items.length === 0 && (
        <p className="text-[12px] text-muted-foreground rounded-lg border border-dashed border-border px-3 py-4 text-center" data-testid={`status-${prefix}-empty`}>
          No features yet. Add the first one below.
        </p>
      )}
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <SortableContext items={items.map((f) => f.id)} strategy={verticalListSortingStrategy}>
          {items.map((f, i) => (
            <Row key={f.id} item={f} index={i} prefix={prefix}
              onChange={(n) => onChange(items.map((x) => (x.id === f.id ? n : x)))}
              onRemove={() => onChange(items.filter((x) => x.id !== f.id))} />
          ))}
        </SortableContext>
      </DndContext>
      <div className="flex items-center gap-2 pl-6 pt-1">
        <IconPicker value={draftIcon ?? inferIcon(draft)} onChange={setDraftIcon} testId={`button-icon-${prefix}-new`} />
        <Input ref={inputRef} value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={placeholder}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }}
          className="h-8 text-[13px] flex-1" data-testid={`input-${prefix}-new`} />
        <Button type="button" size="sm" variant="outline" className="h-8 gap-1" onClick={add} disabled={!draft.trim()} data-testid={`button-add-${prefix}`}>
          <Plus className="w-3.5 h-3.5" /> Add
        </Button>
      </div>
    </div>
  );
}
