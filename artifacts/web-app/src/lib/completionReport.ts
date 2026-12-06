import { useQuery } from "@tanstack/react-query";
import { getSession } from "@/hooks/useAuth";

const API = import.meta.env.BASE_URL.replace(/\/$/, "");

export type TaskStatus = "completed" | "partial" | "not_completed";
export type PartStatus = "installed" | "not_installed" | "returned";
export type InspectionStatus = "good" | "attention" | "critical" | "not_inspected" | "not_applicable";
export type Severity = "informational" | "attention" | "critical";
export type Timing = "immediate" | "next_service";
export type PhotoLabel = "before" | "after" | "evidence";

export interface ReportTask { id: string; source_id?: string | null; description: string; status: TaskStatus; reason: string }
export interface ReportPart { id: string; source_id?: string | null; catalog_id?: string | null; name: string; quantity: number; unit: string; status: PartStatus }
export interface ReportInspection { id: string; name: string; status: InspectionStatus; reading: number | null; unit: string; comments: string }
export interface ReportFinding { id: string; description: string; severity: Severity; recommendation: string; timing: Timing }
export interface ReportPhoto { id: string; asset_id: string; label: PhotoLabel; caption: string; annotation: string; related_id: string | null }
export interface ReportBody {
  tasks: ReportTask[]; parts: ReportPart[]; inspections: ReportInspection[]; findings: ReportFinding[];
  photos: ReportPhoto[]; comments: string;
  visibility?: Partial<Record<"inspections" | "findings" | "photos" | "comments", boolean>>;
}
export interface ReportContext {
  job_id: string; job_ref: string; job_type: string; job_status: string; vehicle_id: string | null; client_id: string | null;
  vehicle: string; vehicle_make?: string; vin: string; plate: string; customer_name: string; technician_name: string; workshop_name: string;
}
export type ReportStatus = "draft" | "submitted" | "approved" | "rejected";
export interface Report {
  id: string; job_id: string; technician_id: string; status: ReportStatus; revision: number; version: number;
  body: ReportBody; context: ReportContext; submitted_at: string | null; approved_at: string | null;
}
export interface HistoryEntry { id: string; action: string; actor_name: string; reason: string | null; created_at: string; version: number }
export interface Envelope {
  report: Report | null; context: ReportContext; can_create: boolean;
  catalog: { id: string; name: string; type: string }[]; defaults: ReportBody;
  history?: HistoryEntry[]; can_edit?: boolean; can_review?: boolean; can_submit?: boolean; can_amend?: boolean; can_share?: boolean;
}

export class ReportApiError extends Error {
  constructor(message: string, public status: number) { super(message); }
}

export function reportUrl(path: string, tenant: string) {
  return `${API}/api/job-reports/${path}${path.includes("?") ? "&" : "?"}tenant=${encodeURIComponent(tenant)}`;
}

async function readError(res: Response) {
  try { const d = await res.json(); return d?.error || `Request failed (${res.status}).`; }
  catch { return `Request failed (${res.status}).`; }
}

export async function reportRequest<T = Envelope>(path: string, tenant: string, method = "GET", body?: unknown, signal?: AbortSignal): Promise<T> {
  const res = await fetch(reportUrl(path, tenant), {
    method, credentials: "include", signal,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw new ReportApiError(await readError(res), res.status);
  return res.json();
}

export async function reportBlob(path: string, tenant: string, method = "GET", body?: unknown): Promise<Blob> {
  const res = await fetch(reportUrl(path, tenant), {
    method, credentials: "include",
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw new ReportApiError(await readError(res), res.status);
  return res.blob();
}

export const reportKey = (tenant: string, jobId: string) => ["job-report", getSession()?.tenantId, getSession()?.email, tenant, jobId];

export function useJobReport(jobId: string, tenant: string, enabled: boolean) {
  return useQuery<Envelope>({
    queryKey: reportKey(tenant, jobId),
    enabled,
    staleTime: 0,
    refetchInterval: enabled ? 15000 : false,
    // The job endpoint already returns the full report envelope; a second
    // request by report id only added another round trip.
    queryFn: () => reportRequest(`job/${jobId}`, tenant),
  });
}

export const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
export const MAX_IMAGE = 10 * 1024 * 1024, MAX_FILES = 30;

/**
 * Request signed URL, PUT bytes directly, confirm. Returns the confirmed asset id.
 * Confirmation is idempotent on the server, so a lost acknowledgement is
 * retried for the same asset instead of uploading (and attaching) a second copy.
 */
export async function uploadAsset(reportId: string, tenant: string, file: Blob, name: string, contentType: string, signal?: AbortSignal) {
  const { asset_id, uploadURL } = await reportRequest<{ asset_id: string; uploadURL: string }>(
    `${reportId}/upload`, tenant, "POST", { name, size: file.size, contentType }, signal);
  let put: Response;
  try { put = await fetch(uploadURL, { method: "PUT", headers: { "Content-Type": contentType }, body: file, signal }); }
  catch (e) {
    if (signal?.aborted) throw e;
    throw new Error("Upload was interrupted. Check your connection and try again.");
  }
  if (!put.ok) throw new Error(`Upload to storage failed (${put.status}).`);
  for (let attempt = 1; ; attempt++) {
    try {
      const confirmed = await reportRequest<{ asset_id: string }>(`${reportId}/assets/${asset_id}/confirm`, tenant, "POST", {}, signal);
      return confirmed.asset_id;
    } catch (e) {
      const transient = !(e instanceof ReportApiError) || e.status >= 500;
      if (signal?.aborted || !transient || attempt >= 3) throw e;
      await new Promise(r => setTimeout(r, 500 * attempt));
    }
  }
}

export const INSPECTION_PRESETS = ["Engine condition", "Battery", "Brake pads", "Tyres", "Coolant level", "Suspension", "Lights", "AC system"];
export const FINDING_PRESETS = [
  "Brake pads worn — replacement recommended",
  "Tyre tread below recommended depth",
  "Battery health low",
  "Oil leak observed",
  "Coolant level low",
  "AC cooling performance reduced",
  "Wiper blades worn",
  "Suspension bushes worn",
];

export function submissionErrors(body: ReportBody) {
  const errors: string[] = [];
  if (!body.tasks.length || !body.tasks.some(t => t.status === "completed" || t.status === "partial")) errors.push("Record at least one completed or partially completed task.");
  if (body.tasks.some(t => t.status !== "completed" && !t.reason.trim())) errors.push("Explain each incomplete or partially completed task.");
  if (!body.comments.trim()) errors.push("Add final technician comments.");
  return errors;
}

export const uid = () => crypto.randomUUID();
