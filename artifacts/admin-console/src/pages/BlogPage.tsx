import { useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  useListAdminBlogPosts, getListAdminBlogPostsQueryKey,
  useCreateAdminBlogPost, useSaveAdminBlogPost, useDeleteAdminBlogPost,
  usePublishAdminBlogPost, useUnpublishAdminBlogPost, usePreviewAdminBlogPost,
  useImportAdminBlogPost, useUploadAdminBlogImage,
  type AdminBlogPost, type BlogDraft,
} from "@workspace/api-client-react";
import { toast } from "sonner";
import {
  Plus, Search, FileText, ArrowLeft, Save, Eye, Upload, ImagePlus, Trash2,
  Globe, EyeOff, AlertTriangle, RefreshCw, ExternalLink, Info,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { cn } from "@/lib/utils";

const REQ = { credentials: "include" as RequestCredentials };
const LIMITS = { title: 60, description: 160, body: 200_000 };
const IMG_MAX = 2 * 1024 * 1024;
const IMPORT_ACCEPT = ".md,.markdown,.txt,.html,.htm,.json,.docx";

const today = () => new Date().toISOString().slice(0, 10);
const slugify = (s: string) =>
  s.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80);
const genId = () => `draft-${Math.random().toString(36).slice(2, 8)}`;

const EMPTY = emptyDraftInit();
function emptyDraft(): BlogDraft { return { ...EMPTY, slug: genId(), pubDate: today(), updatedDate: today() }; }
function emptyDraftInit(): BlogDraft {
  return {
    title: "", slug: genId(), description: "", category: "Operations", tags: [], author: "Ceeda Team",
    pubDate: today(), updatedDate: today(), heroImage: "", heroAlt: "",
    ogTitle: "", ogDescription: "", body: "",
  };
}

const sameDraft = (a: BlogDraft, b: BlogDraft) => JSON.stringify(a) === JSON.stringify(b);

function errMsg(e: unknown): string {
  const d = (e as { data?: { error?: string; message?: string } })?.data;
  return d?.error ?? d?.message ?? (e as Error)?.message ?? "Something went wrong";
}
const errStatus = (e: unknown) => (e as { status?: number })?.status;

function fileToBase64(file: File): Promise<string> {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result).split(",")[1] ?? "");
    r.onerror = () => rej(r.error);
    r.readAsDataURL(file);
  });
}

function validate(d: BlogDraft): string[] {
  const out: string[] = [];
  if (!d.title.trim()) out.push("Title is required");
  if (d.title.length > LIMITS.title) out.push(`Title over ${LIMITS.title} characters`);
  if (!d.slug.trim() || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(d.slug)) out.push("Slug must be lowercase letters, numbers and dashes");
  if (!d.description.trim()) out.push("Description is required");
  if (d.description.length > LIMITS.description) out.push(`Description over ${LIMITS.description} characters`);
  if (!d.category.trim()) out.push("Category is required");
  if (!d.author.trim()) out.push("Author is required");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d.pubDate)) out.push("Publish date must be YYYY-MM-DD");
  if (d.updatedDate && !/^\d{4}-\d{2}-\d{2}$/.test(d.updatedDate)) out.push("Updated date must be YYYY-MM-DD");
  if (!d.heroImage.trim()) out.push("Hero image is required");
  if (d.heroImage && !d.heroAlt.trim()) out.push("Hero image needs alt text");
  if (!d.body.trim()) out.push("Body is empty");
  if (d.body.length > LIMITS.body) out.push("Body over 200,000 characters");
  return out;
}

function StatusBadges({ post }: { post: AdminBlogPost }) {
  const dirty = post.published && post.publishedRevision !== post.revision;
  return (
    <div className="flex flex-wrap gap-1.5">
      {post.published ? (
        <span data-testid={`status-live-${post.id}`} className="text-[11px] font-medium px-2 py-0.5 rounded bg-green-50 text-green-700 border border-green-200">
          <span className="status-dot status-active" />Live
        </span>
      ) : (
        <span data-testid={`status-draft-${post.id}`} className="text-[11px] font-medium px-2 py-0.5 rounded bg-secondary text-secondary-foreground border">
          <span className="status-dot status-draft" />Draft
        </span>
      )}
      {dirty && (
        <span className="text-[11px] font-medium px-2 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200">
          Unpublished changes
        </span>
      )}
    </div>
  );
}

