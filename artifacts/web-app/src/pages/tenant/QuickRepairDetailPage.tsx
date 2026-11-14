import { JobWorkTimer, type WorkTimeLog } from "@/components/JobWorkTimer";
import {
  ArrowLeft, Zap, User, Car, Plus,
  Trash2, Package, CheckCircle2,
  Search, Wrench, Receipt, Send, Phone, Mail, CreditCard, RefreshCw, Download,
  AlertTriangle, Wallet, Globe,
} from "lucide-react";
import { useState, useEffect, useRef, useCallback } from "react";
import { useDistanceUnit } from "@/hooks/useSettings";
import { createPortal } from "react-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useParams, useLocation } from "wouter";
import { Button }   from "@/components/ui/button";
import { Badge }    from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Input }    from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label }    from "@/components/ui/label";
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import { cn }       from "@/lib/utils";
import { statusClass, statusLabel } from "@/lib/status";
import { toast }    from "sonner";
import { channelArray, showSendResult } from "@/components/DocumentMessaging";
import { getSession } from "@/hooks/useAuth";
import { getTenantSlug } from "@/lib/tenant";
import { ReportEntry } from "@/components/completion-report/CompletionReportDialog";
const TENANT = getTenantSlug();
const API     = import.meta.env.BASE_URL.replace(/\/$/, "");

const QR_FLOW = [
  { key: "new",       label: "New" },
  { key: "on_hold",   label: "Inspection" },
  { key: "in_progress", label: "Work Started" },
  { key: "completed", label: "Work Done" },
  { key: "invoiced",  label: "Invoiced" },
  { key: "paid",      label: "Paid" },
];

