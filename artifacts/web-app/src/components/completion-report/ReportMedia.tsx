import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Camera, ImagePlus, MessageSquareText, Trash2, Loader2, Sparkles } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  uid, uploadAsset, reportBlob, reportRequest, IMAGE_TYPES, MAX_IMAGE, MAX_FILES,
  type ReportBody, type PhotoLabel,
} from "@/lib/completionReport";
import { SectionCard, ReportVisibility, type Patch } from "./ReportSections";

function useAssetUrl(reportId: string, tenant: string, assetId: string) {
  const [state, setState] = useState<{ url?: string; error?: string }>({});
  const [n, setN] = useState(0);
  useEffect(() => {
    let url: string | undefined, live = true;
    setState({});
    reportBlob(`${reportId}/assets/${assetId}`, tenant)
      .then(b => { url = URL.createObjectURL(b); if (live) setState({ url }); else URL.revokeObjectURL(url); })
      .catch((e: Error) => live && setState({ error: e.message }));
    return () => { live = false; if (url) URL.revokeObjectURL(url); };
  }, [reportId, tenant, assetId, n]);
  return { ...state, retry: () => setN(x => x + 1) };
}

function AssetImage({ reportId, tenant, assetId, alt }: { reportId: string; tenant: string; assetId: string; alt: string }) {
  const a = useAssetUrl(reportId, tenant, assetId);
  if (a.error) return <div className="w-full h-full grid place-items-center bg-slate-100 text-xs text-red-600 p-2 text-center">{a.error}<button className="underline ml-1" onClick={a.retry}>Retry</button></div>;
  if (!a.url) return <div className="w-full h-full bg-slate-200 animate-pulse" />;
  return <img src={a.url} alt={alt} className="w-full h-full object-cover" />;
}

const LABELS: PhotoLabel[] = ["before", "after", "evidence"];

