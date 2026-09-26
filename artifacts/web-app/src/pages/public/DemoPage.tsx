import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { Link } from "wouter";
import { ArrowRight, ArrowUpRight, CalendarDays, Check, CheckCircle2, Clock3, MapPin, ShieldCheck } from "lucide-react";
import { useRequestDemo } from "@workspace/api-client-react";
import { trackEvent } from "@/lib/analytics";

// Apollo hosts the availability and confirmation flow. A click here is not a booking.
const APOLLO_MEETINGS_URL = "https://app.apollo.io/#/meet/ceeda_me_290";
const TIME_ZONE = "Asia/Dubai";
const HOURS = [10, 11, 14, 15] as const;
const DUBAI_OFFSET = 4 * 60 * 60 * 1000;

type DemoDay = { key: string; date: Date; slots: { hour: number; iso: string }[] };
type Fields = {
  name: string; email: string; phone: string; workshop: string;
  teamSize: string; notes: string; consent: boolean; website: string;
};
type FieldName = keyof Fields | "preferredAt";

function getDays(now = new Date()): DemoDay[] {
  const dubaiNow = new Date(now.getTime() + DUBAI_OFFSET);
  const year = dubaiNow.getUTCFullYear();
  const month = dubaiNow.getUTCMonth();
  const day = dubaiNow.getUTCDate();
  const end = now.getTime() + 21 * 24 * 60 * 60 * 1000;
  const earliest = now.getTime() + 24 * 60 * 60 * 1000;
  return Array.from({ length: 22 }, (_, i): DemoDay | null => {
    const calendarDate = new Date(Date.UTC(year, month, day + i));
    const weekday = calendarDate.getUTCDay();
    if (weekday === 0 || weekday === 6) return null;
    const slots = HOURS.map((hour) => {
      const instant = new Date(Date.UTC(calendarDate.getUTCFullYear(), calendarDate.getUTCMonth(), calendarDate.getUTCDate(), hour - 4));
      return { hour, iso: instant.toISOString(), time: instant.getTime() };
    }).filter(({ time }) => time >= earliest && time <= end).map(({ hour, iso }) => ({ hour, iso }));
    if (!slots.length) return null;
    return {
      key: calendarDate.toISOString().slice(0, 10),
      date: calendarDate,
      slots,
    };
  }).filter((value): value is DemoDay => value !== null);
}

const dayFormatter = new Intl.DateTimeFormat("en-AE", { weekday: "short", timeZone: "UTC" });
const monthFormatter = new Intl.DateTimeFormat("en-AE", { month: "short", timeZone: "UTC" });
const dateFormatter = new Intl.DateTimeFormat("en-AE", {
  weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: TIME_ZONE,
});
const timeFormatter = new Intl.DateTimeFormat("en-AE", {
  hour: "numeric", minute: "2-digit", hour12: true, timeZone: TIME_ZONE,
});

function setMeta(name: string, content: string, attribute: "name" | "property" = "name") {
  let tag = document.head.querySelector<HTMLMetaElement>(`meta[${attribute}="${name}"]`);
  const previous = tag?.content;
  const created = !tag;
  if (!tag) {
    tag = document.createElement("meta");
    tag.setAttribute(attribute, name);
    document.head.appendChild(tag);
  }
  tag.content = content;
  return () => {
    if (created) tag?.remove();
    else if (tag) tag.content = previous ?? "";
  };
}

const initialFields: Fields = {
  name: "", email: "", phone: "", workshop: "", teamSize: "", notes: "", consent: false, website: "",
};

