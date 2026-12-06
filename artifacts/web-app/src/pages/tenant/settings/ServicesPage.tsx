import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { toast } from "sonner";
import * as XLSX from "@e965/xlsx";
import { Plus, MoreHorizontal, Search, Tag, Pencil, Trash2, Eye, EyeOff, Upload, FileSpreadsheet, X } from "lucide-react";
import { cn } from "@/lib/utils";

import { getTenantSlug } from "@/lib/tenant";
const TENANT = getTenantSlug();
const API = import.meta.env.BASE_URL.replace(/\/$/, "");

interface CatalogItem {
  id: string; type: string; sku?: string; name: string;
  description?: string; unit: string; unit_price: string;
  cost_price?: string; taxable: boolean; is_active: boolean;
}

const TYPE_LABELS: Record<string, string> = {
  labour: "Labour", part: "Part", consumable: "Consumable",
  sublet: "Sublet", package: "Package",
};
const TYPE_COLORS: Record<string, string> = {
  labour: "bg-blue-50 text-blue-700 border-blue-200",
  part: "bg-emerald-50 text-emerald-700 border-emerald-200",
  consumable: "bg-amber-50 text-amber-700 border-amber-200",
  sublet: "bg-purple-50 text-purple-700 border-purple-200",
  package: "bg-rose-50 text-rose-700 border-rose-200",
};

const EMPTY_FORM = {
  type: "labour", sku: "", name: "", description: "",
  unit: "each", unit_price: "", cost_price: "", taxable: true,
};

type ParsedRow = {
  name: string; sku?: string; description?: string; unit?: string;
  unit_price: number; cost_price?: number | null; taxable?: boolean;
  currency?: string; // legacy row-level marker: "USD" when both prices are in US dollars
  unit_price_currency?: string; // "USD" when the unit price is in US dollars
  cost_price_currency?: string; // "USD" when the cost price is in US dollars
};

/**
 * Fuzzy header matching. Headers are normalized (lowercase, non-alphanumerics
 * stripped) and matched against keyword patterns, most specific first.
 */
const HEADER_PATTERNS: Array<{ field: string; test: (h: string) => boolean }> = [
  { field: "sku",        test: (h) => /^(sku|skucode|code|partnumber|partno|partcode|itemcode|itemno|productcode|productno|ref|reference)$/.test(h) },
  { field: "cost_price", test: (h) => /cost|purchase|buying|buyprice/.test(h) },
  { field: "unit_price", test: (h) => /(unitprice|sellingprice|saleprice|salesprice|retailprice|listprice|^price(usd|aed)?$|priceperunit|^rate$|^amount$|^mrp$)/.test(h) },
  { field: "currency",   test: (h) => /^(currency|pricecurrency|curr)$/.test(h) },
  { field: "taxable",    test: (h) => /^(taxable|vat|tax|vatapplicable|taxapplicable)$/.test(h) },
  { field: "unit",       test: (h) => /^(unit|uom|unitofmeasure|units)$/.test(h) },
  { field: "description", test: (h) => /^(description|details|category|group|type|notes|remarks|productdescription|itemdescription)$/.test(h) },
  { field: "name",       test: (h) => /name|^(part|item|product|service|title|article)$/.test(h) },
];

function normalizeHeader(s: unknown): string {
  return String(s ?? "").trim().toLowerCase().replace(/[^a-z0-9]/g, "");
}

function matchHeader(raw: unknown): string | null {
  const h = normalizeHeader(raw);
  if (!h) return null;
  for (const p of HEADER_PATTERNS) if (p.test(h)) return p.field;
  return null;
}

/** Does this cell look like a price value? */
function looksLikePrice(v: unknown): boolean {
  const s = String(v ?? "").trim();
  if (s === "") return false;
  return /^[$€£]?\s*(usd|aed|us\$)?\s*[\d,]+(\.\d+)?\s*(usd|aed)?$/i.test(s);
}

const MAX_ROWS = 500;
const MAX_PRICE = 99_999_999;

/**
 * Parse a price cell. value: null for blank, NaN for invalid.
 * currency: explicit marker found in the cell ("USD", "AED", …) or null when unmarked.
 */
