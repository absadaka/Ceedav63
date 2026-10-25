import { useEffect, useState } from "react";
import { getTenantSlug } from "@/lib/tenant";
import { VehicleDiagram } from "./VehicleDiagram";
import "./check-in.css";

const API = import.meta.env.BASE_URL.replace(/\/$/, "");
function PrivateImage({ jobId, path, label }: { jobId: string; path: string; label: string }) {
  const [url, setUrl] = useState("");
  const [error, setError] = useState(false);
  useEffect(() => {
    let active = true, objectUrl = "";
    const controller = new AbortController();
    fetch(`${API}/api/jobs/${jobId}/check-in/media?tenant=${encodeURIComponent(getTenantSlug())}&path=${encodeURIComponent(path)}`, { signal: controller.signal })
      .then(r => { if (!r.ok) throw new Error(); return r.blob(); })
      .then(blob => { if (active) { objectUrl = URL.createObjectURL(blob); setUrl(objectUrl); } })
      .catch(() => { if (active) setError(true); });
    return () => { active = false; controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [jobId, path]);
  return error ? <span className="text-xs text-red-600">{label} unavailable</span> : url ? <a href={url} target="_blank" rel="noreferrer"><img src={url} alt={label} className="max-h-40 max-w-full rounded border bg-white object-contain" /></a> : <span className="text-xs text-slate-500">Loading {label.toLowerCase()}…</span>;
}
export function CheckInRecord({ jobId, record }: { jobId: string; record: any }) {
  if (!record) return null;
  return <section className="checkin-scope rounded-lg border bg-white p-4" aria-label="Saved vehicle check-in">
    <h3 className="text-sm font-semibold">Vehicle check-in record</h3>
    <p className="mt-1 text-xs text-slate-500">Checked in {new Date(record.checkedInAt).toLocaleString()} · Recorded {new Date(record.recordedAt).toLocaleString()}</p>
    <div className="mt-3 grid grid-cols-2 gap-3 text-xs">
      <p><b>Arrival mileage:</b> {Number(record.mileage).toLocaleString()} km</p>
      <p><b>{record.levelKind === "battery" ? "Battery charge" : "Fuel level"}:</b> {record.levelPercent == null ? "Not recorded" : `${record.levelPercent}%`}</p>
    </div>
    <p className="mt-3 whitespace-pre-wrap text-sm"><b>Service requirements:</b> {record.concern}</p>
    {!!record.services?.length && <p className="mt-2 text-xs"><b>Selected services:</b> {record.services.join(", ")}</p>}
    {record.notes && <p className="mt-2 whitespace-pre-wrap text-xs"><b>Additional notes:</b> {record.notes}</p>}
    <details className="mt-3">
      <summary className="cursor-pointer text-xs font-semibold text-blue-700">View condition, photos and customer authorization</summary>
      <div className="mt-3 grid gap-3">
        <div className="pointer-events-none max-w-2xl"><fieldset disabled><VehicleDiagram marks={(record.damage || []).map((d: any, id: number) => ({ ...d, id }))} onAdd={() => {}} onRemove={() => {}} onNote={() => {}} onPhoto={() => {}} /></fieldset></div>
        {(record.damage || []).map((damage: any, i: number) => <div key={i} className="text-xs"><p><b>{i + 1}. {damage.type}</b>{damage.note ? ` — ${damage.note}` : ""}</p>{damage.photo && <PrivateImage jobId={jobId} path={damage.photo} label={`Condition mark ${i + 1}`} />}</div>)}
        <div className="flex flex-wrap gap-2">{(record.photos || []).map((path: string, i: number) => <PrivateImage key={path} jobId={jobId} path={path} label={`Vehicle photo ${i + 1}`} />)}</div>
        <p className="text-xs">Customer confirmed valuables removed and accepted the check-in authorization.</p>
        <p className="text-xs text-slate-500">{record.termsText}</p>
        {record.signature?.mode === "typed" ? <p className="text-sm"><b>Customer signature:</b> {record.signature.name}</p> : record.signature?.image && <PrivateImage jobId={jobId} path={record.signature.image} label="Customer signature" />}
      </div>
    </details>
  </section>;
}
