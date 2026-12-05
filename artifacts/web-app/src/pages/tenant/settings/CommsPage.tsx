import { useState, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "sonner";
import { Save, Mail, MessageSquare, Bell, CheckCircle2, XCircle } from "lucide-react";

import { getTenantSlug } from "@/lib/tenant";
const TENANT = getTenantSlug();
const API = import.meta.env.BASE_URL.replace(/\/$/, "");

function Section({ title, description, icon: Icon, badge, children }: {
  title: string; description?: string; icon: React.ElementType; badge?: React.ReactNode; children: React.ReactNode;
}) {
  return (
    <div className="bg-background border border-border rounded-lg overflow-hidden">
      <div className="px-6 py-4 border-b border-border flex items-center gap-3">
        <div className="w-8 h-8 rounded-lg bg-muted flex items-center justify-center shrink-0">
          <Icon className="w-4 h-4 text-muted-foreground" />
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold text-foreground">{title}</h2>
            {badge}
          </div>
          {description && <p className="text-xs text-muted-foreground mt-0.5">{description}</p>}
        </div>
      </div>
      <div className="p-6 space-y-5">{children}</div>
    </div>
  );
}

function StatusBadge({ enabled }: { enabled: boolean }) {
  return enabled ? (
    <span className="inline-flex items-center gap-1 text-[10px] font-medium px-1.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
      <CheckCircle2 className="w-3 h-3" /> Enabled
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 text-[10px] font-medium px-1.5 py-0.5 rounded-full bg-zinc-100 text-zinc-500 border border-zinc-200">
      <XCircle className="w-3 h-3" /> Disabled
    </span>
  );
}

export default function CommsPage() {
  const queryClient = useQueryClient();
  const { data, isLoading } = useQuery({
    queryKey: ["settings", TENANT],
    queryFn: () => fetch(`${API}/api/settings?tenant=${TENANT}`).then((r) => r.json()),
    staleTime: 60_000,
  });

  const [form, setForm] = useState({
    email_from_name: "",
    email_reply_to: "",
  });

  const [waEnabled, setWaEnabled] = useState(false);
  const [feedbackEnabled, setFeedbackEnabled] = useState(false);
  const [feedbackThreshold, setFeedbackThreshold] = useState("2");

  const [notifications, setNotifications] = useState({
    booking_confirmation_email: true,
    booking_confirmation_whatsapp: true,
    booking_received_email: true,
    booking_rescheduled_email: true,
    booking_cancelled_email: true,
    vehicle_ready_email: true,
    delivery_thank_you_email: true,
    booking_received_whatsapp: true,
    booking_rescheduled_whatsapp: true,
    booking_cancelled_whatsapp: true,
    vehicle_ready_whatsapp: true,
    job_status_email: true,
    job_status_whatsapp: true,
    invoice_email: true,
    invoice_whatsapp: false,
    quote_email: true,
    quote_whatsapp: true,
    reminder_email: true,
    reminder_whatsapp: true,
  });

  useEffect(() => {
    if (!data?.settings) return;
    const s = data.settings;
    setForm({
      email_from_name: s.email_from_name ?? "",
      email_reply_to:  s.email_reply_to  ?? "",
    });
    if (data.integrations?.whatsapp) {
      setWaEnabled(data.integrations.whatsapp.enabled ?? false);
    }
    // Load per-event notification flags while exposing email and WhatsApp only.
    const n = s.notifications ?? {};
    setFeedbackEnabled(n.feedback_alert?.enabled === true);
    setFeedbackThreshold(String(n.feedback_alert?.threshold ?? 2));
    setNotifications((prev) => ({
      ...prev,
      booking_confirmation_email:    n.booking_confirmation?.email    ?? prev.booking_confirmation_email,
      booking_confirmation_whatsapp: n.booking_confirmation?.whatsapp ?? prev.booking_confirmation_whatsapp,
      booking_received_email:       n.booking_received?.email ?? true,
      booking_rescheduled_email:    n.booking_rescheduled?.email ?? true,
      booking_cancelled_email:      n.booking_cancelled?.email ?? true,
      vehicle_ready_email:          n.vehicle_ready?.email ?? true,
      delivery_thank_you_email:     n.delivery_thank_you?.email ?? true,
      booking_received_whatsapp:    n.booking_received?.whatsapp ?? true,
      booking_rescheduled_whatsapp: n.booking_rescheduled?.whatsapp ?? true,
      booking_cancelled_whatsapp:   n.booking_cancelled?.whatsapp ?? true,
      vehicle_ready_whatsapp:       n.vehicle_ready?.whatsapp ?? true,
      job_status_email:              n.job_status?.email              ?? prev.job_status_email,
      job_status_whatsapp:           n.job_status?.whatsapp           ?? prev.job_status_whatsapp,
      invoice_email:                 n.invoice?.email                 ?? prev.invoice_email,
      invoice_whatsapp:              n.invoice?.whatsapp              ?? prev.invoice_whatsapp,
      quote_email:                   n.quote?.email                   ?? prev.quote_email,
      quote_whatsapp:                n.quote?.whatsapp                ?? prev.quote_whatsapp,
      reminder_email:                n.reminder?.email                ?? prev.reminder_email,
      reminder_whatsapp:             n.reminder?.whatsapp             ?? prev.reminder_whatsapp,
    }));
  }, [data]);

  const commsMutation = useMutation({
    mutationFn: () => {
      const nestedNotifications = {
        booking_received: { email: notifications.booking_received_email, whatsapp: notifications.booking_received_whatsapp },
        booking_rescheduled: { email: notifications.booking_rescheduled_email, whatsapp: notifications.booking_rescheduled_whatsapp },
        booking_cancelled: { email: notifications.booking_cancelled_email, whatsapp: notifications.booking_cancelled_whatsapp },
        vehicle_ready: { email: notifications.vehicle_ready_email, whatsapp: notifications.vehicle_ready_whatsapp },
        delivery_thank_you: { email: notifications.delivery_thank_you_email },
        booking_confirmation: {
          email:    notifications.booking_confirmation_email,
          whatsapp: notifications.booking_confirmation_whatsapp,
        },
        job_status: {
          email:    notifications.job_status_email,
          whatsapp: notifications.job_status_whatsapp,
        },
        invoice: {
          email:    notifications.invoice_email,
          whatsapp: notifications.invoice_whatsapp,
        },
        quote: {
          email:    notifications.quote_email,
          whatsapp: notifications.quote_whatsapp,
        },
        reminder: {
          email: notifications.reminder_email,
          whatsapp: notifications.reminder_whatsapp,
        },
      };
      return fetch(`${API}/api/settings/comms?tenant=${TENANT}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...form, notifications: nestedNotifications }),
      }).then(async (r) => { const d = await r.json(); if (!r.ok) throw new Error(d.error); return d; });
    },
    onSuccess: () => {
      toast.success("Communication settings saved");
      queryClient.invalidateQueries({ queryKey: ["settings", TENANT] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const waMutation = useMutation({
    mutationFn: () => fetch(`${API}/api/settings/integrations/whatsapp?tenant=${TENANT}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: waEnabled }),
    }).then(async (r) => { const d = await r.json(); if (!r.ok) throw new Error(d.error); return d; }),
    onSuccess: () => {
      toast.success("WhatsApp settings saved");
      queryClient.invalidateQueries({ queryKey: ["settings", TENANT] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const feedbackMutation = useMutation({
    mutationFn: async () => {
      const threshold = Number(feedbackThreshold);
      if (!Number.isInteger(threshold) || threshold < 1 || threshold > 5) {
        throw new Error("Choose a whole-number rating from 1 to 5.");
      }
      const r = await fetch(`${API}/api/settings/feedback-alerts?tenant=${TENANT}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: feedbackEnabled, threshold }),
      });
      const result = await r.json();
      if (!r.ok) throw new Error(result.error ?? "Could not save feedback alert settings");
    },
    onSuccess: () => {
      toast.success("Internal feedback alert settings saved");
      void queryClient.invalidateQueries({ queryKey: ["settings", TENANT] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const saveAll = () => {
    commsMutation.mutate();
    waMutation.mutate();
  };

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((p) => ({ ...p, [k]: e.target.value }));

  const isSaving = commsMutation.isPending || waMutation.isPending;

  if (isLoading) {
    return (
        <div className="space-y-5 max-w-2xl">
          <Skeleton className="h-7 w-40" />
          {[1, 2, 3].map((i) => (
            <div key={i} className="border border-border rounded-lg p-6 space-y-4">
              <Skeleton className="h-4 w-28" />
              {[1, 2].map((j) => <Skeleton key={j} className="h-10" />)}
            </div>
          ))}
        </div>
    );
  }

  return (
      <div className="space-y-6 max-w-2xl">
        <div className="flex items-start justify-between">
          <div>
            <h1 className="page-title">Communication setup</h1>
            <p className="text-sm text-muted-foreground mt-0.5">
              Configure customer messages and private workshop feedback alerts.
            </p>
          </div>
          <Button
            size="sm" className="gap-1.5 shrink-0"
            onClick={saveAll} disabled={isSaving}
          >
            <Save className="w-3.5 h-3.5" />
            {isSaving ? "Saving…" : "Save customer messages"}
          </Button>
        </div>

        <Section title="Internal feedback alerts" icon={Bell}
          description="Private workshop alerts for Owners and Admins, not customer messages."
          badge={<StatusBadge enabled={feedbackEnabled} />}>
          <div className="flex items-start justify-between gap-6">
            <div>
              <Label htmlFor="feedback-alert-enabled">Alert on low post-delivery experience ratings</Label>
              <p className="text-xs text-muted-foreground mt-1">
                Disabled by default. New ratings submitted through the customer email feedback link can
                appear in the notification bell, linked to the original job.
              </p>
            </div>
            <Switch id="feedback-alert-enabled" checked={feedbackEnabled} onCheckedChange={setFeedbackEnabled}
              disabled={feedbackMutation.isPending} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="feedback-alert-threshold">Alert when the rating is at or below</Label>
            <Input id="feedback-alert-threshold" type="number" min={1} max={5} step={1}
              className="w-24" value={feedbackThreshold} disabled={feedbackMutation.isPending}
              onChange={e => setFeedbackThreshold(e.target.value)} />
            <p className="text-xs text-muted-foreground">
              1–5, inclusive. Applies only to new email feedback, not signed handover ratings or past feedback.
              Each job alerts once. Read status is shared across workshop managers. No automatic customer
              follow-up or CEEDA platform Slack messages are sent.
            </p>
          </div>
          <Button size="sm" variant="outline" disabled={feedbackMutation.isPending || !data?.settings}
            onClick={() => feedbackMutation.mutate()}>
            {feedbackMutation.isPending ? "Saving…" : "Save internal alerts"}
          </Button>
        </Section>

        {/* Email */}
        <Section title="Email" description="Configure outbound email sender details." icon={Mail}>
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label htmlFor="from-name">From name</Label>
              <Input
                id="from-name"
                value={form.email_from_name}
                onChange={set("email_from_name")}
                placeholder="Al-Rashidi Auto Services"
              />
              <p className="text-xs text-muted-foreground">Displayed as the sender name in customer emails.</p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="reply-to">Reply-to address</Label>
              <Input
                id="reply-to"
                type="email"
                value={form.email_reply_to}
                onChange={set("email_reply_to")}
                placeholder="service@workshop.ae"
              />
              <p className="text-xs text-muted-foreground">Customer replies go to this address.</p>
            </div>
          </div>
        </Section>

        {/* WhatsApp */}
        <Section
          title="WhatsApp"
          description="Configure WhatsApp messaging for customers. Delivery requires an authorized sender."
          icon={MessageSquare}
          badge={<StatusBadge enabled={waEnabled} />}
        >
          <div className="flex items-start justify-between gap-6">
            <div>
              <p className="text-sm font-medium text-foreground">Enable WhatsApp notifications</p>
              <p className="text-xs text-muted-foreground mt-0.5">
                Enable WhatsApp notifications for selected events. A connected Bird sender is required; messages outside an open 24-hour customer service window also require an approved WhatsApp template.
              </p>
            </div>
            <Switch
              checked={waEnabled}
              onCheckedChange={setWaEnabled}
            />
          </div>
        </Section>

        {/* Notification triggers */}
        <Section title="Notification triggers" description="Which events send automatic messages to customers." icon={Bell}>
          <div className="space-y-1 divide-y divide-border -my-1">
            {[
              {
                category: "Bookings",
                rows: [
                  { key: "booking_confirmation_email",     label: "Booking confirmation",     channel: "Email" },
                  { key: "booking_confirmation_whatsapp",  label: "Booking confirmation",     channel: "WhatsApp" },
                  { key: "booking_received_email", label: "Booking received", channel: "Email" },
                  { key: "booking_received_whatsapp", label: "Booking received", channel: "WhatsApp" },
                  { key: "booking_rescheduled_email", label: "Booking rescheduled", channel: "Email" },
                  { key: "booking_rescheduled_whatsapp", label: "Booking rescheduled", channel: "WhatsApp" },
                  { key: "booking_cancelled_email", label: "Booking cancelled", channel: "Email" },
                  { key: "booking_cancelled_whatsapp", label: "Booking cancelled", channel: "WhatsApp" },
                ],
              },
              {
                category: "Job updates",
                rows: [
                  { key: "job_status_email",     label: "Job status change", channel: "Email" },
                  { key: "job_status_whatsapp",  label: "Job status change", channel: "WhatsApp" },
                  { key: "vehicle_ready_email", label: "Vehicle ready for collection", channel: "Email" },
                  { key: "delivery_thank_you_email", label: "Signed delivery thank-you & feedback", channel: "Email" },
                  { key: "vehicle_ready_whatsapp", label: "Vehicle ready for collection", channel: "WhatsApp" },
                ],
              },
              {
                category: "Quotes & Invoices",
                rows: [
                  { key: "quote_email",    label: "Quotation sent",  channel: "Email" },
                  { key: "quote_whatsapp", label: "Quotation sent (approve/reject links)",  channel: "WhatsApp" },
                  { key: "invoice_email",  label: "Invoice sent",    channel: "Email" },
                  { key: "invoice_whatsapp", label: "Invoice sent",  channel: "WhatsApp" },
                ],
              },
              {
                category: "Reminders",
                rows: [
                  { key: "reminder_email",     label: "Appointment reminder (24 hours before)", channel: "Email" },
                  { key: "reminder_whatsapp",  label: "Appointment reminder (24 hours before)", channel: "WhatsApp" },
                ],
              },
            ].map(({ category, rows }) => (
              <div key={category} className="py-3 first:pt-0">
                <p className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground/60 mb-2">{category}</p>
                <div className="space-y-2">
                  {rows.map(({ key, label, channel }) => (
                    <div key={key} className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="text-sm text-muted-foreground">{label}</span>
                        <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-muted text-muted-foreground/70">
                          {channel}
                        </span>
                      </div>
                      <Switch
                        checked={notifications[key as keyof typeof notifications]}
                        onCheckedChange={(v) => setNotifications((p) => ({ ...p, [key]: v }))}
                        className="scale-90"
                      />
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </Section>

        <div className="flex justify-end">
          <Button className="gap-1.5" onClick={saveAll} disabled={isSaving}>
            <Save className="w-3.5 h-3.5" />
            {isSaving ? "Saving…" : "Save changes"}
          </Button>
        </div>
      </div>
  );
}