function fmtDate(d: string | null) {
  if (!d) return "—";
  return new Date(d).toLocaleDateString("en-AE", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

function fmtAed(val: string | number | null) {
  return `AED ${parseFloat(String(val ?? 0)).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

interface JobDetail {
  id: string; ref: string; seq: number; type: string | null; status: string; priority: string;
  bay: string | null; started_at: string | null; completed_at: string | null;
  mileage_in: string | null; mileage_out: string | null;
  customer_concern: string | null; technician_note: string | null;
  internal_note: string | null;
  created_at: string; updated_at: string;
  client_id: string | null; client_name: string | null; client_phone: string | null; client_email: string | null;
  vehicle_id: string | null; plate_number: string | null; make: string | null; model: string | null;
  year: string | null; color: string | null;
  advisor_id: string | null; advisor_name: string | null;
  technician_id: string | null; technician_name: string | null;
  quotation_id: string | null; booking_id: string | null;
}

interface Part {
  id: string; sort_order: number; part_number: string | null;
  description: string; qty: string; unit_price: string; line_total: string;
}

interface TechNote {
  id: string; note: string; type: string;
  created_by: string | null; created_by_name: string | null; created_at: string;
}

interface HistoryEntry {
  id: string; from_status: string | null; to_status: string;
  note: string | null; changed_by_name: string | null; created_at: string;
}

const TYPE_META: Record<string, { label: string; cls: string }> = {
  labour:     { label: "Labour",     cls: "bg-blue-100 text-blue-700 border-blue-200" },
  part:       { label: "Part",       cls: "bg-green-100 text-green-700 border-green-200" },
  consumable: { label: "Consumable", cls: "bg-yellow-100 text-yellow-700 border-yellow-200" },
  sublet:     { label: "Sublet",     cls: "bg-purple-100 text-purple-700 border-purple-200" },
  package:    { label: "Package",    cls: "bg-indigo-100 text-indigo-700 border-indigo-200" },
  service:    { label: "Service",    cls: "bg-cyan-100 text-cyan-700 border-cyan-200" },
};

function CatalogDropdown({
  items, anchorRef, onSelect, onClose,
}: {
  items: any[];
  anchorRef: React.RefObject<HTMLDivElement>;
  onSelect: (item: any) => void;
  onClose: () => void;
}) {
  const [rect, setRect] = useState<DOMRect | null>(null);
  useEffect(() => {
    if (anchorRef.current) setRect(anchorRef.current.getBoundingClientRect());
  }, [anchorRef]);
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose]);
  if (!rect) return null;
  const style: React.CSSProperties = {
    position: "fixed", top: rect.bottom + 6, left: rect.left, width: rect.width, zIndex: 9999,
  };
  return createPortal(
    <div style={style} className="rounded-xl border border-border bg-popover shadow-2xl overflow-hidden">
      <div className="max-h-72 overflow-y-auto">
        {items.length === 0 ? (
          <div className="px-4 py-6 text-center text-sm text-muted-foreground">No catalog items match your search</div>
        ) : (
          items.map((item: any) => {
            const tm = TYPE_META[item.type] ?? { label: item.type ?? "Item", cls: "bg-gray-100 text-gray-600 border-gray-200" };
            const price = item.unit_price ? `AED ${parseFloat(item.unit_price).toFixed(2)}` : null;
            return (
              <button
                key={item.id}
                type="button"
                onMouseDown={e => { e.preventDefault(); onSelect(item); }}
                className="w-full flex items-center gap-3 px-3 py-2.5 hover:bg-accent/60 text-left border-b border-border/40 last:border-0 transition-colors"
              >
                <span className={`shrink-0 text-[10px] font-semibold px-1.5 py-0.5 rounded border ${tm.cls}`}>
                  {tm.label}
                </span>
                <span className="flex-1 min-w-0">
                  <span className="block text-sm font-medium truncate">{item.name}</span>
                  {item.sku && <span className="block text-xs text-muted-foreground font-mono mt-0.5">{item.sku}</span>}
                </span>
                {price && <span className="shrink-0 text-sm font-semibold tabular-nums text-foreground">{price}</span>}
              </button>
            );
          })
        )}
      </div>
      {items.length > 0 && (
        <div className="px-3 py-1.5 border-t border-border bg-muted/40 text-[10px] text-muted-foreground text-right">
          {items.length} result{items.length !== 1 ? "s" : ""}
        </div>
      )}
    </div>,
    document.body
  );
}

function AddServiceForm({ jobId, existingParts, onAdded }: { jobId: string; existingParts: any[]; onAdded: () => void }) {
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<{ name: string; sku?: string; unit_price?: string } | null>(null);
  const [qty, setQty] = useState("1");
  const [open, setOpen] = useState(false);
  const anchorRef = useRef<HTMLDivElement>(null);

  const { data: catData } = useQuery({
    queryKey: ["catalog", TENANT],
    queryFn: () => fetch(`${API}/api/settings/catalog?tenant=${TENANT}`).then(r => r.json()),
    staleTime: 60_000,
  });

  const allCatalog: any[] = (catData?.items ?? []).filter((i: any) => i.is_active !== false);
  const filtered = allCatalog.filter(i =>
    !search || i.name.toLowerCase().includes(search.toLowerCase()) || (i.sku ?? "").toLowerCase().includes(search.toLowerCase())
  );

  const pickItem = useCallback((item: any) => {
    setSelected({ name: item.name, sku: item.sku ?? "", unit_price: item.unit_price ?? "0" });
    setSearch(item.name);
    setOpen(false);
  }, []);

  const closeDropdown = useCallback(() => setOpen(false), []);

  const mutation = useMutation({
    mutationFn: () => {
      const desc = (selected?.name ?? search).trim();
      const existing = existingParts.find(p => p.description.toLowerCase() === desc.toLowerCase());
      if (existing) {
        const newQty = (parseFloat(existing.qty) + parseFloat(qty || "1")).toFixed(2);
        return fetch(`${API}/api/jobs/${jobId}/parts/${existing.id}?tenant=${TENANT}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ qty: newQty }),
        }).then(r => { if (!r.ok) throw new Error(); return r.json(); });
      }
      return fetch(`${API}/api/jobs/${jobId}/parts?tenant=${TENANT}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          description: desc,
          part_number: selected?.sku ?? "",
          qty,
          unit_price: selected?.unit_price ?? "0",
        }),
      }).then(r => { if (!r.ok) throw new Error(); return r.json(); });
    },
    onSuccess: () => {
      onAdded();
      setSearch(""); setSelected(null); setQty("1");
      toast.success("Service added");
    },
    onError: () => toast.error("Failed to add service"),
  });

  return (
    <div className="border border-dashed border-primary/30 rounded-lg p-4 mt-3 space-y-3 bg-primary/5" ref={anchorRef}>
      <p className="text-xs font-semibold text-primary/70 uppercase tracking-wide">Add service / part</p>
      <div className="flex items-center gap-2">
        <div className="relative flex-1 min-w-0">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground pointer-events-none" />
          <Input
            className={cn("h-8 text-sm pl-7 pr-3", selected ? "border-green-500 ring-1 ring-green-500/20" : "")}
            placeholder="Search catalog or type custom…"
            value={search}
            onChange={e => { setSearch(e.target.value); setSelected(null); setOpen(true); }}
            onFocus={() => setOpen(true)}
            onBlur={() => setTimeout(() => setOpen(false), 100)}
          />
        </div>
        <Input
          type="number" min="0.01" step="0.01"
          value={qty} onChange={e => setQty(e.target.value)}
          className="h-8 text-sm w-16 shrink-0"
          placeholder="Qty"
        />
        <Button
          size="sm" className="h-8 shrink-0"
          disabled={(!selected && !search.trim()) || mutation.isPending}
          onClick={() => mutation.mutate()}
        >
          {mutation.isPending ? "Adding…" : "Add"}
        </Button>
      </div>
      {open && <CatalogDropdown items={filtered} anchorRef={anchorRef} onSelect={pickItem} onClose={closeDropdown} />}
    </div>
  );
}

function AddManualPartForm({ jobId, existingParts, onAdded }: { jobId: string; existingParts: any[]; onAdded: () => void }) {
  const [description, setDescription] = useState("");
  const [qty, setQty] = useState("1");
  const [price, setPrice] = useState("0");

  const mutation = useMutation({
    mutationFn: () => {
      const desc = description.trim();
      const existing = existingParts.find(p => p.description.toLowerCase() === desc.toLowerCase());
      if (existing) {
        const newQty = (parseFloat(existing.qty) + parseFloat(qty || "1")).toFixed(2);
        return fetch(`${API}/api/jobs/${jobId}/parts/${existing.id}?tenant=${TENANT}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ qty: newQty }),
        }).then(r => { if (!r.ok) throw new Error(); return r.json(); });
      }
      return fetch(`${API}/api/jobs/${jobId}/parts?tenant=${TENANT}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ description: desc, qty, unit_price: price, part_number: "" }),
      }).then(r => { if (!r.ok) throw new Error(); return r.json(); });
    },
    onSuccess: () => {
      onAdded();
      setDescription(""); setQty("1"); setPrice("0");
      toast.success("Part added");
    },
    onError: () => toast.error("Failed to add part"),
  });

  return (
    <div className="border border-dashed border-border rounded-lg p-4 mt-3 space-y-3 bg-muted/20">
      <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Add part manually</p>
      <div className="grid grid-cols-6 gap-3 items-end">
        <div className="col-span-3 space-y-1">
          <Label className="text-xs">Part description *</Label>
          <Input
            className="h-8 text-sm"
            placeholder="e.g. Engine Air Filter"
            value={description}
            onChange={e => setDescription(e.target.value)}
            onKeyDown={e => { if (e.key === "Enter" && description.trim()) mutation.mutate(); }}
          />
        </div>
        <div className="space-y-1">
          <Label className="text-xs">Qty</Label>
          <Input
            type="number" min="0.01" step="0.01"
            value={qty} onChange={e => setQty(e.target.value)}
            className="h-8 text-sm"
          />
        </div>
        <div className="space-y-1">
          <Label className="text-xs">Unit Price</Label>
          <Input
            type="number" min="0" step="0.01"
            value={price} onChange={e => setPrice(e.target.value)}
            className="h-8 text-sm"
          />
        </div>
        <div className="flex items-end">
          <Button size="sm" className="h-8 w-full" disabled={!description.trim() || mutation.isPending} onClick={() => mutation.mutate()}>
            {mutation.isPending ? "Adding…" : "Add"}
          </Button>
        </div>
      </div>
    </div>
  );
}

const PRIORITY_BADGE: Record<string, string> = {
  urgent: "bg-red-100 text-red-700 border-red-300",
  high:   "bg-orange-100 text-orange-700 border-orange-300",
  normal: "bg-blue-50 text-blue-700 border-blue-300",
  low:    "bg-gray-100 text-gray-600 border-gray-300",
};

export default function QuickRepairDetailPage() {
  const { id } = useParams<{ id: string }>();
  const [, navigate] = useLocation();
  const qc = useQueryClient();
  const distanceUnit = useDistanceUnit();

  const { data, isLoading } = useQuery<{
    job: JobDetail; parts: Part[]; history: HistoryEntry[]; statusHistory?: HistoryEntry[]; techNotes: TechNote[]; reportNotes?: TechNote[]; invoices: any[]; timeLogs?: WorkTimeLog[];
    quotation?: { id: string; ref: string; status: string } | null;
  }>({
    queryKey: ["quick-repair", id],
    refetchInterval: 15_000,
    queryFn: () => fetch(`${API}/api/jobs/${id}?tenant=${TENANT}`).then(r => r.json()),
  });

  const job       = data?.job;
  const parts     = data?.parts ?? [];
  const history   = data?.statusHistory ?? data?.history ?? [];
  const techNotes = data?.techNotes ?? [];
  const reportNotes = data?.reportNotes ?? [];
  const invoices  = data?.invoices ?? [];
  const quotation = data?.quotation ?? null;

  const [showAddService, setShowAddService] = useState(false);
  const [showAddManualPart, setShowAddManualPart] = useState(false);
  const [statusDialog, setStatusDialog] = useState(false);
  const [pendingStatus, setPendingStatus] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState("");
  const [noteText, setNoteText] = useState("");
  const [stepAdminDialog, setStepAdminDialog] = useState(false);
  const [stepAdminTarget, setStepAdminTarget] = useState<{ key: string; label: string; direction: "back" | "forward" } | null>(null);
  const [showShareInvoice, setShowShareInvoice] = useState(false);
  const [shareChannels, setShareChannels] = useState({ whatsapp: false, email: false });
  const [markPaidOpen, setMarkPaidOpen] = useState(false);
  const [markPaidMethod, setMarkPaidMethod] = useState("cash");
  const [markPaidPending, setMarkPaidPending] = useState(false);
  const isTechnician = getSession()?.role === "technician";
  const isAdmin = ["owner", "admin"].includes(getSession()?.role ?? "");
  const isFinance = getSession()?.role === "cashier";
  const [activeTab, setActiveTab] = useState("parts");
  const partsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // Technicians may only access the Quotation tab — never auto-switch them to Invoices.
    if (isTechnician) { setActiveTab("parts"); return; }
    if (job?.status === "paid") setActiveTab("invoices");
  }, [job?.status, isTechnician]);

  const deletePartMut = useMutation({
    mutationFn: async (partId: string) => {
      const r = await fetch(`${API}/api/jobs/${id}/parts/${partId}?tenant=${TENANT}`, { method: "DELETE" });
      if (!r.ok) throw new Error("Failed to delete");
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["quick-repair", id] });
      toast.success("Item removed");
    },
    onError: () => toast.error("Failed to remove item"),
  });

  const updatePartPriceMut = useMutation({
    mutationFn: ({ partId, unit_price }: { partId: string; unit_price: string }) =>
      fetch(`${API}/api/jobs/${id}/parts/${partId}?tenant=${TENANT}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ unit_price }),
      }).then(r => { if (!r.ok) throw new Error(); return r.json(); }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["quick-repair", id] }); toast.success("Price updated"); },
    onError: () => toast.error("Failed to update price"),
  });

  const updatePartQtyMut = useMutation({
    mutationFn: ({ partId, qty }: { partId: string; qty: string }) =>
      fetch(`${API}/api/jobs/${id}/parts/${partId}?tenant=${TENANT}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ qty }),
      }).then(r => { if (!r.ok) throw new Error(); return r.json(); }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["quick-repair", id] }); toast.success("Qty updated"); },
    onError: () => toast.error("Failed to update qty"),
  });

  const noteMut = useMutation({
    mutationFn: async (note: string) => {
      const r = await fetch(`${API}/api/jobs/${id}/notes?tenant=${TENANT}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ note, type: "technician" }),
      });
      if (!r.ok) throw new Error("Failed to add note");
      return r.json();
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["quick-repair", id] });
      setNoteText("");
      toast.success("Note added");
    },
    onError: () => toast.error("Failed to add note"),
  });

  const statusMut = useMutation({
    mutationFn: async ({ status, note }: { status: string; note?: string }) => {
      const r = await fetch(`${API}/api/jobs/${id}/status?tenant=${TENANT}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status, note }),
      });
      if (!r.ok) { const d = await r.json(); throw new Error(d.error); }
      return r.json();
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["quick-repair", id] });
      qc.invalidateQueries({ queryKey: ["quick-repairs-kanban"] });
      toast.success("Status updated");
      setStatusDialog(false);
      setPendingStatus(null);
      setStatusNote("");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const deleteMut = useMutation({
    mutationFn: async () => {
      const r = await fetch(`${API}/api/jobs/${id}?tenant=${TENANT}`, { method: "DELETE" });
      if (!r.ok) throw new Error("Failed to delete");
    },
    onSuccess: () => {
      toast.success("Express job deleted");
      navigate("/quick-repairs");
    },
    onError: () => toast.error("Cannot delete this repair"),
  });

  const createInvoiceMutation = useMutation({
    mutationFn: () => fetch(`${API}/api/invoices/from-job/${id}?tenant=${TENANT}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    }).then(r => { if (!r.ok) throw new Error(); return r.json(); }),
    onSuccess: (data) => {
      qc.invalidateQueries({ queryKey: ["quick-repair", id] });
      qc.invalidateQueries({ queryKey: ["invoices"] });
      toast.success(`Invoice ${data.invoice?.ref} created`);
      setActiveTab("invoices");
    },
    onError: () => toast.error("Failed to create invoice"),
  });

  const sendInvoiceMutation = useMutation({
    mutationFn: (request: string | { invoiceId: string; channels: { whatsapp: boolean; email: boolean } }) => fetch(`${API}/api/invoices/${typeof request === "string" ? request : request.invoiceId}/send?tenant=${TENANT}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ channels: typeof request === "string" ? [] : channelArray(request.channels) }),
    }).then(r => { if (!r.ok) throw new Error(); return r.json(); }),
    onSuccess: (result) => {
      qc.invalidateQueries({ queryKey: ["quick-repair", id] });
      qc.invalidateQueries({ queryKey: ["invoices"] });
      if (result.emailSent || result.whatsappSent) {
        statusMut.mutate({ status: "invoiced" });
      }
      qc.invalidateQueries({ queryKey: ["message-log"] });
      showSendResult(result);
    },
    onError: () => toast.error("Failed to send invoice"),
  });

  const syncInvoiceMutation = useMutation({
    mutationFn: (invoiceId: string) => fetch(`${API}/api/invoices/${invoiceId}/sync?tenant=${TENANT}`, {
      method: "POST",
    }).then(async r => { if (!r.ok) { const e = await r.json(); throw new Error(e.error ?? "Failed"); } return r.json(); }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["quick-repair", id] });
      qc.invalidateQueries({ queryKey: ["invoices"] });
      toast.success("Invoice synced with latest parts & prices");
    },
    onError: (e: any) => toast.error(e.message ?? "Failed to sync invoice"),
  });

  function nextStatus() {
    if (!job) return null;
    const idx = QR_FLOW.findIndex(s => s.key === job.status);
    if (idx >= 0 && idx < QR_FLOW.length - 1) return QR_FLOW[idx + 1];
    return null;
  }

  function handleStatusClick(status: string) {
    setPendingStatus(status);
    setStatusNote("");
    setStatusDialog(true);
  }

  function confirmStatus() {
    if (pendingStatus) statusMut.mutate({ status: pendingStatus, note: statusNote || undefined });
  }

  if (isLoading) {
    return (
      <div className="space-y-6">
        <div className="flex items-center gap-3">
          <Skeleton className="h-8 w-8 rounded" />
          <Skeleton className="h-6 w-48" />
        </div>
        <div className="grid grid-cols-3 gap-4">
          {[1,2,3].map(i => <Skeleton key={i} className="h-32 rounded-lg" />)}
        </div>
        <Skeleton className="h-64 rounded-lg" />
      </div>
    );
  }

  if (!job) {
    return (
      <div className="text-center py-20">
        <p className="text-muted-foreground">Express job not found.</p>
        <Button variant="outline" className="mt-4" onClick={() => navigate("/quick-repairs")}>Back to list</Button>
      </div>
    );
  }

  const next = nextStatus();
  const currentStep = QR_FLOW.findIndex(s => s.key === job.status);
  const isFinal = job.status === "paid";
  const partsTotal = parts.reduce((s, p) => s + parseFloat(p.line_total || "0"), 0);

  return (
    <div className="max-w-4xl">
      <JobWorkTimer logs={data?.timeLogs}/>
      <div className="-mx-6 -mt-6 px-6 pt-6 pb-4 bg-white space-y-6">
        {/* Header */}
        <div className="flex items-start justify-between">
          <div className="flex items-center gap-3">
            <Button variant="ghost" size="icon" className="shrink-0" onClick={() => navigate("/quick-repairs")}>
              <ArrowLeft className="w-4 h-4" />
            </Button>
            <div>
              <div className="flex items-center gap-2">
                <Zap className="w-4 h-4 text-amber-500" />
                <h1 className="text-lg font-semibold">{job.ref}</h1>
                <Badge variant="outline" className={cn("text-xs font-medium border", statusClass(job.status))}>
                  {QR_FLOW.find(s => s.key === job.status)?.label ?? statusLabel(job.status)}
                </Badge>
                <Badge variant="outline" className={cn("text-[10px] border", PRIORITY_BADGE[job.priority])}>
                  {job.priority}
                </Badge>
              </div>
              <p className="text-xs text-muted-foreground mt-0.5">
                {quotation && <><span className="font-medium text-foreground">{quotation.ref}</span> · </>}
                Created {fmtDate(job.created_at)}
                {job.completed_at && ` · Completed ${fmtDate(job.completed_at)}`}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            {isAdmin && !isFinance && job.status === "paid" && currentStep > 0 && (
              <Button
                variant="outline"
                size="sm"
                className="gap-1.5"
                onClick={() => {
                  const prev = QR_FLOW[currentStep - 1];
                  setStepAdminTarget({ key: prev.key, label: prev.label, direction: "back" });
                  setStepAdminDialog(true);
                }}
              >
                Edit
              </Button>
            )}
            {job.status === "new" && !isFinance && (
              <Button variant="outline" size="sm" className="text-destructive" onClick={() => { if (confirm("Delete this Express job?")) deleteMut.mutate(); }}>
                <Trash2 className="w-3.5 h-3.5 mr-1" />Delete
              </Button>
            )}
          </div>
        </div>
      </div>

      <div className="-mx-6 h-6 bg-gradient-to-b from-white to-[#f2f3ff]" />

      <div className="-mx-6 -mb-6 px-6 pb-6 bg-[#f2f3ff] space-y-6">

      {/* Progress tracker */}
      <div className={cn(
        "rounded-xl border bg-gradient-to-br px-5 pt-4 pb-5 shadow-sm overflow-hidden relative",
        isFinal ? "border-[#00d492]/30 from-[#00d492]/5 via-background to-[#00d492]/5" : "border-border from-background via-background to-muted/20"
      )}>
        <div className={cn("absolute inset-0 pointer-events-none opacity-[0.03]", isFinal ? "bg-[radial-gradient(circle_at_60%_50%,_#00d492_0%,_transparent_70%)]" : "bg-[radial-gradient(circle_at_60%_50%,_hsl(var(--primary))_0%,_transparent_70%)]")} />
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2">
            <div className={cn("w-1 h-4 rounded-full", isFinal ? "bg-[#00d492]" : "bg-primary/60")} />
            <span className="text-[11px] font-semibold uppercase tracking-widest text-muted-foreground">
              Express Flow
            </span>
          </div>
        </div>

        <div className="flex items-start">
          {QR_FLOW.map((step, i) => {
            const isPast = currentStep > i;
            const isCurrent = i === currentStep;
            return (
              <div key={step.key} className="flex items-start flex-1 min-w-0">
                <div className="flex flex-col items-center flex-1 min-w-0">
                  <div className="flex items-center w-full">
                    {i > 0 && (
                      <div className={cn(
                        "flex-1 h-[2px] rounded-full transition-colors duration-500",
                        isFinal ? "bg-[#00d492]" : isPast ? "bg-primary" : isCurrent ? "bg-primary/40" : "bg-border"
                      )} />
                    )}
                    <div className={cn(
                      "w-8 h-8 rounded-full flex items-center justify-center border-2 shrink-0 transition-all duration-300",
                      isFinal
                        ? "bg-[#00d492] border-[#00d492] text-white shadow-sm"
                        : isPast
                        ? "bg-primary border-primary text-primary-foreground shadow-sm"
                        : isCurrent
                        ? "bg-background border-primary text-primary shadow-[0_0_0_4px_hsl(var(--primary)/0.12)]"
                        : "bg-background border-border text-muted-foreground",
                    )}>
                      {isPast || isFinal ? <CheckCircle2 className="w-4 h-4" /> : (
                        <span className={cn("text-[10px] font-bold", isCurrent ? "text-primary" : "text-muted-foreground/60")}>{i + 1}</span>
                      )}
                    </div>
                    {i < QR_FLOW.length - 1 && (
                      <div className={cn(
                        "flex-1 h-[2px] rounded-full transition-colors duration-500",
                        isFinal ? "bg-[#00d492]" : isPast ? "bg-primary" : "bg-border"
                      )} />
                    )}
                  </div>
                  <div className="flex flex-col items-center mt-2 px-1 min-w-0 w-full">
                    <span className={cn(
                      "text-[10px] font-semibold text-center leading-tight truncate w-full transition-colors",
                      isFinal ? "text-[#00d492]" : isCurrent ? "text-primary" : isPast ? "text-foreground/70" : "text-muted-foreground/50",
                    )}>{step.label}</span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
        {next && !isFinance && (
          <div className="mt-4 flex justify-center">
            {next.key === "completed" ? (
              <Button
                size="sm"
                variant="outline"
                className="gap-1.5"
                onClick={() => {
                  partsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
                }}
              >
                Update Work Report
              </Button>
            ) : job.status === "completed" ? (() => {
              const inv = invoices[0];
              const hasInvoice = !!inv;
              const isSent = hasInvoice && inv.status !== "draft";
              return (
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    className="gap-1.5"
                    onClick={() => {
                      if (hasInvoice) {
                        setShareChannels({ whatsapp: false, email: false });
                        setShowShareInvoice(true);
                      } else {
                        createInvoiceMutation.mutate();
                      }
                    }}
                    disabled={createInvoiceMutation.isPending || sendInvoiceMutation.isPending}
                  >
                    {hasInvoice ? <Send className="w-4 h-4" /> : <Receipt className="w-4 h-4" />}
                    {createInvoiceMutation.isPending ? "Creating…" : sendInvoiceMutation.isPending ? "Sending…" : isSent ? "Resend Invoice" : hasInvoice ? "Send Invoice" : "Create Invoice"}
                  </Button>
                </div>
              );
            })() : job.status === "invoiced" ? (() => {
              const inv = invoices[0];
              return (
                <div className="flex gap-2">
                  {inv && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="gap-1.5"
                      onClick={() => {
                        setShareChannels({ whatsapp: false, email: false });
                        setShowShareInvoice(true);
                      }}
                      disabled={sendInvoiceMutation.isPending}
                    >
                      <Send className="w-4 h-4" />
                      {sendInvoiceMutation.isPending ? "Sending…" : "Resend Invoice"}
                    </Button>
                  )}
                  <Button
                    size="sm"
                    className="gap-1.5"
                    onClick={() => { setMarkPaidMethod("cash"); setMarkPaidOpen(true); }}
                    disabled={markPaidPending}
                  >
                    {markPaidPending ? "Recording…" : "Mark as Paid"}
                  </Button>
                </div>
              );
            })() : job.status === "paid" ? (
              <Button
                size="sm"
                className="gap-1.5"
                onClick={() => handleStatusClick(next!.key)}
                disabled={statusMut.isPending}
              >
                {statusMut.isPending ? "Updating…" : "Mark as Delivered"}
              </Button>
            ) : (
              <Button
                size="sm"
                variant="outline"
                className="gap-1.5"
                onClick={() => handleStatusClick(next.key)}
                disabled={statusMut.isPending}
              >
                {statusMut.isPending ? "Updating…" : `Mark as ${next.label}`}
              </Button>
            )}
          </div>
        )}
      </div>

      {reportNotes.length>0&&<section className="rounded-lg border border-border bg-background p-5 space-y-3">
        <h2 className="font-semibold">Work Report</h2>
        <p className="text-sm text-muted-foreground">Included on the customer invoice.</p>
        {reportNotes.map(report=><div key={report.id} className="border-t pt-3">
          <p className="whitespace-pre-wrap">{report.note}</p>
          <p className="mt-2 text-xs text-muted-foreground">{report.created_by_name} · {fmtDate(report.created_at)}</p>
        </div>)}
      </section>}
      {/* Info cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {/* Customer */}
        <div className="bg-background border border-border rounded-lg p-4">
          <div className="flex items-center gap-2 mb-3">
            <User className="w-4 h-4 text-muted-foreground" />
            <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Customer</span>
          </div>
          <p className="text-sm font-medium">{job.client_name ?? "—"}</p>
          {job.client_phone && <p className="text-xs text-muted-foreground mt-1">{job.client_phone}</p>}
          {job.client_email && <p className="text-xs text-muted-foreground">{job.client_email}</p>}
        </div>

        {/* Vehicle */}
        <div className="bg-background border border-border rounded-lg p-4">
          <div className="flex items-center gap-2 mb-3">
            <Car className="w-4 h-4 text-muted-foreground" />
            <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Vehicle</span>
          </div>
          <p className="text-sm font-medium font-mono">{job.plate_number ?? "—"}</p>
          <p className="text-xs text-muted-foreground mt-1">
            {[job.make, job.model, job.year].filter(Boolean).join(" ") || "—"}
            {job.color && ` · ${job.color}`}
          </p>
          {job.mileage_in && <p className="text-xs text-muted-foreground">Mileage: {job.mileage_in} {distanceUnit}</p>}
        </div>

        {/* Assignment */}
        <div className="bg-background border border-border rounded-lg p-4">
          <div className="flex items-center gap-2 mb-3">
            <Zap className="w-4 h-4 text-muted-foreground" />
            <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Repair Info</span>
          </div>
          <div className="space-y-1">
            <p className="text-xs text-muted-foreground">Technician: <span className="text-foreground font-medium">{job.technician_name ?? "Unassigned"}</span></p>
            {job.bay && <p className="text-xs text-muted-foreground">Bay: <span className="text-foreground font-medium">{job.bay}</span></p>}
            <p className="text-xs text-muted-foreground">Parts total: <span className="text-foreground font-medium">{fmtAed(partsTotal)}</span></p>
          </div>
        </div>
      </div>

      {/* Customer concern */}
      {job.customer_concern && (
        <div className="bg-amber-50 border border-amber-200 rounded-lg px-4 py-3">
          <p className="text-xs font-semibold text-amber-800 mb-1">Customer concern</p>
          <p className="text-sm text-amber-900">{job.customer_concern}</p>
        </div>
      )}

      {/* Tabs */}
      <div ref={partsRef}>
      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList>
          <TabsTrigger value="parts" className="gap-1.5"><Package className="w-3.5 h-3.5" />Quotation</TabsTrigger>
          {!isFinance && <TabsTrigger value="report">Job Report</TabsTrigger>}
          {!isTechnician && ["completed", "invoiced", "paid"].includes(job.status) && (
            <TabsTrigger value="invoices" className="gap-1.5"><Receipt className="w-3.5 h-3.5" />Invoices</TabsTrigger>
          )}
        </TabsList>

        <TabsContent value="report" className="mt-4">
          <div className="rounded-lg border border-border bg-background p-4 space-y-2">
            <h3 className="font-semibold">Job Completion Report</h3>
            <p className="text-sm text-muted-foreground">Record completed work and review the report, photos and approval history.</p>
            <ReportEntry jobId={job.id} tenant={TENANT} />
          </div>
        </TabsContent>
        <TabsContent value="parts" className="mt-4 space-y-5">
          {!isFinance && <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              onClick={() => { setShowAddService(true); setShowAddManualPart(false); }}
              className={cn(
                "flex items-center gap-3 rounded-xl border-2 px-5 py-4 text-left transition-colors",
                showAddService ? "border-blue-600 bg-blue-50 dark:bg-blue-950/30" : "border-border hover:border-blue-400 bg-background"
              )}
            >
              <div className="w-9 h-9 rounded-lg bg-blue-100 dark:bg-blue-900/40 flex items-center justify-center shrink-0">
                <Wrench className="w-4 h-4 text-blue-600" />
              </div>
              <div>
                <p className="text-sm font-semibold text-foreground">Add Service</p>
                <p className="text-xs text-muted-foreground">From service catalog</p>
              </div>
            </button>
            <button
              onClick={() => { setShowAddManualPart(true); setShowAddService(false); }}
              className={cn(
                "flex items-center gap-3 rounded-xl border-2 px-5 py-4 text-left transition-colors",
                showAddManualPart ? "border-blue-600 bg-blue-50 dark:bg-blue-950/30" : "border-border hover:border-blue-400 bg-background"
              )}
            >
              <div className="w-9 h-9 rounded-lg bg-orange-100 dark:bg-orange-900/40 flex items-center justify-center shrink-0">
                <Plus className="w-4 h-4 text-orange-600" />
              </div>
              <div>
                <p className="text-sm font-semibold text-foreground">Add Parts</p>
                <p className="text-xs text-muted-foreground">Custom or manual entry</p>
              </div>
            </button>
          </div>}

          {(showAddService || showAddManualPart) && !isFinance && (
            <div>
              {showAddService && (
                <AddServiceForm jobId={id!} existingParts={parts} onAdded={() => {
                  qc.invalidateQueries({ queryKey: ["quick-repair", id] });
                  setShowAddService(false);
                }} />
              )}
              {showAddManualPart && (
                <AddManualPartForm jobId={id!} existingParts={parts} onAdded={() => {
                  qc.invalidateQueries({ queryKey: ["quick-repair", id] });
                  setShowAddManualPart(false);
                }} />
              )}
            </div>
          )}

          {parts.length > 0 && (
            <div className="bg-background border border-border rounded-lg overflow-hidden">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border bg-muted/30">
                    <th className="text-left px-4 py-2.5 text-xs font-medium text-muted-foreground">Item</th>
                    <th className="text-right px-4 py-2.5 text-xs font-medium text-muted-foreground w-16">Qty</th>
                    <th className="text-right px-4 py-2.5 text-xs font-medium text-muted-foreground w-28">Unit Price</th>
                    <th className="text-right px-4 py-2.5 text-xs font-medium text-muted-foreground w-24">Total</th>
                    <th className="w-10" />
                  </tr>
                </thead>
                <tbody>
                  {parts.map(p => (
                    <tr key={p.id} className="border-b border-border last:border-0 group/part">
                      <td className="px-4 py-3">
                        <span className="font-medium">{p.description}</span>
                      </td>
                      <td className="text-right px-4 py-3">
                        <input
                          type="number"
                          min="0.01"
                          step="0.01"
                          defaultValue={parseFloat(p.qty).toFixed(2)}
                          readOnly={isFinance}
                          className="w-16 text-right text-sm bg-transparent border border-transparent rounded px-2 py-1 outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 tabular-nums"
                          onBlur={e => {
                            if (isFinance) return;
                            const val = e.target.value.trim();
                            if (val === "" || isNaN(Number(val)) || parseFloat(val) <= 0) { e.target.value = parseFloat(p.qty).toFixed(2); return; }
                            if (parseFloat(val).toFixed(2) !== parseFloat(p.qty).toFixed(2)) {
                              updatePartQtyMut.mutate({ partId: p.id, qty: val });
                            }
                          }}
                          onKeyDown={e => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
                        />
                      </td>
                      <td className="text-right px-4 py-3">
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          defaultValue={parseFloat(p.unit_price).toFixed(2)}
                          readOnly={isFinance}
                          className="w-24 text-right text-sm bg-transparent border border-transparent rounded px-2 py-1 outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 tabular-nums"
                          onBlur={e => {
                            if (isFinance) return;
                            const val = e.target.value.trim();
                            if (val === "" || isNaN(Number(val))) { e.target.value = parseFloat(p.unit_price).toFixed(2); return; }
                            if (parseFloat(val).toFixed(2) !== parseFloat(p.unit_price).toFixed(2)) {
                              updatePartPriceMut.mutate({ partId: p.id, unit_price: val });
                            }
                          }}
                          onKeyDown={e => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
                        />
                      </td>
                      <td className="text-right px-4 py-3 tabular-nums font-medium">{parseFloat(p.line_total).toFixed(2)}</td>
                      <td className="px-2 py-3">
                        {!isFinance && (
                        <button
                          onClick={() => deletePartMut.mutate(p.id)}
                          className="p-1 hover:bg-destructive/10 rounded transition-colors opacity-0 group-hover/part:opacity-100"
                        >
                          <Trash2 className="w-3.5 h-3.5 text-muted-foreground hover:text-destructive" />
                        </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="bg-background border border-border rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-border">
              <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Technician Notes</span>
            </div>
            {techNotes.length > 0 && (
              <div className="divide-y divide-border">
                {techNotes.map(n => (
                  <div key={n.id} className="px-4 py-3">
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-sm font-medium text-foreground">{n.created_by_name ?? "Technician"}</span>
                      <span className="text-xs text-muted-foreground">{fmtDate(n.created_at)}</span>
                    </div>
                    <p className="text-sm text-muted-foreground">{n.note}</p>
                  </div>
                ))}
              </div>
            )}
            {!isFinance && (
            <div className="px-4 py-3 border-t border-border">
              <Textarea
                placeholder="Add a note about the inspection findings..."
                value={noteText}
                onChange={e => setNoteText(e.target.value)}
                rows={2}
                className="resize-none"
              />
              <div className="flex justify-end mt-2">
                <Button
                  size="sm"
                  onClick={() => { if (noteText.trim()) noteMut.mutate(noteText.trim()); }}
                  disabled={!noteText.trim() || noteMut.isPending}
                >
                  {noteMut.isPending ? "Adding…" : "Add Note"}
                </Button>
              </div>
            </div>
            )}
          </div>
        </TabsContent>

        <TabsContent value="invoices" className="mt-4 space-y-4">
          {invoices.length === 0 ? (
            <div className="border border-border rounded-lg bg-background overflow-hidden">
              <div className="px-4 py-3 border-b border-border bg-muted/30 flex items-center justify-between">
                <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide flex items-center gap-1.5">
                  <Receipt className="w-3.5 h-3.5" />Invoices
                </p>
                <Button
                  size="sm"
                  className="h-7 text-xs gap-1"
                  disabled={createInvoiceMutation.isPending}
                  onClick={() => createInvoiceMutation.mutate()}
                >
                  <Plus className="w-3 h-3" />
                  {createInvoiceMutation.isPending ? "Creating…" : "Create Invoice"}
                </Button>
              </div>
              <div className="px-4 py-8 text-center">
                <Receipt className="w-8 h-8 mx-auto text-muted-foreground/20 mb-2" />
                <p className="text-sm text-muted-foreground/50 italic">No invoices yet</p>
                <p className="text-xs text-muted-foreground/40 mt-1">Create an invoice from this job's parts list</p>
              </div>
            </div>
          ) : (
            invoices.map((inv: any) => {
              const subtotal = parseFloat(inv.subtotal ?? "0");
              const discount = parseFloat(inv.discount ?? "0");
              const taxAmount = parseFloat(inv.tax_amount ?? "0");
              const total = parseFloat(inv.total ?? "0");
              const paid  = parseFloat(inv.paid_amount ?? "0");
              const balance = total - paid;
              const taxRate = parseFloat(inv.tax_rate ?? "5");
              const lines: any[] = inv.lineItems ?? [];
              const pmts: any[] = inv.payments ?? [];
              const statusColor: Record<string, string> = {
                draft:   "bg-slate-100 text-slate-700",
                sent:    "bg-blue-100 text-blue-700",
                partial: "bg-amber-100 text-amber-700",
                paid:    "bg-green-100 text-green-700",
                overdue: "bg-red-100 text-red-700",
                void:    "bg-gray-100 text-gray-500",
              };
              return (
                <div key={inv.id} className="border border-border rounded-lg bg-background overflow-hidden">
                  <div className="px-4 py-3 border-b border-border bg-muted/30 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Receipt className="w-3.5 h-3.5 text-muted-foreground" />
                      <span className="text-sm font-bold text-foreground">{inv.ref}</span>
                      <span className={cn("text-[10px] font-medium px-1.5 py-0.5 rounded-full uppercase", statusColor[inv.status] ?? "bg-gray-100 text-gray-600")}>
                        {inv.status}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-7 gap-1.5 text-xs text-muted-foreground hover:text-foreground"
                        onClick={async () => {
                          try {
                            const r = await fetch(`${API}/api/invoices/${inv.id}/pdf-token?tenant=${TENANT}`);
                            if (!r.ok) throw new Error();
                            const { token } = await r.json();
                            const w = window.open(`${API}/api/invoices/${inv.id}/pdf?tenant=${TENANT}&doc_token=${encodeURIComponent(token)}`, "_blank");
                            if (!w) toast.error("Popup blocked — please allow popups for this site");
                          } catch {
                            toast.error("Failed to generate document link");
                          }
                        }}
                      >
                        <Download className="w-3 h-3" />
                        PDF
                      </Button>
                      {inv.status !== "paid" && inv.status !== "void" && (
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-7 gap-1.5 text-xs text-muted-foreground hover:text-foreground"
                          disabled={syncInvoiceMutation.isPending}
                          onClick={() => syncInvoiceMutation.mutate(inv.id)}
                        >
                          <RefreshCw className={cn("w-3 h-3", syncInvoiceMutation.isPending && "animate-spin")} />
                          Sync
                        </Button>
                      )}
                      <p className="text-[10px] text-muted-foreground">
                        {new Date(inv.created_at).toLocaleDateString("en-AE", { day: "2-digit", month: "short", year: "numeric" })}
                        {inv.due_at && <> · Due {new Date(inv.due_at).toLocaleDateString("en-AE", { day: "2-digit", month: "short" })}</>}
                      </p>
                    </div>
                  </div>

                  {lines.length > 0 && (
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="border-b border-border bg-muted/20 text-muted-foreground">
                            <th className="text-left px-4 py-2 font-medium">#</th>
                            <th className="text-left px-4 py-2 font-medium">Description</th>
                            <th className="text-left px-4 py-2 font-medium">Type</th>
                            <th className="text-right px-4 py-2 font-medium">Qty</th>
                            <th className="text-right px-4 py-2 font-medium">Unit Price</th>
                            <th className="text-right px-4 py-2 font-medium">Total</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border">
                          {lines.map((line: any, idx: number) => (
                            <tr key={line.id} className="hover:bg-muted/10">
                              <td className="px-4 py-2 text-muted-foreground">{idx + 1}</td>
                              <td className="px-4 py-2 text-foreground font-medium">{line.description}</td>
                              <td className="px-4 py-2 text-muted-foreground capitalize">{line.type}</td>
                              <td className="px-4 py-2 text-right text-muted-foreground">{parseFloat(line.qty).toFixed(0)}</td>
                              <td className="px-4 py-2 text-right text-muted-foreground">{parseFloat(line.unit_price).toFixed(2)}</td>
                              <td className="px-4 py-2 text-right font-medium text-foreground">{parseFloat(line.line_total).toFixed(2)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {inv.notes && (
                    <div className="border-t border-border px-4 py-3">
                      <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wide mb-1.5">Technician Notes</p>
                      <p className="text-sm text-foreground whitespace-pre-wrap leading-relaxed">{inv.notes}</p>
                    </div>
                  )}

                  <div className="border-t border-border px-4 py-3">
                    <div className="flex justify-end">
                      <div className="w-56 space-y-1 text-xs">
                        <div className="flex justify-between text-muted-foreground">
                          <span>Subtotal</span>
                          <span>{subtotal.toFixed(2)}</span>
                        </div>
                        {discount > 0 && (
                          <div className="flex justify-between text-muted-foreground">
                            <span>Discount</span>
                            <span>-{discount.toFixed(2)}</span>
                          </div>
                        )}
                        <div className="flex justify-between text-muted-foreground">
                          <span>VAT ({taxRate}%)</span>
                          <span>{taxAmount.toFixed(2)}</span>
                        </div>
                        <div className="flex justify-between font-bold text-sm text-foreground border-t border-border pt-1">
                          <span>Total</span>
                          <span>AED {total.toFixed(2)}</span>
                        </div>
                        {paid > 0 && (
                          <>
                            <div className="flex justify-between text-green-600">
                              <span>Paid</span>
                              <span>-{paid.toFixed(2)}</span>
                            </div>
                            <div className="flex justify-between font-bold text-amber-600">
                              <span>Balance Due</span>
                              <span>AED {balance.toFixed(2)}</span>
                            </div>
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  {inv.stripe_payment_url && inv.status !== "paid" && inv.status !== "void" && (
                    <div className="border-t border-border px-4 py-3 flex items-center gap-2">
                      <CreditCard className="w-3.5 h-3.5 text-muted-foreground" />
                      <span className="text-xs text-muted-foreground">Payment link:</span>
                      <a
                        href={inv.stripe_payment_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-xs text-[#161aff] hover:underline truncate flex-1"
                      >
                        {inv.stripe_payment_url}
                      </a>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-6 px-2 text-xs"
                        onClick={(e) => {
                          e.stopPropagation();
                          navigator.clipboard.writeText(inv.stripe_payment_url);
                          toast.success("Payment link copied");
                        }}
                      >
                        Copy
                      </Button>
                    </div>
                  )}

                  {pmts.length > 0 && (
                    <div className="border-t border-border">
                      <div className="px-4 py-2 bg-muted/20">
                        <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wide">Payments</p>
                      </div>
                      <div className="divide-y divide-border">
                        {pmts.map((pmt: any) => (
                          <div key={pmt.id} className="px-4 py-2 flex items-center justify-between text-xs">
                            <div className="flex items-center gap-2">
                              <span className="capitalize text-muted-foreground">{pmt.method?.replace("_", " ")}</span>
                              {pmt.reference && <span className="text-muted-foreground/60">#{pmt.reference}</span>}
                            </div>
                            <div className="text-right">
                              <span className="font-medium text-green-600">AED {parseFloat(pmt.amount).toFixed(2)}</span>
                              <span className="ml-2 text-muted-foreground/60">{new Date(pmt.paid_at).toLocaleDateString("en-AE", { day: "2-digit", month: "short" })}</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </TabsContent>

      </Tabs>

      {job.status === "new" && !isFinance && (
        <div className="flex justify-center pt-2 pb-4">
          <Button
            size="sm"
            className="gap-1.5"
            onClick={() => handleStatusClick("completed")}
            disabled={statusMut.isPending || (parts.length === 0 && techNotes.length === 0)}
          >
            {statusMut.isPending ? "Updating…" : "Mark as Work Done"}
          </Button>
          {parts.length === 0 && techNotes.length === 0 && (
            <p className="text-xs text-muted-foreground ml-3 self-center">Add at least one part, service or note first</p>
          )}
        </div>
      )}
      </div>

      {/* Status confirmation dialog */}
      <Dialog open={statusDialog} onOpenChange={setStatusDialog}>
        <DialogContent className="sm:max-w-[400px]">
          <DialogHeader>
            <DialogTitle>
              {pendingStatus && (pendingStatus === "completed" ? "Work Report" : `Mark as ${QR_FLOW.find(s => s.key === pendingStatus)?.label}`)}
            </DialogTitle>
            <DialogDescription>
              {pendingStatus === "completed"
                ? "Describe what was done. This report will appear on the invoice."
                : "Add an optional note for this status change."}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <Textarea
              placeholder={pendingStatus === "completed" ? "e.g. Replaced brake pads, topped up oil, test drive completed…" : "Optional note…"}
              value={statusNote}
              onChange={e => setStatusNote(e.target.value)}
              rows={pendingStatus === "completed" ? 4 : 3}
            />
            {pendingStatus === "completed" && (
              <p className="text-xs text-muted-foreground flex items-center gap-1.5">
                <Receipt className="w-3 h-3 shrink-0" />
                This note will be included in the invoice report section.
              </p>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setStatusDialog(false)}>Cancel</Button>
            <Button onClick={confirmStatus} disabled={statusMut.isPending}>
              {statusMut.isPending ? "Updating…" : "Confirm"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Mark as Paid — payment method dialog */}
      <Dialog open={markPaidOpen} onOpenChange={v => { if (!markPaidPending) setMarkPaidOpen(v); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Mark as Paid</DialogTitle>
            <DialogDescription>How did the customer pay?</DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-3 gap-2 py-2">
            {[
              { value: "cash",        label: "Cash",        icon: <Wallet className="w-5 h-5" /> },
              { value: "card",        label: "Credit Card", icon: <CreditCard className="w-5 h-5" /> },
              { value: "online_link", label: "Paid Online", icon: <Globe className="w-5 h-5" /> },
            ].map(m => (
              <button
                key={m.value}
                onClick={() => setMarkPaidMethod(m.value)}
                className={cn(
                  "flex flex-col items-center justify-center gap-2 p-4 rounded-lg border-2 transition-all text-sm font-medium",
                  markPaidMethod === m.value
                    ? "border-[#161aff] bg-[#161aff]/5 text-[#161aff]"
                    : "border-border bg-background text-muted-foreground hover:border-[#161aff]/40 hover:text-foreground"
                )}
              >
                {m.icon}
                {m.label}
              </button>
            ))}
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setMarkPaidOpen(false)} disabled={markPaidPending}>Cancel</Button>
            <Button
              disabled={markPaidPending}
              onClick={async () => {
                const inv = invoices[0];
                if (!inv) {
                  toast.error("No invoice found — please create an invoice first");
                  setMarkPaidOpen(false);
                  return;
                }
                const total = parseFloat(inv.total ?? "0");
                const advPaid = parseFloat(inv.advance_from_quotation ?? "0");
                const alreadyPaid = parseFloat(inv.paid_amount ?? "0");
                const balance = Math.max(0, total - advPaid - alreadyPaid);
                if (balance <= 0) {
                  // Nothing left to collect — just advance the repair to Paid.
                  statusMut.mutate({ status: "paid", note: "Marked as paid — no balance remaining" });
                  setMarkPaidOpen(false);
                  return;
                }
                setMarkPaidPending(true);
                try {
                  const r = await fetch(`${API}/api/invoices/${inv.id}/payments?tenant=${TENANT}`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      method: markPaidMethod,
                      amount: balance.toFixed(2),
                      paid_at: new Date().toISOString().split("T")[0],
                    }),
                  });
                  if (!r.ok) throw new Error();
                  qc.invalidateQueries({ queryKey: ["quick-repair", id] });
                  qc.invalidateQueries({ queryKey: ["quick-repairs-kanban"] });
                  qc.invalidateQueries({ queryKey: ["invoices"] });
                  toast.success("Payment recorded — repair marked as paid");
                  setMarkPaidOpen(false);
                } catch {
                  toast.error("Failed to record payment");
                } finally {
                  setMarkPaidPending(false);
                }
              }}
            >
              {markPaidPending ? "Recording…" : "Confirm Payment"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={showShareInvoice} onOpenChange={setShowShareInvoice}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Share Invoice</DialogTitle>
            <DialogDescription>Choose how to send the invoice to the customer</DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            {([
              { key: "whatsapp" as const, label: "WhatsApp", icon: <Phone className="w-4 h-4" />, desc: "Requires an authorized sender" },
              { key: "email" as const, label: "Email", icon: <Mail className="w-4 h-4" />, desc: "Send via email" },
            ]).map(ch => (
              <label
                key={ch.key}
                className={cn(
                  "flex items-center gap-3 p-3 rounded-lg border-2 cursor-pointer transition-all",
                  shareChannels[ch.key]
                    ? "border-[#161aff] bg-[#161aff]/5"
                    : "border-border hover:border-muted-foreground/30"
                )}
              >
                <input
                  type="checkbox"
                  checked={shareChannels[ch.key]}
                  onChange={() => setShareChannels(prev => ({ ...prev, [ch.key]: !prev[ch.key] }))}
                  className="sr-only"
                />
                <div className={cn(
                  "w-5 h-5 rounded border-2 flex items-center justify-center shrink-0 transition-colors",
                  shareChannels[ch.key] ? "border-[#161aff] bg-[#161aff]" : "border-muted-foreground/30"
                )}>
                  {shareChannels[ch.key] && <CheckCircle2 className="w-3.5 h-3.5 text-white" />}
                </div>
                <div className={cn("p-1.5 rounded-md", shareChannels[ch.key] ? "text-[#161aff]" : "text-muted-foreground")}>
                  {ch.icon}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-semibold text-foreground">{ch.label}</p>
                  <p className="text-xs text-muted-foreground">{ch.desc}</p>
                </div>
              </label>
            ))}
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" size="sm" onClick={() => setShowShareInvoice(false)}>Cancel</Button>
            <Button
              size="sm"
              disabled={!shareChannels.whatsapp && !shareChannels.email || sendInvoiceMutation.isPending}
              onClick={() => {
                const inv = invoices[0];
                if (inv) {
                  sendInvoiceMutation.mutate({ invoiceId: inv.id, channels: shareChannels });
                  setShowShareInvoice(false);
                }
              }}
              className="bg-[#161aff] hover:bg-[#1014cc] text-white"
            >
              <Send className="w-3.5 h-3.5 mr-1.5" />
              {sendInvoiceMutation.isPending ? "Sending…" : "Share Invoice"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>


      {/* Admin step-change warning dialog */}
      <Dialog open={stepAdminDialog} onOpenChange={setStepAdminDialog}>
        <DialogContent className="sm:max-w-[420px]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-amber-600">
              <AlertTriangle className="w-5 h-5 shrink-0" />
              Admin Override — Change Step
            </DialogTitle>
            <DialogDescription>
              {stepAdminTarget?.direction === "back"
                ? `You are about to move this job back to "${stepAdminTarget?.label}". This reverses a completed step and will be recorded in the job history.`
                : `You are about to advance this job to "${stepAdminTarget?.label}". This skips the normal flow and will be recorded in the job history.`}
            </DialogDescription>
          </DialogHeader>
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800 space-y-1">
            <p className="font-semibold">This action is admin-only and irreversible through the normal flow.</p>
            <p className="text-amber-700">Only use this to correct a mistake or handle an exceptional situation.</p>
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setStepAdminDialog(false)}>Cancel</Button>
            <Button
              variant="default"
              className="bg-amber-600 hover:bg-amber-700 text-white"
              disabled={statusMut.isPending}
              onClick={() => {
                if (stepAdminTarget) {
                  statusMut.mutate({ status: stepAdminTarget.key, note: `[Admin override] Status manually set to "${stepAdminTarget.label}"` });
                  setStepAdminDialog(false);
                  setStepAdminTarget(null);
                }
              }}
            >
              {statusMut.isPending ? "Updating…" : "Confirm Override"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      </div>
    </div>
  );
}

