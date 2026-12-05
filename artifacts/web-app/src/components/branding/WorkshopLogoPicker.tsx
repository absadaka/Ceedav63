import { useCallback, useEffect, useId, useRef, useState } from "react";
import { ImagePlus, Pencil, RotateCw, Trash2, Maximize2, AlertCircle } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";

export const LOGO_OUTPUT_SIZE = 512;
export const LOGO_SAFE_PADDING = 0.06;
export const LOGO_MAX_BYTES = 2 * 1024 * 1024;
export const LOGO_MAX_DIMENSION = 8000;
export const LOGO_MAX_PIXELS = 40_000_000;
const ACCEPTED = ["image/png", "image/jpeg", "image/webp", "image/svg+xml"];

type Adjust = { zoom: number; x: number; y: number; rotation: 0 | 90 | 180 | 270 };
const DEFAULT_ADJUST: Adjust = { zoom: 1, x: 0, y: 0, rotation: 0 };

type Source = { file: File; url: string; img: HTMLImageElement; w: number; h: number };

interface Props {
  value: string;
  onChange: (file: File | null, preview: string) => string | void | Promise<string | void>;
  disabled?: boolean;
  shopName?: string;
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("decode"));
    img.src = url;
  });
}

function draw(canvas: HTMLCanvasElement, src: Source, a: Adjust, checker = false) {
  const S = LOGO_OUTPUT_SIZE;
  canvas.width = S;
  canvas.height = S;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.clearRect(0, 0, S, S);
  if (checker) {
    const c = 32;
    for (let i = 0; i < S / c; i++)
      for (let j = 0; j < S / c; j++) {
        ctx.fillStyle = (i + j) % 2 ? "#ecebe6" : "#f7f6f2";
        ctx.fillRect(i * c, j * c, c, c);
      }
  }
  const area = S * (1 - LOGO_SAFE_PADDING * 2);
  const rotated = a.rotation === 90 || a.rotation === 270;
  const rw = rotated ? src.h : src.w;
  const rh = rotated ? src.w : src.h;
  const scale = Math.min(area / rw, area / rh) * a.zoom;
  ctx.save();
  ctx.translate(S / 2 + a.x * S, S / 2 + a.y * S);
  ctx.rotate((a.rotation * Math.PI) / 180);
  ctx.scale(scale, scale);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(src.img, -src.w / 2, -src.h / 2, src.w, src.h);
  ctx.restore();
  if (checker) {
    const p = S * LOGO_SAFE_PADDING;
    ctx.setLineDash([8, 8]);
    ctx.strokeStyle = "rgba(60,60,60,0.35)";
    ctx.lineWidth = 2;
    ctx.strokeRect(p, p, S - 2 * p, S - 2 * p);
  }
}

function initials(name?: string) {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  return (parts.slice(0, 2).map((p) => p[0]).join("") || "W").toUpperCase();
}

