import { useState, useEffect, useRef } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from "@/components/ui/dialog";
import { Button }   from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Input }    from "@/components/ui/input";
import { Label }    from "@/components/ui/label";
import { cn }       from "@/lib/utils";
import { toast }    from "sonner";
import { AlertTriangle, Car } from "lucide-react";

import { getTenantSlug } from "@/lib/tenant";
import { CheckInDialog } from "@/components/check-in/CheckInDialog";
import { isBackwardStage } from "@/lib/jobStageMoves";
const TENANT = getTenantSlug();
const API     = import.meta.env.BASE_URL.replace(/\/$/, "");

const MOVE_TO_SERVICE_KEY = "move_to_service_job";

export const INSPECTION_STATUSES = [
  { key: "new",                 label: "New",                color: "bg-slate-100  text-slate-700  border-slate-300"  },
  { key: "in_progress",         label: "Checked In",         color: "bg-orange-100 text-orange-800 border-orange-300" },
  { key: "completed",           label: "Completed",          color: "bg-green-100  text-green-800  border-green-300"  },
  { key: "delivered",           label: "Delivered",          color: "bg-teal-100   text-teal-800   border-teal-300"   },
  { key: MOVE_TO_SERVICE_KEY,   label: "Move to Job Card", color: "bg-indigo-100 text-indigo-800 border-indigo-300" },
] as const;

export const JOB_STATUSES = [
  { key: "new",          label: "New",                color: "bg-slate-100  text-slate-700  border-slate-300"  },
  { key: "waiting",      label: "Checked-in",         color: "bg-yellow-100 text-yellow-800 border-yellow-300" },
  { key: "on_hold",      label: "Inspection",         color: "bg-indigo-100 text-indigo-800 border-indigo-300" },
  { key: "qc",           label: "Estimation",         color: "bg-blue-100   text-blue-800   border-blue-300"   },
  { key: "in_progress",  label: "Work Started",       color: "bg-orange-100 text-orange-800 border-orange-300" },
  { key: "completed",    label: "Work Done",          color: "bg-green-100  text-green-800  border-green-300"  },
  { key: "invoiced",     label: "Invoiced",           color: "bg-emerald-100 text-emerald-800 border-emerald-300" },
  { key: "paid",         label: "Paid",               color: "bg-cyan-100   text-cyan-800   border-cyan-300"   },
  { key: "delivered",    label: "Delivered",          color: "bg-teal-100   text-teal-800   border-teal-300"   },
] as const;

export type JobStatus = typeof JOB_STATUSES[number]["key"];
export const EXPRESS_JOB_STATUSES = JOB_STATUSES.filter(stage =>
  ["waiting", "on_hold", "completed", "invoiced", "paid"].includes(stage.key));

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  jobId: string;
  jobRef: string;
  currentStatus: string;
  moduleType?: "inspection" | "service_job" | "quick_repair" | "express_job";
  vehicleVin?: string | null;
  vehicleId?: string | null;
  vehicleMileage?: string | null;
  onSuccess?: (newStatus: string, data?: unknown) => void;
  initialTarget?: string;
}

