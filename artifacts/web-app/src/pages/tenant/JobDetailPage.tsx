import { JobWorkTimer } from "@/components/JobWorkTimer";
import { InspectionProgress, InspectionWaiting } from "@/components/InspectionWaiting";
import { InspectionSummary } from "@/components/InspectionSummary";
import { WorkDispatchButton } from "@/components/WorkDispatchButton";
import { ExpressWorkSummary } from "@/components/ExpressWorkSummary";
import {
  ArrowLeft, Wrench, User, Car as CarIcon, Clock, AlertTriangle, Plus,
  ChevronRight, Timer, Package, Camera, History, CheckCircle2,
  Edit, Trash2, MoreHorizontal, Play, Square, UserPlus, Upload,
  Link as LinkIcon, X, Receipt, FileText, Search, ClipboardList, Pencil, ArrowRight,
  Loader2, DollarSign, Wallet, CircleX, ClipboardCheck, Eye, Calculator, Hammer, Send, Truck, Building2, CreditCard,
  Mail, Phone, RefreshCw, Download, Globe,
} from "lucide-react";
import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { createPortal } from "react-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useParams, useLocation } from "wouter";
import { Button }  from "@/components/ui/button";
import { Badge }   from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { fetchJobDetail, JobDetailLoadError, retryJobDetail } from "@/lib/jobDetailQuery";
import { createJobItemSubmission } from "@/lib/jobItemSubmission";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Input }    from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label }    from "@/components/ui/label";
import QuotationTabEmbed from "@/components/QuotationTabEmbed";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn }       from "@/lib/utils";
import { statusClass, statusLabel } from "@/lib/status";
import { toast }    from "sonner";
import { channelArray, showSendResult } from "@/components/DocumentMessaging";
import JobDrawer, { type JobRow } from "@/components/JobDrawer";
import { JOB_STATUSES, INSPECTION_STATUSES, EXPRESS_JOB_STATUSES } from "@/components/StatusTransitionModal";
import { CheckInDialog } from "@/components/check-in/CheckInDialog";
import { CheckInRecord } from "@/components/check-in/CheckInRecord";

import { getSession } from "@/hooks/useAuth";
import { canManageBilledStages, isBackwardStage } from "@/lib/jobStageMoves";
import { lowerMileage, MileageOverrideFields } from "@/components/MileageOverrideFields";
import { useDistanceUnit } from "@/hooks/useSettings";
import CarBrandLogo from "@/components/CarBrandLogo";

import { getTenantSlug } from "@/lib/tenant";
import { ReportEntry, CompletionReportPanel } from "@/components/completion-report/CompletionReportDialog";
import { useJobReport } from "@/lib/completionReport";
import { DeliveryHandoverDialog, DeliveryHandoverRecord, type HandoverPayload } from "@/components/delivery/DeliveryHandover";
import { useCatalogCombobox } from "@/components/catalog/useCatalogCombobox";
const TENANT = getTenantSlug();
const API     = import.meta.env.BASE_URL.replace(/\/$/, "");

/* Toggle for the "Add Photo" button in the work-status report section.
   Temporarily disabled — set to true to bring it back. */
const ENABLE_REPORT_PHOTO = false;

const PAYMENT_METHODS = [
  { value: "cash",          label: "Cash" },
  { value: "card",          label: "Card" },
  { value: "bank_transfer", label: "Bank Transfer" },
  { value: "cheque",        label: "Cheque" },
  { value: "online",        label: "Online" },
];

const PRIORITY_BADGE: Record<string, string> = {
  urgent: "bg-red-100 text-red-700 border-red-300",
  high:   "bg-orange-100 text-orange-700 border-orange-300",
  normal: "bg-blue-50 text-blue-700 border-blue-300",
  low:    "bg-gray-100 text-gray-600 border-gray-300",
};

/* ── label maps per module type ──────────────────────────────────────────── */
const SVC_LABELS: Record<string, string> = Object.fromEntries(JOB_STATUSES.map(s => [s.key, s.label]));
const INSP_LABELS: Record<string, string> = Object.fromEntries(INSPECTION_STATUSES.map(s => [s.key, s.label]));
function jobStatusLabel(s: string, isInspection = false) {
  const map = isInspection ? INSP_LABELS : SVC_LABELS;
  return map[s] ?? statusLabel(s);
}