export default function WorkshopLogoPicker({ value, onChange, disabled, shopName }: Props) {
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // committed original + adjustments (retained for re-editing)
  const [saved, setSaved] = useState<{ src: Source; adjust: Adjust; value: string } | null>(null);
  // draft being edited
  const [draft, setDraft] = useState<Source | null>(null);
  const [adjust, setAdjust] = useState<Adjust>(DEFAULT_ADJUST);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [loadingSource, setLoadingSource] = useState(false);

  const savedRef = useRef(saved);
  savedRef.current = saved;
  const draftRef = useRef(draft);
  draftRef.current = draft;

  // cleanup object URLs on unmount
  useEffect(() => {
    return () => {
      const s = savedRef.current?.src.url;
      const d = draftRef.current?.url;
      if (s) URL.revokeObjectURL(s);
      if (d && d !== s) URL.revokeObjectURL(d);
    };
  }, []);

  // live preview render
  useEffect(() => {
    if (!open || !draft) return;
    const id = requestAnimationFrame(() => {
      if (canvasRef.current) draw(canvasRef.current, draft, adjust, true);
    });
    return () => cancelAnimationFrame(id);
  }, [open, draft, adjust]);

  const discardDraft = useCallback(() => {
    const d = draftRef.current;
    if (d && d.url !== savedRef.current?.src.url) URL.revokeObjectURL(d.url);
    setDraft(null);
  }, []);

  const pick = () => {
    if (disabled || saving || loadingSource) return;
    inputRef.current?.click();
  };

  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setError(null);
    if (!ACCEPTED.includes(file.type)) {
      setError("Unsupported file type. Use PNG, JPG, WebP or SVG.");
      return;
    }
    if (file.size > LOGO_MAX_BYTES) {
      setError(`File is ${(file.size / 1024 / 1024).toFixed(1)} MB. Maximum size is 2 MB.`);
      return;
    }
    const url = URL.createObjectURL(file);
    try {
      const img = await loadImage(url);
      let w = img.naturalWidth;
      let h = img.naturalHeight;
      if (file.type === "image/svg+xml" && (!w || !h)) {
        w = LOGO_OUTPUT_SIZE;
        h = LOGO_OUTPUT_SIZE;
      }
      if (!w || !h) throw new Error("decode");
      if (w > LOGO_MAX_DIMENSION || h > LOGO_MAX_DIMENSION || w * h > LOGO_MAX_PIXELS) {
        URL.revokeObjectURL(url);
        setError(`Image is ${w} x ${h}px, which is too large. Keep each side under ${LOGO_MAX_DIMENSION}px.`);
        return;
      }
      discardDraft();
      setDraft({ file, url, img, w, h });
      setAdjust(DEFAULT_ADJUST);
      setOpen(true);
    } catch {
      URL.revokeObjectURL(url);
      setError("This image could not be read. It may be corrupt - try exporting it again.");
    }
  };

  const editExisting = async () => {
    if (disabled || loadingSource || saving) return;
    setError(null);
    setLoadingSource(true);
    try {
      discardDraft();
      if (saved && saved.value === value) {
        setDraft(saved.src);
        setAdjust(saved.adjust);
      } else {
        // Persisted workshop logos must remain editable after navigation/reload.
        const img = await loadImage(value);
        if (!img.naturalWidth || !img.naturalHeight ||
            img.naturalWidth > LOGO_MAX_DIMENSION || img.naturalHeight > LOGO_MAX_DIMENSION ||
            img.naturalWidth * img.naturalHeight > LOGO_MAX_PIXELS) {
          throw new Error("The saved logo cannot be edited. Please upload the original image.");
        }
        setDraft({
          file: new File([], "workshop-logo.png", { type: "image/png" }),
          url: value, img, w: img.naturalWidth, h: img.naturalHeight,
        });
        setAdjust({
          ...DEFAULT_ADJUST,
          // Standard outputs already include safe padding. Reopening them
          // must not add another border on each edit after a page reload.
          zoom: img.naturalWidth === LOGO_OUTPUT_SIZE && img.naturalHeight === LOGO_OUTPUT_SIZE
            ? 1 / (1 - LOGO_SAFE_PADDING * 2) : 1,
        });
      }
      setOpen(true);
    } catch {
      setError("Could not load the saved logo for editing. Please upload the original image.");
    } finally {
      setLoadingSource(false);
    }
  };

  const closeEditor = () => {
    if (saving || disabled) return;
    setOpen(false);
    discardDraft();
  };

  const save = async () => {
    if (!draft || saving || disabled) return;
    setSaving(true);
    try {
      const canvas = document.createElement("canvas");
      draw(canvas, draft, adjust, false);
      const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/png"));
      if (!blob) throw new Error("export");
      const preview = canvas.toDataURL("image/png");
      const base = draft.file.name.replace(/\.[^.]+$/, "") || "logo";
      const out = new File([blob], `${base}-512.png`, { type: "image/png" });
      // Settings persists before committing this preview. A failed upload
      // leaves the current saved branding intact and the draft available.
      const committedValue = await onChange(out, preview);
      const prev = saved?.src.url;
      if (prev && prev !== draft.url) URL.revokeObjectURL(prev);
      setSaved({ src: draft, adjust, value: committedValue ?? preview });
      setDraft(null);
      setOpen(false);
      setError(null);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not save the logo. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (disabled || saving) return;
    setSaving(true);
    try {
      await onChange(null, "");
      if (saved) URL.revokeObjectURL(saved.src.url);
      setSaved(null);
      setError(null);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not remove the logo. Please retry.");
    } finally {
      setSaving(false);
    }
  };

  const set = (k: keyof Adjust, v: number) => setAdjust((a) => ({ ...a, [k]: v }));

  return (
    <div className="space-y-2">
      <p className="text-sm font-medium text-gray-700">Workshop logo</p>
      <div className="flex items-start gap-4">
        <button
          type="button"
          onClick={value ? editExisting : pick}
          disabled={disabled || saving || loadingSource}
          aria-label={value ? "Edit workshop logo" : "Upload workshop logo"}
          className="relative h-20 w-20 shrink-0 overflow-hidden rounded-xl border border-dashed border-input bg-muted/40 transition hover:border-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60"
        >
          {value ? (
            <img src={value} alt={`${shopName || "Workshop"} logo`} className="h-full w-full object-contain" />
          ) : (
            <span className="flex h-full w-full flex-col items-center justify-center text-muted-foreground">
              <span className="text-lg font-semibold">{initials(shopName)}</span>
              <ImagePlus className="h-4 w-4" aria-hidden />
            </span>
          )}
        </button>
        <div className="min-w-0 flex-1 space-y-2">
          <p className="text-xs leading-relaxed text-muted-foreground">
            Square logo, 512 x 512 px or larger. PNG, JPG, WebP or SVG, up to 2 MB. Saved as a 512 x 512 PNG with
            transparent padding.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="outline" onClick={pick} disabled={disabled || saving || loadingSource}>
              <ImagePlus className="mr-1.5 h-4 w-4" aria-hidden />
              {value ? "Change" : "Upload logo"}
            </Button>
            {value && (
              <Button type="button" size="sm" variant="outline" onClick={editExisting} disabled={disabled || saving || loadingSource}>
                <Pencil className="mr-1.5 h-4 w-4" aria-hidden />
                Edit
              </Button>
            )}
            {value && (
              <Button type="button" size="sm" variant="ghost" onClick={remove} disabled={disabled || saving || loadingSource} className="text-destructive">
                <Trash2 className="mr-1.5 h-4 w-4" aria-hidden />
                Remove
              </Button>
            )}
          </div>
        </div>
      </div>
      <label htmlFor={inputId} className="sr-only">Workshop logo file</label>
      <input
        id={inputId}
        ref={inputRef}
        type="file"
        accept={ACCEPTED.join(",")}
        className="hidden"
        onChange={onFile}
        disabled={disabled || saving || loadingSource}
      />
      {error && (
        <p role="alert" className="flex items-start gap-1.5 text-xs text-destructive">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
          {error}
        </p>
      )}

      <Dialog open={open} onOpenChange={(o) => (o ? setOpen(true) : closeEditor())}>
        <DialogContent className="max-h-[95dvh] w-[calc(100vw-1.5rem)] max-w-lg overflow-y-auto rounded-lg p-4 sm:p-6">
          <DialogHeader>
            <DialogTitle>Adjust workshop logo</DialogTitle>
            <DialogDescription>
              The dashed square is the safe area. Output: 512 x 512 px PNG.
              {draft && ` Source: ${draft.w} x ${draft.h} px.`}
            </DialogDescription>
          </DialogHeader>
          {draft && (
            <fieldset disabled={saving || disabled} className="space-y-4">
              <div className="mx-auto aspect-square w-full max-w-[300px] overflow-hidden rounded-lg border">
                <canvas ref={canvasRef} className="h-full w-full" role="img" aria-label="Logo preview" />
              </div>
              {(draft.w < LOGO_OUTPUT_SIZE || draft.h < LOGO_OUTPUT_SIZE) && draft.file.type !== "image/svg+xml" && (
                <p className="text-xs text-amber-700">Source is smaller than 512 px and may look soft.</p>
              )}
              <Slider label="Zoom" min={0.2} max={4} step={0.01} value={adjust.zoom} onChange={(v) => set("zoom", v)} fmt={(v) => `${Math.round(v * 100)}%`} />
              <Slider label="Horizontal position" min={-0.5} max={0.5} step={0.005} value={adjust.x} onChange={(v) => set("x", v)} fmt={(v) => `${Math.round(v * 100)}`} />
              <Slider label="Vertical position" min={-0.5} max={0.5} step={0.005} value={adjust.y} onChange={(v) => set("y", v)} fmt={(v) => `${Math.round(v * 100)}`} />
              <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" variant="outline" onClick={() => setAdjust((a) => ({ ...a, rotation: (((a.rotation + 90) % 360) as Adjust["rotation"]) }))}>
                  <RotateCw className="mr-1.5 h-4 w-4" aria-hidden />
                  Rotate 90
                </Button>
                <Button type="button" size="sm" variant="outline" onClick={() => setAdjust(DEFAULT_ADJUST)}>
                  <Maximize2 className="mr-1.5 h-4 w-4" aria-hidden />
                  Reset / Fit
                </Button>
              </div>
            </fieldset>
          )}
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={closeEditor} disabled={saving || disabled}>Cancel</Button>
            <Button type="button" onClick={save} disabled={!draft || saving || disabled}>
              {saving ? "Saving..." : "Save logo"}
            </Button>
          </DialogFooter>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Slider({
  label, min, max, step, value, onChange, fmt,
}: {
  label: string; min: number; max: number; step: number; value: number;
  onChange: (v: number) => void; fmt: (v: number) => string;
}) {
  const id = useId();
  return (
    <div className="space-y-1">
      <div className="flex justify-between text-xs">
        <label htmlFor={id} className="font-medium">{label}</label>
        <span className="tabular-nums text-muted-foreground">{fmt(value)}</span>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-valuetext={fmt(value)}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full accent-[hsl(var(--primary))]"
      />
    </div>
  );
}