export default function StatusTransitionModal({
  open, onOpenChange, jobId, jobRef, currentStatus, moduleType,
  vehicleVin, vehicleId, vehicleMileage, onSuccess, initialTarget,
}: Props) {
  const qc = useQueryClient();

  const [target,     setTarget]     = useState<string>("");
  const [note,       setNote]       = useState("");
  const [reviewedStatus, setReviewedStatus] = useState(currentStatus);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (open && !wasOpen.current) setReviewedStatus(currentStatus);
    wasOpen.current = open;
  }, [open, currentStatus]);
  const [vinWarning, setVinWarning] = useState(false);

  const [inputVin,     setInputVin]     = useState("");
  const [inputMileage, setInputMileage] = useState("");

  useEffect(() => {
    if (open && initialTarget) setTarget(initialTarget);
  }, [open, initialTarget]);

  const statuses = moduleType === "inspection" ? INSPECTION_STATUSES : moduleType === "express_job" ? EXPRESS_JOB_STATUSES : JOB_STATUSES;
  const backward = isBackwardStage(currentStatus, target, moduleType === "inspection");

  const findLabel = (key: string) =>
    [...INSPECTION_STATUSES, ...JOB_STATUSES].find(s => s.key === key)?.label ?? key;

  const mutation = useMutation({
    mutationFn: async () => {
      if (target === MOVE_TO_SERVICE_KEY) {
        const r = await fetch(`${API}/api/jobs/${jobId}/convert-to-job?tenant=${TENANT}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
        });
        if (!r.ok) throw new Error("Conversion failed");
        return { __action: MOVE_TO_SERVICE_KEY, ...(await r.json()) };
      }

      const r = await fetch(`${API}/api/jobs/${jobId}/status?tenant=${TENANT}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: target, note: note.trim() || undefined, confirmed: backward,
          expected_status: reviewedStatus }),
      });
      if (!r.ok) { const error = await r.json(); throw new Error(error.error ?? "Status transition failed"); }
      return r.json();
    },
    onSuccess: (data) => {
      qc.invalidateQueries({ queryKey: ["jobs"] });
      qc.invalidateQueries({ queryKey: ["jobs-kanban"] });
      qc.invalidateQueries({ queryKey: ["inspections-kanban"] });
      qc.invalidateQueries({ queryKey: ["job", jobId] });

      if (target === MOVE_TO_SERVICE_KEY) {
        toast.success(`Job card ${(data as { job?: { ref?: string } }).job?.ref ?? ""} created`);
      } else {
        toast.success(`${jobRef} moved to ${findLabel(target)}`);
      }

      onSuccess?.(target, data);
      onOpenChange(false);
      setTarget("");
      setNote("");
      setVinWarning(false);
      setInputVin("");
      setInputMileage("");
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const saveVehicleMutation = useMutation({
    mutationFn: async () => {
      if (!vehicleId) throw new Error("No vehicle id");
      const body: Record<string, string> = {};
      if (inputVin.trim())     body.vin     = inputVin.trim();
      if (inputMileage.trim()) body.mileage = inputMileage.trim();
      const r = await fetch(`${API}/api/vehicles/${vehicleId}?tenant=${TENANT}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!r.ok) throw new Error("Vehicle save failed");
      return r.json();
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["job", jobId] });
      qc.invalidateQueries({ queryKey: ["vehicles"] });
      toast.success("Vehicle details saved");
      mutation.mutate();
    },
    onError: () => toast.error("Could not save vehicle details"),
  });

  const needsVin = moduleType !== "inspection" && currentStatus === "new" && target === "waiting" && !vehicleVin;

  const handleConfirm = () => {
    if (backward && !note.trim()) { toast.error("Enter a reason for moving backward."); return; }
    if (needsVin) { setVinWarning(true); return; }
    mutation.mutate();
  };

  const handleSaveAndCheckIn = () => {
    const vinOk = !!vehicleVin || !!inputVin.trim();
    if (!vinOk) {
      toast.error("Please enter the VIN number");
      return;
    }
    if (inputVin.trim() || inputMileage.trim()) {
      saveVehicleMutation.mutate();
    } else {
      mutation.mutate();
    }
  };

  const isBusy = mutation.isPending || saveVehicleMutation.isPending;

  const missingVin     = !vehicleVin;
  const missingMileage = !vehicleMileage;

  if (open && (currentStatus === "new" || currentStatus === "waiting") && moduleType !== "inspection" && moduleType !== "quick_repair" && target === "waiting") {
    return <CheckInDialog jobId={jobId} open={open} onOpenChange={value => { if (!value) setTarget(""); onOpenChange(value); }} onSuccess={() => onSuccess?.("waiting")} />;
  }

  return (
    <Dialog open={open} onOpenChange={v => {
      onOpenChange(v);
      if (!v) {
        setTarget(""); setNote(""); setVinWarning(false);
        setInputVin(""); setInputMileage("");
      }
    }}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>Move {jobRef}</DialogTitle>
          <DialogDescription>{currentStatus === "delivered" ? "Delivered jobs stay closed. Open the job to reopen it as a separate comeback." : backward ? `Confirm moving from ${findLabel(reviewedStatus)} back to ${findLabel(target)}. Your name and reason will be recorded. Payments are not reversed.` : "Select a new status. Backward moves require a reason and record your name."}</DialogDescription>
        </DialogHeader>
        {currentStatus === "delivered" && <a className="text-sm text-primary underline" href={`${API}/jobs/${jobId}`}>Open job — Reopen as comeback</a>}

        <div className="grid grid-cols-2 gap-2 py-2">
          {statuses.map(s => {
            const isCurrent  = s.key === currentStatus;
            const isSelected = s.key === target;
            const isConvert  = s.key === MOVE_TO_SERVICE_KEY;
            const isNew      = s.key === "new";
            const disabled   = isCurrent || currentStatus === "delivered" || currentStatus === "cancelled" || (isNew && currentStatus !== "new");
            return (
              <button
                key={s.key}
                disabled={disabled}
                onClick={() => { if (!disabled) { setTarget(s.key); setVinWarning(false); } }}
                className={cn(
                  "rounded-lg border px-3 py-2.5 text-xs font-medium text-left transition-all",
                  s.color,
                  isSelected && "ring-2 ring-primary ring-offset-1",
                  disabled && "opacity-40 cursor-not-allowed",
                  !disabled && !isSelected && "hover:opacity-80",
                  isConvert && "col-span-2",
                )}
              >
                {s.label}
                {isCurrent && <span className="ml-1 text-[10px] opacity-70">(current)</span>}
              </button>
            );
          })}
        </div>

        {/* ── Missing vehicle details form ── */}
        {vinWarning && vehicleId && (
          <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 space-y-3">
            <div className="flex items-start gap-2 text-xs text-amber-800">
              <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0 text-amber-500" />
              <span>
                <strong>Missing vehicle details.</strong> Fill in the fields below to save them to the vehicle record and continue check-in.
              </span>
            </div>

            <div className="space-y-2">
              {missingVin && (
                <div className="space-y-1">
                  <Label className="text-xs flex items-center gap-1">
                    <Car className="w-3 h-3" /> VIN number <span className="text-destructive">*</span>
                  </Label>
                  <Input
                    placeholder="e.g. 1HGBH41JXMN109186"
                    value={inputVin}
                    onChange={e => setInputVin(e.target.value.toUpperCase())}
                    className="h-8 text-xs font-mono uppercase"
                    maxLength={17}
                  />
                </div>
              )}

              {missingMileage && (
                <div className="space-y-1">
                  <Label className="text-xs">Current mileage (km) <span className="text-muted-foreground font-normal">(optional)</span></Label>
                  <Input
                    type="number"
                    placeholder="e.g. 45000"
                    value={inputMileage}
                    onChange={e => setInputMileage(e.target.value)}
                    className="h-8 text-xs"
                    min={0}
                  />
                </div>
              )}

              {!missingVin && missingMileage && (
                <p className="text-[11px] text-amber-700">VIN is already on file — you can add the mileage or skip.</p>
              )}
            </div>

            <div className="flex gap-2">
              <Button
                size="sm"
                variant="outline"
                className="flex-1 h-7 text-xs"
                disabled={isBusy}
                onClick={() => mutation.mutate()}
              >
                Skip & check in anyway
              </Button>
              <Button
                size="sm"
                className="flex-1 h-7 text-xs"
                disabled={isBusy || (missingVin && !inputVin.trim())}
                onClick={handleSaveAndCheckIn}
              >
                {isBusy ? "Saving…" : "Save & check in"}
              </Button>
            </div>
          </div>
        )}

        {target !== MOVE_TO_SERVICE_KEY && !vinWarning && (
          <div className="space-y-1.5">
            <Label className="text-sm">{backward ? "Reason for moving backward *" : "Note (optional)"}</Label>
            <Textarea
              rows={2}
              maxLength={2000}
              placeholder="Reason for status change…"
              value={note}
              onChange={e => setNote(e.target.value)}
            />
          </div>
        )}

        {!vinWarning && (
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button
              disabled={!target || isBusy}
              onClick={handleConfirm}
              aria-label={backward ? "Confirm backward move" : undefined}
            >
              {isBusy
                ? (target === MOVE_TO_SERVICE_KEY ? "Creating…" : "Saving…")
                : (target === MOVE_TO_SERVICE_KEY ? "Convert" : "Confirm")}
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