export default function DemoPage() {
  const days = useMemo(() => getDays(), []);
  const [selectedDay, setSelectedDay] = useState(days[0]?.key ?? "");
  const [preferredAt, setPreferredAt] = useState("");
  const [fields, setFields] = useState<Fields>(initialFields);
  const [errors, setErrors] = useState<Partial<Record<FieldName, string>>>({});
  const [receipt, setReceipt] = useState<{ preferredAt: string; id: string } | null>(null);
  const requestDemo = useRequestDemo();
  const activeDay = days.find((day) => day.key === selectedDay);

  useEffect(() => {
    const title = document.title;
    document.title = "Book a product demo | Ceeda";
    const cleanups = [
      setMeta("description", "See how Ceeda helps independent workshops manage bookings, jobs, customers and invoices. Book a live demo through Apollo Meetings or request a preferred time."),
      setMeta("og:title", "Book a product demo | Ceeda", "property"),
      setMeta("og:description", "A closer look at Ceeda, built for the way your workshop works. Find an available time for a live walkthrough.", "property"),
      setMeta("og:type", "website", "property"),
    ];
    return () => { document.title = title; cleanups.forEach((cleanup) => cleanup()); };
  }, []);

  function updateField<K extends keyof Fields>(key: K, value: Fields[K]) {
    setFields((previous) => ({ ...previous, [key]: value }));
    setErrors((previous) => ({ ...previous, [key]: undefined }));
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (requestDemo.isPending) return;
    const nextErrors: Partial<Record<FieldName, string>> = {};
    if (fields.name.trim().length < 2) nextErrors.name = "Enter your full name (at least 2 characters).";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fields.email.trim())) nextErrors.email = "Enter a valid email address.";
    if (fields.phone.trim().length < 7 || fields.phone.trim().length > 30) nextErrors.phone = "Enter a phone number between 7 and 30 characters.";
    if (fields.workshop.trim().length < 2) nextErrors.workshop = "Enter your workshop name.";
    if (!fields.consent) nextErrors.consent = "Please agree before sending your request.";
    const validSlots = getDays().flatMap((day) => day.slots.map((slot) => slot.iso));
    if (!preferredAt || !validSlots.includes(preferredAt)) nextErrors.preferredAt = "Choose a listed preferred time at least 24 hours from now.";
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length) {
      const first = Object.keys(nextErrors)[0];
      window.requestAnimationFrame(() => document.getElementById(`demo-${first}`)?.focus());
      return;
    }
    requestDemo.mutate({
      data: {
        name: fields.name.trim(),
        email: fields.email.trim(),
        phone: fields.phone.trim(),
        workshop: fields.workshop.trim(),
        ...(fields.teamSize ? { teamSize: fields.teamSize } : {}),
        ...(fields.notes.trim() ? { notes: fields.notes.trim() } : {}),
        preferredAt,
        consent: true,
        website: fields.website,
      },
    }, {
      onSuccess: (data: { preferredAt: string; id: string }) => {
        setReceipt({ preferredAt: data.preferredAt, id: data.id });
        window.scrollTo({ top: 0, behavior: "smooth" });
      },
    });
  }

  return (
    <div className="demo-page min-h-[100dvh]">
      <section className="demo-hero">
        <div className="relative z-10 mx-auto max-w-6xl px-6 pt-16 pb-20 md:pt-23 md:pb-26">
          <div className="demo-enter flex items-center gap-3 text-[11px] font-bold uppercase tracking-[.2em] text-[#aebaff]">
            <span className="h-[2px] w-7 bg-[#6669ff]" /> A better way to run your workshop
          </div>
          <div className="mt-9 grid gap-12 lg:grid-cols-[1.35fr_.65fr] lg:items-end">
            <div className="demo-enter" style={{ animationDelay: "80ms" }}>
              <h1 className="demo-display max-w-[760px] text-[clamp(3.3rem,7.5vw,6.75rem)] font-semibold leading-[.98]">
                Let's Book a <span className="text-[#777aff]">Demo.</span>
              </h1>
              <p className="mt-7 max-w-[570px] text-lg leading-relaxed text-[#b8c1d0] md:text-xl">
                Tell us about your workshop. We'll show you how Ceeda fits your day-to-day, from the first booking to the final invoice.
              </p>
            </div>
            <div className="demo-enter border-t border-white/20 pt-6 lg:mb-2" style={{ animationDelay: "160ms" }}>
              <p className="text-[11px] font-bold uppercase tracking-[.18em] text-[#929caf]">What to expect</p>
              <p className="mt-4 text-[15px] leading-7 text-[#e1e5ec]">A focused, one-to-one walkthrough. Your questions, your workflow, no generic sales deck.</p>
              <div className="mt-5 flex flex-wrap gap-x-6 gap-y-2 text-xs font-medium text-[#aebaff]">
                <span className="flex items-center gap-2"><Clock3 size={15} /> About 30 minutes</span>
                <span className="flex items-center gap-2"><MapPin size={15} /> Dubai time (GST)</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      <div className="mx-auto grid max-w-6xl gap-10 px-6 py-14 md:py-20 lg:grid-cols-[280px_minmax(0,1fr)] lg:gap-16">
        <aside className="lg:pt-4">
          <span className="text-[11px] font-bold uppercase tracking-[.2em] text-[#5559d9]">The next step</span>
          <h2 className="demo-display mt-4 text-[31px] font-semibold leading-[1.1]">A useful conversation starts here.</h2>
          <p className="mt-5 text-sm leading-7 text-[#626c78]">Book an available time on our Apollo calendar. If you can't find a suitable slot or booking doesn't work, send us a request instead.</p>
          <div className="mt-9 space-y-6 border-t border-[#d8dedc] pt-8">
            {[
              ["01", "Open the live calendar", "See availability and select a meeting length in Apollo."],
              ["02", "Reserve your time", "Complete the booking on Apollo to get confirmation."],
              ["03", "Need another option?", "Send a preferred time below and we'll follow up."],
            ].map(([number, title, description]) => (
              <div className="flex gap-4" key={number}>
                <span className="font-mono text-xs font-bold text-[#5559d9]">{number}</span>
                <div><p className="text-sm font-bold">{title}</p><p className="mt-1 text-xs leading-5 text-[#717b85]">{description}</p></div>
              </div>
            ))}
          </div>
          <div className="mt-10 flex items-start gap-3 rounded-xl border border-[#dce1de] bg-[#eaeeeb] p-4 text-xs leading-5 text-[#555e69]">
            <ShieldCheck size={18} className="mt-0.5 shrink-0 text-[#3e48bf]" />
            <span>Only completing the Apollo booking reserves a meeting. The form below sends a request, not a reservation.</span>
          </div>
        </aside>

        <div className="demo-enter min-w-0 rounded-[20px] border border-[#e2e5e1] bg-[#fbfcf9] shadow-[0_20px_65px_-38px_rgba(16,21,34,.25)]" style={{ animationDelay: "120ms" }}>
          <div className="border-b border-[#e4e7e3] px-5 py-7 sm:px-9 sm:py-9">
            <p className="text-[11px] font-bold uppercase tracking-[.18em] text-[#5559d9]">Live availability</p>
            <h2 className="demo-display mt-2 text-3xl font-semibold">Book a time that is open.</h2>
            <p className="mt-3 max-w-xl text-sm leading-6 text-[#626c78]">View our connected calendar and reserve your demo on Apollo Meetings. Apollo will confirm your meeting after you complete the booking there.</p>
            <a href={APOLLO_MEETINGS_URL} target="_blank" rel="noopener noreferrer"
              onClick={() => trackEvent("demo_apollo_calendar_opened", { location: "demo_page" })}
              className="demo-submit mt-6 inline-flex min-h-[54px] items-center justify-center gap-3 rounded-lg bg-[#161aff] px-5 text-sm font-bold text-white"
              data-testid="link-apollo-book-demo">
              See available times in Apollo <ArrowUpRight size={18} />
            </a>
            <p className="mt-3 text-xs leading-5 text-[#7b8590]">Opens Apollo in a new tab. Opening the calendar does not book a meeting.</p>
          </div>
          {receipt ? (
            <div className="px-6 py-14 sm:px-10 sm:py-20" role="status" aria-live="polite" data-testid="status-demo-requested">
              <div className="flex h-14 w-14 items-center justify-center rounded-full bg-[#e8eaff] text-[#161aff]"><Check size={27} strokeWidth={2.5} /></div>
              <p className="mt-9 text-[11px] font-bold uppercase tracking-[.2em] text-[#5559d9]">Request received</p>
              <h2 className="demo-display mt-3 text-[clamp(2.4rem,5vw,4rem)] font-semibold leading-[1.05]">We'll be in touch.</h2>
              <p className="mt-5 max-w-lg text-[15px] leading-7 text-[#626c78]">
                Thanks, {fields.name.trim().split(" ")[0]}. Your demo request has been sent. The time below is your preference <strong className="text-[#101522]">and is not yet confirmed</strong>. We'll follow up using the contact details you provided.
              </p>
              <div className="mt-9 max-w-lg rounded-xl border border-[#dfe2df] bg-white p-5">
                <span className="text-[11px] font-bold uppercase tracking-[.14em] text-[#737d88]">Your preferred time</span>
                <p className="mt-2 text-lg font-semibold" data-testid="text-preferred-time">{dateFormatter.format(new Date(receipt.preferredAt))} at {timeFormatter.format(new Date(receipt.preferredAt))}</p>
                <p className="mt-1 text-sm text-[#69737f]">Gulf Standard Time · Asia/Dubai · Pending confirmation</p>
              </div>
              <Link href="/" className="mt-9 inline-flex items-center gap-2 text-sm font-bold text-[#161aff] hover:underline" data-testid="link-back-home">Back to Ceeda <ArrowUpRight size={17} /></Link>
            </div>
          ) : (
            <form onSubmit={submit} noValidate className="px-5 py-7 sm:px-9 sm:py-10" data-testid="form-demo-request">
              <div className="flex flex-col gap-3 border-b border-[#e4e7e3] pb-8 sm:flex-row sm:items-start sm:justify-between">
                <div>
                   <p className="text-[11px] font-bold uppercase tracking-[.18em] text-[#5559d9]">Can't book through Apollo?</p>
                   <h2 className="demo-display mt-2 text-3xl font-semibold">Request a time instead.</h2>
                   <p className="mt-2 text-sm text-[#6b7580]">Tell us about your workshop and choose a preferred time. We'll follow up to arrange it.</p>
                </div>
                <span className="w-fit rounded-full border border-[#dce1de] px-3 py-1.5 text-[11px] font-semibold text-[#65707b]">About 2 minutes</span>
              </div>

              <section className="pt-8" aria-labelledby="demo-about-heading">
                <div className="mb-6 flex items-center gap-3"><span className="flex h-7 w-7 items-center justify-center rounded-full bg-[#161aff] text-xs font-bold text-white">1</span><h3 id="demo-about-heading" className="text-base font-bold tracking-tight">About you and your workshop</h3></div>
                <div className="grid gap-x-5 gap-y-5 sm:grid-cols-2">
                  <Field label="Your name" id="demo-name" required error={errors.name}><input id="demo-name" required autoComplete="name" className="demo-field" value={fields.name} maxLength={120} onChange={(e) => updateField("name", e.target.value)} placeholder="e.g. Omar Al Mansoori" aria-invalid={!!errors.name} aria-describedby={errors.name ? "demo-name-error" : undefined} data-testid="input-demo-name" /></Field>
                  <Field label="Work email" id="demo-email" required error={errors.email}><input id="demo-email" required type="email" autoComplete="email" className="demo-field" value={fields.email} maxLength={254} onChange={(e) => updateField("email", e.target.value)} placeholder="you@workshop.com" aria-invalid={!!errors.email} aria-describedby={errors.email ? "demo-email-error" : undefined} data-testid="input-demo-email" /></Field>
                  <Field label="Phone number" id="demo-phone" required error={errors.phone}><input id="demo-phone" required type="tel" autoComplete="tel" className="demo-field" value={fields.phone} maxLength={30} onChange={(e) => updateField("phone", e.target.value)} placeholder="+971 50 123 4567" aria-invalid={!!errors.phone} aria-describedby={errors.phone ? "demo-phone-error" : undefined} data-testid="input-demo-phone" /></Field>
                  <Field label="Workshop name" id="demo-workshop" required error={errors.workshop}><input id="demo-workshop" required autoComplete="organization" className="demo-field" value={fields.workshop} maxLength={160} onChange={(e) => updateField("workshop", e.target.value)} placeholder="Your shop's name" aria-invalid={!!errors.workshop} aria-describedby={errors.workshop ? "demo-workshop-error" : undefined} data-testid="input-demo-workshop" /></Field>
                  <Field label="Team size" id="demo-teamSize"><select id="demo-teamSize" className="demo-field" value={fields.teamSize} onChange={(e) => updateField("teamSize", e.target.value)} data-testid="select-demo-team-size"><option value="">Select team size (optional)</option><option value="1-3">1–3 people</option><option value="4-10">4–10 people</option><option value="11-25">11–25 people</option><option value="26+">26+ people</option></select></Field>
                  <div className="hidden" aria-hidden="true"><label htmlFor="demo-website">Website</label><input id="demo-website" tabIndex={-1} autoComplete="off" value={fields.website} onChange={(e) => updateField("website", e.target.value)} /></div>
                  <Field label="Anything we should know?" id="demo-notes" className="sm:col-span-2"><textarea id="demo-notes" className="demo-field demo-field-textarea" value={fields.notes} maxLength={1000} onChange={(e) => updateField("notes", e.target.value)} placeholder="What's the biggest challenge in your workshop right now? (optional)" data-testid="textarea-demo-notes" /></Field>
                </div>
              </section>

              <section className="mt-10 border-t border-[#e4e7e3] pt-8" aria-labelledby="demo-time-heading">
                <div className="mb-2 flex items-center gap-3"><span className="flex h-7 w-7 items-center justify-center rounded-full bg-[#161aff] text-xs font-bold text-white">2</span><h3 id="demo-time-heading" className="text-base font-bold tracking-tight">Your preferred time</h3></div>
                <p className="mb-6 ml-10 text-sm text-[#6b7580]">Choose a weekday and time. All times are Gulf Standard Time (Asia/Dubai). This is a preference, not a reservation.</p>
                {days.length ? (
                  <>
                    <div id="demo-preferredAt" tabIndex={-1} role="group" aria-label="Choose a preferred day" aria-required="true" className="grid grid-cols-3 gap-2 sm:grid-cols-5" data-testid="group-demo-days">
                      {days.map((day) => (
                        <button key={day.key} type="button" onClick={() => { setSelectedDay(day.key); setPreferredAt(""); setErrors((old) => ({ ...old, preferredAt: undefined })); }} data-selected={selectedDay === day.key} aria-pressed={selectedDay === day.key} className="demo-day flex min-h-[72px] flex-col items-center justify-center rounded-lg border border-[#dfe2df] bg-white py-2 text-[#101522]" data-testid={`button-demo-day-${day.key}`}>
                          <span className="text-[11px] font-medium opacity-65">{dayFormatter.format(day.date)}</span>
                          <span className="demo-display text-xl font-bold leading-tight">{day.date.getUTCDate()}</span>
                          <span className="text-[11px] font-medium opacity-65">{monthFormatter.format(day.date)}</span>
                        </button>
                      ))}
                    </div>
                    <div className="mt-6">
                      <p className="mb-3 flex items-center gap-2 text-xs font-bold uppercase tracking-[.12em] text-[#6a7480]"><CalendarDays size={15} /> Select a time</p>
                      <div role="group" aria-label="Choose a preferred time" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                        {activeDay?.slots.map(({ hour, iso }) => (
                          <button key={iso} type="button" onClick={() => { setPreferredAt(iso); setErrors((old) => ({ ...old, preferredAt: undefined })); }} aria-pressed={preferredAt === iso} data-selected={preferredAt === iso} className="demo-slot" data-testid={`button-demo-time-${hour}`}>{String(hour).padStart(2, "0")}:00</button>
                        ))}
                      </div>
                    </div>
                    {preferredAt && <p className="mt-4 flex items-center gap-2 text-sm font-semibold text-[#393db9]" aria-live="polite" data-testid="text-selected-preference"><CheckCircle2 size={17} /> Preferred: {dateFormatter.format(new Date(preferredAt))}, {timeFormatter.format(new Date(preferredAt))} GST</p>}
                  </>
                ) : <div className="rounded-lg border border-[#dfe2df] bg-white p-5 text-sm text-[#626c78]" role="status">There are no weekday times to request right now. Please check back shortly.</div>}
                {errors.preferredAt && <p className="mt-3 text-xs text-[#b03434]" role="alert" id="demo-preferredAt-error">{errors.preferredAt}</p>}
              </section>

              <div className="mt-9 border-t border-[#e4e7e3] pt-7">
                <label className="flex cursor-pointer items-start gap-3 text-sm leading-6 text-[#535e6b]" htmlFor="demo-consent">
                  <input id="demo-consent" type="checkbox" required checked={fields.consent} onChange={(e) => updateField("consent", e.target.checked)} className="mt-1 h-4 w-4 shrink-0 accent-[#161aff]" aria-invalid={!!errors.consent} aria-describedby={errors.consent ? "demo-consent-error" : undefined} data-testid="checkbox-demo-consent" />
                  <span>I agree to Ceeda using my details to respond to this demo request and manage the lead in Apollo CRM. Read our <Link href="/legal#privacy" className="font-semibold text-[#161aff] underline underline-offset-2" data-testid="link-demo-privacy">Privacy Policy</Link>.</span>
                </label>
                {errors.consent && <p className="mt-2 text-xs text-[#b03434]" id="demo-consent-error" role="alert">{errors.consent}</p>}
                {requestDemo.isError && <div role="alert" className="mt-5 rounded-lg border border-[#f0cccc] bg-[#fff4f1] px-4 py-3 text-sm text-[#992e2e]" data-testid="status-demo-error">We couldn't send your request. Your details are still here; please check your connection and try again.</div>}
                <button type="submit" disabled={requestDemo.isPending || !days.length} className="demo-submit mt-7 flex min-h-[54px] w-full items-center justify-center gap-3 rounded-lg bg-[#161aff] px-5 text-sm font-bold text-white sm:w-auto sm:min-w-[230px]" data-testid="button-submit-demo">
                  {requestDemo.isPending ? "Sending request…" : "Request my demo"} {!requestDemo.isPending && <ArrowRight size={18} />}
                </button>
                <p className="mt-4 text-xs leading-5 text-[#7b8590]">Submitting a request does not confirm a meeting time. We'll follow up to arrange it.</p>
              </div>
            </form>
          )}
        </div>
      </div>
      <div className="border-t border-[#dfe2df] px-6 py-9 text-center text-xs text-[#6f7984]">
        Built in Dubai for the people who keep things moving. <span className="mx-2 text-[#a8afb6]">/</span> <Link href="/features" className="inline-flex items-center gap-1 font-semibold text-[#161aff] hover:underline" data-testid="link-demo-features">Explore Ceeda <ArrowUpRight size={13} /></Link>
      </div>
    </div>
  );
}

function Field({ label, id, children, required, error, className = "" }: {
  label: string; id: string; children: ReactNode; required?: boolean; error?: string; className?: string;
}) {
  return <div className={className}><label htmlFor={id} className="mb-2 block text-[13px] font-bold text-[#333b48]">{label} {required && <span className="text-[#5559d9]" aria-hidden="true">*</span>}</label>{children}{error && <p id={`${id}-error`} role="alert" className="mt-1.5 text-xs text-[#b03434]">{error}</p>}</div>;
}