export function PhotosSection({ body, patch, ro, reportId, tenant }: { body: ReportBody; patch: Patch; ro: boolean; reportId: string; tenant: string }) {
  const camRef = useRef<HTMLInputElement>(null), galRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(0);
  const [label, setLabel] = useState<PhotoLabel>("before");
  // Leaving the report cancels unfinished uploads; nothing is attached after
  // the editor is gone, so the saved report and its evidence stay unchanged.
  const uploads = useRef(new AbortController());
  useEffect(() => {
    const controller = new AbortController(); uploads.current = controller;
    return () => controller.abort();
  }, []);
  useEffect(() => {
    if (!busy) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy]);

  const handle = async (files: FileList | null) => {
    if (!files?.length) return;
    let room = MAX_FILES - body.photos.length;
    for (const file of Array.from(files)) {
      if (room <= 0) { toast.error("Photo limit reached (30 files per report)."); break; }
      if (!IMAGE_TYPES.includes(file.type)) { toast.error(`${file.name}: only JPEG, PNG or WebP images are allowed.`); continue; }
      if (file.size > MAX_IMAGE) { toast.error(`${file.name}: larger than 10 MB.`); continue; }
      const signal = uploads.current.signal;
      if (signal.aborted) return;
      room--; setBusy(b => b + 1);
      try {
        const asset_id = await uploadAsset(reportId, tenant, file, file.name, file.type, signal);
        if (signal.aborted) return;
        patch(b => b.photos.some(p => p.asset_id === asset_id) ? b
          : { ...b, photos: [...b.photos, { id: uid(), asset_id, label, caption: "", annotation: "", related_id: null }] });
      } catch (e) { if (!signal.aborted) toast.error(`${file.name}: ${(e as Error).message}`); }
      finally { if (!signal.aborted) setBusy(b => b - 1); }
    }
  };

  const links = [...body.tasks.map(t => ({ id: t.id, label: `Task · ${t.description || "Untitled"}` })), ...body.findings.map(f => ({ id: f.id, label: `Finding · ${f.description || "Untitled"}` }))];

  return (
    <SectionCard testId="section-photos" collapsed={body.visibility?.photos === false} icon={<Camera className="w-5 h-5" />} title="Photos and Evidence" hint={`${body.photos.length}/30 photos · link each photo to a task or finding`} action={<ReportVisibility body={body} patch={patch} ro={ro} section="photos" />}>
      <input ref={camRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={e => { void handle(e.target.files); e.target.value = ""; }} data-testid="input-camera" />
      <input ref={galRef} type="file" accept="image/jpeg,image/png,image/webp" multiple className="hidden" onChange={e => { void handle(e.target.files); e.target.value = ""; }} data-testid="input-gallery" />
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
        {!ro && <div className="rounded-xl border-2 border-dashed border-slate-300 bg-slate-50/60 p-3 flex flex-col justify-center gap-2 min-h-[140px]">
          <div className="flex rounded-full bg-white border p-0.5 text-[11px] font-semibold self-center">
            {LABELS.map(l => <button key={l} type="button" onClick={() => setLabel(l)} className={cn("px-2 py-0.5 rounded-full capitalize", label === l ? "bg-primary text-white" : "text-slate-500")}>{l}</button>)}
          </div>
          <Button size="sm" variant="outline" className="bg-white" disabled={busy > 0 || body.photos.length >= 30} onClick={() => camRef.current?.click()} data-testid="button-take-photo"><Camera className="w-4 h-4 mr-1" />Camera</Button>
          <Button size="sm" variant="outline" className="bg-white" disabled={busy > 0 || body.photos.length >= 30} onClick={() => galRef.current?.click()} data-testid="button-upload-photo"><ImagePlus className="w-4 h-4 mr-1" />Add Photos</Button>
          {busy > 0 && <p className="text-[11px] text-slate-500 text-center flex items-center justify-center gap-1"><Loader2 className="w-3 h-3 animate-spin" />Uploading {busy}…</p>}
        </div>}
        {body.photos.map((p, i) => (
          <figure key={p.id} data-testid={`card-photo-${i}`} className="rounded-xl border border-slate-200 bg-white overflow-hidden flex flex-col">
            <div className="relative aspect-[4/3] bg-slate-100">
              <AssetImage reportId={reportId} tenant={tenant} assetId={p.asset_id} alt={p.caption || `${p.label} photo`} />
              <span className="absolute left-2 top-2 rounded-md bg-white/90 px-2 py-0.5 text-[11px] font-semibold capitalize text-slate-800">{p.label}</span>
              {!ro && <button type="button" aria-label="Remove photo" data-testid={`button-remove-photo-${i}`} onClick={() => patch(b => ({ ...b, photos: b.photos.filter(x => x.id !== p.id) }))} className="absolute right-2 top-2 rounded-md bg-white/90 p-1 text-slate-600 hover:text-red-600"><Trash2 className="w-3.5 h-3.5" /></button>}
            </div>
            <figcaption className="p-2 space-y-1.5">
              <select disabled={ro} value={p.label} aria-label="Photo label" className="w-full h-7 rounded border bg-white px-1 text-xs capitalize"
                onChange={e => patch(b => ({ ...b, photos: b.photos.map(x => x.id === p.id ? { ...x, label: e.target.value as PhotoLabel } : x) }))}>
                {LABELS.map(l => <option key={l} value={l}>{l}</option>)}
              </select>
              <Input className="h-7 text-xs" placeholder="Caption" maxLength={500} disabled={ro} value={p.caption} data-testid={`input-photo-caption-${i}`}
                onChange={e => patch(b => ({ ...b, photos: b.photos.map(x => x.id === p.id ? { ...x, caption: e.target.value } : x) }))} />
              <Textarea rows={2} className="text-xs min-h-0" placeholder="Annotation (e.g. arrow: worn edge on inner pad)" maxLength={1000} disabled={ro} value={p.annotation}
                onChange={e => patch(b => ({ ...b, photos: b.photos.map(x => x.id === p.id ? { ...x, annotation: e.target.value } : x) }))} />
              <select disabled={ro} value={p.related_id ?? ""} aria-label="Linked task or finding" className="w-full h-7 rounded border bg-white px-1 text-xs"
                onChange={e => patch(b => ({ ...b, photos: b.photos.map(x => x.id === p.id ? { ...x, related_id: e.target.value || null } : x) }))}>
                <option value="">Not linked</option>{links.map(l => <option key={l.id} value={l.id}>{l.label.slice(0, 60)}</option>)}
              </select>
            </figcaption>
          </figure>
        ))}
      </div>
      {ro && body.photos.length === 0 && <p className="text-sm text-slate-500">No photos attached.</p>}
    </SectionCard>
  );
}

export function CommentsSection({ body, patch, ro, reportId, tenant }: { body: ReportBody; patch: Patch; ro: boolean; reportId?: string; tenant?: string }) {
  const [drafting, setDrafting] = useState(false);
  const draft = async () => {
    if (!reportId || !tenant) return;
    if (body.comments.trim() && !window.confirm("Replace your current comments with an AI summary?")) return;
    setDrafting(true);
    try {
      const { summary } = await reportRequest<{ summary: string }>(`${reportId}/summary`, tenant, "POST", { body });
      patch(b => ({ ...b, comments: summary }));
      toast.success("Summary added. Review and edit it before submitting.");
    } catch (e) { toast.error((e as Error).message); } finally { setDrafting(false); }
  };
  return (
    <SectionCard testId="section-comments" collapsed={body.visibility?.comments === false} icon={<MessageSquareText className="w-5 h-5" />} title="Work Summary" hint="AI can write a short summary from the report. You can edit it." action={<ReportVisibility body={body} patch={patch} ro={ro} section="comments" />}>
      {!ro && reportId && <div className="flex justify-end">
        <Button type="button" size="sm" variant="outline" className="rounded-lg border-blue-200 text-blue-700 hover:bg-blue-50" disabled={drafting} onClick={draft} data-testid="button-ai-summary">
          {drafting ? <Loader2 className="w-4 h-4 animate-spin mr-1" /> : <Sparkles className="w-4 h-4 mr-1" />}{body.comments.trim() ? "Rewrite with AI" : "Write summary with AI"}
        </Button>
      </div>}
      <Textarea rows={5} maxLength={10000} disabled={ro || drafting} value={body.comments} placeholder="Summarise the work, checks performed and anything the customer should know…" data-testid="input-comments"
        onChange={e => patch(b => ({ ...b, comments: e.target.value }))} className="bg-white" />
      <p className="text-xs text-slate-400 text-right">{body.comments.length}/10000</p>
    </SectionCard>
  );
}
