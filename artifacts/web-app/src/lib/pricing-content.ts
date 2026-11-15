import {
  Users, CalendarDays, ClipboardList, Car, Receipt, BarChart3, UserPlus, Package, MessageCircle, Bell,
  Ticket, Mail, Headphones, Building2, UserRound, Sparkles, ShieldCheck, Megaphone, Check, Wrench,
  type LucideIcon,
} from "lucide-react";

export type ContentFeature = { text: string; icon: string };
export type PricingContent = {
  shared_features: ContentFeature[] | null;
  plan_features: Record<string, ContentFeature[]>;
};

export const ICONS: Record<string, { Icon: LucideIcon; label: string }> = {
  users: { Icon: Users, label: "Users" },
  calendar: { Icon: CalendarDays, label: "Calendar" },
  clipboard: { Icon: ClipboardList, label: "Job card" },
  car: { Icon: Car, label: "Vehicle" },
  receipt: { Icon: Receipt, label: "Invoice" },
  chart: { Icon: BarChart3, label: "Reports" },
  team: { Icon: UserPlus, label: "Team" },
  package: { Icon: Package, label: "Inventory" },
  message: { Icon: MessageCircle, label: "Messaging" },
  bell: { Icon: Bell, label: "Notifications" },
  ticket: { Icon: Ticket, label: "Tickets" },
  mail: { Icon: Mail, label: "Email" },
  headphones: { Icon: Headphones, label: "Support" },
  building: { Icon: Building2, label: "Locations" },
  user: { Icon: UserRound, label: "Person" },
  sparkles: { Icon: Sparkles, label: "Integrations" },
  shield: { Icon: ShieldCheck, label: "Security" },
  megaphone: { Icon: Megaphone, label: "Marketing" },
  check: { Icon: Check, label: "Check" },
  wrench: { Icon: Wrench, label: "Service" },
};
export const ICON_KEYS = Object.keys(ICONS);
export const iconFor = (key: string): LucideIcon => ICONS[key]?.Icon ?? Check;

const RULES: [RegExp, string][] = [
  [/whatsapp|sms|message|chat/i, "message"],
  [/e-?mail/i, "mail"],
  [/ticket/i, "ticket"],
  [/account manager/i, "user"],
  [/support|24\/7/i, "headphones"],
  [/notif|reminder|retention|alert/i, "bell"],
  [/team|staff/i, "team"],
  [/user/i, "users"],
  [/book|appointment|calendar|schedul/i, "calendar"],
  [/job card|checklist|inspection/i, "clipboard"],
  [/vehicle|customer|crm|fleet/i, "car"],
  [/quot|invoice|billing|payment/i, "receipt"],
  [/report|dashboard|analytic/i, "chart"],
  [/inventory|parts|stock/i, "package"],
  [/location|branch|multi-site/i, "building"],
  [/integration|api|custom/i, "sparkles"],
  [/sla|secur|guarantee/i, "shield"],
  [/marketing|campaign/i, "megaphone"],
  [/technician|service|repair/i, "wrench"],
];
export function inferIcon(text: string): string {
  for (const [re, k] of RULES) if (re.test(text)) return k;
  return "check";
}

export const ALLOWANCE_RE = /jobs?\s+per\s+month/i;
const norm = (s: string) => s.trim().toLowerCase();

type PlanLike = { plan_key: string; monthly_price: string | number | null; features: string[]; is_active?: boolean };

export const ENTERPRISE_KEY = "enterprise";
/** Paid plans share features. Enterprise always keeps its own list, even if priced. */
export const isPaid = (p: PlanLike) => p.plan_key !== ENTERPRISE_KEY && p.monthly_price !== null && p.monthly_price !== "";
export const findAllowance = (p: PlanLike) => (p.features ?? []).find((f) => ALLOWANCE_RE.test(f))?.trim();

/** Legacy derivation: shared = intersection across ACTIVE paid plans (allowance excluded).
 *  Every paid plan (active or not) gets its own non-shared strings as extras, so nothing is dropped. */
export function deriveLegacy(plans: PlanLike[]) {
  const paid = plans.filter(isPaid);
  const active = paid.filter((p) => p.is_active !== false);
  const own = (p: PlanLike) => (p.features ?? []).filter((f) => f.trim() && !ALLOWANCE_RE.test(f));
  const perPlan: Record<string, string[]> = {};
  let shared: string[] = [];
  if (active.length > 1) {
    const lists = active.map(own);
    const sets = lists.map((l) => new Set(l.map(norm)));
    const keys = new Set([...sets[0]].filter((k) => sets.every((st) => st.has(k))));
    const seen = new Set<string>();
    for (const f of lists[0]) if (keys.has(norm(f)) && !seen.has(norm(f))) { seen.add(norm(f)); shared.push(f); }
  }
  const sharedKeys = new Set(shared.map(norm));
  for (const p of paid) perPlan[p.plan_key] = own(p).filter((f) => !sharedKeys.has(norm(f)));
  if (active.length <= 1) shared = [];
  return { shared, perPlan };
}

const toItems = (l: string[]): ContentFeature[] => l.map((text) => ({ text, icon: inferIcon(text) }));

/** Resolve the effective content: content wins; legacy only for null shared / missing keys. */
export function resolveContent(plans: PlanLike[], content: PricingContent | undefined | null) {
  const legacy = deriveLegacy(plans);
  const shared = content?.shared_features ?? toItems(legacy.shared);
  const perPlan: Record<string, ContentFeature[]> = {};
  const sharedIsLegacy = content?.shared_features == null;
  for (const p of plans) {
    const stored = content?.plan_features?.[p.plan_key];
    if (stored) perPlan[p.plan_key] = stored;
    else if (isPaid(p)) perPlan[p.plan_key] = toItems(legacy.perPlan[p.plan_key] ?? []);
    else perPlan[p.plan_key] = toItems((p.features ?? []).filter((f) => f.trim()));
  }
  return { shared, perPlan, sharedIsLegacy };
}

export function sanitize(list: ContentFeature[]): ContentFeature[] {
  return list
    .map((f) => ({ text: f.text.trim(), icon: ICONS[f.icon] ? f.icon : "check" }))
    .filter((f) => f.text);
}

/** Returns an error message when a price input is not empty and not a finite, non-negative number. */
export function priceError(label: string, v: string): string | null {
  if (v.trim() === "") return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? null : `${label} must be a number of 0 or more.`;
}