function parsePrice(v: unknown): { value: number | null; isUsd: boolean; cellCurrency: string | null } {
  const s = String(v ?? "").trim();
  if (s === "") return { value: null, isUsd: false, cellCurrency: null };
  const isUsd = /(\$|usd)/i.test(s);
  const other = s.match(/\b(AED|SAR|QAR|OMR|BHD|KWD|EUR|GBP)\b/i);
  const cellCurrency = isUsd ? "USD" : other ? other[1].toUpperCase() : null;
  const n = Number(s.replace(/\$|US\$|[A-Z]{3}|[,\s]/gi, ""));
  if (!Number.isFinite(n) || n < 0 || n > MAX_PRICE) return { value: NaN, isUsd, cellCurrency };
  return { value: n, isUsd, cellCurrency };
}

function parseWorkbook(buf: ArrayBuffer): { rows: ParsedRow[]; issues: string[] } {
  const wb = XLSX.read(buf, { type: "array" });
  const sheet = wb.Sheets[wb.SheetNames[0]];
  // header:1 gives raw arrays, so empty leading rows/columns don't break anything
  const grid = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: "" });
  const rows: ParsedRow[] = [];
  const issues: string[] = [];
  const seenSkus = new Set<string>();

  // 1. Find the header row: scan the first 10 non-empty rows for the row with
  //    the most recognizable headers (needs at least a name-like column).
  let headerIdx = -1;
  let colMap: Record<number, string> = {};
  let headerUsd = new Set<string>(); // fields whose header itself says USD (e.g. "Price USD")
  let dupFields: string[] = [];
  let bestScore = 0;
  for (let i = 0; i < Math.min(grid.length, 10); i++) {
    const row = grid[i] ?? [];
    const map: Record<number, string> = {};
    const used = new Set<string>();
    const usd = new Set<string>();
    const dups = new Set<string>();
    row.forEach((cell, c) => {
      const field = matchHeader(cell);
      if (!field) return;
      if (used.has(field)) { dups.add(field); return; }
      map[c] = field; used.add(field);
      if ((field === "unit_price" || field === "cost_price") && /usd/.test(normalizeHeader(cell))) usd.add(field);
    });
    const score = used.size + (used.has("name") ? 2 : 0);
    if (used.has("name") && score > bestScore) {
      bestScore = score; headerIdx = i; colMap = map; headerUsd = usd; dupFields = [...dups];
    }
  }
  if (dupFields.length > 0) {
    issues.push(`Duplicate columns detected (${dupFields.join(", ")}) — the first occurrence of each was used.`);
  }

  // 2. Fallback: no header row found — infer columns from the data itself.
  //    First mostly-text column = name, first mostly-price column = price.
  if (headerIdx === -1) {
    const sample = grid.filter((r) => (r ?? []).some((c) => String(c ?? "").trim() !== "")).slice(0, 20);
    if (sample.length === 0) return { rows, issues };
    const width = Math.max(...sample.map((r) => r.length));
    let nameCol = -1, priceCol = -1;
    for (let c = 0; c < width; c++) {
      const vals = sample.map((r) => r[c]).filter((v) => String(v ?? "").trim() !== "");
      if (vals.length === 0) continue;
      const priceish = vals.filter(looksLikePrice).length / vals.length;
      if (priceCol === -1 && priceish >= 0.7) { priceCol = c; continue; }
      if (nameCol === -1 && priceish < 0.3) nameCol = c;
    }
    if (nameCol === -1) {
      issues.push("Couldn't find a name column. Add a header row (e.g. Name, Price) to the sheet.");
      return { rows, issues };
    }
    headerIdx = -1; // no header row; data starts at row 0
    colMap = { [nameCol]: "name" };
    if (priceCol !== -1) colMap[priceCol] = "unit_price";
    issues.push("No header row detected — used the first text column as Name" + (priceCol !== -1 ? " and the first number column as Unit Price." : "."));
  }

  grid.forEach((r, idx) => {
    if (idx <= headerIdx) return; // skip everything up to and including the header row
    const rowNo = idx + 1; // 1-based sheet row
    const mapped: Record<string, unknown> = {};
    for (const [col, field] of Object.entries(colMap)) {
      const v = (r ?? [])[Number(col)];
      if (mapped[field] === undefined) mapped[field] = v;
    }
    const name = String(mapped.name ?? "").trim();
    if (!name) return; // silently skip fully blank / nameless rows

    if (rows.length >= MAX_ROWS) {
      if (!issues.includes(`Only the first ${MAX_ROWS} rows were kept`))
        issues.push(`Only the first ${MAX_ROWS} rows were kept`);
      return;
    }

    const up = parsePrice(mapped.unit_price);
    const cp = parsePrice(mapped.cost_price);
    const unit_price = up.value;
    const cost_price = cp.value;
    if (Number.isNaN(unit_price)) { issues.push(`Row ${rowNo} ("${name}"): invalid unit price — skipped`); return; }
    if (Number.isNaN(cost_price)) { issues.push(`Row ${rowNo} ("${name}"): invalid cost price — skipped`); return; }
    const currencyColRaw = String(mapped.currency ?? "").trim().toUpperCase();
    const colIsUsd = currencyColRaw === "USD" || currencyColRaw === "US$" || currencyColRaw === "$";
    // Per-field currency: explicit cell marker wins; else the column header ("Price USD");
    // else the Currency column applies to both.
    const priceUsd = up.cellCurrency ? up.isUsd : headerUsd.has("unit_price") || colIsUsd;
    const costUsd = cp.cellCurrency ? cp.isUsd : headerUsd.has("cost_price") || colIsUsd;

    const sku = String(mapped.sku ?? "").trim() || undefined;
    if (sku) {
      const k = sku.toLowerCase();
      if (seenSkus.has(k)) { issues.push(`Row ${rowNo} ("${name}"): duplicate SKU "${sku}" in file — skipped`); return; }
      seenSkus.add(k);
    }

    const taxRaw = String(mapped.taxable ?? "").trim().toLowerCase();
    rows.push({
      name,
      sku,
      description: String(mapped.description ?? "").trim() || undefined,
      unit: String(mapped.unit ?? "").trim() || "each",
      unit_price: unit_price ?? 0,
      cost_price,
      taxable: taxRaw === "" ? true : ["yes", "y", "true", "1"].includes(taxRaw),
      currency: priceUsd && (cost_price === null || costUsd) ? "USD" : undefined,
      unit_price_currency: priceUsd ? "USD" : undefined,
      cost_price_currency: costUsd ? "USD" : undefined,
    });
  });

  return { rows, issues };
}

function BulkUploadDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const [rows, setRows] = useState<ParsedRow[] | null>(null);
  const [issues, setIssues] = useState<string[]>([]);
  const [fileName, setFileName] = useState("");
  const [parseError, setParseError] = useState("");

  const handleFile = async (file: File) => {
    setParseError("");
    setIssues([]);
    setFileName(file.name);
    if (file.size > 5 * 1024 * 1024) {
      setRows(null);
      setParseError("File is too large (max 5 MB).");
      return;
    }
    try {
      const { rows: parsed, issues: parsedIssues } = parseWorkbook(await file.arrayBuffer());
      setIssues(parsedIssues);
      if (parsed.length === 0) {
        setRows(null);
        setParseError(parsedIssues.length
          ? "No valid rows found — see the issues below."
          : "No rows with a name found. Make sure the sheet has a header row with at least a \"Name\" (or \"Part Name\") column.");
        return;
      }
      setRows(parsed);
    } catch {
      setRows(null);
      setParseError("Couldn't read that file. Please upload an Excel (.xlsx / .xls) or CSV file.");
    }
  };

  const mutation = useMutation({
    mutationFn: () =>
      fetch(`${API}/api/settings/catalog/bulk?tenant=${TENANT}`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items: (rows ?? []).map((r) => ({ ...r, type: "part" })) }),
      }).then(async (r) => { const d = await r.json(); if (!r.ok) throw new Error(d.error); return d; }),
    onSuccess: (d: { created: number; updated?: number; skipped: number; errors?: string[] }) => {
      qc.invalidateQueries({ queryKey: ["catalog", TENANT] });
      const parts = [`${d.created} part${d.created === 1 ? "" : "s"} added`];
      if (d.updated) parts.push(`${d.updated} price${d.updated === 1 ? "" : "s"} updated`);
      if (d.skipped) parts.push(`${d.skipped} row${d.skipped === 1 ? "" : "s"} skipped`);
      toast.success(parts.join(", "));
      if (d.errors?.length) toast.info(d.errors.slice(0, 3).join(" · ") + (d.errors.length > 3 ? ` · +${d.errors.length - 3} more` : ""));
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogContent className="sm:max-w-[560px] p-0 gap-0 flex flex-col max-h-[90vh]">
        <DialogHeader className="px-6 pt-5 pb-4 border-b border-border shrink-0">
          <DialogTitle>Bulk upload parts</DialogTitle>
        </DialogHeader>
        <div className="px-6 py-5 space-y-4 overflow-y-auto">
          <p className="text-sm text-muted-foreground">
            Upload an Excel or CSV file with a header row. Recognised columns: <span className="font-medium text-foreground">Name</span> (required),
            SKU / Part Number, Description, Unit, Unit Price, Cost Price, Taxable, Currency. All rows are saved as <span className="font-medium text-foreground">Parts</span>.
            Prices marked in US dollars ($ / USD) are converted to your shop currency automatically.
            If a part already exists (same SKU or name), its prices are updated instead of creating a duplicate.
          </p>
          {!rows ? (
            <label className="flex flex-col items-center justify-center gap-2 border-2 border-dashed border-border rounded-lg py-10 cursor-pointer hover:bg-muted/40 transition-colors">
              <Upload className="w-6 h-6 text-muted-foreground" />
              <span className="text-sm font-medium">Choose Excel or CSV file</span>
              <span className="text-xs text-muted-foreground">.xlsx, .xls or .csv — up to 500 rows</span>
              <input
                type="file" className="hidden" accept=".xlsx,.xls,.csv"
                onChange={(e) => { const f = e.target.files?.[0]; if (f) handleFile(f); e.target.value = ""; }}
              />
            </label>
          ) : (
            <>
              <div className="flex items-center justify-between rounded-md border border-border px-3 py-2">
                <div className="flex items-center gap-2 text-sm">
                  <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
                  <span className="font-medium">{fileName}</span>
                  <span className="text-muted-foreground">· {rows.length} row{rows.length === 1 ? "" : "s"}</span>
                </div>
                <Button variant="ghost" size="icon" className="w-7 h-7" onClick={() => { setRows(null); setFileName(""); }}>
                  <X className="w-3.5 h-3.5" />
                </Button>
              </div>
              <div className="rounded-md border border-border overflow-hidden">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-border bg-muted/40 text-muted-foreground">
                      <th className="text-left px-3 py-2 font-medium">Name</th>
                      <th className="text-left px-3 py-2 font-medium">SKU</th>
                      <th className="text-right px-3 py-2 font-medium">Price</th>
                      <th className="text-right px-3 py-2 font-medium">Cost</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.slice(0, 8).map((r, i) => (
                      <tr key={i} className="border-b border-border last:border-0">
                        <td className="px-3 py-1.5">{r.name}</td>
                        <td className="px-3 py-1.5 text-muted-foreground">{r.sku ?? "—"}</td>
                        <td className="px-3 py-1.5 text-right">{r.currency === "USD" ? `$${r.unit_price.toFixed(2)}` : r.unit_price.toFixed(2)}</td>
                        <td className="px-3 py-1.5 text-right text-muted-foreground">{r.cost_price != null ? r.cost_price.toFixed(2) : "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {rows.length > 8 && (
                  <p className="text-[11px] text-muted-foreground px-3 py-1.5 bg-muted/30">…and {rows.length - 8} more</p>
                )}
              </div>
            </>
          )}
          {parseError && <p className="text-sm text-destructive">{parseError}</p>}
          {issues.length > 0 && (
            <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 space-y-0.5">
              {issues.slice(0, 5).map((msg, i) => (
                <p key={i} className="text-xs text-amber-800">{msg}</p>
              ))}
              {issues.length > 5 && <p className="text-xs text-amber-800">…and {issues.length - 5} more</p>}
            </div>
          )}
        </div>
        <DialogFooter className="px-6 py-4 border-t border-border shrink-0">
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button disabled={!rows || rows.length === 0 || rows.length > 500 || mutation.isPending} onClick={() => mutation.mutate()}>
            {mutation.isPending ? "Importing…" : `Import ${rows?.length ?? 0} part${rows?.length === 1 ? "" : "s"}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ItemDialog({ open, onClose, item, defaultType = "labour", onBulk, currency }: {
  open: boolean; onClose: () => void; item?: CatalogItem | null; defaultType?: string; onBulk?: () => void; currency?: string;
}) {
  const qc = useQueryClient();
  const [form, setForm] = useState({ ...EMPTY_FORM, type: defaultType, ...(item ?? {}) });
  const isPart = !item && defaultType === "part";

  const mutation = useMutation({
    mutationFn: () => {
      if (item) {
        return fetch(`${API}/api/settings/catalog/${item.id}?tenant=${TENANT}`, {
          method: "PATCH", headers: { "Content-Type": "application/json" },
          body: JSON.stringify(form),
        }).then(async (r) => { const d = await r.json(); if (!r.ok) throw new Error(d.error); return d; });
      }
      return fetch(`${API}/api/settings/catalog?tenant=${TENANT}`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      }).then(async (r) => { const d = await r.json(); if (!r.ok) throw new Error(d.error); return d; });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["catalog", TENANT] });
      toast.success(item ? "Item updated" : isPart ? "Part added" : "Service added");
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((p) => ({ ...p, [k]: e.target.value }));

  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogContent className="sm:max-w-[520px] p-0 gap-0 flex flex-col max-h-[90vh]">
        <DialogHeader className="px-6 pt-5 pb-4 border-b border-border shrink-0">
          <DialogTitle>{item ? "Edit item" : isPart ? "Add part" : "Add service"}</DialogTitle>
        </DialogHeader>
        <div className="px-6 py-5 space-y-4 overflow-y-auto">
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label>Type</Label>
              <Select value={form.type} onValueChange={(v) => setForm((p) => ({ ...p, type: v }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {Object.entries(TYPE_LABELS).map(([k, v]) => (
                    <SelectItem key={k} value={k}>{v}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>SKU / Code</Label>
              <Input value={form.sku} onChange={set("sku")} placeholder="OIL-CHANGE-5W30" />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label>Name <span className="text-destructive">*</span></Label>
            <Input value={form.name} onChange={set("name")} placeholder="Oil Change — 5W-30" required />
          </div>
          <div className="space-y-1.5">
            <Label>Description</Label>
            <Input value={form.description} onChange={set("description")} placeholder="Optional description…" />
          </div>
          <div className="grid grid-cols-3 gap-4">
            <div className="space-y-1.5">
              <Label>Unit</Label>
              <Input value={form.unit} onChange={set("unit")} placeholder="each" />
            </div>
            <div className="space-y-1.5">
              <Label>Unit price{currency ? ` (${currency})` : " (shop currency)"}</Label>
              <Input value={form.unit_price} onChange={set("unit_price")} placeholder="0.00" type="number" min="0" step="0.01" />
            </div>
            <div className="space-y-1.5">
              <Label>Cost price{currency ? ` (${currency})` : " (shop currency)"}</Label>
              <Input value={form.cost_price} onChange={set("cost_price")} placeholder="0.00" type="number" min="0" step="0.01" />
            </div>
          </div>
          <div className="flex items-center justify-between">
            <div>
              <Label>Taxable</Label>
              <p className="text-xs text-muted-foreground">Apply VAT to this item</p>
            </div>
            <Switch
              checked={form.taxable}
              onCheckedChange={(v) => setForm((p) => ({ ...p, taxable: v }))}
            />
          </div>
        </div>
        <DialogFooter className="px-6 py-4 border-t border-border shrink-0 sm:justify-between">
          {!item && onBulk ? (
            <Button variant="ghost" size="sm" className="gap-1.5 text-muted-foreground" onClick={onBulk}>
              <Upload className="w-3.5 h-3.5" />Upload bulk (Excel)
            </Button>
          ) : <span />}
          <div className="flex items-center gap-2">
            <Button variant="outline" onClick={onClose}>Cancel</Button>
            <Button disabled={mutation.isPending || !form.name} onClick={() => mutation.mutate()}>
              {mutation.isPending ? "Saving…" : item ? "Save changes" : isPart ? "Add part" : "Add service"}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function ServicesPage() {
  const qc = useQueryClient();
  const currencyQuery = useQuery<{ tenant: { currency: string } }>({
    queryKey: ["catalog-currency", TENANT],
    queryFn: async () => {
      const response = await fetch(`${API}/api/settings?tenant=${encodeURIComponent(TENANT)}`);
      if (!response.ok) throw new Error("Could not load shop currency.");
      return response.json();
    },
    staleTime: 0,
  });
  const currency = currencyQuery.data?.tenant?.currency;
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState("all");
  const [editItem, setEditItem] = useState<CatalogItem | null | undefined>(undefined);
  const [newType, setNewType] = useState("labour");
  const [bulkOpen, setBulkOpen] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const { data, isLoading } = useQuery<{ items: CatalogItem[] }>({
    queryKey: ["catalog", TENANT],
    queryFn: () => fetch(`${API}/api/settings/catalog?tenant=${TENANT}`).then((r) => r.json()),
    staleTime: 60_000,
  });

  const toggleActive = useMutation({
    mutationFn: ({ id, is_active }: { id: string; is_active: boolean }) =>
      fetch(`${API}/api/settings/catalog/${id}?tenant=${TENANT}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ is_active }),
      }).then(async (r) => { const d = await r.json(); if (!r.ok) throw new Error(d.error); return d; }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["catalog", TENANT] }),
    onError: (e: Error) => toast.error(e.message),
  });

  const deleteItem = useMutation({
    mutationFn: (id: string) =>
      fetch(`${API}/api/settings/catalog/${id}?tenant=${TENANT}`, { method: "DELETE" })
        .then((r) => { if (!r.ok) throw new Error(); }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["catalog", TENANT] });
      toast.success("Service removed");
    },
    onError: () => toast.error("Failed to remove service"),
  });

  const bulkDelete = useMutation({
    // The API accepts max 500 ids per call — send in batches so any selection size works.
    mutationFn: async (ids: string[]) => {
      let deleted = 0;
      for (let i = 0; i < ids.length; i += 500) {
        const batch = ids.slice(i, i + 500);
        const r = await fetch(`${API}/api/settings/catalog/bulk-delete?tenant=${TENANT}`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ids: batch }),
        });
        const d = await r.json();
        if (!r.ok) throw new Error(deleted > 0 ? `${d.error} (${deleted} items were already deleted)` : d.error);
        deleted += d.deleted;
      }
      return { deleted };
    },
    onSuccess: (d: { deleted: number }) => {
      qc.invalidateQueries({ queryKey: ["catalog", TENANT] });
      setSelected(new Set());
      toast.success(`${d.deleted} item${d.deleted === 1 ? "" : "s"} deleted`);
    },
    onError: (e: Error) => toast.error(e.message || "Failed to delete items"),
  });

  const items = data?.items ?? [];
  const filtered = items.filter((item) => {
    const matchSearch = !search || item.name.toLowerCase().includes(search.toLowerCase())
      || (item.sku ?? "").toLowerCase().includes(search.toLowerCase());
    const matchType = typeFilter === "all" || item.type === typeFilter;
    return matchSearch && matchType;
  });

  const allVisibleSelected = filtered.length > 0 && filtered.every((i) => selected.has(i.id));
  const toggleAll = () => {
    setSelected((prev) => {
      if (allVisibleSelected) {
        const next = new Set(prev);
        filtered.forEach((i) => next.delete(i.id));
        return next;
      }
      return new Set([...prev, ...filtered.map((i) => i.id)]);
    });
  };
  const toggleOne = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const typeCounts = items.reduce((acc, item) => {
    acc[item.type] = (acc[item.type] ?? 0) + 1;
    return acc;
  }, {} as Record<string, number>);

  return (
    <>
      {currencyQuery.isError && <p role="alert" className="mb-3 text-sm text-destructive">
        Could not load shop currency. Amounts have not been converted.{" "}
        <button type="button" className="underline" onClick={() => currencyQuery.refetch()}>Retry</button>
      </p>}
      <div className="space-y-5">
        <div className="flex items-start justify-between">
          <div>
            <h1 className="page-title">Services & parts list</h1>
            <p className="text-sm text-muted-foreground mt-0.5">
              Master catalog of services, labour, parts, and packages.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="outline" className="gap-1.5" onClick={() => { setNewType("part"); setEditItem(null); }}>
              <Plus className="w-4 h-4" />Add Parts
            </Button>
            <Button size="sm" className="gap-1.5" onClick={() => { setNewType("labour"); setEditItem(null); }}>
              <Plus className="w-4 h-4" />Add service
            </Button>
          </div>
        </div>

        {/* Type filters */}
        {!isLoading && items.length > 0 && (
          <div className="flex items-center gap-2 flex-wrap">
            <button
              onClick={() => setTypeFilter("all")}
              className={cn(
                "text-xs font-medium px-2.5 py-1 rounded-full border transition-all",
                typeFilter === "all"
                  ? "bg-foreground text-background border-foreground"
                  : "bg-background text-muted-foreground border-border hover:text-foreground",
              )}
            >
              All · {items.length}
            </button>
            {Object.entries(typeCounts).map(([type, count]) => (
              <button
                key={type}
                onClick={() => setTypeFilter(typeFilter === type ? "all" : type)}
                className={cn(
                  "text-xs font-medium px-2.5 py-1 rounded-full border transition-all",
                  typeFilter === type
                    ? TYPE_COLORS[type]
                    : "bg-background text-muted-foreground border-border hover:text-foreground",
                )}
              >
                {TYPE_LABELS[type]} · {count}
              </button>
            ))}
          </div>
        )}

        {/* Search */}
        <div className="relative w-72">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground" />
          <input
            className="w-full h-8 pl-9 pr-3 text-sm border border-border rounded-md bg-background focus:outline-none focus:ring-2 focus:ring-ring placeholder:text-muted-foreground"
            placeholder="Search services…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        {/* Bulk selection bar */}
        {selected.size > 0 && (
          <div className="flex items-center justify-between rounded-lg border border-border bg-muted/40 px-4 py-2">
            <p className="text-sm font-medium">{selected.size} selected</p>
            <div className="flex items-center gap-2">
              <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>
                Clear
              </Button>
              <Button
                size="sm" variant="destructive" className="gap-1.5"
                disabled={bulkDelete.isPending}
                onClick={() => {
                  if (confirm(`Delete ${selected.size} item${selected.size === 1 ? "" : "s"} from the catalog? This can't be undone.`))
                    bulkDelete.mutate([...selected]);
                }}
              >
                <Trash2 className="w-3.5 h-3.5" />
                {bulkDelete.isPending ? "Deleting…" : "Delete selected"}
              </Button>
            </div>
          </div>
        )}

        {/* Table */}
        <div className="rounded-lg border border-border bg-background overflow-hidden">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border bg-muted/40">
                <th className="px-4 py-2.5 w-8">
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-primary cursor-pointer align-middle"
                    checked={allVisibleSelected}
                    onChange={toggleAll}
                    aria-label="Select all"
                  />
                </th>
                <th className="text-left px-4 py-2.5 text-xs font-medium text-muted-foreground">Service</th>
                <th className="text-left px-4 py-2.5 text-xs font-medium text-muted-foreground hidden sm:table-cell">Type</th>
                <th className="text-left px-4 py-2.5 text-xs font-medium text-muted-foreground hidden md:table-cell">SKU</th>
                <th className="text-right px-4 py-2.5 text-xs font-medium text-muted-foreground">Price</th>
                <th className="text-center px-4 py-2.5 text-xs font-medium text-muted-foreground hidden lg:table-cell">Tax</th>
                <th className="text-center px-4 py-2.5 text-xs font-medium text-muted-foreground">Active</th>
                <th className="px-4 py-2.5 w-10" />
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                Array.from({ length: 5 }).map((_, i) => (
                  <tr key={i} className="border-b border-border last:border-0">
                    <td className="px-4 py-3"><Skeleton className="h-4 w-4" /></td>
                    <td className="px-4 py-3"><Skeleton className="h-4 w-40" /></td>
                    <td className="px-4 py-3 hidden sm:table-cell"><Skeleton className="h-5 w-20 rounded-full" /></td>
                    <td className="px-4 py-3 hidden md:table-cell"><Skeleton className="h-3.5 w-24" /></td>
                    <td className="px-4 py-3"><Skeleton className="h-4 w-16 ml-auto" /></td>
                    <td className="px-4 py-3 hidden lg:table-cell"><Skeleton className="h-4 w-8 mx-auto" /></td>
                    <td className="px-4 py-3"><Skeleton className="h-5 w-8 mx-auto rounded-full" /></td>
                    <td className="px-4 py-3" />
                  </tr>
                ))
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-12 text-center">
                    <Tag className="w-8 h-8 text-muted-foreground/30 mx-auto mb-3" />
                    <p className="text-sm text-muted-foreground">
                      {search ? "No services match your search" : "No services in catalog yet"}
                    </p>
                    {!search && (
                      <Button size="sm" className="mt-3 gap-1.5" onClick={() => { setNewType("labour"); setEditItem(null); }}>
                        <Plus className="w-3.5 h-3.5" />Add first service
                      </Button>
                    )}
                  </td>
                </tr>
              ) : (
                filtered.map((item) => (
                  <tr key={item.id} className={cn(
                    "border-b border-border last:border-0 hover:bg-muted/30 transition-colors",
                    !item.is_active && "opacity-50",
                    selected.has(item.id) && "bg-primary/5",
                  )}>
                    <td className="px-4 py-3 w-8">
                      <input
                        type="checkbox"
                        className="h-4 w-4 accent-primary cursor-pointer align-middle"
                        checked={selected.has(item.id)}
                        onChange={() => toggleOne(item.id)}
                        aria-label={`Select ${item.name}`}
                      />
                    </td>
                    <td className="px-4 py-3">
                      <p className="font-medium text-sm text-foreground">{item.name}</p>
                      {item.description && (
                        <p className="text-xs text-muted-foreground truncate max-w-[200px]">{item.description}</p>
                      )}
                    </td>
                    <td className="px-4 py-3 hidden sm:table-cell">
                      <span className={cn(
                        "inline-flex items-center text-[11px] font-medium px-2 py-0.5 rounded-full border",
                        TYPE_COLORS[item.type] ?? "bg-muted text-muted-foreground border-border",
                      )}>
                        {TYPE_LABELS[item.type] ?? item.type}
                      </span>
                    </td>
                    <td className="px-4 py-3 hidden md:table-cell text-xs text-muted-foreground">
                      {item.sku ?? "—"}
                    </td>
                    <td className="px-4 py-3 text-right font-medium text-sm">
                      {parseFloat(item.unit_price).toFixed(2)}{currency ? ` ${currency}` : ""}
                    </td>
                    <td className="px-4 py-3 hidden lg:table-cell text-center text-xs text-muted-foreground">
                      {item.taxable ? "Yes" : "No"}
                    </td>
                    <td className="px-4 py-3 text-center">
                      <Switch
                        checked={item.is_active}
                        onCheckedChange={(v) => toggleActive.mutate({ id: item.id, is_active: v })}
                        className="scale-75"
                      />
                    </td>
                    <td className="px-4 py-3 w-10">
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon" className="w-8 h-8">
                            <MoreHorizontal className="w-4 h-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-40">
                          <DropdownMenuItem onClick={() => setEditItem(item)}>
                            <Pencil className="w-3.5 h-3.5 mr-2" />Edit
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onClick={() => toggleActive.mutate({ id: item.id, is_active: !item.is_active })}
                          >
                            {item.is_active
                              ? <><EyeOff className="w-3.5 h-3.5 mr-2" />Deactivate</>
                              : <><Eye className="w-3.5 h-3.5 mr-2" />Activate</>
                            }
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            className="text-destructive"
                            onClick={() => { if (confirm(`Remove "${item.name}"?`)) deleteItem.mutate(item.id); }}
                          >
                            <Trash2 className="w-3.5 h-3.5 mr-2" />Delete
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {editItem !== undefined && (
        <ItemDialog
          currency={currency}
          open={true}
          onClose={() => setEditItem(undefined)}
          item={editItem}
          defaultType={newType}
          onBulk={() => { setEditItem(undefined); setBulkOpen(true); }}
        />
      )}

      {bulkOpen && <BulkUploadDialog open={true} onClose={() => setBulkOpen(false)} />}
    </>
  );
}