/* ───────────────────────────── List ───────────────────────────── */

function BlogList({ onOpen, onNew }: { onOpen: (p: AdminBlogPost) => void; onNew: () => void }) {
  const { data, isLoading, isError, error, refetch, isFetching } = useListAdminBlogPosts({
    query: { refetchOnWindowFocus: true, queryKey: getListAdminBlogPostsQueryKey() },
    request: REQ,
  });
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<"all" | "live" | "draft" | "dirty">("all");
  const [category, setCategory] = useState("all");

  const categories = useMemo(
    () => Array.from(new Set((data ?? []).map((p) => p.draft.category).filter(Boolean))).sort(),
    [data],
  );
  const rows = useMemo(() => {
    const term = q.trim().toLowerCase();
    return (data ?? [])
      .filter((p) => !term || p.draft.title.toLowerCase().includes(term) || p.draft.slug.includes(term))
      .filter((p) => category === "all" || p.draft.category === category)
      .filter((p) =>
        status === "all" ? true
          : status === "live" ? p.published
          : status === "draft" ? !p.published
          : p.published && p.publishedRevision !== p.revision)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }, [data, q, status, category]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="page-title">Blog</h1>
          <p className="text-sm text-muted-foreground mt-1">Write, import and publish articles to ceeda's public blog. Publishing goes live immediately.</p>
        </div>
        <Button onClick={onNew} data-testid="button-new-post"><Plus className="w-4 h-4 mr-1.5" />New post</Button>
      </div>

      <div className="flex flex-col sm:flex-row gap-2">
        <div className="relative flex-1">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search titles or slugs…" className="pl-9" data-testid="input-search-posts" />
        </div>
        <select value={category} onChange={(e) => setCategory(e.target.value)} data-testid="select-category-filter"
          className="h-9 rounded-md border border-input bg-background px-3 text-sm">
          <option value="all">All categories</option>
          {categories.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <div className="flex rounded-md border p-0.5 bg-muted">
          {(["all", "live", "draft", "dirty"] as const).map((s) => (
            <button key={s} onClick={() => setStatus(s)} data-testid={`filter-status-${s}`}
              className={cn("px-3 h-8 text-xs font-medium rounded capitalize transition-colors",
                status === s ? "bg-background shadow-sm text-foreground" : "text-muted-foreground hover:text-foreground")}>
              {s === "dirty" ? "Changed" : s}
            </button>
          ))}
        </div>
      </div>

      <div className="rounded-lg border bg-card overflow-hidden">
        {isLoading ? (
          <div className="divide-y">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="flex items-center gap-4 p-4"><Skeleton className="h-4 flex-1" /><Skeleton className="h-4 w-20" /><Skeleton className="h-4 w-24" /></div>
            ))}
          </div>
        ) : isError ? (
          <div className="py-16 text-center">
            <AlertTriangle className="w-8 h-8 text-destructive/60 mx-auto mb-3" />
            <p className="text-sm font-medium">Couldn't load blog posts</p>
            <p className="text-xs text-muted-foreground mt-1">{errMsg(error)}</p>
            <Button variant="outline" size="sm" className="mt-4" onClick={() => refetch()} data-testid="button-retry-list">
              <RefreshCw className={cn("w-3.5 h-3.5 mr-1.5", isFetching && "animate-spin")} />Retry
            </Button>
          </div>
        ) : rows.length === 0 ? (
          <div className="py-16 text-center">
            <FileText className="w-10 h-10 text-muted-foreground/30 mx-auto mb-3" />
            <p className="text-sm font-medium">{data?.length ? "No posts match these filters" : "No posts yet"}</p>
            <p className="text-xs text-muted-foreground mt-1 max-w-xs mx-auto">
              {data?.length ? "Try clearing the search or status filter." : "Start a post from scratch, paste Markdown, or import a ChatGPT export."}
            </p>
            {!data?.length && <Button size="sm" className="mt-4" onClick={onNew}><Plus className="w-3.5 h-3.5 mr-1.5" />Write the first post</Button>}
          </div>
        ) : (
          <div className="divide-y">
            {rows.map((p) => (
              <button key={p.id} onClick={() => onOpen(p)} data-testid={`row-post-${p.id}`}
                className="w-full text-left flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4 px-4 py-3 hover:bg-muted transition-colors">
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium truncate">{p.draft.title || <span className="text-muted-foreground italic">Untitled</span>}</p>
                  <p className="text-xs text-muted-foreground font-mono truncate">/blog/{p.draft.slug}</p>
                </div>
                <span className="text-xs text-muted-foreground sm:w-32 truncate">{p.draft.category || "—"}</span>
                <div className="sm:w-44"><StatusBadges post={p} /></div>
                <span className="text-xs text-muted-foreground tabular-nums sm:w-28 sm:text-right">{new Date(p.updatedAt).toLocaleDateString()}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/* ───────────────────────────── Editor ───────────────────────────── */

type Confirm = null | "publish" | "unpublish" | "delete" | "import" | "leave";

function Field({ label, count, max, children, hint }: { label: string; count?: number; max?: number; children: React.ReactNode; hint?: string }) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <Label className="text-xs font-medium">{label}</Label>
        {max !== undefined && (
          <span className={cn("text-[11px] tabular-nums", (count ?? 0) > max ? "text-destructive font-medium" : "text-muted-foreground")}>{count}/{max}</span>
        )}
      </div>
      {children}
      {hint && <p className="text-[11px] text-muted-foreground">{hint}</p>}
    </div>
  );
}

function BlogEditor({ initial, onClose }: { initial: AdminBlogPost | null; onClose: () => void }) {
  const qc = useQueryClient();
  const invalidate = () => qc.invalidateQueries({ queryKey: getListAdminBlogPostsQueryKey() });

  const [post, setPost] = useState<AdminBlogPost | null>(initial);
  const [start] = useState<BlogDraft>(() => initial?.draft ?? emptyDraft());
  const [draft, setDraft] = useState<BlogDraft>(start);
  const [saved, setSaved] = useState<BlogDraft>(start);
  const [slugTouched, setSlugTouched] = useState(!!initial);
  const [tagsText, setTagsText] = useState((initial?.draft.tags ?? []).join(", "));
  const [preview, setPreview] = useState<{ html: string; for: string } | null>(null);
  const [tab, setTab] = useState<"write" | "preview">("write");
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [conflict, setConflict] = useState(false);
  const [pendingImport, setPendingImport] = useState<File | null>(null);
  const [imgAlt, setImgAlt] = useState("");
  const [imageWarnings, setImageWarnings] = useState<string[]>([]);

  const importRef = useRef<HTMLInputElement>(null);
  const heroRef = useRef<HTMLInputElement>(null);
  const inlineRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);

  const createM = useCreateAdminBlogPost({ request: REQ });
  const saveM = useSaveAdminBlogPost({ request: REQ });
  const deleteM = useDeleteAdminBlogPost({ request: REQ });
  const publishM = usePublishAdminBlogPost({ request: REQ });
  const unpublishM = useUnpublishAdminBlogPost({ request: REQ });
  const previewM = usePreviewAdminBlogPost({ request: REQ });
  const importM = useImportAdminBlogPost({ request: REQ });
  const imageM = useUploadAdminBlogImage({ request: REQ });

  const dirty = !post || !sameDraft(draft, saved);
  const hasContent = !!(draft.title || draft.body || draft.description);
  const errors = validate(draft);
  const slugLocked = !!post && (post.published || post.publishedRevision !== null);
  const draftKey = JSON.stringify(draft);
  const previewFresh = preview?.for === draftKey;
  const busy = createM.isPending || saveM.isPending || publishM.isPending;

  useEffect(() => {
    if (!dirty || !hasContent) return;
    const h = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [dirty, hasContent]);

  const set = <K extends keyof BlogDraft>(k: K, v: BlogDraft[K]) =>
    setDraft((d) => {
      const next = { ...d, [k]: v };
      if (k === "title" && !slugTouched && !slugLocked) next.slug = slugify(String(v)) || d.slug;
      return next;
    });

  async function persist(): Promise<AdminBlogPost | null> {
    const body = { ...draft, slug: draft.slug.trim() || slugify(draft.title) || genId() };
    try {
      const res = post
        ? await saveM.mutateAsync({ id: post.id, data: { revision: post.revision, draft: body } })
        : await createM.mutateAsync({ data: body });
      setPost(res); setSaved(res.draft); setDraft(res.draft); setConflict(false);
      invalidate();
      return res;
    } catch (e) {
      if (errStatus(e) === 409) { setConflict(true); toast.error("Someone else changed this post. Your edits are kept — reload to see theirs."); }
      else toast.error(`Save failed: ${errMsg(e)}. Your edits are still here.`);
      return null;
    }
  }

  async function onSave() { const r = await persist(); if (r) toast.success("Draft saved. The live article is unchanged."); }

  async function onPreview() {
    try {
      const r = await previewM.mutateAsync({ data: draft });
      setPreview({ html: r.html, for: draftKey }); setTab("preview");
      return true;
    } catch (e) { toast.error(`Preview failed: ${errMsg(e)}`); return false; }
  }

  async function doPublish() {
    setConfirm(null);
    const r = dirty ? await persist() : post;
    if (!r) return;
    try {
      const p = await publishM.mutateAsync({ id: r.id, data: { revision: r.revision } });
      setPost(p); setSaved(p.draft); setDraft(p.draft); invalidate();
      toast.success("Published", {
        description: `/blog/${p.draft.slug}`,
        action: { label: "View live", onClick: () => window.open(`/blog/${p.draft.slug}`, "_blank", "noopener") },
      });
    } catch (e) {
      if (errStatus(e) === 409) setConflict(true);
      toast.error(`Publish failed: ${errMsg(e)}`);
    }
  }

  async function requestPublish() {
    if (errors.length) {
      toast.error("Finish these details before publishing", { description: errors.join(" · ") });
      return;
    }
    if (!previewFresh) {
      if (await onPreview()) toast.info("Review the article preview, then click Publish again.");
      return;
    }
    setConfirm("publish");
  }

  async function doUnpublish() {
    setConfirm(null);
    if (!post) return;
    try {
      const p = await unpublishM.mutateAsync({ id: post.id, data: { revision: post.revision } });
      setPost(p); invalidate(); toast.success("Unpublished. The article is no longer public.");
    } catch (e) { if (errStatus(e) === 409) setConflict(true); toast.error(`Unpublish failed: ${errMsg(e)}`); }
  }

  async function doDelete() {
    setConfirm(null);
    if (!post) { onClose(); return; }
    try { await deleteM.mutateAsync({ id: post.id }); invalidate(); toast.success("Post deleted"); onClose(); }
    catch (e) { toast.error(`Delete failed: ${errMsg(e)}`); }
  }

  async function reloadLatest() {
    await invalidate();
    const list = qc.getQueryData<AdminBlogPost[]>(getListAdminBlogPostsQueryKey());
    const fresh = list?.find((p) => p.id === post?.id);
    if (fresh) { setPost(fresh); setSaved(fresh.draft); setDraft(fresh.draft); setTagsText(fresh.draft.tags.join(", ")); setConflict(false); toast.success("Loaded the latest version"); }
    else toast.error("This post no longer exists.");
  }

  function pickImport(f: File | undefined) {
    if (!f) return;
    if (hasContent) { setPendingImport(f); setConfirm("import"); } else runImport(f);
  }
  async function runImport(f: File) {
    setConfirm(null); setPendingImport(null);
    try {
      const { imageWarnings: warnings, importedImages, ...d } = await importM.mutateAsync({ data: { filename: f.name, base64: await fileToBase64(f) } });
      setImageWarnings(warnings);
      setDraft((cur) => {
        const merged: BlogDraft = { ...cur };
        (Object.keys(d) as (keyof BlogDraft)[]).forEach((k) => {
          const v = d[k];
          if (Array.isArray(v) ? v.length : v) (merged as unknown as Record<string, unknown>)[k] = v;
        });
        if (slugLocked) merged.slug = cur.slug;
        merged.heroImage = d.heroImage;
        setTagsText(merged.tags.join(", "));
        return merged;
      });
      setTab("write"); setPreview(null);
      toast.success(`Imported ${f.name} and ${importedImages} image${importedImages === 1 ? "" : "s"}. Review, then save — nothing has been published.`);
      if (!d.heroImage) toast.info("Upload a cover image before publishing.", {
        description: "No cover image could be imported. See the import notes for details.",
      });
    } catch (e) { toast.error(`Import failed: ${errMsg(e)}`); }
  }

  async function upload(f: File | undefined): Promise<string | null> {
    if (!f) return null;
    if (!/\.(jpe?g|png|webp)$/i.test(f.name)) { toast.error("Images must be JPG, PNG or WebP"); return null; }
    if (f.size > IMG_MAX) { toast.error(`Image is ${(f.size / 1048576).toFixed(1)} MB — max 2 MB`); return null; }
    try { return (await imageM.mutateAsync({ data: { filename: f.name, base64: await fileToBase64(f) } })).url; }
    catch (e) { toast.error(`Upload failed: ${errMsg(e)}`); return null; }
  }

  async function onHero(f: File | undefined) { const url = await upload(f); if (url) { set("heroImage", url); toast.success("Hero image uploaded — add alt text"); } }
  async function onInline(f: File | undefined) {
    const url = await upload(f); if (!url) return;
    const alt = (imgAlt.trim() || f?.name.replace(/\.[^.]+$/, "") || "image").replace(/[[\]]/g, "");
    const md = `\n![${alt}](${url})\n`;
    const el = bodyRef.current;
    const pos = el ? el.selectionStart : draft.body.length;
    set("body", draft.body.slice(0, pos) + md + draft.body.slice(pos));
    setImgAlt(""); toast.success("Image inserted into the body");
  }

  function back() { if (dirty && hasContent) setConfirm("leave"); else onClose(); }

  const iframeDoc = preview
    ? `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="${typeof window !== "undefined" ? window.location.origin : ""}/blog-assets/editor.css"><style>table{display:block;max-width:100%;overflow-x:auto}img{max-width:100%;height:auto}</style></head><body>${preview.html}</body></html>`
    : "";

  const confirmCopy: Record<Exclude<Confirm, null>, { t: string; d: string; a: string; fn: () => void; danger?: boolean }> = {
    publish: { t: post?.published ? "Publish these changes?" : "Publish this article?", d: `${dirty ? "Your edits will be saved first, then " : ""}/blog/${draft.slug} will update on the public site immediately.${!slugLocked ? " The slug can't be changed after publishing." : ""}`, a: "Publish now", fn: doPublish },
    unpublish: { t: "Unpublish this article?", d: `/blog/${draft.slug} will stop being public right away. Your draft is kept.`, a: "Unpublish", fn: doUnpublish, danger: true },
    delete: { t: "Delete this post?", d: "This permanently removes the draft. This can't be undone.", a: "Delete", fn: doDelete, danger: true },
    import: { t: "Replace current content?", d: `Importing ${pendingImport?.name ?? "this file"} will overwrite fields it contains. Unsaved edits in those fields will be lost.`, a: "Import anyway", fn: () => pendingImport && runImport(pendingImport), danger: true },
    leave: { t: "Discard unsaved changes?", d: "You have edits that haven't been saved. Leaving will lose them.", a: "Discard & leave", fn: () => { setConfirm(null); onClose(); }, danger: true },
  };

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center gap-3 sticky -top-6 z-10 bg-background/95 backdrop-blur py-3 -mx-6 px-6 border-b">
        <Button variant="ghost" size="sm" onClick={back} data-testid="button-back"><ArrowLeft className="w-4 h-4 mr-1" />Posts</Button>
        <div className="flex-1 min-w-[140px]">
          <p className="text-sm font-semibold truncate">{draft.title || "Untitled post"}</p>
          <div className="flex items-center gap-2 mt-0.5">
            {post ? <StatusBadges post={post} /> : <span className="text-[11px] text-muted-foreground">Not saved yet</span>}
            {dirty && post && <span className="text-[11px] text-amber-700" data-testid="text-unsaved">• Unsaved edits</span>}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {post?.published && (
            <Button variant="outline" size="sm" asChild>
              <a href={`/blog/${post.draft.slug}`} target="_blank" rel="noopener noreferrer" data-testid="link-view-live"><ExternalLink className="w-3.5 h-3.5 mr-1.5" />Live</a>
            </Button>
          )}
          <Button variant="outline" size="sm" onClick={onPreview} disabled={previewM.isPending} data-testid="button-preview">
            <Eye className="w-3.5 h-3.5 mr-1.5" />{previewM.isPending ? "Rendering…" : "Preview"}
          </Button>
          <Button variant="outline" size="sm" onClick={onSave} disabled={busy || (!dirty && !!post) || conflict} data-testid="button-save">
            <Save className="w-3.5 h-3.5 mr-1.5" />{saveM.isPending || createM.isPending ? "Saving…" : "Save draft"}
          </Button>
          <Button size="sm" onClick={requestPublish} data-testid="button-publish"
            disabled={busy || previewM.isPending || conflict || (!!post?.published && !dirty && post.publishedRevision === post.revision)}
            title={errors.length ? errors[0] : !previewFresh ? "Preview the current content first" : undefined}>
            <Globe className="w-3.5 h-3.5 mr-1.5" />{publishM.isPending ? "Publishing…" : "Publish"}
          </Button>
        </div>
      </div>

      {conflict && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800" data-testid="banner-conflict">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span className="flex-1">This post was changed elsewhere. Saving is blocked so nothing gets overwritten. Copy anything you need, then reload.</span>
          <Button size="sm" variant="outline" onClick={reloadLatest} data-testid="button-reload-conflict"><RefreshCw className="w-3.5 h-3.5 mr-1.5" />Reload latest</Button>
        </div>
      )}

      {imageWarnings.length > 0 && (
        <div role="status" data-testid="image-import-warnings" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          <p className="font-medium">Some images need manual uploading</p>
          <ul className="mt-1 list-disc pl-5">{imageWarnings.map((warning, i) => <li key={i}>{warning}</li>)}</ul>
          <p className="mt-1">The article text was imported. Use Upload cover or Insert image for the items above.</p>
        </div>
      )}
      {!previewFresh && errors.length === 0 && (
        <p className="text-xs text-muted-foreground flex items-center gap-1.5"><Info className="w-3.5 h-3.5" />Preview the current content to enable Publish.</p>
      )}
      {errors.length > 0 && (
        <div role="status" data-testid="publish-requirements" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          <p className="font-medium">Before you can publish</p>
          <ul className="mt-1 list-disc pl-5">{errors.map(error => <li key={error}>{error}</li>)}</ul>
          {!draft.heroImage.trim() && <Button size="sm" variant="outline" className="mt-2" onClick={() => heroRef.current?.click()}>Upload cover image</Button>}
        </div>
      )}

      <div className="grid lg:grid-cols-[1fr_320px] gap-5">
        {/* Main column */}
        <div className="space-y-4 min-w-0">
          <Field label="Title" count={draft.title.length} max={LIMITS.title}>
            <Input value={draft.title} onChange={(e) => set("title", e.target.value)} placeholder="How to cut comebacks in your workshop" className="text-base font-medium" data-testid="input-title" />
          </Field>
          <Field label="Description" count={draft.description.length} max={LIMITS.description}>
            <Textarea rows={2} value={draft.description} onChange={(e) => set("description", e.target.value)} placeholder="One or two sentences shown in listings and search results." data-testid="input-description" />
          </Field>

          <div className="rounded-lg border bg-card">
            <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2">
              <div className="flex rounded-md border p-0.5 bg-muted">
                {(["write", "preview"] as const).map((t) => (
                  <button key={t} onClick={() => (t === "preview" && !preview ? onPreview() : setTab(t))} data-testid={`tab-${t}`}
                    className={cn("px-3 h-7 text-xs font-medium rounded capitalize", tab === t ? "bg-background shadow-sm" : "text-muted-foreground")}>{t}</button>
                ))}
              </div>
              {tab === "write" && (
                <>
                  <Input value={imgAlt} onChange={(e) => setImgAlt(e.target.value)} placeholder="Alt text for inline image" className="h-8 text-xs w-48" data-testid="input-inline-alt" />
                  <Button size="sm" variant="ghost" onClick={() => inlineRef.current?.click()} disabled={imageM.isPending} data-testid="button-insert-image">
                    <ImagePlus className="w-3.5 h-3.5 mr-1.5" />{imageM.isPending ? "Uploading…" : "Insert image"}
                  </Button>
                  <span className={cn("ml-auto text-[11px] tabular-nums", draft.body.length > LIMITS.body ? "text-destructive" : "text-muted-foreground")}>
                    {draft.body.length.toLocaleString()} / 200,000
                  </span>
                </>
              )}
              {tab === "preview" && preview && !previewFresh && (
                <span className="ml-auto text-[11px] text-amber-700 flex items-center gap-1">Out of date
                  <Button size="sm" variant="ghost" className="h-6 px-2" onClick={onPreview}><RefreshCw className="w-3 h-3" /></Button>
                </span>
              )}
            </div>
            <Textarea ref={bodyRef} value={draft.body} onChange={(e) => set("body", e.target.value)} data-testid="input-body"
                placeholder={"Paste Markdown here, or import a file.\n\n## A heading\n\nSome paragraph text…"}
                className={cn("min-h-[55dvh] border-0 rounded-none rounded-b-lg font-mono text-[13px] leading-relaxed focus-visible:ring-0 resize-y", tab !== "write" && "hidden")} />
            {tab === "write" ? null : previewM.isPending && !preview ? (
              <div className="p-6 space-y-3"><Skeleton className="h-8 w-2/3" /><Skeleton className="h-4" /><Skeleton className="h-4 w-5/6" /><Skeleton className="h-48" /></div>
            ) : (
              <iframe title="Article preview" sandbox="allow-same-origin" srcDoc={iframeDoc} onLoad={e => { e.currentTarget.dataset.loaded = "true"; }} className="w-full h-[70dvh] rounded-b-lg bg-background" data-testid="iframe-preview" />
            )}
          </div>
        </div>

        {/* Side column */}
        <aside className="space-y-4">
          <section className="rounded-lg border bg-card p-4 space-y-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Import file</h3>
            <Button variant="outline" className="w-full" onClick={() => importRef.current?.click()} disabled={importM.isPending} data-testid="button-import">
              <Upload className="w-4 h-4 mr-1.5" />{importM.isPending ? "Importing article & images…" : "Choose file"}
            </Button>
            <p className="text-[11px] text-muted-foreground leading-relaxed">
              Supported: <span className="font-mono">.md .markdown .txt .html .json .docx</span> — including ChatGPT exports.
              Linked JPG, PNG and WebP images, including Pexels photo links, are imported automatically. Local files and embedded Word images still need uploading.
              PDF isn't supported. Imports fill the editor only — nothing is published.
            </p>
          </section>

          <section className="rounded-lg border bg-card p-4 space-y-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Details</h3>
            <Field label="Slug" hint={slugLocked ? "Locked — this post has been published." : "Auto-filled from title."}>
              <Input value={draft.slug} disabled={slugLocked} onChange={(e) => { setSlugTouched(true); set("slug", slugify(e.target.value) || e.target.value.toLowerCase()); }} className="font-mono text-xs" data-testid="input-slug" />
            </Field>
            <Field label="Category"><Input value={draft.category} onChange={(e) => set("category", e.target.value)} placeholder="Workshop operations" data-testid="input-category" /></Field>
            <Field label="Tags" hint="Comma separated">
              <Input value={tagsText} onChange={(e) => { setTagsText(e.target.value); set("tags", e.target.value.split(",").map((t) => t.trim()).filter(Boolean)); }} data-testid="input-tags" />
            </Field>
            <Field label="Author"><Input value={draft.author} onChange={(e) => set("author", e.target.value)} data-testid="input-author" /></Field>
            <div className="grid grid-cols-2 gap-2">
              <Field label="Published"><Input type="date" value={draft.pubDate} onChange={(e) => set("pubDate", e.target.value)} data-testid="input-pubdate" /></Field>
              <Field label="Updated"><Input type="date" value={draft.updatedDate} onChange={(e) => set("updatedDate", e.target.value)} data-testid="input-updateddate" /></Field>
            </div>
          </section>

          <section className="rounded-lg border bg-card p-4 space-y-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Hero image</h3>
            {draft.heroImage && <img src={draft.heroImage} alt={draft.heroAlt} className="w-full aspect-video object-cover rounded-md border" data-testid="img-hero" />}
            <div className="flex gap-2">
              <Input value={draft.heroImage} onChange={(e) => set("heroImage", e.target.value)} placeholder="Image URL" className="text-xs" data-testid="input-hero-url" />
              <Button variant="outline" size="icon" onClick={() => heroRef.current?.click()} disabled={imageM.isPending} aria-label="Upload hero" data-testid="button-upload-hero"><ImagePlus className="w-4 h-4" /></Button>
            </div>
            <Field label="Alt text"><Input value={draft.heroAlt} onChange={(e) => set("heroAlt", e.target.value)} placeholder="Describe the image" data-testid="input-hero-alt" /></Field>
            <p className="text-[11px] text-muted-foreground">JPG, PNG or WebP, up to 2 MB.</p>
          </section>

          <section className="rounded-lg border bg-card p-4 space-y-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">SEO</h3>
            <Field label="OG title" count={draft.ogTitle.length} max={LIMITS.title}><Input value={draft.ogTitle} onChange={(e) => set("ogTitle", e.target.value)} placeholder="Defaults to title" data-testid="input-og-title" /></Field>
            <Field label="OG description" count={draft.ogDescription.length} max={LIMITS.description}><Textarea rows={2} value={draft.ogDescription} onChange={(e) => set("ogDescription", e.target.value)} placeholder="Defaults to description" data-testid="input-og-description" /></Field>
          </section>

          <section className="rounded-lg border bg-card p-4 space-y-2">
            {post?.published ? (
              <Button variant="outline" className="w-full" onClick={() => setConfirm("unpublish")} disabled={unpublishM.isPending || conflict} data-testid="button-unpublish">
                <EyeOff className="w-4 h-4 mr-1.5" />Unpublish
              </Button>
            ) : (
              <Button variant="outline" className="w-full text-destructive hover:text-destructive" onClick={() => setConfirm("delete")} disabled={deleteM.isPending} data-testid="button-delete">
                <Trash2 className="w-4 h-4 mr-1.5" />{post ? "Delete post" : "Discard"}
              </Button>
            )}
            {post?.published && <p className="text-[11px] text-muted-foreground">Unpublish before deleting.</p>}
          </section>
        </aside>
      </div>

      <input ref={importRef} type="file" accept={IMPORT_ACCEPT} hidden onChange={(e) => { pickImport(e.target.files?.[0]); e.target.value = ""; }} />
      <input ref={heroRef} type="file" accept=".jpg,.jpeg,.png,.webp" hidden onChange={(e) => { onHero(e.target.files?.[0]); e.target.value = ""; }} />
      <input ref={inlineRef} type="file" accept=".jpg,.jpeg,.png,.webp" hidden onChange={(e) => { onInline(e.target.files?.[0]); e.target.value = ""; }} />

      <AlertDialog open={!!confirm} onOpenChange={(o) => { if (!o) { setConfirm(null); setPendingImport(null); } }}>
        {confirm && (
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{confirmCopy[confirm].t}</AlertDialogTitle>
              <AlertDialogDescription>{confirmCopy[confirm].d}</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel data-testid="button-confirm-cancel">Cancel</AlertDialogCancel>
              <AlertDialogAction onClick={confirmCopy[confirm].fn} data-testid="button-confirm-action"
                className={cn(confirmCopy[confirm].danger && "bg-destructive text-destructive-foreground hover:bg-destructive/90")}>
                {confirmCopy[confirm].a}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        )}
      </AlertDialog>
    </div>
  );
}

export default function BlogPage() {
  const [editing, setEditing] = useState<{ post: AdminBlogPost | null; key: number } | null>(null);
  if (editing) return <BlogEditor key={editing.key} initial={editing.post} onClose={() => setEditing(null)} />;
  return <BlogList onOpen={(p) => setEditing({ post: p, key: Date.now() })} onNew={() => setEditing({ post: null, key: Date.now() })} />;
}