function fmtDate(d: string | null) {
  if (!d) return "—";
  return new Date(d).toLocaleDateString("en-AE", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

function fmtMinutes(m: number) {
  if (!m) return "0m";
  const h = Math.floor(m / 60);
  const min = m % 60;
  return h > 0 ? `${h}h ${min}m` : `${min}m`;
}

function fmtAed(val: string | number | null) {
  return `AED ${parseFloat(String(val ?? 0)).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fmtElapsed(ms: number) {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2,"0")}:${String(sec).padStart(2,"0")}`;
  return `${String(m).padStart(2,"0")}:${String(sec).padStart(2,"0")}`;
}

/* ─── interfaces ─────────────────────────────────────────────────────────── */
interface JobDetail {
  id: string; ref: string; seq: number; type: string | null; status: string; priority: string;
  bay: string | null; started_at: string | null; completed_at: string | null; qc_at: string | null;
  mileage_in: string | null; mileage_out: string | null; scheduled_date: string | null;
  customer_concern: string | null; technician_note: string | null;
  qc_note: string | null; internal_note: string | null; cancellation_note: string | null;
  created_at: string; updated_at: string;
  client_id: string | null; client_name: string | null; client_phone: string | null; client_email: string | null;
  vehicle_id: string | null; plate_number: string | null; make: string | null; model: string | null;
  year: string | null; color: string | null; vin: string | null; fuel_type: string | null;
  advisor_id: string | null; advisor_name: string | null; advisor_phone: string | null;
  technician_id: string | null; technician_name: string | null;
  qc_by: string | null; qc_by_name: string | null;
  quotation_id: string | null; booking_id: string | null;
}
interface StatusHistoryEntry {
  id: string; from_status: string | null; to_status: string;
  note: string | null; created_at: string; changed_by_name: string | null;
}
interface Assignment {
  id: string; technician_id: string; technician_name: string | null;
  technician_email: string | null; is_lead: string;
  notes: string | null; assigned_at: string; released_at: string | null;
}
interface TimeLog {
  id: string; technician_id: string | null; started_at: string;
  ended_at: string | null; minutes: number | null; notes: string | null;
}
interface Part {
  id: string; sort_order: number; part_number: string | null;
  description: string; qty: string; unit_price: string; line_total: string; created_at: string;
}
interface Photo {
  id: string; url: string; caption: string | null; photo_type: string; created_at: string;
}
interface NoteMedia {
  url: string;
  kind: "image" | "video";
}
interface TechNote {
  id: string;
  note: string;
  media?: NoteMedia[] | null;
  created_by: string | null;
  created_by_name: string | null;
  created_at: string;
}

function noteMediaUrl(objectPath: string): string {
  if (!objectPath) return "";
  if (/^https?:\/\//i.test(objectPath)) return objectPath;
  const normalized = objectPath.startsWith("/") ? objectPath : `/${objectPath}`;
  return `${API}/api/storage${normalized}`;
}

function NoteMediaGallery({ media }: { media?: NoteMedia[] | null }) {
  // Cached responses and older notes may contain {} rather than an attachment array.
  if (!Array.isArray(media) || media.length === 0) return null;
  const valid = media.filter(
    (m): m is NoteMedia =>
      !!m &&
      typeof m.url === "string" &&
      m.url.length > 0 &&
      (m.kind === "image" || m.kind === "video"),
  );
  if (valid.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-2 pt-2">
      {valid.map((m, idx) => {
        const url = noteMediaUrl(m.url);
        if (m.kind === "image") {
          return (
            <a
              key={`${m.url}-${idx}`}
              href={url}
              target="_blank"
              rel="noreferrer"
              className="block w-20 h-20 rounded-md overflow-hidden border border-border bg-muted"
            >
              <img
                src={url}
                alt="Note attachment"
                className="w-full h-full object-cover"
                loading="lazy"
              />
            </a>
          );
        }
        return (
          <a
            key={`${m.url}-${idx}`}
            href={url}
            target="_blank"
            rel="noreferrer"
            className="block w-20 h-20 rounded-md overflow-hidden border border-border bg-foreground/90 relative group"
          >
            <video
              src={url}
              className="w-full h-full object-cover"
              preload="metadata"
              muted
            />
            <div className="absolute inset-0 flex items-center justify-center bg-black/30 group-hover:bg-black/40 transition-colors">
              <svg className="w-6 h-6 text-white" viewBox="0 0 24 24" fill="currentColor">
                <path d="M8 5v14l11-7z" />
              </svg>
            </div>
          </a>
        );
      })}
    </div>
  );
}

interface DetailData {
  workDispatch?: { sent_at: string; sent_by: string } | null;
  checkIn?: unknown;
  workSummary?: string | null;
  handover?: { rating: number; feedback: string; recordedAt: string; recordedByName: string | null } | null;
  deliveryFeedback?: { rating: number; feedback: string; submittedAt: string; handoverAt: string } | null;
  comebackLinks?: Array<{ direction: string; jobId: string; ref: string; reason: string }>;
  job: JobDetail;
  statusHistory: StatusHistoryEntry[];
  assignments: Assignment[];
  timeLogs: TimeLog[];
  totalMinutes: number;
  parts: Part[];
  photos: Photo[];
  quotation: { ref: string; total: string; status: string } | null;
  techNotes: TechNote[];
}

/* ─── StatCard ───────────────────────────────────────────────────────────── */
function StatCard({ icon: Icon, label, value, accent, color }: { icon: React.ElementType; label: string; value: string; accent?: boolean; color?: string }) {
  return (
    <div className={cn("border rounded-lg bg-background p-4 flex gap-3 items-start",
      accent ? "border-orange-200 bg-orange-50/40" : "border-border")}>
      <div className={cn("w-8 h-8 rounded-md flex items-center justify-center shrink-0",
        accent ? "bg-orange-100" : "bg-primary/10")}
        style={color && !accent ? { backgroundColor: color + "1a" } : undefined}>
        <Icon className={cn("w-4 h-4", accent ? "text-orange-600" : "text-primary")}
          style={color && !accent ? { color } : undefined} />
      </div>
      <div>
        <div className="text-[11px] text-muted-foreground uppercase tracking-wide">{label}</div>
        <div className={cn("text-base font-semibold mt-0.5", accent && "text-orange-700")}>{value}</div>
      </div>
    </div>
  );
}

/* ─── ServiceFlowTracker ─────────────────────────────────────────────────── */
function ServiceFlowTracker({
  currentStatus,
  statusHistory,
  isInspection,
  isExpressJob = false,
  onStepClick,
}: {
  currentStatus: string;
  statusHistory: StatusHistoryEntry[];
  isInspection: boolean;
  isExpressJob?: boolean;
  onStepClick?: (statusKey: string) => void;
}) {
  const stages = (isInspection ? INSPECTION_STATUSES : isExpressJob ? EXPRESS_JOB_STATUSES : JOB_STATUSES).filter(
    (s) => s.key !== "move_to_service_job" && (isExpressJob || s.key !== "paid")
  );
  const reachedAt: Record<string, string> = {};
  for (const entry of statusHistory) {
    if (entry.to_status && !reachedAt[entry.to_status]) {
      reachedAt[entry.to_status] = entry.created_at;
    }
  }
  const currentIdx  = stages.findIndex((s) => s.key === currentStatus);
  const isCancelled = currentStatus === "cancelled";
  const isDelivered = currentStatus === "delivered";

  const [celebrating, setCelebrating] = useState(false);
  const prevIdxRef = useRef(currentIdx);

  useEffect(() => {
    if (currentIdx > prevIdxRef.current) {
      setCelebrating(true);
      const t = setTimeout(() => setCelebrating(false), 700);
      prevIdxRef.current = currentIdx;
      return () => clearTimeout(t);
    }
    prevIdxRef.current = currentIdx;
    return undefined;
  }, [currentIdx]);

  return (
    <div className={cn(
      "rounded-xl border bg-gradient-to-br px-5 pt-4 pb-5 shadow-sm overflow-hidden relative",
      isDelivered ? "border-[#00d492]/30 from-[#00d492]/5 via-background to-[#00d492]/5" : "border-border from-background via-background to-muted/20"
    )}>
      <div className={cn("absolute inset-0 pointer-events-none opacity-[0.03]", isDelivered ? "bg-[radial-gradient(circle_at_60%_50%,_#00d492_0%,_transparent_70%)]" : "bg-[radial-gradient(circle_at_60%_50%,_hsl(var(--primary))_0%,_transparent_70%)]")} />
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2">
          <div className={cn("w-1 h-4 rounded-full", isDelivered ? "bg-[#00d492]" : "bg-primary/60")} />
          <span className="text-[11px] font-semibold uppercase tracking-widest text-muted-foreground">
            Service Flow Tracker
          </span>
        </div>
        {isCancelled && (
          <span className="text-[10px] font-bold uppercase tracking-wide text-red-600 bg-red-50 border border-red-200 rounded-full px-2.5 py-0.5">
            Cancelled
          </span>
        )}
      </div>

      <div className="flex items-start">
        {stages.map((stage, idx) => {
          const isPast      = !isCancelled && (currentIdx > idx || (isDelivered && idx === currentIdx));
          const isCurrent   = !isCancelled && idx === currentIdx && !isDelivered;
          const isFuture    = isCancelled || idx > currentIdx;
          const isClickable = !isCancelled && onStepClick && idx !== currentIdx;
          const timestamp   = reachedAt[stage.key];

          return (
            <div key={stage.key} className="flex items-start flex-1 min-w-0">
              <div className="flex flex-col items-center flex-1 min-w-0">
                <div className="flex items-center w-full">
                  {idx > 0 && (
                    <div
                      className={cn(
                        "flex-1 h-[2px] rounded-full transition-colors duration-500",
                        isDelivered ? "bg-[#00d492]" : isPast ? "bg-primary" : isCurrent ? "bg-primary/40" : "bg-border"
                      )}
                    />
                  )}
                  <button
                    disabled={!isClickable}
                    aria-label={`Go to ${stage.label}`}
                    onClick={() => isClickable && onStepClick?.(stage.key)}
                    className={cn(
                      "w-8 h-8 rounded-full flex items-center justify-center border-2 shrink-0 transition-all duration-300",
                      isDelivered
                        ? "bg-[#00d492] border-[#00d492] text-white shadow-sm"
                        : isPast
                        ? "bg-primary border-primary text-primary-foreground shadow-sm"
                        : isCurrent
                        ? "bg-background border-primary text-primary shadow-[0_0_0_4px_hsl(var(--primary)/0.12)]"
                        : "bg-background border-border text-muted-foreground",
                      isPast && celebrating ? "step-celebrate" : "",
                      isClickable && !isPast && "hover:border-primary/60 hover:text-primary/80 hover:scale-110 cursor-pointer",
                      isClickable && isPast && "hover:scale-110 cursor-pointer",
                      !isClickable && "cursor-default"
                    )}
                  >
                    {isPast ? (
                      <CheckCircle2 className="w-4 h-4" />
                    ) : (
                      <span className={cn("text-[10px] font-bold", isCurrent ? "text-primary" : "text-muted-foreground/60")}>
                        {idx + 1}
                      </span>
                    )}
                  </button>
                  {idx < stages.length - 1 && (
                    <div
                      className={cn(
                        "flex-1 h-[2px] rounded-full transition-colors duration-500",
                        isDelivered ? "bg-[#00d492]" : isPast ? "bg-primary" : "bg-border"
                      )}
                    />
                  )}
                </div>

                <div className="flex flex-col items-center mt-2 px-1 min-w-0 w-full">
                  <button
                    disabled={!isClickable}
                    aria-label={`Go to ${stage.label}`}
                    onClick={() => isClickable && onStepClick?.(stage.key)}
                    className={cn(
                      "text-[10px] font-semibold text-center leading-tight truncate w-full transition-colors",
                      isDelivered
                        ? "text-[#00d492]"
                        : isCurrent
                        ? "text-primary"
                        : isPast
                        ? "text-foreground/70"
                        : "text-muted-foreground/50",
                      isClickable && !isCurrent && "hover:text-primary/70",
                      isClickable ? "cursor-pointer" : "cursor-default"
                    )}
                  >
                    {stage.label}
                  </button>
                  {timestamp ? (
                    <span className="text-[9px] text-muted-foreground/50 text-center mt-0.5 leading-none">
                      {new Date(timestamp).toLocaleDateString("en-AE", { day: "numeric", month: "short" })}
                    </span>
                  ) : (
                    <span className="text-[9px] text-transparent mt-0.5 leading-none select-none">–</span>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ─── TYPE_META — catalog item type colours ──────────────────────────────── */
const TYPE_META: Record<string, { label: string; cls: string }> = {
  labour:     { label: "Labour",     cls: "bg-blue-100 text-blue-700 border-blue-200" },
  part:       { label: "Part",       cls: "bg-green-100 text-green-700 border-green-200" },
  consumable: { label: "Consumable", cls: "bg-yellow-100 text-yellow-700 border-yellow-200" },
  sublet:     { label: "Sublet",     cls: "bg-purple-100 text-purple-700 border-purple-200" },
  package:    { label: "Package",    cls: "bg-indigo-100 text-indigo-700 border-indigo-200" },
  service:    { label: "Service",    cls: "bg-cyan-100 text-cyan-700 border-cyan-200" },
};

/* ─── CatalogDropdown — portal dropdown ─────────────────────────────────── */
function CatalogDropdown({
  items,
  anchorRef,
  onSelect,
  listId,
  activeIndex,
  optionId,
}: {
  items: any[];
  anchorRef: React.RefObject<HTMLDivElement | null>;
  onSelect: (item: any) => void;
  listId: string;
  activeIndex: number;
  optionId: (index: number) => string;
}) {
  const [rect, setRect] = useState<DOMRect | null>(null);

  useEffect(() => {
    const updatePosition = () => {
      if (anchorRef.current) setRect(anchorRef.current.getBoundingClientRect());
    };
    updatePosition();
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [anchorRef]);

  if (!rect) return null;

  const showAbove = window.innerHeight - rect.bottom < 320 && rect.top > window.innerHeight - rect.bottom;
  const availableHeight = Math.max(80, (showAbove ? rect.top : window.innerHeight - rect.bottom) - 16);
  const style: React.CSSProperties = {
    position: "fixed",
    ...(showAbove ? { bottom: window.innerHeight - rect.top + 6 } : { top: rect.bottom + 6 }),
    left: rect.left,
    width: rect.width,
    zIndex: 9999,
  };

  return createPortal(
    <div style={style} className="rounded-xl border border-border bg-popover shadow-2xl overflow-hidden">
      {/* list */}
      <div id={listId} role="listbox" aria-label="Catalog choices" className="max-h-72 overflow-y-auto" style={{ maxHeight: Math.min(288, availableHeight - 32) }}>
        {items.length === 0 ? (
          <div role="presentation" className="px-4 py-6 text-center text-sm text-muted-foreground">No catalog items match your search</div>
        ) : (
          items.map((item: any, index: number) => {
            const tm = TYPE_META[item.type] ?? { label: item.type ?? "Item", cls: "bg-gray-100 text-gray-600 border-gray-200" };
            const price = item.unit_price ? `AED ${parseFloat(item.unit_price).toFixed(2)}` : null;
            return (
              <div
                key={item.id}
                id={optionId(index)}
                role="option"
                aria-selected={index === activeIndex}
                // Retain input focus until click, including on touch. Selecting only
                // on click avoids duplicate pointer/mouse events and scroll selection.
                onPointerDown={e => { if (e.isPrimary && e.button === 0) e.preventDefault(); }}
                onClick={() => onSelect(item)}
                className={cn("w-full min-h-11 cursor-pointer flex items-center gap-3 px-3 py-2.5 hover:bg-accent/60 text-left border-b border-border/40 last:border-0 transition-colors", index === activeIndex && "bg-accent/60")}
              >
                <span className={`shrink-0 text-[10px] font-semibold px-1.5 py-0.5 rounded border ${tm.cls}`}>
                  {tm.label}
                </span>
                <span className="flex-1 min-w-0">
                  <span className="block text-sm font-medium truncate">{item.name}</span>
                  {item.sku && (
                    <span className="block text-xs text-muted-foreground font-mono mt-0.5">{item.sku}</span>
                  )}
                </span>
                {price && (
                  <span className="shrink-0 text-sm font-semibold tabular-nums text-foreground">{price}</span>
                )}
              </div>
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

/* ─── AddDiagnosisForm ────────────────────────────────────────────────────── */
function AddDiagnosisForm({ jobId, onAdded }: { jobId: string; onAdded: () => void }) {
  return <AddJobItemForm jobId={jobId} onAdded={onAdded} kind="service" catalog />;
}

/* ─── AddManualPartForm ───────────────────────────────────────────────────── */
function AddManualPartForm({ jobId, onAdded, catalog = false }: { jobId: string; onAdded: () => void; catalog?: boolean }) {
  return <AddJobItemForm jobId={jobId} onAdded={onAdded} kind="part" catalog={catalog} />;
}

/** Identical fields and spacing for both item types; only the accent and wording differ. */
function AddJobItemForm({ jobId, onAdded, kind, catalog }: {
  jobId: string; onAdded: () => void; kind: "service" | "part"; catalog: boolean;
}) {
  const service = kind === "service";
  const label = service ? "Service" : "Part";
  const queryClient = useQueryClient();
  const [description, setDescription] = useState("");
  const [qty,         setQty]         = useState("1");
  const [unitPrice,   setUnitPrice]   = useState("");
  const [picked,      setPicked]      = useState<{ id: string; sku: string } | null>(null);
  const [open,        setOpen]        = useState(false);
  const anchorRef = useRef<HTMLDivElement>(null);
  const submission = useRef(createJobItemSubmission());
  const { data: catData } = useQuery({
    queryKey: ["catalog", TENANT],
    queryFn: () => fetch(`${API}/api/settings/catalog?tenant=${TENANT}`).then(r => r.json()),
    staleTime: 60_000,
    enabled: catalog,
  });
  const partItems: any[] = (catData?.items ?? []).filter((i: any) => i.is_active !== false && (service || ["part", "consumable"].includes(i.type)));
  const term = description.trim().toLowerCase();
  const partMatches = partItems.filter(i => !term || picked || i.name.toLowerCase().includes(term) || (i.sku ?? "").toLowerCase().includes(term));
  const pickPart = useCallback((item: any) => {
    setDescription(item.name); setUnitPrice(String(item.unit_price ?? "0"));
    setPicked({ id: item.id, sku: item.sku ?? "" }); setOpen(false);
  }, []);
  const picker = useCatalogCombobox({ items: partMatches, open, setOpen, onSelect: pickPart });

  const priceValid = unitPrice.trim() !== "" && Number.isFinite(Number(unitPrice)) && Number(unitPrice) >= 0;
  const qtyValid = qty.trim() !== "" && Number.isFinite(Number(qty)) && Number(qty) > 0;

  const mutation = useMutation({
    mutationFn: ({ key, body }: { key: string; body: string }) => fetch(`${API}/api/jobs/${jobId}/parts?tenant=${TENANT}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": key },
      body,
    }).then(r => { if (!r.ok) throw new Error(); return r.json(); }),
    onSuccess: async ({ part }: { part: Part }, { key }) => {
      submission.current.complete(key);
      // A pre-save poll may still be returning the old item list. Cancel it
      // before installing the server-confirmed row; no optimistic/fake row.
      await queryClient.cancelQueries({ queryKey: ["job", jobId, TENANT] });
      queryClient.setQueriesData<DetailData>({ queryKey: ["job", jobId, TENANT] }, previous => {
        if (!previous) return previous;
        return {
          ...previous,
          parts: [...previous.parts.filter(item => item.id !== part.id), part],
          // The backend revision transaction revokes customer approval on additions.
          // Do not leave work-start enabled while the background detail loads.
          quotation: previous.quotation ? { ...previous.quotation, status: "draft", approved_at: null, sent_at: null } : previous.quotation,
          workDispatch: previous.quotation ? null : previous.workDispatch,
        };
      });
      const quotationId = queryClient.getQueryData<DetailData>(["job", jobId, TENANT])?.job.quotation_id;
      if (quotationId) queryClient.invalidateQueries({ queryKey: ["quotation", quotationId] });
      onAdded();
      setDescription(""); setQty("1"); setUnitPrice(""); setPicked(null);
      toast.success(`${label} added`);
    },
    onError: () => toast.error(`Failed to add ${kind}`),
  });
  const submit = () => {
    if (mutation.isPending) return;
    mutation.mutate(submission.current.prepare(JSON.stringify({
      description, qty, unit_price: unitPrice, part_number: picked?.sku ?? "",
      ...(picked ? { catalog_item_id: picked.id } : {}),
    }), `${TENANT}:${jobId}:${kind}`));
  };

  return (
    <div data-testid={`add-${kind}-form`} className={cn("border border-dashed rounded-lg p-4 mt-3 space-y-3",
      service ? "border-blue-200 bg-blue-50/60 dark:border-blue-800 dark:bg-blue-950/20" : "border-orange-200 bg-orange-50/60 dark:border-orange-800 dark:bg-orange-950/20")}>
      <p className={cn("text-xs font-semibold uppercase tracking-wide", service ? "text-blue-700 dark:text-blue-300" : "text-orange-700 dark:text-orange-300")}>Add {kind}</p>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 items-end">
        <div className="col-span-2 space-y-1" ref={anchorRef}>
          <Label htmlFor={`item-${kind}-description`} className="text-xs">{label} description *</Label>
          <Input
            id={`item-${kind}-description`}
            {...(catalog ? picker.inputProps : {})}
            className={cn("h-8 text-sm", picked ? "border-green-500 ring-1 ring-green-500/20" : "")}
            placeholder={`Choose a ${kind} or type a custom one…`}
            value={description}
            onChange={e => { setDescription(e.target.value); setPicked(null); if (catalog) picker.reset(); }}
            onFocus={() => { if (catalog) picker.reset(); }}
            onKeyDown={e => {
              if (catalog && picker.onKeyDown(e)) return;
              if (!e.nativeEvent.isComposing && !e.repeat && e.key === "Enter" && !open && description.trim() && priceValid && qtyValid && !mutation.isPending) submit();
            }}
            data-testid={`input-${kind}-description`}
          />
          {catalog && open && (
            <CatalogDropdown items={partMatches} anchorRef={anchorRef} onSelect={picker.select} listId={picker.listId} activeIndex={picker.activeIndex} optionId={picker.optionId} />
          )}
        </div>
        <div className="space-y-1">
          <Label htmlFor={`item-${kind}-qty`} className="text-xs">Qty</Label>
          <Input
            id={`item-${kind}-qty`}
            type="number" min="0.01" step="0.01"
            value={qty}
            onChange={e => setQty(e.target.value)}
            className="h-8 text-sm"
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor={`item-${kind}-price`} className="text-xs">Unit price *</Label>
          <Input
            id={`item-${kind}-price`}
            type="number" min="0" step="0.01"
            placeholder="0.00"
            value={unitPrice}
            onChange={e => setUnitPrice(e.target.value)}
            onKeyDown={e => { if (e.key === "Enter" && description.trim() && priceValid && qtyValid && !mutation.isPending) submit(); }}
            className="h-8 text-sm"
          />
        </div>
        <div className="col-span-2 sm:col-span-4 flex items-center justify-between gap-3">
          <span className="text-xs text-muted-foreground">Line total: <strong className="font-semibold text-foreground tabular-nums">{priceValid && qtyValid ? fmtAed(Number(unitPrice) * Number(qty)) : "—"}</strong></span>
          <Button size="sm" className={service ? "bg-blue-600 hover:bg-blue-700 text-white" : "bg-orange-600 hover:bg-orange-700 text-white"}
            disabled={!description.trim() || !priceValid || !qtyValid || mutation.isPending} onClick={submit}>
            {mutation.isPending ? "Adding…" : `Add ${kind}`}
          </Button>
        </div>
      </div>
    </div>
  );
}

/* ─── LiveTimer ───────────────────────────────────────────────────────────── */
function LiveTimer({ startedAt }: { startedAt: string }) {
  const [elapsed, setElapsed] = useState(Date.now() - new Date(startedAt).getTime());
  useEffect(() => {
    const t = setInterval(() => setElapsed(Date.now() - new Date(startedAt).getTime()), 1000);
    return () => clearInterval(t);
  }, [startedAt]);
  return <span className="font-mono tabular-nums text-orange-600 font-bold text-lg">{fmtElapsed(elapsed)}</span>;
}

/* ─── AssignTechDialog ────────────────────────────────────────────────────── */
function AssignTechDialog({ jobId, open, onClose }: { jobId: string; open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const [techId, setTechId] = useState("");
  const [isLead, setIsLead] = useState(false);
  const [notes, setNotes] = useState("");

  const { data: techData } = useQuery({
    queryKey: ["technicians"],
    queryFn: () => fetch(`${API}/api/jobs/meta/technicians?tenant=${TENANT}`).then(r => r.json()),
    staleTime: 60_000,
  });
  const technicians: Array<{ id: string; name: string; role: string }> = techData?.data ?? [];

  const mutation = useMutation({
    mutationFn: () => fetch(`${API}/api/jobs/${jobId}/assign?tenant=${TENANT}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ technician_id: techId, is_lead: String(isLead), notes: notes || null }),
    }).then(r => { if (!r.ok) throw new Error(); return r.json(); }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["job", jobId] });
      toast.success("Technician assigned");
      onClose();
      setTechId(""); setIsLead(false); setNotes("");
    },
    onError: () => toast.error("Failed to assign technician"),
  });

  return (
    <Dialog open={open} onOpenChange={v => !v && onClose()}>
      <DialogContent className="sm:max-w-[380px]">
        <DialogHeader>
          <DialogTitle>Assign technician</DialogTitle>
        </DialogHeader>
        <div className="space-y-4 py-2">
          <div className="space-y-1.5">
            <Label>Technician</Label>
            <Select value={techId} onValueChange={setTechId}>
              <SelectTrigger><SelectValue placeholder="Select technician…" /></SelectTrigger>
              <SelectContent>
                {technicians.map(t => (
                  <SelectItem key={t.id} value={t.id}>{t.name} <span className="text-muted-foreground text-xs">({t.role})</span></SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-center gap-2">
            <input type="checkbox" id="isLead" checked={isLead} onChange={e => setIsLead(e.target.checked)} className="rounded" />
            <Label htmlFor="isLead" className="cursor-pointer font-normal">Set as lead technician</Label>
          </div>
          <div className="space-y-1.5">
            <Label>Notes <span className="text-muted-foreground font-normal">(optional)</span></Label>
            <Input placeholder="e.g. Handle engine bay only" value={notes} onChange={e => setNotes(e.target.value)} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button disabled={!techId || mutation.isPending} onClick={() => mutation.mutate()}>
            {mutation.isPending ? "Assigning…" : "Assign"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ─── AddPhotoForm ────────────────────────────────────────────────────────── */
function AddPhotoForm({ jobId, onAdded }: { jobId: string; onAdded: () => void }) {
  const [url, setUrl] = useState("");
  const [caption, setCaption] = useState("");
  const [type, setType] = useState("general");

  const PHOTO_TYPES = ["before", "after", "damage", "parts", "general"];

  const mutation = useMutation({
    mutationFn: () => fetch(`${API}/api/jobs/${jobId}/photos?tenant=${TENANT}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url, caption: caption || null, photo_type: type }),
    }).then(r => { if (!r.ok) throw new Error(); return r.json(); }),
    onSuccess: () => {
      onAdded();
      setUrl(""); setCaption(""); setType("general");
      toast.success("Photo added");
    },
    onError: () => toast.error("Failed to add photo"),
  });

  return (
    <div className="border border-dashed border-border rounded-lg p-4 mt-3 space-y-3 bg-muted/20">
      <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide flex items-center gap-1.5">
        <LinkIcon className="w-3.5 h-3.5" />Add photo by URL
      </p>
      <div className="space-y-1">
        <Label className="text-xs">Photo URL *</Label>
        <Input placeholder="https://example.com/photo.jpg" value={url} onChange={e => setUrl(e.target.value)} className="h-8 text-sm" />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1">
          <Label className="text-xs">Type</Label>
          <Select value={type} onValueChange={setType}>
            <SelectTrigger className="h-8 text-sm"><SelectValue /></SelectTrigger>
            <SelectContent>
              {PHOTO_TYPES.map(t => <SelectItem key={t} value={t}>{t.charAt(0).toUpperCase() + t.slice(1)}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label className="text-xs">Caption</Label>
          <Input placeholder="Optional" value={caption} onChange={e => setCaption(e.target.value)} className="h-8 text-sm" />
        </div>
      </div>
      <Button size="sm" disabled={!url || mutation.isPending} onClick={() => mutation.mutate()} className="w-full">
        {mutation.isPending ? "Adding…" : "Add photo"}
      </Button>
    </div>
  );
}

/* ─── Main component ──────────────────────────────────────────────────────── */
interface JobDetailPageProps {
  moduleType?: "inspection" | "service_job" | "express_job";
  backPath?: string;
  backLabel?: string;
}

export default function JobDetailPage({ moduleType, backPath = "/jobs", backLabel = "Job Cards" }: JobDetailPageProps) {
  const isExpressJob = moduleType === "express_job";
  const { id } = useParams<{ id: string }>();
  const [handoverOpen, setHandoverOpen] = useState(false);
  const [, navigate] = useLocation();
  const qc = useQueryClient();
  const distanceUnit = useDistanceUnit();

  const [editOpen,       setEditOpen]       = useState(false);
  const [cancelOpen,     setCancelOpen]     = useState(false);
  const [cancelNote,     setCancelNote]     = useState("");
  const [assignOpen,     setAssignOpen]     = useState(false);
  const [showAddPart,       setShowAddPart]       = useState(false);
  const [showAddManualPart, setShowAddManualPart] = useState(false);
  const [showAddPhoto,   setShowAddPhoto]   = useState(false);
  const [showShareModal, setShowShareModal] = useState(false);
  const [showApproveConfirm, setShowApproveConfirm] = useState(false);
  const [showRejectConfirm, setShowRejectConfirm] = useState(false);
  const [rejectReason, setRejectReason] = useState("");
  const [showRevertShareModal, setShowRevertShareModal] = useState(false);
  const [newNote,        setNewNote]        = useState("");
  const [newReportNote,  setNewReportNote]  = useState("");
  const [timerNote,      setTimerNote]      = useState("");

  const [inlineField,    setInlineField]    = useState<string | null>(null);
  const [inlineValue,    setInlineValue]    = useState("");
  const inlineSavedRef = useRef(false);
  const [showFullTimeline, setShowFullTimeline] = useState(false);
  const [backwardTarget, setBackwardTarget] = useState<string | null>(null);
  const [backwardFrom, setBackwardFrom] = useState("");
  const [backwardReason, setBackwardReason] = useState("");
  const [comebackOpen, setComebackOpen] = useState(false);
  const [comebackReason, setComebackReason] = useState("");
  const [detailsEditOpen, setDetailsEditOpen] = useState(false);
  const [checkInOpen, setCheckInOpen] = useState(false);
  const [detailsForm, setDetailsForm] = useState({ vin: "", mileage: "", bay: "", estCompletion: "__none", technician: "__none" });
  const [detailsSavePending, setDetailsSavePending] = useState(false);
  const [mileageOverride, setMileageOverride] = useState(false);
  const [mileageOverrideReason, setMileageOverrideReason] = useState("");
  const mileageBaseline = useRef<{ job: string | null; vehicle: string | null }>({ job: null, vehicle: null });
  const [showShareInvoice, setShowShareInvoice] = useState(false);
  const [shareChannels, setShareChannels] = useState<{ whatsapp: boolean; email: boolean }>({ whatsapp: false, email: false });
  const [markPaidOpen, setMarkPaidOpen] = useState(false);
  const [markPaidInvoiceId, setMarkPaidInvoiceId] = useState<string | null>(null);
  const [markPaidMethod, setMarkPaidMethod] = useState("cash");
  const [markPaidPending, setMarkPaidPending] = useState(false);
  const invoiceSyncMessage = "The invoice has changed. Sync it with the latest details before continuing.";
  const checkCurrentInvoice = async (invoiceId: string) => {
    const response = await fetch(`${API}/api/invoices/${invoiceId}?tenant=${TENANT}`, { cache: "no-store" });
    if (!response.ok) throw new Error("Could not check the latest invoice. Please try again.");
    const latest = await response.json();
    if (!latest.invoice || typeof latest.invoice.needs_sync !== "boolean") {
      throw new Error("Could not verify whether the invoice needs syncing. Please try again.");
    }
    if (latest.invoice.needs_sync) {
      throw new Error(invoiceSyncMessage);
    }
    return latest.invoice;
  };
  const isTechnician = getSession()?.role === "technician";
  const isFinance = getSession()?.role === "cashier";
  const useStructuredReport = !isExpressJob && ["admin", "owner"].includes(getSession()?.role ?? "") && moduleType !== "inspection";
  const [activeTab, setActiveTab] = useState(isTechnician ? "parts" : "work");
  const tabsRef = useRef<HTMLDivElement>(null);

  const applySavedJob = (result: any) => {
    qc.setQueriesData<DetailData>({ queryKey: ["job", id] }, previous => {
      if (!previous) return previous;
      const seen = new Set(previous.statusHistory.map(entry => entry.id));
      return {
        ...previous,
        job: { ...previous.job, ...result.job, ...(result.vehicleMileage !== undefined ? { vehicle_mileage: result.vehicleMileage } : {}) },
        statusHistory: [...previous.statusHistory, ...(result.mileageHistory ?? []).filter((entry: StatusHistoryEntry) => !seen.has(entry.id))],
      };
    });
  };
  const saveJobDetails = async (body: Record<string, unknown>) => {
    const response = await fetch(`${API}/api/jobs/${id}?tenant=${TENANT}`, {
      method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error ?? "Job update failed");
    applySavedJob(result);
    return result;
  };
  const refreshMileageViews = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ["job", id] }),
      qc.invalidateQueries({ queryKey: ["vehicles"] }),
      qc.invalidateQueries({ queryKey: ["vehicle"] }),
      qc.invalidateQueries({ queryKey: ["jobs"] }),
    ]);
  };
  const patchJobMutation = useMutation({
    mutationFn: (data: Record<string, string>) =>
      saveJobDetails(data),
    onSuccess: async () => { await refreshMileageViews(); toast.success("Saved"); setInlineField(null); },
    onError: (error: Error) => toast.error(error.message),
  });

  const patchVehicleMutation = useMutation({
    mutationFn: ({ vehicleId, data }: { vehicleId: string; data: Record<string, string> }) =>
      fetch(`${API}/api/vehicles/${vehicleId}?tenant=${TENANT}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      }).then(r => { if (!r.ok) throw new Error(); return r.json(); }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["job", id] }); toast.success("Saved"); setInlineField(null); },
    onError: () => toast.error("Failed to save"),
  });

  const { data: teamData } = useQuery({
    queryKey: ["technicians"],
    queryFn: () => fetch(`${API}/api/jobs/meta/technicians?tenant=${TENANT}`).then(r => r.json()),
    staleTime: 60_000,
  });
  const teamMembers: Array<{ id: string; name: string; role: string }> = teamData?.data ?? [];

  const NEXT_STATUS: Record<string, string> = {
    new: "waiting", waiting: "on_hold", on_hold: "qc",
    qc: "in_progress", in_progress: "completed",
    completed: "invoiced", invoiced: "delivered", paid: "delivered",
  };
  if (isExpressJob) {
    NEXT_STATUS.waiting = "completed";
    NEXT_STATUS.on_hold = "completed";
    NEXT_STATUS.completed = "delivered";
  }

  const validateTransition = (targetStatus: string): boolean => {
    if (!job) return false;
    if (isExpressJob && targetStatus === "completed" && (!data?.checkIn || !parts.length)) {
      if (!data?.checkIn) setCheckInOpen(true);
      else { setActiveTab("parts"); toast.error("Add at least one service or part before completing the job."); }
      return false;
    }
    if (isExpressJob && job.status === "waiting" && targetStatus === "on_hold" && !data?.checkIn) {
      setCheckInOpen(true);
      return false;
    }
    if (job.type === "service_job" && targetStatus === "in_progress" &&
        (quotation?.status !== "approved" || quotationOutOfSync)) {
      toast.error("Review the revised quotation and obtain customer approval before starting work.");
      setActiveTab("cost");
      return false;
    }
    if (["service_job", "express_job"].includes(job.type) && (targetStatus === "delivered" || targetStatus === "paid")) {
      const invoice = invoices[0];
      if (!invoice || invoice.status !== "paid") {
        toast.error(invoice
          ? "The invoice must be paid before delivering the vehicle."
          : "Create and fully pay an invoice before delivering this vehicle.");
        setActiveTab("invoices");
        return false;
      }
    }
    if (job.status === "new" && targetStatus !== "waiting") {
      toast.error("You must check in the vehicle first before moving to any other stage");
      return false;
    }
    if (job.status === "new" && targetStatus === "waiting") {
      const missing: string[] = [];
      if (!job.vin) missing.push("VIN");
      const mileage = job.mileage_in ?? (job as any).vehicle_mileage;
      if (!mileage) missing.push("Mileage");
      if (missing.length > 0) {
        toast.error(`Please fill in ${missing.join(" and ")} before checking in`);
        return false;
      }
    }
    if (job.status === "waiting" && targetStatus === "on_hold" && job.type === "service_job" && (!job.bay || !job.technician_id)) {
      toast.error("Assign a technician and bay first.");
      return false;
    }
    if (job.status === "waiting" && targetStatus === "on_hold") {
      if (!job.bay) {
        toast.error("Please set Bay number before moving to Inspection");
        return false;
      }
    }
    if (job.status === "on_hold" && targetStatus === "qc") {
      const hasParts = parts.length > 0;
      const hasNotes = techNotes.length > 0;
      if (!hasParts && !hasNotes) {
        toast.error("Please add at least one service/part or a technician note before moving to Estimation");
        return false;
      }
    }
    if (job.status === "in_progress" && targetStatus === "completed") {
      if (reportNotes.length === 0) {
        toast.error("Please add at least one report entry before marking work as done");
        return false;
      }
    }
    if (job.status === "completed" && targetStatus === "invoiced") {
      // Invoicing depends on an invoice, not on legacy report notes (completion reports replaced them).
      if (invoices.length === 0) {
        toast.error("Create the invoice before moving to Invoiced.");
        setActiveTab("invoices");
        return false;
      }
    }
    return true;
  };

  const moveStatusMutation = useMutation({
    onMutate: async () => {
      await qc.cancelQueries({ queryKey: ["job", id] });
    },
    mutationFn: async (request: string | { status: string; note: string; confirmed: true; expected_status: string } | { status: "delivered"; expected_status: string; handover: HandoverPayload }) => {
      const targetStatus = typeof request === "string" ? request : request.status;
      if (job && ["service_job", "express_job"].includes(job.type) && (targetStatus === "delivered" || targetStatus === "paid")) {
        const latestInvoice = await checkCurrentInvoice(invoices[0].id);
        if (latestInvoice.status !== "paid") throw new Error("The invoice must be paid before delivering the vehicle.");
      }
      const r = await fetch(`${API}/api/jobs/${id}/status?tenant=${TENANT}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(typeof request === "string" ? { status: request, expected_status: job?.status } : request),
      });
      if (!r.ok) {
        const error = await r.json().catch(() => null);
        throw new Error(error?.error || "Status transition failed");
      }
      return { targetStatus, data: await r.json() };
    },
    onSuccess: async ({ targetStatus, data: result }) => {
      // Discard an in-flight poll before installing the committed server result.
      await qc.cancelQueries({ queryKey: ["job", id] });
      applySavedJob(result);
      if (result.quotation) {
        qc.setQueriesData<DetailData>({ queryKey: ["job", id] }, previous =>
          previous ? { ...previous, quotation: result.quotation } : previous);
        void qc.invalidateQueries({ queryKey: ["quotation", result.quotation.id] });
        void qc.invalidateQueries({ queryKey: ["quotations"] });
      }
      if (targetStatus === "delivered") setHandoverOpen(false);
      const sentToTechnician = job?.type === "service_job" && job.status === "waiting" && targetStatus === "on_hold";
      setBackwardTarget(null);
      setBackwardReason("");
      qc.invalidateQueries({ queryKey: ["jobs"] });
      qc.invalidateQueries({ queryKey: ["jobs-kanban"] });
      qc.invalidateQueries({ queryKey: ["inspections-kanban"] });
      qc.invalidateQueries({ queryKey: ["job", id] });
      const label = [...JOB_STATUSES, ...INSPECTION_STATUSES].find(s => s.key === targetStatus)?.label ?? targetStatus;
      toast.success(sentToTechnician ? "Sent to technician — job moved to Inspection" : targetStatus === "delivered" ? "Vehicle delivered. Job card completed." : `Moved to ${label}`);
    },
    onError: (error: Error) => toast.error(error.message || "Could not update status"),
  });

  const comebackMutation = useMutation({
    mutationFn: async () => {
      const response = await fetch(`${API}/api/jobs/${id}/comeback?tenant=${TENANT}`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: comebackReason.trim(), confirmed: true }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "Could not create comeback.");
      return result;
    },
    onSuccess: result => {
      qc.invalidateQueries({ queryKey: ["job", id] });
      qc.invalidateQueries({ queryKey: ["jobs"] });
      qc.invalidateQueries({ queryKey: ["jobs-kanban"] });
      setComebackOpen(false); setComebackReason("");
      toast.success(`Comeback ${result.job.ref} created. The original job stays closed.`);
      navigate(`/jobs/${result.job.id}`);
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const moveStatus = (targetStatus: string) => {
    if (!job || job.status === targetStatus || moveStatusMutation.isPending) return;
    if (isExpressJob && targetStatus === "delivered") {
      if (validateTransition(targetStatus)) setHandoverOpen(true);
      return;
    }
    if (job.status === "delivered") {
      if (!canManageBilledStages(getSession()?.role)) { toast.error("Only an Owner or Admin can reopen this job as a comeback."); return; }
      setComebackReason(""); setComebackOpen(true); return;
    }
    if (isBackwardStage(job.status, targetStatus, job.type === "inspection")) {
      if ((invoices.length > 0 || ["invoiced", "paid"].includes(job.status)) && !canManageBilledStages(getSession()?.role)) {
        toast.error("Only an Owner or Admin can move a job backward after invoicing."); return;
      }
      setBackwardReason(""); setBackwardFrom(job.status); setBackwardTarget(targetStatus); return;
    }
    if (job?.status === "new" && targetStatus === "waiting" && !data?.checkIn && job.type !== "inspection" && job.type !== "quick_repair") {
      setCheckInOpen(true);
      return;
    }
    if (job?.status === "waiting" && targetStatus === "on_hold" && (!job.bay || !job.technician_id)) {
      setDetailsForm({
        vin: job.vin ?? "", mileage: job.mileage_in ?? "", bay: job.bay ?? "",
        estCompletion: "__none", technician: job.technician_id ?? "__none",
      });
      setDetailsEditOpen(true);
      toast.info(job.type === "service_job" ? "Assign a technician and bay first." : "Assign the technician and bay, then start inspection.");
      return;
    }
    if (!validateTransition(targetStatus)) return;
    moveStatusMutation.mutate(targetStatus);
  };

  const moveToNext = () => {
    const next = NEXT_STATUS[job?.status ?? ""];
    if (next) moveStatus(next);
  };

  const createInvoiceMutation = useMutation({
    mutationFn: () => fetch(`${API}/api/invoices/from-job/${id}?tenant=${TENANT}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    }).then(r => { if (!r.ok) throw new Error(); return r.json(); }),
    onSuccess: (data) => {
      qc.invalidateQueries({ queryKey: ["job", id] });
      qc.invalidateQueries({ queryKey: ["invoices"] });
      toast.success(`Invoice ${data.invoice?.ref} created`);
    },
    onError: () => toast.error("Failed to create invoice"),
  });

  // Express: Create Invoice completes the work (if needed) and invoices the recorded work items.
  const expressSummaryDraft = useRef<string | null>(null);
  const trackExpressSummaryDraft = useCallback((draft: string) => { expressSummaryDraft.current = draft; }, []);
  const expressInvoiceMutation = useMutation({
    mutationFn: async ({ summary }: { summary?: string } = {}) => {
      if (summary !== undefined) {
        const r = await fetch(`${API}/api/jobs/${id}/work-summary?tenant=${TENANT}`, {
          method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ summary }),
        });
        if (!r.ok) throw new Error((await r.json().catch(() => null))?.error || "Could not save the work summary");
      }
      if (data?.job && ["waiting", "on_hold"].includes(data.job.status)) {
        const r = await fetch(`${API}/api/jobs/${id}/status?tenant=${TENANT}`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status: "completed", expected_status: data.job.status }),
        });
        if (!r.ok) throw new Error((await r.json().catch(() => null))?.error || "Could not complete the job");
      }
      const r = await fetch(`${API}/api/invoices/from-job/${id}?tenant=${TENANT}`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({}),
      });
      const result = await r.json().catch(() => null);
      if (!r.ok) throw new Error(result?.error || "Failed to create invoice");
      return result;
    },
    onSuccess: (result) => {
      qc.invalidateQueries({ queryKey: ["job", id] });
      qc.invalidateQueries({ queryKey: ["invoices"] });
      qc.invalidateQueries({ queryKey: ["jobs-kanban"] });
      setActiveTab("invoices");
      toast.success(`Work Done. Invoice ${result.invoice?.ref ?? ""} created`);
    },
    onError: (e: Error) => { qc.invalidateQueries({ queryKey: ["job", id] }); toast.error(e.message); },
  });
  const startExpressInvoice = () => {
    if (expressInvoiceMutation.isPending) return;
    const hasItems = !!data && ((data as any).parts?.length ?? 0) > 0;
    const draft = expressSummaryDraft.current?.trim() ?? "";
    const savedSummary = data?.workSummary?.trim() ?? "";
    const summary = draft || savedSummary;
    if (!hasItems || !summary) {
      setActiveTab("parts");
      setTimeout(() => document.getElementById(hasItems ? "express-work-summary" : "express-work-items")
        ?.scrollIntoView({ behavior: "smooth", block: "center" }), 80);
      toast.info(hasItems ? "Write the work summary, then create the invoice." : "Add the services and parts used, then the work summary.");
      return;
    }
    // Unsaved summary text is saved as part of the same click.
    expressInvoiceMutation.mutate({ summary: draft && draft !== savedSummary ? draft : undefined });
  };

  const sendInvoiceMutation = useMutation({
    mutationFn: (request: string | { invoiceId: string; channels: { whatsapp: boolean; email: boolean } }) => fetch(`${API}/api/invoices/${typeof request === "string" ? request : request.invoiceId}/send?tenant=${TENANT}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ channels: typeof request === "string" ? [] : channelArray(request.channels) }),
    }).then(async r => { if (!r.ok) throw new Error((await r.json().catch(() => null))?.error || "Failed to send invoice"); return r.json(); }),
    onSuccess: (result, request) => {
      qc.invalidateQueries({ queryKey: ["job", id] });
      qc.invalidateQueries({ queryKey: ["invoices"] });
      if (!isExpressJob && (result.emailSent || result.whatsappSent)) {
        moveStatus("invoiced");
      }
      qc.invalidateQueries({ queryKey: ["message-log"] });
      showSendResult(result);
    },
    onError: (e: Error) => toast.error(e.message || "Failed to send invoice"),
  });

  const syncInvoiceMutation = useMutation({
    mutationFn: (invoiceId: string) => fetch(`${API}/api/invoices/${invoiceId}/sync?tenant=${TENANT}`, {
      method: "POST",
    }).then(async r => { if (!r.ok) { const e = await r.json(); throw new Error(e.error ?? "Failed"); } return r.json(); }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["job", id] });
      qc.invalidateQueries({ queryKey: ["invoices"] });
      toast.success("Invoice synced with latest quotation");
    },
    onError: (e: any) => toast.error(e.message ?? "Failed to sync invoice"),
  });

  const createQuotationMutation = useMutation({
    mutationFn: () => fetch(`${API}/api/quotations/from-job/${id}?tenant=${TENANT}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    }).then(r => { if (!r.ok) throw new Error(); return r.json(); }),
    onSuccess: async (data) => {
      await qc.cancelQueries({ queryKey: ["job", id] });
      qc.setQueriesData<DetailData>({ queryKey: ["job", id] }, previous =>
        previous && data.quotation ? {
          ...previous,
          job: { ...previous.job, quotation_id: data.quotation.id },
          quotation: data.quotation,
        } : previous);
      qc.invalidateQueries({ queryKey: ["quotation", data.quotation?.id] });
      qc.invalidateQueries({ queryKey: ["job", id] });
      qc.invalidateQueries({ queryKey: ["quotations"] });
      toast.success(data.reused ? (data.added ? `Added ${data.added} new item${data.added === 1 ? "" : "s"} to quotation ${data.quotation?.ref}` : `Quotation ${data.quotation?.ref} already exists`) : `Quotation ${data.quotation?.ref} created`);
    },
    onError: () => toast.error("Failed to create quotation"),
  });


  const revertToSharedMutation = useMutation({
    mutationFn: () =>
      fetch(`${API}/api/quotations/${quotation?.id}/revert-to-sent?tenant=${TENANT}`, { method: "POST" })
        .then(r => { if (!r.ok) throw new Error(); return r.json(); }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["job", id] }); toast.success("Quotation reverted to Shared"); },
    onError: () => toast.error("Failed to revert quotation"),
  });

  const approveQuotationMutation = useMutation({
    mutationFn: () =>
      fetch(`${API}/api/quotations/${quotation?.id}/approve?tenant=${TENANT}`, { method: "POST" })
        .then(r => { if (!r.ok) throw new Error(); return r.json(); }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["job", id] }); toast.success("Quotation approved"); },
    onError: () => toast.error("Failed to approve quotation"),
  });

  const rejectQuotationMutation = useMutation({
    mutationFn: (reason: string) =>
      fetch(`${API}/api/quotations/${quotation?.id}/reject?tenant=${TENANT}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ note: reason }),
      }).then(r => { if (!r.ok) throw new Error(); return r.json(); }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["job", id] });
      toast.success("Quotation rejected — job cancelled");
      setShowRejectConfirm(false);
      setRejectReason("");
    },
    onError: () => toast.error("Failed to reject quotation"),
  });

  const shareQuotationMutation = useMutation({
    mutationFn: (channels: { whatsapp: boolean; email: boolean }) =>
      fetch(`${API}/api/quotations/${quotation?.id}/send?tenant=${TENANT}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ channels: channelArray(channels) }),
      }).then(r => { if (!r.ok) throw new Error(); return r.json(); }),
    onSuccess: (result) => {
      qc.invalidateQueries({ queryKey: ["job", id] });
      qc.invalidateQueries({ queryKey: ["quotation"] });
      qc.invalidateQueries({ queryKey: ["message-log"] });
      showSendResult(result);
      setShowShareModal(false);
      setShareChannels({ whatsapp: false, email: false });
    },
    onError: () => toast.error("Failed to share quotation"),
  });


  const { data, isLoading, error: loadError, isFetching: jobFetching, refetch: retryLoad } = useQuery<DetailData>({
    queryKey: ["job", id, TENANT],
    queryFn: ({ signal }) => fetchJobDetail<DetailData>(`${API}/api/jobs/${id}?tenant=${TENANT}`, signal),
    retry: retryJobDetail,
    retryDelay: attempt => Math.min(750 * 2 ** attempt, 3_000),
    staleTime: 10_000,
    refetchInterval: query => query.state.data?.job?.type === "service_job" && query.state.data?.job?.status === "on_hold" ? 3_000 : 15_000,
  });

  const jobStatus = (data as any)?.job?.status;
  const hasCheckIn = !!data?.checkIn;
  // Job Card invoices require an approved report; Express invoices stand alone.
  const billingReportQ = useJobReport(id ?? "", TENANT, !isExpressJob && !!id && ["completed", "invoiced", "paid"].includes(jobStatus));
  useEffect(() => {
    if (data?.job.type === "quick_repair") {
      navigate(`/express-jobs/history/${id}?tenant=${encodeURIComponent(TENANT)}`, { replace: true });
      return;
    }
    if (!moduleType && data?.job.type === "express_job") {
      navigate(`/express-jobs/${id}?tenant=${encodeURIComponent(TENANT)}`, { replace: true });
    }
  }, [moduleType, data?.job.type, id, navigate]);
  useEffect(() => {
    if (!detailsEditOpen) return;
    mileageBaseline.current = { job: data?.job.mileage_in ?? null, vehicle: (data?.job as any)?.vehicle_mileage ?? null };
    setMileageOverride(false); setMileageOverrideReason("");
  }, [detailsEditOpen]);
  useEffect(() => {
    if (!jobStatus) return;
    // Technicians can only see Inspection + Job Report tabs — default to Inspection,
    // switch to Job Report once the job is in-progress/completed.
    if (isTechnician) {
      const technicianTab = !isExpressJob && ["in_progress", "completed", "invoiced", "paid", "delivered"].includes(jobStatus)
        ? "report"
        : "parts";
      setActiveTab(technicianTab);
      return;
    }
    if (isExpressJob && ["waiting", "on_hold"].includes(jobStatus) && hasCheckIn) { setActiveTab("parts"); return; }
    const statusTabMap: Record<string, string> = {
      new: "work", waiting: "work",
      on_hold: "parts", qc: "cost",
      in_progress: "report",
      completed: "invoices", invoiced: "invoices",
      delivered: "work",
    };
    const target = statusTabMap[jobStatus] ?? "work";
    setActiveTab(target);
  }, [jobStatus, isTechnician, isExpressJob, hasCheckIn]);

  const cancelMutation = useMutation({
    mutationFn: (note: string) =>
      fetch(`${API}/api/jobs/${id}/status?tenant=${TENANT}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "cancelled", cancellation_note: note.trim() }),
      }).then(async r => { if (!r.ok) throw new Error((await r.json().catch(() => null))?.error || "Failed to cancel job"); return r.json(); }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["job", id] });
      qc.invalidateQueries({ queryKey: ["jobs"] });
      qc.invalidateQueries({ queryKey: ["jobs-kanban"] });
      qc.invalidateQueries({ queryKey: ["bookings"] });
      toast.success(job?.booking_id ? "Job cancelled. The linked booking is now marked Cancelled." : "Job cancelled");
      setCancelOpen(false);
      setCancelNote("");
    },
    onError: (e: Error) => toast.error(e.message || "Failed to cancel job"),
  });

  const removePartMutation = useMutation({
    mutationFn: (partId: string) =>
      fetch(`${API}/api/jobs/${id}/parts/${partId}?tenant=${TENANT}`, { method: "DELETE" })
        .then(r => { if (!r.ok) throw new Error(); return r.json(); }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["job", id] });
      if (job?.quotation_id) qc.invalidateQueries({ queryKey: ["quotation", job.quotation_id] });
      toast.success("Part removed");
    },
    onError: () => toast.error("Failed to remove part"),
  });

  const updatePartPriceMutation = useMutation({
    mutationFn: ({ partId, unit_price }: { partId: string; unit_price: string }) =>
      fetch(`${API}/api/jobs/${id}/parts/${partId}?tenant=${TENANT}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ unit_price }),
      }).then(r => { if (!r.ok) throw new Error(); return r.json(); }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["job", id] }); toast.success("Price updated"); },
    onError: () => toast.error("Failed to update price"),
  });

  const updatePartQtyMutation = useMutation({
    mutationFn: ({ partId, qty }: { partId: string; qty: string }) =>
      fetch(`${API}/api/jobs/${id}/parts/${partId}?tenant=${TENANT}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ qty }),
      }).then(r => { if (!r.ok) throw new Error(); return r.json(); }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["job", id] });
      if (job?.quotation_id) qc.invalidateQueries({ queryKey: ["quotation", job.quotation_id] });
      toast.success("Quantity updated");
    },
    onError: () => toast.error("Failed to update quantity"),
  });

  const removePhotoMutation = useMutation({
    mutationFn: (photoId: string) =>
      fetch(`${API}/api/jobs/${id}/photos/${photoId}?tenant=${TENANT}`, { method: "DELETE" })
        .then(r => { if (!r.ok) throw new Error(); return r.json(); }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["job", id] }); toast.success("Photo removed"); },
    onError: () => toast.error("Failed to remove photo"),
  });

  const releaseAssignMutation = useMutation({
    mutationFn: (assignId: string) =>
      fetch(`${API}/api/jobs/${id}/assign/${assignId}?tenant=${TENANT}`, { method: "DELETE" })
        .then(r => { if (!r.ok) throw new Error(); return r.json(); }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["job", id] }); toast.success("Technician released"); },
    onError: () => toast.error("Failed to release technician"),
  });

  const addNoteMutation = useMutation({
    mutationFn: (note: string) => {
      return fetch(`${API}/api/jobs/${id}/notes?tenant=${TENANT}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ note }),
      }).then(r => { if (!r.ok) throw new Error(); return r.json(); });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["job", id] });
      setNewNote("");
      toast.success("Note saved");
    },
    onError: () => toast.error("Failed to save note"),
  });

  const addReportNoteMutation = useMutation({
    mutationFn: (note: string) => {
      return fetch(`${API}/api/jobs/${id}/notes?tenant=${TENANT}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ note, type: "report" }),
      }).then(r => { if (!r.ok) throw new Error(); return r.json(); });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["job", id] });
      setNewReportNote("");
      toast.success("Report entry saved");
    },
    onError: () => toast.error("Failed to save report entry"),
  });

  const deleteReportNoteMutation = useMutation({
    mutationFn: (noteId: string) =>
      fetch(`${API}/api/jobs/${id}/notes/${noteId}?tenant=${TENANT}`, { method: "DELETE" })
        .then(r => { if (!r.ok) throw new Error(); return r.json(); }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["job", id] });
      toast.success("Report entry deleted");
    },
    onError: () => toast.error("Failed to delete report entry"),
  });

  const startTimerMutation = useMutation({
    mutationFn: () =>
      fetch(`${API}/api/jobs/${id}/time?tenant=${TENANT}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "start", notes: timerNote || null }),
      }).then(r => { if (!r.ok) throw new Error(); return r.json(); }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["job", id] });
      toast.success("Timer started");
      setTimerNote("");
    },
    onError: () => toast.error("Failed to start timer"),
  });

  const stopTimerMutation = useMutation({
    mutationFn: () =>
      fetch(`${API}/api/jobs/${id}/time?tenant=${TENANT}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "stop" }),
      }).then(r => { if (!r.ok) throw new Error(); return r.json(); }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["job", id] });
      toast.success("Timer stopped");
    },
    onError: () => toast.error("Failed to stop timer"),
  });

  const { data: catData } = useQuery({
    queryKey: ["catalog", TENANT],
    queryFn: () => fetch(`${API}/api/settings/catalog?tenant=${TENANT}`).then(r => r.json()),
    staleTime: 60_000,
  });
  const catalogSet = useMemo(() => {
    const items: any[] = catData?.items ?? [];
    const set = new Set<string>();
    items.forEach(i => { set.add(i.name.toLowerCase()); if (i.sku) set.add(i.sku.toLowerCase()); });
    return set;
  }, [catData]);

  if (isLoading) {
    return (
      <div className="space-y-5 max-w-5xl mx-auto">
        <Skeleton className="h-6 w-24" />
        <Skeleton className="h-10 w-64" />
        <div className="grid grid-cols-4 gap-3">
          {[1,2,3,4].map(i => <Skeleton key={i} className="h-20 rounded-lg" />)}
        </div>
        <Skeleton className="h-96 rounded-lg" />
      </div>
    );
  }

  const jobMissing = loadError instanceof JobDetailLoadError && loadError.status === 404;
  if (loadError && !jobMissing && !data?.job) {
    return (
      <div role="alert" className="flex flex-col items-center justify-center py-24 gap-4 text-center">
        <AlertTriangle className="h-10 w-10 text-amber-600" />
        <h1 className="text-lg font-semibold">Couldn’t load this {moduleType === "inspection" ? "inspection" : "job card"}</h1>
        <p className="max-w-md text-sm text-muted-foreground">{loadError.message}</p>
        <div className="flex flex-wrap justify-center gap-3">
          <Button disabled={jobFetching} onClick={() => retryLoad()}>
            <RefreshCw className={cn("mr-2 h-4 w-4", jobFetching && "animate-spin")} />{jobFetching ? "Retrying…" : "Retry"}
          </Button>
          <Button variant="outline" onClick={() => navigate(backPath)}>Back to {backLabel.toLowerCase()}</Button>
        </div>
      </div>
    );
  }

  if (jobMissing || !data?.job || (moduleType && data.job.type !== moduleType)) {
    return (
      <div className="flex flex-col items-center justify-center py-32 gap-4">
        <Wrench className="w-12 h-12 text-muted-foreground/20" />
        <p className="text-muted-foreground">{moduleType === "inspection" ? "Inspection" : "Job Card"} not found</p>
        <Button variant="outline" size="sm" onClick={() => navigate(backPath)}>Back to {backLabel.toLowerCase()}</Button>
      </div>
    );
  }

  const { job, statusHistory, assignments, timeLogs, totalMinutes, parts, photos, quotation,
          quotationOutOfSync = false, quotationChanges = [],
          inspectionParts = [], inspectionTechNote, inspectionRef,
          techNotes = [], reportNotes = [], invoices = [] } = data as any;
  const isInspection = moduleType === "inspection";
  const isInspectionStage = isInspection || job.status === "on_hold" || job.type === "service_job" && job.status === "qc" || isExpressJob && job.status === "waiting" && !!data.checkIn;
  const waitingForInspection = job.type === "service_job" && job.status === "on_hold" && (data as any).inspectionWorkflow !== "manual";
  const canEditInspectionItems = isInspectionStage && !isFinance && !waitingForInspection;
  const isEstimationStage = job.status === "qc";
  const statusSet    = isInspection ? INSPECTION_STATUSES : isExpressJob ? EXPRESS_JOB_STATUSES : JOB_STATUSES;
  const expressStage = job.status === "on_hold" ? "waiting" : ["invoiced", "paid"].includes(job.status) ? "completed" : job.status;
  const currentLane  = statusSet.find(s => s.key === (isExpressJob ? expressStage : job.status)) ?? JOB_STATUSES.find(s => s.key === job.status);
  const partsTotal  = parts.reduce((sum: number, p: Part) => sum + parseFloat(p.line_total), 0);

  const runningLog: TimeLog | undefined = timeLogs.find((l: TimeLog) => !l.ended_at);

  const asJobRow: JobRow = {
    id: job.id, ref: job.ref, status: job.status, priority: job.priority,
    bay: job.bay, client_id: job.client_id, client_name: job.client_name,
    vehicle_id: job.vehicle_id, plate_number: job.plate_number,
    advisor_id: job.advisor_id, technician_id: job.technician_id,
    customer_concern: job.customer_concern, internal_note: job.internal_note,
    mileage_in: job.mileage_in,
  };

  const needsVin = job.status === "new" && !job.vin;
  const needsMileage = job.status === "new" && !(job.mileage_in ?? (job as any).vehicle_mileage);
  const needsAssignment = job.status === "waiting" && !job.technician_id;

  return (
    <div className="max-w-5xl">
      <div className="-mx-6 -mt-6 px-6 pt-6 pb-4 bg-white space-y-4">
        {/* Breadcrumb */}
        <button
          onClick={() => navigate(backPath)}
          className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors"
        >
          <ArrowLeft className="w-4 h-4" /> {backLabel}
        </button>
      </div>

      <div className="-mx-6 h-6 bg-gradient-to-b from-white to-[#f2f3ff]" />

      <div className="-mx-6 -mb-6 px-6 pb-6 bg-[#f2f3ff] space-y-4">

      {loadError && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <span>Couldn’t refresh this job. You’re viewing the last loaded details.</span>
          <Button size="sm" variant="outline" disabled={jobFetching} onClick={() => retryLoad()}>
            {jobFetching ? "Retrying…" : "Retry"}
          </Button>
        </div>
      )}

      <JobWorkTimer logs={timeLogs}/>
      {/* Header Card */}
      <div className="rounded-2xl border border-border bg-gradient-to-br from-background to-muted/20 shadow-sm overflow-hidden">
        <div className="px-6 py-5 flex flex-col lg:flex-row lg:items-center gap-5">
          {/* Vehicle + customer info */}
          <div className="flex items-start gap-4 flex-1 min-w-0">
            <div className="w-20 h-20 rounded-2xl bg-blue-50 border border-blue-100 flex items-center justify-center shrink-0"
              style={isInspection ? { backgroundColor: "#fff0ef", borderColor: "#ffd0ce" } : undefined}>
              {isInspection
                ? <ClipboardList className="w-9 h-9" style={{ color: "#ff5349" }} />
                : <CarBrandLogo make={job.make} size={48} />}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2 mb-1">
                <span className="text-[11px] font-bold uppercase tracking-widest bg-blue-100 text-blue-700 border border-blue-200 rounded-full px-2.5 py-0.5">
                  {job.priority === "urgent" ? "VIP Client" : job.priority === "high" ? "Premium Client" : "Client"}
                </span>
                <span className="text-[11px] font-bold font-mono bg-slate-100 text-slate-600 border border-slate-200 rounded-full px-2.5 py-0.5">
                  #{job.ref}
                </span>
                {runningLog && (
                  <span className="text-[11px] font-bold bg-orange-100 text-orange-700 border border-orange-200 rounded-full px-2.5 py-0.5 flex items-center gap-1 animate-pulse">
                    <Clock className="w-3 h-3" />Timer running
                  </span>
                )}
              </div>
              <h1 className="text-2xl font-bold leading-tight truncate">
                {job.client_name ?? <span className="text-muted-foreground/50 text-lg font-normal">No customer linked</span>}
              </h1>
              <div className="flex items-center gap-2 mt-1 text-sm text-muted-foreground flex-wrap">
                <span>{[job.year, job.make, job.model].filter(Boolean).join(" ")}</span>
                {job.color && <><span className="text-border">•</span><span>{job.color}</span></>}
                {job.plate_number && <><span className="text-border">•</span><span className="font-mono font-semibold text-foreground">{job.plate_number}</span></>}
              </div>
              <div className="flex items-center gap-1.5 mt-1">
                <span className="text-xs font-mono text-muted-foreground">VIN:</span>
                <span className="text-xs font-mono text-muted-foreground">{job.vin ?? "—"}</span>
              </div>
            </div>
          </div>

          {/* Info strip */}
          <div className="flex items-center gap-0 lg:gap-0 border-t lg:border-t-0 lg:border-l border-border pt-4 lg:pt-0 lg:pl-6 flex-wrap gap-y-3">

            {/* MILEAGE — read-only */}
            <div className="flex items-stretch">
              <div className="text-center min-w-[70px]">
                <p className="text-[9px] font-bold uppercase tracking-widest text-muted-foreground mb-1">Mileage</p>
                <p className="text-sm font-semibold text-foreground">
                  {(() => { const val = job.mileage_in ?? (job as any).vehicle_mileage; if (!val) return "—"; const n = parseInt(String(val).replace(/,/g, "")); return isNaN(n) ? String(val) : `${n.toLocaleString()} ${distanceUnit}`; })()}
                </p>
              </div>
            </div>

            <div className="w-px bg-border mx-4 hidden sm:block" />

            {/* BAY — read-only */}
            <div className="flex items-stretch">
              <div className="text-center min-w-[70px]">
                <p className="text-[9px] font-bold uppercase tracking-widest text-muted-foreground mb-1">Bay</p>
                <p className="text-sm font-semibold text-foreground">{job.bay ?? "—"}</p>
              </div>
            </div>

            <div className="w-px bg-border mx-4 hidden sm:block" />

            {/* TECHNICIAN — read-only */}
            <div className="flex items-stretch">
              <div className="text-center min-w-[70px]">
                <p className="text-[9px] font-bold uppercase tracking-widest text-muted-foreground mb-1">Technician</p>
                <p className={cn("text-sm", job.technician_name ? "font-semibold text-foreground" : "text-muted-foreground")}>{job.technician_name ?? "—"}</p>
              </div>
            </div>

            <div className="w-px bg-border mx-4 hidden sm:block" />

            {/* STATUS — static */}
            <div className="flex items-stretch">
              <div className="text-center min-w-[70px]">
                <p className="text-[9px] font-bold uppercase tracking-widest text-muted-foreground mb-1">Status</p>
                <p className="text-sm font-semibold text-blue-600 leading-snug">
                  {isExpressJob ? currentLane?.label : jobStatusLabel(job.status, isInspection)}
                </p>
              </div>
            </div>

            {!["service_job", "express_job"].includes(job.type) && <>
            <div className="w-px bg-border mx-4 hidden sm:block" />

            {/* EST. COMPLETION — static */}
            <div className="flex items-stretch">
              <div className="text-center min-w-[70px]">
                <p className="text-[9px] font-bold uppercase tracking-widest text-muted-foreground mb-1">Est. Completion</p>
                <p className="text-sm font-semibold text-foreground leading-snug">
                  {job.scheduled_date ? (() => {
                    const d = new Date(job.scheduled_date);
                    const today = new Date();
                    return d.toDateString() === today.toDateString()
                      ? `Today, ${d.toLocaleTimeString("en-AE", { hour: "2-digit", minute: "2-digit" })}`
                      : fmtDate(job.scheduled_date);
                  })() : "—"}
                </p>
              </div>
            </div>
            </>}

          </div>
        </div>

        {/* Action bar */}
        <div className="px-6 py-3 border-t border-border bg-muted/30 flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2 flex-wrap">
            {!quotation && isInspection && !isFinance && (job.status === "completed" || job.status === "delivered") && (
              <Button size="sm" variant="outline" className="gap-1.5 h-8 text-xs" disabled={createQuotationMutation.isPending} onClick={() => createQuotationMutation.mutate()}>
                <FileText className="w-3.5 h-3.5" />
                {createQuotationMutation.isPending ? "Creating…" : "Create quotation"}
              </Button>
            )}
          </div>
          {!isFinance && (
          <div className="flex items-center gap-2 ml-auto">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm" variant="outline" className="px-2 h-8">
                  <MoreHorizontal className="w-4 h-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {!["cancelled", "delivered"].includes(job.status) && (
                  <DropdownMenuItem className="text-destructive focus:text-destructive" onClick={() => { setCancelNote(""); setCancelOpen(true); }}>
                    <X className="w-3.5 h-3.5 mr-2" />Cancel job
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          )}
        </div>
      </div>

      {/* Service Flow Tracker */}
      <ServiceFlowTracker
        currentStatus={isExpressJob ? expressStage : job.status}
        statusHistory={statusHistory}
        isInspection={isInspection}
        isExpressJob={isExpressJob}
        onStepClick={isFinance ? undefined : (key) => moveStatus(key)}
      />
      {job.status === "delivered" && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-200 bg-blue-50 p-4">
          <div>
            <p className="font-semibold text-blue-950">This delivered job stays closed</p>
            <p className="text-sm text-blue-900">A comeback creates a separate linked job. The original invoice and payment stay unchanged.</p>
          </div>
          {canManageBilledStages(getSession()?.role) ? (
            <Button onClick={() => { setComebackReason(""); setComebackOpen(true); }}>Reopen as comeback</Button>
          ) : <p className="text-sm text-blue-900">Ask an Owner or Admin to reopen as a comeback.</p>}
        </div>
      )}
      {job.status === "delivered" && data.handover && (
        <DeliveryHandoverRecord jobId={job.id} record={data.handover} feedback={data.deliveryFeedback} showSignature={getSession()?.role !== "technician"} />
      )}
      <DeliveryHandoverDialog
        express={isExpressJob}
        open={handoverOpen}
        invoicePaid={(invoices as any[])[0]?.status === "paid"}
        pending={moveStatusMutation.isPending}
        onClose={() => setHandoverOpen(false)}
        onSubmit={handover => moveStatusMutation.mutate({ status: "delivered", expected_status: job.status, handover })}
      />
      {data.comebackLinks?.map(link => (
        <div key={link.jobId} className="rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm">
          <button className="font-semibold text-blue-800 underline" onClick={() => navigate(`/jobs/${link.jobId}`)}>
            {link.direction === "parent" ? "Comeback for" : "Linked comeback"} {link.ref}
          </button>
          <p className="mt-1 whitespace-pre-wrap">{link.reason}</p>
        </div>
      ))}
      <Dialog open={backwardTarget !== null} onOpenChange={open => { if (!moveStatusMutation.isPending && !open) setBackwardTarget(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Confirm backward move</DialogTitle>
            <DialogDescription>
              Move from {jobStatusLabel(backwardFrom, isInspection)} to {jobStatusLabel(backwardTarget ?? "", isInspection)}?
              {" "}Your name, the time, and your reason will be recorded. This does not undo invoice payments or customer approvals.
            </DialogDescription>
          </DialogHeader>
          <Label htmlFor="backward-reason">Reason for moving backward *</Label>
          <Textarea id="backward-reason" maxLength={2000} value={backwardReason} onChange={e => setBackwardReason(e.target.value)} placeholder="Explain what needs to be corrected…" />
          <DialogFooter>
            <Button variant="outline" disabled={moveStatusMutation.isPending} onClick={() => setBackwardTarget(null)}>Cancel</Button>
            <Button disabled={!backwardReason.trim() || moveStatusMutation.isPending} onClick={() => {
              if (backwardTarget && validateTransition(backwardTarget)) moveStatusMutation.mutate({
                status: backwardTarget, note: backwardReason.trim(), confirmed: true, expected_status: backwardFrom,
              });
            }}>{moveStatusMutation.isPending ? "Moving…" : "Confirm backward move"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={comebackOpen} onOpenChange={open => { if (!comebackMutation.isPending) setComebackOpen(open); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Reopen as comeback</DialogTitle>
            <DialogDescription>Create a new job card for the same customer and vehicle. The original job stays Delivered. Its invoice, payment, signed check-in and approvals will not be copied or changed. The comeback starts with a fresh check-in.</DialogDescription>
          </DialogHeader>
          <Label htmlFor="comeback-reason">Reason for comeback *</Label>
          <Textarea id="comeback-reason" maxLength={2000} value={comebackReason} onChange={e => setComebackReason(e.target.value)} placeholder="Describe why the vehicle has returned…" />
          <DialogFooter>
            <Button variant="outline" disabled={comebackMutation.isPending} onClick={() => setComebackOpen(false)}>Cancel</Button>
            <Button disabled={!comebackReason.trim() || comebackMutation.isPending} onClick={() => comebackMutation.mutate()}>
              {comebackMutation.isPending ? "Creating…" : "Create comeback job"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Cancellation banner */}
      {quotation?.status !== "approved" && quotationChanges.length > 0 && (
        <div role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-950">
          <p className="font-semibold">Quotation changed — customer re-approval required</p>
          <p className="mt-1 text-sm">The previous approval no longer covers these items. Review pricing and send the revised quotation for approval before starting work.</p>
          <ul className="mt-2 max-h-48 overflow-auto list-disc pl-5 text-sm space-y-1">
            {quotationChanges.map((change: string, index: number) => <li key={index}>{change}</li>)}
          </ul>
          <Button variant="outline" size="sm" className="mt-3" onClick={() => setActiveTab("cost")}>Review revised quotation</Button>
        </div>
      )}
      {job.status === "cancelled" && (
        <div className="rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 flex items-start gap-3">
          <X className="w-4 h-4 text-destructive mt-0.5 shrink-0" />
          <div>
            <p className="text-sm font-semibold text-destructive">Job cancelled</p>
            {job.cancellation_note && (
              <p className="text-sm text-muted-foreground mt-0.5 whitespace-pre-wrap">{job.cancellation_note}</p>
            )}
          </div>
        </div>
      )}

      {/* Next Required Action — full width */}
      {job.status !== "cancelled" && (
        <div className="space-y-4">
          {(() => {
            const approvedForWork = job.type === "service_job" && job.status === "qc"
              && quotation?.status === "approved" && !quotationOutOfSync;
            const NEXT_ACTION: Record<string, { title: string; desc: string; btn: string; icon: React.ReactNode }> = {
              new:           { title: "Check In Vehicle",                desc: "Verify vehicle arrival, record mileage and start the job card.",                                              btn: "Start Check-in",       icon: <ClipboardCheck className="w-4 h-4" /> },
              waiting:       { title: "Send to Technician",              desc: "Vehicle is checked in. Assign a technician and bay, then send the job to the technician to start the inspection.", btn: "Send to Technician",     icon: <Eye className="w-4 h-4" /> },
              on_hold:       { title: "Complete Full Vehicle Inspection", desc: "The technician starts the inspection timer, records findings, services and parts, then submits them here for the quotation.", btn: "Start Inspection",     icon: <Eye className="w-4 h-4" /> },
              qc:            { title: "Prepare Estimation",              desc: "The technician's inspection findings, services and parts are ready. Review them, price the estimate and send the quotation to the customer.",                           btn: "Create Quotation",     icon: <Calculator className="w-4 h-4" /> },
              in_progress:   { title: "Work In Progress",                desc: "Work has started and the work timer is running.",                                                         btn: "Update Work Status",   icon: <Hammer className="w-4 h-4" /> },
              completed:     { title: "Ready for Invoicing",             desc: "Work is complete. Prepare and send the invoice to the customer.",                                             btn: "Mark as Invoiced",     icon: <Send className="w-4 h-4" /> },
              invoiced:      { title: (invoices as any[])[0]?.status === "paid" ? "Ready for Delivery" : "Awaiting Payment", desc: "Invoice has been sent. Once the customer pays, hand over the vehicle to complete the job.", btn: "Deliver the Vehicle",    icon: <Truck className="w-4 h-4" /> },
              paid:          { title: "Ready for Delivery",              desc: "Payment has been received. Prepare the vehicle for handover.",                                               btn: "Mark as Delivered",     icon: <Truck className="w-4 h-4" /> },
              delivered:     { title: "Vehicle Delivered",               desc: "The vehicle has been handed over to the customer. The job card is completed.",                                    btn: "",                      icon: <CheckCircle2 className="w-4 h-4" /> },
            };
            if (isExpressJob) {
              NEXT_ACTION.waiting = data?.checkIn
                ? {title: "Record Work & Create Invoice", desc: "Add the services and parts used, then write the work summary (AI can draft it from the items). Create Invoice marks the work done and builds the invoice from these items.", btn: "Create Invoice", icon: <Receipt className="w-4 h-4" />}
                : {title: "Complete Vehicle Check-in", desc: "Complete the vehicle check-in form to start the work.", btn: "Complete Check-in", icon: <ClipboardCheck className="w-4 h-4" />};
              NEXT_ACTION.on_hold = NEXT_ACTION.waiting;
              if (!invoices.length) NEXT_ACTION.completed = {title: "Work Done — Create Invoice", desc: "Check the services, parts and work summary, then create the invoice from these items.", btn: "Create Invoice", icon: <Receipt className="w-4 h-4" />};
              NEXT_ACTION.invoiced = {title:"Work Done — Invoice & Payment",desc:"Collect payment, then deliver the vehicle with keys returned, customer rating and signature.",btn:"Deliver the Vehicle",icon:<Truck className="w-4 h-4" />};
              NEXT_ACTION.paid = NEXT_ACTION.invoiced;
            }
            const action = approvedForWork ? {
              title: data.workDispatch ? "Waiting for Technician to Start" : "Assign to Start",
              desc: data.workDispatch
                ? "The approved work has been sent to the technician. The work timer starts when they start work."
                : "The customer has approved the estimation. Assign the approved work to the technician to start.",
              btn: "Assign to Start", icon: <Send className="w-4 h-4" />,
            } : NEXT_ACTION[job.status] ?? { title: "Update Status", desc: "Move this job to the next stage in the workflow.", btn: "Move Status", icon: <ArrowRight className="w-4 h-4" /> };

            const isReady = (() => {
              switch (job.status) {
                case "new": return true;
                case "waiting": return !!job.bay && (job.type !== "service_job" || !!job.technician_id);
                case "on_hold": return parts.length > 0 || techNotes.length > 0;
                case "qc": return !!quotation;
                case "in_progress": return reportNotes.length > 0;
                case "completed": return invoices.length > 0 || reportNotes.length > 0;
                case "invoiced": return true;
                case "paid": return true;
                default: return true;
              }
            })();

            return (
              <div className="rounded-xl border border-border bg-background px-4 sm:px-6 py-5 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-6">
                <div className="flex-1 min-w-0">
                  <p className="text-[10px] font-bold uppercase tracking-widest text-slate-500 flex items-center gap-1.5 mb-3">
                    <span className={cn("w-1.5 h-1.5 rounded-full inline-block", isReady ? "bg-blue-600" : "bg-gray-300")} />
                    Next required action
                  </p>
                  <h2 className="text-xl font-bold leading-tight text-foreground mb-2 flex items-center gap-2 flex-wrap">
                    {action.title}
                    {invoices[0]?.status === "paid" && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-green-100 text-green-700 border border-green-200 px-2.5 py-0.5 text-xs font-semibold">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Paid
                      </span>
                    )}
                  </h2>
                  {waitingForInspection ? <InspectionWaiting jobId={job.id} accepted={(data as any).inspectionWorkflow === "in_progress"} />
                    : <p className="text-sm text-muted-foreground leading-relaxed">{job.type === "service_job" && job.status === "on_hold" ? "Manual inspection enabled. Add the services and parts, then move to Estimation." : action.desc}</p>}
                  {!approvedForWork && job.type === "service_job" && job.status === "qc" && (data as any).inspectionWorkflow === "submitted" && (
                    <div className="mt-4"><InspectionProgress accepted completed /></div>
                  )}
                </div>
                {job.status !== "delivered" && !isFinance && (
                  <div className="flex flex-col gap-2 shrink-0 w-full sm:w-44">
                    {isExpressJob && job.status === "waiting" && !data?.checkIn ? (
                      <Button onClick={() => setCheckInOpen(true)}>Complete Check-in</Button>
                    ) : isExpressJob && (["waiting", "on_hold"].includes(job.status) || job.status === "completed" && !invoices.length) ? (
                      <Button disabled={expressInvoiceMutation.isPending} onClick={startExpressInvoice} data-testid="button-express-create-invoice">
                        {expressInvoiceMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin mr-1" /> : <Receipt className="w-4 h-4 mr-1" />}
                        {expressInvoiceMutation.isPending ? "Creating…" : "Create Invoice"}
                      </Button>
                    ) : isExpressJob && ["completed", "invoiced", "paid"].includes(job.status) && invoices[0]?.status === "paid" ? (
                      <Button onClick={() => setHandoverOpen(true)}>Deliver the Vehicle</Button>
                    ) : isExpressJob && ["invoiced", "paid"].includes(job.status) ? (
                      <Button onClick={() => setActiveTab("invoices")}>View invoice / payment</Button>
                    ) : waitingForInspection ? null : job.status === "on_hold" ? (
                      <button
                        onClick={() => moveStatus("qc")}
                        disabled={moveStatusMutation.isPending || createQuotationMutation.isPending}
                        className={cn(
                          "w-full h-10 rounded-xl border-2 transition-colors flex items-center justify-center gap-2 disabled:opacity-50",
                          isReady ? "border-[#161aff] bg-[#161aff] text-white hover:bg-[#1014cc] hover:border-[#1014cc] hover:shadow-lg hover:scale-[1.03]" : "bg-transparent border-[#161aff]/40 text-[#161aff]/60 hover:border-[#161aff]/70 hover:text-[#161aff]/80"
                        )}
                      >
                        <Calculator className="w-4 h-4" />
                        <span className="text-xs font-bold">{moveStatusMutation.isPending ? "Preparing Estimation…" : "Move to Estimation"}</span>
                      </button>
                    ) : job.status === "qc" ? (() => {
                      const qApproved = quotation?.status === "approved" && !quotationOutOfSync;
                      if (qApproved) return <WorkDispatchButton jobId={job.id} detail={data} />;
                      return (
                        <button
                          onClick={() => {
                              if (!quotation) createQuotationMutation.mutate();
                              setActiveTab("cost");
                              setTimeout(() => tabsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
                          }}
                          disabled={moveStatusMutation.isPending}
                          className={cn(
                            "w-full h-10 rounded-xl border-2 transition-colors flex items-center justify-center gap-2 disabled:opacity-50",
                            qApproved ? "border-[#161aff] bg-[#161aff] text-white hover:bg-[#1014cc] hover:border-[#1014cc] hover:shadow-lg hover:scale-[1.03]" : "bg-transparent border-[#161aff]/40 text-[#161aff]/60 hover:border-[#161aff]/70 hover:text-[#161aff]/80"
                          )}
                        >
                          {qApproved ? <Hammer className="w-4 h-4" /> : <Calculator className="w-4 h-4" />}
                          <span className="text-xs font-bold">{quotation ? "Review Quotation" : "Create Quotation"}</span>
                        </button>
                      );
                    })() : job.status === "in_progress" ? (() => {
                      const hasReport = reportNotes.length > 0;
                      return (
                        <button
                          onClick={() => {
                            if (hasReport) {
                              moveStatus("completed");
                            } else {
                              setActiveTab("report");
                              setTimeout(() => tabsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
                            }
                          }}
                          disabled={moveStatusMutation.isPending}
                          className={cn(
                            "w-full h-10 rounded-xl border-2 transition-colors flex items-center justify-center gap-2 disabled:opacity-50",
                            hasReport ? "border-[#161aff] bg-[#161aff] text-white hover:bg-[#1014cc] hover:border-[#1014cc] hover:shadow-lg hover:scale-[1.03]" : "bg-transparent border-[#161aff]/40 text-[#161aff]/60 hover:border-[#161aff]/70 hover:text-[#161aff]/80"
                          )}
                        >
                          {hasReport ? <CheckCircle2 className="w-4 h-4" /> : <Hammer className="w-4 h-4" />}
                          <span className="text-xs font-bold">{hasReport ? "Work Completed" : "Update Work Status"}</span>
                        </button>
                      );
                    })() : job.status === "completed" ? (() => {
                      const inv = (invoices as any[])[0];
                      const rStatus = billingReportQ.data?.report?.status;
                      const reportOk = isExpressJob || (rStatus ? rStatus === "approved"
                        : billingReportQ.isSuccess && (job.type !== "service_job" || reportNotes.length > 0));
                      const hasInvoice = !!inv;
                      const isSent = hasInvoice && inv.status !== "draft";
                      return (
                        <div className="flex flex-col gap-2 w-full">
                          {!isExpressJob && isSent && (
                            <button
                              onClick={() => moveToNext()}
                              disabled={moveStatusMutation.isPending}
                              className="w-full h-10 rounded-xl border-2 border-[#161aff] bg-[#161aff] text-white transition-colors flex items-center justify-center gap-2 disabled:opacity-50 hover:bg-[#1014cc] hover:border-[#1014cc] hover:shadow-lg hover:scale-[1.03]"
                            >
                              <CheckCircle2 className="w-4 h-4" />
                                <span className="text-xs font-bold">{moveStatusMutation.isPending ? "Updating…" : inv.status === "paid" ? "Move to Invoiced" : "Invoice Sent"}</span>
                            </button>
                          )}
                          {!reportOk && !isSent ? (
                            <>
                              <button
                                onClick={() => { setActiveTab("report"); setTimeout(() => tabsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 50); }}
                                className="w-full h-10 rounded-xl border-2 border-[#161aff] bg-[#161aff] text-white transition-colors flex items-center justify-center gap-2 hover:bg-[#1014cc] hover:border-[#1014cc] hover:shadow-lg hover:scale-[1.03]"
                                data-testid="button-approve-report-first"
                              >
                                <ClipboardCheck className="w-4 h-4" />
                                <span className="text-xs font-bold">Approve Report First</span>
                              </button>
                              <p className="text-[11px] text-muted-foreground leading-snug">The invoice can be sent after the Job Completion Report is approved.</p>
                            </>
                          ) : <button
                            onClick={() => {
                              if (hasInvoice) {
                                setShareChannels({ whatsapp: false, email: false });
                                setShowShareInvoice(true);
                              } else {
                                isExpressJob ? startExpressInvoice() : createInvoiceMutation.mutate();
                              }
                            }}
                            disabled={createInvoiceMutation.isPending || expressInvoiceMutation.isPending || sendInvoiceMutation.isPending}
                            className={cn(
                              "w-full h-10 rounded-xl border-2 transition-colors flex items-center justify-center gap-2 disabled:opacity-50",
                              isSent
                                ? "bg-transparent border-[#161aff]/40 text-[#161aff] hover:border-[#161aff] hover:bg-[#161aff]/5"
                                : "border-[#161aff] bg-[#161aff] text-white hover:bg-[#1014cc] hover:border-[#1014cc] hover:shadow-lg hover:scale-[1.03]"
                            )}
                          >
                            {hasInvoice ? <Send className="w-4 h-4" /> : <Receipt className="w-4 h-4" />}
                            <span className="text-xs font-bold">
                              {createInvoiceMutation.isPending || expressInvoiceMutation.isPending ? "Creating…" : sendInvoiceMutation.isPending ? "Sending…" : isSent ? "Resend Invoice" : hasInvoice ? "Send Invoice" : "Create Invoice"}
                            </span>
                          </button>}
                        </div>
                      );
                    })() : job.status === "invoiced" ? (() => {
                      const inv = (invoices as any[])[0];
                      const invPaid = !!inv && inv.status === "paid";
                      return (
                        <div className="flex flex-col gap-2 w-full">
                          {inv && (
                            <button
                              onClick={() => {
                                setShareChannels({ whatsapp: false, email: false });
                                setShowShareInvoice(true);
                              }}
                              disabled={sendInvoiceMutation.isPending}
                              className="w-full h-10 rounded-xl border-2 bg-transparent transition-colors flex items-center justify-center gap-2 disabled:opacity-50 border-[#161aff]/40 text-[#161aff] hover:border-[#161aff] hover:bg-[#161aff]/5"
                            >
                              <Send className="w-4 h-4" />
                              <span className="text-xs font-bold">{sendInvoiceMutation.isPending ? "Sending…" : "Resend Invoice"}</span>
                            </button>
                          )}
                          <button
                            onClick={() => {
                              if (job.type === "service_job") setHandoverOpen(true);
                              else moveStatus("delivered");
                            }}
                            disabled={!invPaid || moveStatusMutation.isPending}
                            title={invPaid ? "Hand over the vehicle to the customer" : "Waiting for the invoice to be paid"}
                            className={cn(
                              "w-full h-10 rounded-xl border-2 transition-colors flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed",
                              invPaid
                                ? "border-[#161aff] bg-[#161aff] text-white hover:bg-[#1014cc] hover:border-[#1014cc] hover:shadow-lg hover:scale-[1.03]"
                                : "border-[#161aff]/40 bg-transparent text-[#161aff]/60",
                            )}
                          >
                            <Truck className="w-4 h-4" />
                            <span className="text-xs font-bold">{moveStatusMutation.isPending ? "Updating…" : "Deliver the Vehicle"}</span>
                          </button>
                        </div>
                      );
                    })() : job.status === "paid" ? (() => {
                      return (
                        <button
                          onClick={() => moveToNext()}
                          disabled={moveStatusMutation.isPending}
                          className="w-full h-10 rounded-xl border-2 border-[#161aff] bg-[#161aff] text-white transition-colors flex items-center justify-center gap-2 disabled:opacity-50 hover:bg-[#1014cc] hover:border-[#1014cc] hover:shadow-lg hover:scale-[1.03]"
                        >
                          <Truck className="w-4 h-4" />
                          <span className="text-xs font-bold">{moveStatusMutation.isPending ? "Updating…" : "Deliver the Vehicle"}</span>
                        </button>
                      );
                    })() : job.type === "service_job" && job.status === "waiting" && (!job.bay || !job.technician_id) ? (
                      <>
                        <button
                          disabled
                          aria-describedby="send-to-technician-blocked"
                          className="w-full h-10 rounded-xl border-2 bg-transparent border-[#161aff]/40 text-[#161aff]/60 flex items-center justify-center gap-2 opacity-50 cursor-not-allowed"
                        >
                          {action.icon}
                          <span className="text-xs font-bold">{action.btn}</span>
                        </button>
                        <p id="send-to-technician-blocked" role="status" className="text-xs text-amber-700">Assign a technician and bay first.</p>
                      </>
                    ) : (
                      <button
                        onClick={() => moveToNext()}
                        disabled={moveStatusMutation.isPending}
                        className={cn(
                          "w-full h-10 rounded-xl border-2 transition-colors flex items-center justify-center gap-2 disabled:opacity-50",
                          isReady ? "border-[#161aff] bg-[#161aff] text-white hover:bg-[#1014cc] hover:border-[#1014cc] hover:shadow-lg hover:scale-[1.03]" : "bg-transparent border-[#161aff]/40 text-[#161aff]/60 hover:border-[#161aff]/70 hover:text-[#161aff]/80"
                        )}
                      >
                        {action.icon}
                        <span className="text-xs font-bold">{action.btn}</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })()}

          <Dialog open={showFullTimeline} onOpenChange={setShowFullTimeline}>
            <DialogContent className="max-w-md max-h-[80vh] overflow-hidden flex flex-col">
              <DialogHeader>
                <DialogTitle>Activity Timeline</DialogTitle>
                <DialogDescription>{statusHistory.length} activities</DialogDescription>
              </DialogHeader>
              <div className="overflow-y-auto flex-1 pr-2">
                <div className="space-y-0">
                  {[...statusHistory].reverse().map((h, idx, arr) => (
                    <div key={h.id} className="flex gap-4">
                      <div className="flex flex-col items-center">
                        <div className="w-3 h-3 rounded-full bg-blue-600 shrink-0 mt-0.5" />
                        {idx < arr.length - 1 && (
                          <div className="w-px flex-1 bg-slate-200 my-1.5" />
                        )}
                      </div>
                      <div className={cn("min-w-0", idx < arr.length - 1 ? "pb-5" : "")}>
                        <p className="text-sm font-semibold text-foreground leading-tight">
                          {jobStatusLabel(h.to_status, isInspection)}
                        </p>
                        <p className="text-xs text-muted-foreground mt-0.5">
                          {h.changed_by_name ? `${h.changed_by_name} · ` : ""}
                          {new Date(h.created_at).toLocaleTimeString("en-AE", { hour: "2-digit", minute: "2-digit" })}
                        </p>
                        {h.note && <p className="mt-1 whitespace-pre-wrap text-sm text-muted-foreground">{h.note}</p>}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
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
                    const inv = (invoices as any[])[0];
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
        </div>
      )}

      <div className="space-y-5">
        {/* Full-width tabs */}
        <div>
          <Tabs value={activeTab} onValueChange={setActiveTab} ref={tabsRef}>
            {(() => {
              const s = job.status;
              const showInspection = isExpressJob ? !!data.checkIn : !["new", "waiting"].includes(s);
              const showQuotation  = !isExpressJob && !["new", "waiting", "on_hold"].includes(s) && !isTechnician;
              const showReport     = !isExpressJob && !["new", "waiting", "on_hold", "qc"].includes(s);
              const showInvoices   = !["new", "waiting", "on_hold"].includes(s) && !isTechnician;
              return (
                <TabsList className="mb-4 flex-wrap h-auto gap-1">
                  {!isTechnician && (
                    <TabsTrigger value="work">Check-in</TabsTrigger>
                  )}
                  {(showInspection || isTechnician) && isInspection && (
                    <TabsTrigger value="parts">Diagnosis</TabsTrigger>
                  )}
                  {(showInspection || isTechnician) && !isInspection && job.source_inspection_id && (
                    <TabsTrigger value="inspection">Inspection</TabsTrigger>
                  )}
                  {(showInspection || isTechnician) && !isInspection && !job.source_inspection_id && (
                    <TabsTrigger value="parts">{isExpressJob ? "Work Items" : "Inspection"}</TabsTrigger>
                  )}
                  {showQuotation && (
                    <TabsTrigger value="cost">Quotation</TabsTrigger>
                  )}
                  {!isExpressJob && (showReport || isTechnician) && (
                    <TabsTrigger value="report">Job Report</TabsTrigger>
                  )}
                  {showInvoices && (
                    <TabsTrigger value="invoices">Invoices</TabsTrigger>
                  )}
                </TabsList>
              );
            })()}

            {/* ── Work tab ─────────────────────────────────────────────── */}
            <TabsContent value="work" className="space-y-4 mt-0">
              <CheckInRecord jobId={id!} record={(data as any).checkIn} />
              {/* Customer concern */}
              <div className="border border-border rounded-lg bg-background p-4 space-y-2">
                <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5" />Customer concern
                </p>
                <p className="text-sm leading-relaxed whitespace-pre-wrap">
                  {job.customer_concern ?? <span className="text-muted-foreground/50 italic">No customer concern recorded</span>}
                </p>
              </div>

              {/* Add more details */}
              {!isFinance && (
              <div className="border border-border rounded-lg bg-background overflow-hidden">
                <button
                  className="w-full px-4 py-3 flex items-center justify-between text-xs font-semibold text-muted-foreground uppercase tracking-wide hover:bg-muted/30 transition-colors"
                  onClick={() => setInlineField(inlineField === "more_details" ? null : "more_details")}
                >
                  <span className="flex items-center gap-1.5">
                    <Plus className="w-3.5 h-3.5" />Add more details
                  </span>
                  <ChevronRight className={cn("w-3.5 h-3.5 transition-transform", inlineField === "more_details" && "rotate-90")} />
                </button>
                {inlineField === "more_details" && (
                  <div className="px-4 pb-4 space-y-2 border-t border-border pt-3">
                    {job.internal_note && (
                      <p className="text-sm leading-relaxed whitespace-pre-wrap text-muted-foreground bg-muted/30 rounded-md p-3">{job.internal_note}</p>
                    )}
                    <Textarea
                      rows={3}
                      placeholder="Add additional details, observations, or notes…"
                      value={inlineValue}
                      onChange={e => setInlineValue(e.target.value)}
                      className="text-sm resize-none"
                    />
                    <div className="flex justify-end">
                      <Button
                        size="sm"
                        disabled={patchJobMutation.isPending || !inlineValue.trim()}
                        onClick={() => {
                          const updated = job.internal_note
                            ? `${job.internal_note}\n${inlineValue.trim()}`
                            : inlineValue.trim();
                          patchJobMutation.mutate({ internal_note: updated }, {
                            onSuccess: () => {
                              setInlineValue("");
                              toast.success("Details saved");
                            },
                          });
                        }}
                      >
                        {patchJobMutation.isPending ? "Saving…" : "Save Details"}
                      </Button>
                    </div>
                  </div>
                )}
              </div>
              )}

              {/* Vehicle and job details — read-only with Edit button */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Vehicle & Job Details</p>
                  {!isFinance && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-7 text-xs gap-1.5"
                    aria-label="Edit vehicle and job details"
                    onClick={() => {
                      setDetailsForm({
                        vin: job.vin ?? "",
                        mileage: job.mileage_in ?? "",
                        bay: job.bay ?? "",
                        estCompletion: "__none",
                        technician: job.technician_id ?? "__none",
                      });
                      setDetailsEditOpen(true);
                    }}
                  >
                    <Pencil className="w-3 h-3" />Edit
                  </Button>
                  )}
                </div>
                <div className={cn("grid grid-cols-2 gap-3", ["service_job", "express_job"].includes(job.type) ? "sm:grid-cols-4" : "sm:grid-cols-5")}>
                  <div className={cn("border rounded-lg bg-background p-3 space-y-1.5", needsVin && "border-red-300 bg-red-50/50")}>
                    <p className={cn("text-[10px] font-semibold uppercase tracking-wide", needsVin ? "text-red-600" : "text-muted-foreground")}>VIN{needsVin ? " *" : ""}</p>
                    <p className={cn("text-sm font-semibold truncate", job.vin ? "text-foreground" : "text-muted-foreground/50 italic")}>{job.vin || "Not set"}</p>
                  </div>
                  <div className={cn("border rounded-lg bg-background p-3 space-y-1.5", needsMileage && "border-red-300 bg-red-50/50")}>
                    <p className={cn("text-[10px] font-semibold uppercase tracking-wide", needsMileage ? "text-red-600" : "text-muted-foreground")}>Mileage{needsMileage ? " *" : ""}</p>
                    <p data-testid="job-mileage-reading" className={cn("text-sm font-semibold", job.mileage_in ? "text-foreground" : "text-muted-foreground/50 italic")}>
                      {(() => { const v = job.mileage_in ?? (job as any).vehicle_mileage; if (!v) return "Not set"; const n = parseInt(String(v).replace(/,/g, "")); return isNaN(n) ? String(v) : `${n.toLocaleString()} ${distanceUnit}`; })()}
                    </p>
                  </div>
                  {job.status !== "new" && <div className="border border-border rounded-lg bg-background p-3 space-y-1.5">
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Bay</p>
                    <p className={cn("text-sm font-semibold", job.bay ? "text-foreground" : "text-muted-foreground/50 italic")}>{job.bay || "Not set"}</p>
                  </div>}
                  {!["service_job", "express_job"].includes(job.type) && <div className="border border-border rounded-lg bg-background p-3 space-y-1.5">
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Est. Completion</p>
                    <p className={cn("text-sm font-semibold", job.scheduled_date ? "text-foreground" : "text-muted-foreground/50 italic")}>
                      {job.scheduled_date ? (() => {
                        const d = new Date(job.scheduled_date);
                        const today = new Date();
                        return d.toDateString() === today.toDateString()
                          ? `Today, ${d.toLocaleTimeString("en-AE", { hour: "2-digit", minute: "2-digit" })}`
                          : fmtDate(job.scheduled_date);
                      })() : "Not set"}
                    </p>
                  </div>}
                  {job.status !== "new" && <div className={cn("border rounded-lg bg-background p-3 space-y-1.5", needsAssignment && "border-red-300 bg-red-50/50")}>
                    <p className={cn("text-[10px] font-semibold uppercase tracking-wide", needsAssignment ? "text-red-600" : "text-muted-foreground")}>Technician{needsAssignment ? " *" : ""}</p>
                    <p className={cn("text-sm font-semibold", job.technician_name ? "text-foreground" : "text-muted-foreground/50 italic")}>{job.technician_name || "Not assigned"}</p>
                  </div>}
                </div>
              </div>
              {needsAssignment && (
                <p className="text-xs text-red-600 font-medium flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  Assign a technician to move to the inspection stage
                </p>
              )}

              {/* Internal note */}
              {job.internal_note && (
                <div className="border border-border rounded-lg bg-muted/30 p-4 space-y-2">
                  <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Internal note</p>
                  <p className="text-sm leading-relaxed whitespace-pre-wrap text-muted-foreground">{job.internal_note}</p>
                </div>
              )}
            </TabsContent>

            {/* ── Parts / Diagnosis tab ────────────────────────────────── */}
            <TabsContent value="parts" className="mt-0">
              {isExpressJob && <div id="express-work-items" className="scroll-mt-24" />}
              {canEditInspectionItems && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-4">
                  <button
                    onClick={() => { setShowAddPart(true); setShowAddManualPart(false); }}
                    className={cn(
                      "flex items-center gap-3 rounded-xl border-2 px-5 py-4 text-left transition-colors",
                      showAddPart ? "border-blue-600 bg-blue-50 dark:bg-blue-950/30" : "border-border hover:border-blue-400 bg-background"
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
                    onClick={() => { setShowAddManualPart(true); setShowAddPart(false); }}
                    className={cn(
                      "flex items-center gap-3 rounded-xl border-2 px-5 py-4 text-left transition-colors",
                      showAddManualPart ? "border-orange-600 bg-orange-50 dark:bg-orange-950/30" : "border-border hover:border-orange-400 bg-background"
                    )}
                  >
                    <div className="w-9 h-9 rounded-lg bg-orange-100 dark:bg-orange-900/40 flex items-center justify-center shrink-0">
                      <Plus className="w-4 h-4 text-orange-600" />
                    </div>
                    <div>
                      <p className="text-sm font-semibold text-foreground">Add Parts</p>
                      <p className="text-xs text-muted-foreground">From parts catalog or custom entry</p>
                    </div>
                  </button>
                </div>
              )}

              {(showAddPart || showAddManualPart) && canEditInspectionItems && (
                <div className="mb-4">
                  {showAddPart && (
                    <AddDiagnosisForm jobId={job.id} onAdded={() => {
                      qc.invalidateQueries({ queryKey: ["job", id] });
                      qc.invalidateQueries({ queryKey: ["job-report"] });
                      setShowAddPart(false);
                    }} />
                  )}
                  {showAddManualPart && (
                    <AddManualPartForm jobId={job.id} catalog onAdded={() => {
                      qc.invalidateQueries({ queryKey: ["job", id] });
                      qc.invalidateQueries({ queryKey: ["job-report"] });
                      setShowAddManualPart(false);
                    }} />
                  )}
                </div>
              )}

              {isInspectionStage && parts.length > 0 && (
                <div className="border border-border rounded-lg bg-background overflow-x-auto" data-testid="inspection-items-table">
                  <table className="w-full min-w-[520px] text-sm">
                    <thead>
                      <tr className="border-b border-border bg-muted/30">
                        <th className="text-left px-4 py-2 text-xs font-medium text-muted-foreground">Item</th>
                        <th className="text-right px-4 py-2 text-xs font-medium text-muted-foreground w-28">Qty</th>
                        <th className="text-right px-4 py-2 text-xs font-medium text-muted-foreground">Unit price</th>
                        <th className="text-right px-4 py-2 text-xs font-medium text-muted-foreground">Total</th>
                        <th className="w-10 px-2 py-2" />
                      </tr>
                    </thead>
                    <tbody>
                      {parts.map((p: Part) => (
                        <tr key={p.id} className="border-b border-border last:border-0 hover:bg-muted/20 group/part">
                          <td className="px-4 py-2.5 text-sm font-medium">{p.description}</td>
                          <td className="px-4 py-2.5 text-right">
                            <input
                              type="number"
                              min="0.01"
                              step="0.01"
                              defaultValue={String(parseFloat(p.qty))}
                              readOnly={!canEditInspectionItems}
                              className="w-20 text-right text-sm bg-transparent border border-transparent rounded px-2 py-1 outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 tabular-nums hover:border-border"
                              onBlur={e => {
                                if (!canEditInspectionItems) return;
                                const val = e.target.value.trim();
                                if (val === "" || isNaN(Number(val)) || Number(val) <= 0) { e.target.value = String(parseFloat(p.qty)); return; }
                                if (parseFloat(val) !== parseFloat(p.qty)) {
                                  updatePartQtyMutation.mutate({ partId: p.id, qty: val });
                                }
                              }}
                              onKeyDown={e => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
                            />
                          </td>
                          <td className="px-4 py-2.5 text-right whitespace-nowrap tabular-nums">{fmtAed(p.unit_price)}</td>
                          <td className="px-4 py-2.5 text-right whitespace-nowrap font-medium tabular-nums">{fmtAed(Number(p.qty) * Number(p.unit_price))}</td>
                          <td className="px-2 py-2.5">
                            {canEditInspectionItems && (
                            <button onClick={() => removePartMutation.mutate(p.id)}
                              className="opacity-0 group-hover/part:opacity-100 transition-opacity text-muted-foreground hover:text-red-500 p-1">
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {!isInspection && !isInspectionStage && (
                <div className="border border-border rounded-lg bg-background overflow-hidden">
                  <div className="flex items-center justify-between px-4 py-3 border-b border-border bg-muted/30">
                    <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Inspection items</p>
                  </div>
                  {parts.length === 0 ? (
                    <div className="p-8 text-center text-sm text-muted-foreground/50">No inspection items added yet</div>
                  ) : (
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b border-border">
                          <th className="text-left px-4 py-2 text-xs font-medium text-muted-foreground">Description</th>
                          <th className="text-left px-4 py-2 text-xs font-medium text-muted-foreground hidden sm:table-cell">Part #</th>
                          <th className="text-right px-4 py-2 text-xs font-medium text-muted-foreground">Qty</th>
                          <th className="text-right px-4 py-2 text-xs font-medium text-muted-foreground">Unit Price</th>
                          <th className="text-right px-4 py-2 text-xs font-medium text-muted-foreground">Total</th>
                          <th className="px-2 py-2" />
                        </tr>
                      </thead>
                      <tbody>
                        {parts.map((p: Part) => {
                          const needsPrice = parseFloat(p.unit_price) === 0;
                          return (
                          <tr key={p.id} className={cn("border-b border-border last:border-0", needsPrice ? "bg-amber-50 dark:bg-amber-950/20" : "")}>
                            <td className="px-4 py-2.5 text-sm">{p.description}</td>
                            <td className="px-4 py-2.5 text-xs text-muted-foreground font-mono hidden sm:table-cell">{p.part_number ?? "—"}</td>
                            <td className="px-4 py-2.5 text-right text-sm">{parseFloat(p.qty).toFixed(2)}</td>
                            <td className="px-4 py-2.5 text-right text-sm">
                              <input
                                type="number"
                                min="0"
                                step="0.01"
                                defaultValue={parseFloat(p.unit_price).toFixed(2)}
                                readOnly={isFinance}
                                className={cn(
                                  "w-24 text-right text-sm bg-transparent border border-transparent rounded px-2 py-1 outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500",
                                  needsPrice ? "text-amber-600" : ""
                                )}
                                onBlur={e => {
                                  if (isFinance) return;
                                  const val = e.target.value.trim();
                                  if (val === "" || isNaN(Number(val))) { e.target.value = parseFloat(p.unit_price).toFixed(2); return; }
                                  if (parseFloat(val).toFixed(2) !== parseFloat(p.unit_price).toFixed(2)) {
                                    updatePartPriceMutation.mutate({ partId: p.id, unit_price: val });
                                  }
                                }}
                                onKeyDown={e => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
                              />
                            </td>
                            <td className="px-4 py-2.5 text-right text-sm font-medium">{parseFloat(p.line_total).toFixed(2)}</td>
                            <td className="px-2 py-2">
                              {!isFinance && (
                              <button onClick={() => removePartMutation.mutate(p.id)}
                                className="text-muted-foreground/40 hover:text-destructive transition-colors p-1">
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                              )}
                            </td>
                          </tr>
                          );
                        })}
                        {parts.length > 0 && (
                          <tr className="bg-muted/30">
                            <td colSpan={4} className="px-4 py-2 text-xs font-semibold text-right">Total</td>
                            <td className="px-4 py-2 text-right text-sm font-bold">{partsTotal.toFixed(2)} AED</td>
                            <td />
                          </tr>
                        )}
                      </tbody>
                    </table>
                  )}
                  {!isInspection && showAddPart && !isFinance && (
                    <div className="px-4 pb-4">
                      <AddDiagnosisForm jobId={job.id} onAdded={() => {
                        qc.invalidateQueries({ queryKey: ["job", id] });
                        if (job?.quotation_id) qc.invalidateQueries({ queryKey: ["quotation", job.quotation_id] });
                        setShowAddPart(false);
                      }} />
                    </div>
                  )}
                  {!isInspection && showAddManualPart && !isFinance && (
                    <div className="px-4 pb-4">
                      <AddManualPartForm jobId={job.id} onAdded={() => {
                        qc.invalidateQueries({ queryKey: ["job", id] });
                        if (job?.quotation_id) qc.invalidateQueries({ queryKey: ["quotation", job.quotation_id] });
                        setShowAddManualPart(false);
                      }} />
                    </div>
                  )}
                </div>
              )}

              {job.type === "service_job" && <InspectionSummary key={job.id} jobId={job.id} tenant={TENANT}
                saved={(data as any).inspectionSummary ?? null} quotationId={job.quotation_id}
                editable={["owner", "admin"].includes(getSession()?.role ?? "") && canEditInspectionItems &&
                  (!quotation || quotation.status === "draft" && !quotation.approved_at)} />}
              {isExpressJob && !!data.checkIn && (
                <ExpressWorkSummary jobId={job.id} tenant={TENANT} saved={data.workSummary ?? null} hasItems={parts.length > 0} onDraftChange={trackExpressSummaryDraft}
                  editable={!isFinance && ["waiting", "on_hold", "completed"].includes(job.status) && !invoices.length} />
              )}
            </TabsContent>

            {/* ── Inspection tab (service jobs linked to an inspection) ── */}
            {!isInspection && job.source_inspection_id && (
              <TabsContent value="inspection" className="mt-0 space-y-4">
                <div className="border border-border rounded-lg bg-background overflow-hidden">
                  <div className="px-4 py-3 border-b border-border bg-muted/30">
                    <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                      Inspection findings
                      {inspectionRef && <span className="ml-2 text-muted-foreground/60 normal-case font-normal">from {inspectionRef}</span>}
                    </p>
                  </div>

                  {inspectionParts.length === 0 ? (
                    <div className="p-8 text-center text-sm text-muted-foreground/50">No items recorded in inspection</div>
                  ) : (
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b border-border">
                          <th className="text-left px-4 py-2 text-xs font-medium text-muted-foreground">Description</th>
                          <th className="text-left px-4 py-2 text-xs font-medium text-muted-foreground hidden sm:table-cell">Part #</th>
                          <th className="text-right px-4 py-2 text-xs font-medium text-muted-foreground">Qty</th>
                        </tr>
                      </thead>
                      <tbody>
                        {inspectionParts.map((p: any) => (
                          <tr key={p.id} className="border-b border-border last:border-0">
                            <td className="px-4 py-2.5 text-sm">{p.description}</td>
                            <td className="px-4 py-2.5 text-xs text-muted-foreground font-mono hidden sm:table-cell">{p.part_number || "—"}</td>
                            <td className="px-4 py-2.5 text-right text-sm">{parseFloat(p.qty).toFixed(2)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>

                {inspectionTechNote && (
                  <div className="border border-border rounded-lg bg-background p-4 space-y-2">
                    <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide flex items-center gap-1.5">
                      <Wrench className="w-3.5 h-3.5" />Technician notes from inspection
                    </p>
                    <p className="text-sm leading-relaxed whitespace-pre-wrap">{inspectionTechNote}</p>
                  </div>
                )}
              </TabsContent>
            )}

            {/* ── Quotation tab ──────────────────────────────────── */}
            <TabsContent value="cost" className="mt-0 space-y-4">
              {!quotation ? (
                <div className="border border-dashed border-border rounded-lg bg-muted/10 p-6 text-center space-y-3">
                  <DollarSign className="w-8 h-8 mx-auto text-muted-foreground/20 mb-2" />
                  <p className="text-sm text-muted-foreground">No quotation yet. Create one from the inspection findings.</p>
                  {!isFinance && (
                  <Button
                    className="bg-[#161aff] hover:bg-[#1014cc] text-white gap-1.5"
                    disabled={createQuotationMutation.isPending}
                    onClick={() => createQuotationMutation.mutate()}
                  >
                    {createQuotationMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileText className="w-4 h-4" />}
                    {createQuotationMutation.isPending ? "Creating…" : "Create Quotation"}
                  </Button>
                  )}
                </div>
              ) : (
                <QuotationTabEmbed quotationId={quotation.id} jobId={id} />
              )}
            </TabsContent>


            {/* ── Job Report tab ──────────────────────────────────────── */}
            {!isExpressJob && <TabsContent value="report" forceMount={useStructuredReport ? true : undefined} className="mt-0 space-y-4 data-[state=inactive]:hidden">
              {useStructuredReport ? <CompletionReportPanel jobId={job.id} tenant={TENANT} /> : <>
              {moduleType !== "inspection" && !isFinance && (
                <div className="rounded-lg border border-border bg-background p-4 space-y-2">
                  <h3 className="font-semibold">Job Completion Report</h3>
                  <p className="text-sm text-muted-foreground">Record work performed, parts, inspection results and photos. Preview the report and review its approval history.</p>
                  <ReportEntry jobId={job.id} tenant={TENANT} />
                </div>
              )}
              <div className="border border-border rounded-lg bg-background overflow-hidden">
                <div className="px-4 py-3 border-b border-border bg-muted/30">
                  <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide flex items-center gap-1.5">
                    <FileText className="w-3.5 h-3.5" />Job Report
                  </p>
                </div>
                {(reportNotes as TechNote[]).length > 0 && (
                  <div className="px-4 pt-3 space-y-2">
                    {(reportNotes as TechNote[]).map((n) => (
                      <div key={n.id} className="rounded-md border border-border bg-muted/30 p-3 space-y-1 group/report">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-medium text-foreground">
                            {n.created_by_name ?? "Unknown"}
                          </span>
                          <div className="flex items-center gap-2">
                            <span className="text-[10px] text-muted-foreground">
                              {new Date(n.created_at).toLocaleString("en-AE", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })}
                            </span>
                            {!isFinance && (
                            <button
                              className="opacity-0 group-hover/report:opacity-100 transition-opacity text-muted-foreground hover:text-red-500 p-0.5 rounded"
                              disabled={deleteReportNoteMutation.isPending}
                              onClick={() => deleteReportNoteMutation.mutate(n.id)}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                            )}
                          </div>
                        </div>
                        <p className="text-sm text-muted-foreground whitespace-pre-wrap">{n.note}</p>
                        <NoteMediaGallery media={n.media} />
                      </div>
                    ))}
                  </div>
                )}
                {(reportNotes as TechNote[]).length === 0 && (
                  <div className="px-4 py-6 text-center">
                    <FileText className="w-8 h-8 mx-auto text-muted-foreground/20 mb-2" />
                    <p className="text-sm text-muted-foreground/50 italic">No report entries yet</p>
                  </div>
                )}
                {!isFinance && (
                <div className="px-4 py-3 space-y-2 border-t border-border">
                  <Textarea
                    rows={3}
                    placeholder="Add a report, comment, or observation…"
                    value={newReportNote}
                    onChange={e => setNewReportNote(e.target.value)}
                    className="text-sm resize-none"
                  />
                  <div className="flex justify-end gap-2">
                    {ENABLE_REPORT_PHOTO && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="gap-1"
                        onClick={() => setShowAddPhoto(p => !p)}
                      >
                        <Upload className="w-3.5 h-3.5" />{showAddPhoto ? "Cancel Photo" : "Add Photo"}
                      </Button>
                    )}
                    <Button
                      size="sm"
                      disabled={addReportNoteMutation.isPending || !newReportNote.trim()}
                      onClick={() => { if (newReportNote.trim()) addReportNoteMutation.mutate(newReportNote); }}
                    >
                      {addReportNoteMutation.isPending ? "Saving…" : "Add Report Entry"}
                    </Button>
                  </div>
                </div>
                )}

                {showAddPhoto && !isFinance && (
                  <div className="px-4 py-3 border-t border-border">
                    <AddPhotoForm jobId={job.id} onAdded={() => {
                      qc.invalidateQueries({ queryKey: ["job", id] });
                      setShowAddPhoto(false);
                    }} />
                  </div>
                )}
              </div>

              {photos.length > 0 && (
                <div className="border border-border rounded-lg bg-background overflow-hidden">
                  <div className="px-4 py-3 border-b border-border bg-muted/30">
                    <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide flex items-center gap-1.5">
                      <Camera className="w-3.5 h-3.5" />Photos ({photos.length})
                    </p>
                  </div>
                  <div className="p-4">
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                      {photos.map((p: Photo) => (
                        <div key={p.id} className="relative group rounded-lg overflow-hidden border border-border aspect-square bg-muted">
                          <img src={p.url} alt={p.caption ?? "Job photo"} className="w-full h-full object-cover" />
                          <div className="absolute inset-0 bg-black/0 group-hover:bg-black/10 transition-colors" />
                          <div className="absolute bottom-0 left-0 right-0 bg-gradient-to-t from-black/70 p-2">
                            <span className="text-[10px] text-white font-medium capitalize">{p.photo_type}</span>
                            {p.caption && <p className="text-[10px] text-white/80 line-clamp-1">{p.caption}</p>}
                          </div>
                          {!isFinance && (
                          <button
                            onClick={() => removePhotoMutation.mutate(p.id)}
                            className="absolute top-1.5 right-1.5 opacity-0 group-hover:opacity-100 transition-opacity
                                       bg-black/50 hover:bg-red-600 rounded p-1 text-white"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}
              </>}
            </TabsContent>}

            {/* ── Invoices tab ────────────────────────────────────────── */}
            <TabsContent value="invoices" className="mt-0 space-y-4">
              {(invoices as any[]).length === 0 ? (
                <div className="border border-border rounded-lg bg-background overflow-hidden">
                  <div className="px-4 py-3 border-b border-border bg-muted/30 flex items-center justify-between">
                    <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide flex items-center gap-1.5">
                      <Receipt className="w-3.5 h-3.5" />Invoices
                    </p>
                    <Button
                      size="sm"
                      className="h-7 text-xs gap-1"
                      disabled={createInvoiceMutation.isPending || expressInvoiceMutation.isPending}
                      onClick={() => isExpressJob ? startExpressInvoice() : createInvoiceMutation.mutate()}
                    >
                      <Plus className="w-3 h-3" />
                      {createInvoiceMutation.isPending || expressInvoiceMutation.isPending ? "Creating…" : "Create Invoice"}
                    </Button>
                  </div>
                  <div className="px-4 py-8 text-center">
                    <Receipt className="w-8 h-8 mx-auto text-muted-foreground/20 mb-2" />
                    <p className="text-sm text-muted-foreground/50 italic">No invoices yet</p>
                    <p className="text-xs text-muted-foreground/40 mt-1">Create an invoice from this job's quotation or parts list</p>
                  </div>
                </div>
              ) : (
                (invoices as any[]).map((inv: any) => {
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
                          {inv.status !== "paid" && inv.status !== "void" && (
                            <Button
                              size="sm"
                              className="gap-1.5 h-8 bg-green-600 hover:bg-green-700 text-white"
                              disabled={markPaidPending || syncInvoiceMutation.isPending}
                              onClick={async () => {
                                setMarkPaidPending(true);
                                try {
                                  await checkCurrentInvoice(inv.id);
                                  setMarkPaidInvoiceId(inv.id);
                                  setMarkPaidMethod("cash");
                                  setMarkPaidOpen(true);
                                } catch (error) {
                                  toast.error(error instanceof Error ? error.message : "Could not check invoice");
                                } finally {
                                  setMarkPaidPending(false);
                                }
                              }}
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />{isExpressJob ? "Issue & Mark Paid" : "Mark as Paid"}
                            </Button>
                          )}
                          <Button
                            size="sm"
                            variant="outline"
                            className="gap-1.5 h-8"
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
                            <Download className="w-3.5 h-3.5" />
                            Download Invoice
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
        </div>

        {/* Activity Timeline + Linked — full width row */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="border border-border rounded-lg bg-background p-4 space-y-3">
            <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Activity Timeline</p>
            {statusHistory.length === 0 ? (
              <p className="text-sm text-muted-foreground/50 italic">No activity yet.</p>
            ) : (
              <>
                <div className="space-y-0">
                  {[...statusHistory].reverse().slice(0, 5).map((h, idx, arr) => (
                    <div key={h.id} className="flex gap-3">
                      <div className="flex flex-col items-center">
                        <div className="w-2.5 h-2.5 rounded-full bg-blue-600 shrink-0 mt-1" />
                        {idx < arr.length - 1 && (
                          <div className="w-px flex-1 bg-slate-200 my-1" />
                        )}
                      </div>
                      <div className={cn("min-w-0 flex-1", idx < arr.length - 1 ? "pb-3" : "")}>
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-sm font-semibold text-foreground leading-tight">
                            {jobStatusLabel(h.to_status, isInspection)}
                          </p>
                          <p className="text-[10px] text-muted-foreground shrink-0">
                            {fmtDate(h.created_at)}
                          </p>
                        </div>
                        {h.changed_by_name && (
                          <p className="text-xs text-muted-foreground mt-0.5">{h.changed_by_name}</p>
                        )}
                        {h.note && <p className="mt-1 whitespace-pre-wrap text-sm text-muted-foreground">{h.note}</p>}
                      </div>
                    </div>
                  ))}
                </div>
                {statusHistory.length > 5 && (
                  <button
                    className="text-xs font-medium text-blue-600 hover:text-blue-700 hover:underline"
                    onClick={() => setShowFullTimeline(true)}
                  >
                    View all {statusHistory.length} activities
                  </button>
                )}
              </>
            )}
          </div>

          {(quotation || job.booking_id) && (
            <div className="border border-border rounded-lg bg-background p-4 space-y-2">
              <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Linked</p>
              {quotation && (
                <div className="flex items-center justify-between text-xs">
                  <span className="text-muted-foreground">Quotation</span>
                  <span className="font-mono font-semibold">{quotation.ref}</span>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* ── Modals ─────────────────────────────────────────────────────── */}
      <JobDrawer open={editOpen} onOpenChange={setEditOpen} job={asJobRow} />

      <AssignTechDialog jobId={job.id} open={assignOpen} onClose={() => setAssignOpen(false)} />

      {/* Cancel job dialog */}
      <CheckInDialog jobId={id!} open={checkInOpen} onOpenChange={setCheckInOpen} />
      <Dialog open={detailsEditOpen} onOpenChange={setDetailsEditOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Edit Vehicle & Job Details</DialogTitle>
            <DialogDescription>
              {["service_job", "express_job"].includes(job.type)
                ? "Update mileage, bay number and technician assignment."
                : "Update mileage, bay number, estimated completion and technician assignment."}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label>VIN</Label>
              <p className="rounded-md border bg-muted/40 px-3 py-2 text-sm font-mono" data-testid="text-vin-readonly">{job.vin || "Not set"}</p>
              <p className="text-[11px] text-muted-foreground">
                The VIN can only be changed from the customer page.{" "}
                {job.client_id && <button type="button" className="text-primary underline" onClick={() => navigate(`/customers/${job.client_id}`)}>Open customer</button>}
              </p>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="edit-mileage">Mileage</Label>
                <Input
                  id="edit-mileage"
                  type="number"
                  min="0"
                  max="99999999"
                  step="1"
                  placeholder="e.g. 45000"
                  value={detailsForm.mileage}
                  onChange={e => setDetailsForm(f => ({ ...f, mileage: e.target.value }))}
                />
              </div>
              {job.status !== "new" && <div className="space-y-1.5">
                <Label htmlFor="edit-bay">Bay Number</Label>
                <Input
                  id="edit-bay"
                  placeholder="e.g. Bay 1"
                  value={detailsForm.bay}
                  onChange={e => setDetailsForm(f => ({ ...f, bay: e.target.value }))}
                />
              </div>}
            </div>
            {lowerMileage(detailsForm.mileage, mileageBaseline.current.job, mileageBaseline.current.vehicle) && (
              <MileageOverrideFields id="edit-mileage" enabled={mileageOverride} reason={mileageOverrideReason}
                onEnabledChange={setMileageOverride} onReasonChange={setMileageOverrideReason} />
            )}
            {!["service_job", "express_job"].includes(job.type) && <div className="space-y-1.5">
              <Label>Estimated Completion</Label>
              <Select
                value={detailsForm.estCompletion}
                onValueChange={v => setDetailsForm(f => ({ ...f, estCompletion: v }))}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Not set" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none">Not set</SelectItem>
                  <SelectItem value="1800000">30 min</SelectItem>
                  <SelectItem value="3600000">1 hour</SelectItem>
                  <SelectItem value="7200000">2 hours</SelectItem>
                  <SelectItem value="10800000">3 hours</SelectItem>
                  <SelectItem value="21600000">6 hours</SelectItem>
                  <SelectItem value="86400000">1 day</SelectItem>
                  <SelectItem value="172800000">2 days</SelectItem>
                  <SelectItem value="259200000">3 days</SelectItem>
                  <SelectItem value="604800000">1 week</SelectItem>
                </SelectContent>
              </Select>
            </div>}
            {job.status !== "new" && <div className="space-y-1.5">
              <Label>Technician</Label>
              <Select
                value={detailsForm.technician}
                onValueChange={v => setDetailsForm(f => ({ ...f, technician: v }))}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Select technician" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none">— None —</SelectItem>
                  {teamMembers.map(m => (
                    <SelectItem key={m.id} value={m.id}>{m.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>}
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setDetailsEditOpen(false)}>Cancel</Button>
            <Button
              disabled={detailsSavePending}
              onClick={async () => {
                setDetailsSavePending(true);
                try {
                  const jobPatch: Record<string, any> = {};
                  const mileageTrimmed = detailsForm.mileage.trim();
                  if (mileageTrimmed !== (mileageBaseline.current.job ?? "")) {
                    if (!/^\d+$/.test(mileageTrimmed) || Number(mileageTrimmed) > 99999999) throw new Error("Enter a whole-number mileage from 0 to 99,999,999 km.");
                    if (lowerMileage(mileageTrimmed, mileageBaseline.current.job, mileageBaseline.current.vehicle) && (!mileageOverride || !mileageOverrideReason.trim())) {
                      throw new Error("Confirm the mileage override and enter a reason before saving a lower reading.");
                    }
                    Object.assign(jobPatch, {
                      mileage_in: mileageTrimmed, mileage_override: mileageOverride,
                      mileage_override_reason: mileageOverrideReason.trim(),
                      expected_mileage_in: mileageBaseline.current.job, expected_vehicle_mileage: mileageBaseline.current.vehicle,
                    });
                  }
                  const bayTrimmed = detailsForm.bay.trim();
                  if (bayTrimmed !== (job.bay ?? "")) jobPatch.bay = bayTrimmed;
                  const techVal = detailsForm.technician === "__none" ? null : detailsForm.technician;
                  if (techVal !== job.technician_id) jobPatch.technician_id = techVal;
                  if (!["service_job", "express_job"].includes(job.type) && detailsForm.estCompletion !== "__none") {
                    const ms = parseInt(detailsForm.estCompletion, 10);
                    if (!isNaN(ms)) {
                      jobPatch.scheduled_date = new Date(Date.now() + ms).toISOString();
                    }
                  }
                  if (Object.keys(jobPatch).length > 0) {
                    await saveJobDetails(jobPatch);
                  }
                  await refreshMileageViews();
                  toast.success("Details saved");
                  setDetailsEditOpen(false);
                } catch (error) {
                  toast.error(error instanceof Error ? error.message : "Failed to save");
                } finally {
                  setDetailsSavePending(false);
                }
              }}
            >
              {detailsSavePending ? "Saving…" : "Save"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={markPaidOpen} onOpenChange={v => { if (!markPaidPending) { setMarkPaidOpen(v); if (!v) setMarkPaidInvoiceId(null); } }}>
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
                if (!markPaidInvoiceId) {
                  toast.error("No invoice found — please create an invoice first");
                  setMarkPaidOpen(false);
                  return;
                }
                setMarkPaidPending(true);
                try {
                  // Re-check after the dialog opens: another user may have changed the job.
                  const inv = await checkCurrentInvoice(markPaidInvoiceId);
                  const total = parseFloat(inv.total ?? "0");
                  const advPaid = parseFloat(inv.advance_from_quotation ?? "0");
                  const alreadyPaid = parseFloat(inv.paid_amount ?? "0");
                  const balance = Math.max(0, total - advPaid - alreadyPaid);
                  if (balance <= 0) {
                    toast.error("Invoice already fully paid — no balance remaining");
                    setMarkPaidOpen(false);
                    return;
                  }
                  const res = await fetch(`${API}/api/invoices/${inv.id}/payments?tenant=${TENANT}`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      method: markPaidMethod,
                      amount: balance.toFixed(2),
                      paid_at: new Date().toISOString().split("T")[0],
                    }),
                  });
                  if (!res.ok) {
                    const result = await res.json().catch(() => ({}));
                    throw new Error(result.error ?? "Failed to record payment");
                  }
                  qc.invalidateQueries({ queryKey: ["job", id] });
                  qc.invalidateQueries({ queryKey: ["invoices"] });
                  toast.success("Payment recorded — invoice marked as paid");
                  setMarkPaidOpen(false);
                } catch (error) {
                  if (error instanceof Error && error.message === invoiceSyncMessage) {
                    setMarkPaidOpen(false);
                    qc.invalidateQueries({ queryKey: ["job", id] });
                  }
                  toast.error(error instanceof Error ? error.message : "Failed to record payment");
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

      <Dialog open={cancelOpen} onOpenChange={setCancelOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Cancel {job.ref}?</DialogTitle>
            <DialogDescription>
              The job will be marked as cancelled{job.booking_id ? " and its booking will turn red as Cancelled" : ""}. A reason is required.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="cancel-note">Reason <span className="text-destructive">*</span></Label>
            <Textarea
              id="cancel-note"
              placeholder="e.g. Customer requested cancellation…"
              value={cancelNote}
              onChange={e => setCancelNote(e.target.value)}
              rows={3}
              maxLength={2000}
              required
              data-testid="input-cancel-reason"
            />
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setCancelOpen(false)}>Back</Button>
            <Button
              variant="destructive"
              disabled={cancelMutation.isPending || !cancelNote.trim()}
              onClick={() => cancelMutation.mutate(cancelNote)}
            >
              {cancelMutation.isPending ? "Cancelling…" : "Cancel job"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Force Approve Confirmation */}
      <Dialog open={showApproveConfirm} onOpenChange={setShowApproveConfirm}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Force Approve Quotation?</DialogTitle>
            <DialogDescription>
              Customer must approve this quotation. Are you sure you want to force approve?
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setShowApproveConfirm(false)}>Cancel</Button>
            <Button
              disabled={approveQuotationMutation.isPending}
              onClick={() => { approveQuotationMutation.mutate(); setShowApproveConfirm(false); }}
            >
              {approveQuotationMutation.isPending ? <><Loader2 className="w-4 h-4 animate-spin mr-1.5" />Approving…</> : "Yes, Force Approve"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Reject Quotation Confirmation */}
      <Dialog open={showRejectConfirm} onOpenChange={(open) => { setShowRejectConfirm(open); if (!open) setRejectReason(""); }}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Reject Quotation?</DialogTitle>
            <DialogDescription>
              Rejecting the quotation will cancel this job. Please provide the customer's reason for rejection.
            </DialogDescription>
          </DialogHeader>
          <div className="py-2">
            <textarea
              className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm min-h-[80px] resize-none focus:outline-none focus:ring-2 focus:ring-red-500"
              placeholder="Reason for rejection…"
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
            />
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => { setShowRejectConfirm(false); setRejectReason(""); }}>Cancel</Button>
            <Button
              variant="destructive"
              disabled={rejectQuotationMutation.isPending || !rejectReason.trim()}
              onClick={() => rejectQuotationMutation.mutate(rejectReason.trim())}
            >
              {rejectQuotationMutation.isPending ? <><Loader2 className="w-4 h-4 animate-spin mr-1.5" />Rejecting…</> : "Reject & Cancel Job"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Revert & Re-share Modal */}
      <Dialog open={showRevertShareModal} onOpenChange={setShowRevertShareModal}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Revert to Shared</DialogTitle>
            <DialogDescription>
              This will undo the approval and move the quotation back to "Shared" status. You can then share it again with the customer.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 py-2">
            <Button
              className="w-full justify-start gap-2"
              variant="outline"
              disabled={revertToSharedMutation.isPending}
              onClick={() => {
                revertToSharedMutation.mutate(undefined, {
                  onSuccess: () => setShowRevertShareModal(false),
                });
              }}
            >
              {revertToSharedMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <ArrowLeft className="w-4 h-4" />}
              Revert to Shared
            </Button>
            <Button
              className="w-full justify-start gap-2"
              variant="outline"
              onClick={() => {
                revertToSharedMutation.mutate(undefined, {
                  onSuccess: () => {
                    setShowRevertShareModal(false);
                    setShowShareModal(true);
                  },
                });
              }}
              disabled={revertToSharedMutation.isPending}
            >
              {revertToSharedMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <ArrowRight className="w-4 h-4" />}
              Revert & Share Again
            </Button>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowRevertShareModal(false)}>Cancel</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Share Quotation Modal */}
      <Dialog open={showShareModal} onOpenChange={(v) => { if (!v) { setShowShareModal(false); setShareChannels({ whatsapp: false, email: false }); } }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Share Quotation</DialogTitle>
            <DialogDescription>
              Choose how you'd like to share the quotation with the customer. Select at least one channel.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            {[
              { key: "whatsapp" as const, label: "WhatsApp", desc: job.client_phone ? `${job.client_phone} · requires an authorized sender` : "No phone number on file", icon: "💬", disabled: !job.client_phone },
              { key: "email" as const,    label: "Email",    desc: job.client_email ? `Send to ${job.client_email}` : "No email on file",         icon: "📧", disabled: !job.client_email },
            ].map(ch => (
              <button
                key={ch.key}
                type="button"
                disabled={ch.disabled}
                onClick={() => setShareChannels(prev => ({ ...prev, [ch.key]: !prev[ch.key] }))}
                className={cn(
                  "w-full flex items-center gap-3 rounded-lg border-2 px-4 py-3 text-left transition-all",
                  ch.disabled
                    ? "border-border bg-muted/30 opacity-50 cursor-not-allowed"
                    : shareChannels[ch.key]
                      ? "border-blue-500 bg-blue-50"
                      : "border-border hover:border-blue-300 hover:bg-blue-50/50 cursor-pointer"
                )}
              >
                <span className="text-xl">{ch.icon}</span>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold">{ch.label}</span>
                    {shareChannels[ch.key] && <CheckCircle2 className="w-4 h-4 text-blue-600" />}
                  </div>
                  <span className="text-xs text-muted-foreground">{ch.desc}</span>
                </div>
              </button>
            ))}
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => { setShowShareModal(false); setShareChannels({ whatsapp: false, email: false }); }}>Cancel</Button>
            <Button
              disabled={!shareChannels.whatsapp && !shareChannels.email || shareQuotationMutation.isPending}
              onClick={() => shareQuotationMutation.mutate(shareChannels)}
            >
              {shareQuotationMutation.isPending ? <><Loader2 className="w-4 h-4 animate-spin mr-1.5" />Sharing…</> : "Share Quotation"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      </div>
    </div>
  );
}
