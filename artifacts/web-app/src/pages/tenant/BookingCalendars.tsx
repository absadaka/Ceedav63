import { CalendarDays, ChevronLeft, ChevronRight, Clock3, UserRound } from "lucide-react";
import type { BookingRow } from "@/components/BookingDrawer";
import { cn } from "@/lib/utils";

type CalendarProps = {
  anchorDate: Date;
  rows: BookingRow[];
  onNavigate: (dir: -1 | 1) => void;
  onBookingClick: (row: BookingRow) => void;
  onNewBooking: () => void;
  onViewAllBookings: () => void;
};

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const dateKey = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
const time = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
// Appointment colors combine the local time slot with the booking status.
// Using both keeps adjacent appointments distinct without assigning arbitrary colors.
const appointmentColors = [
  "border-[#68bce1] bg-[#b8e8f9] text-[#123f60]", // morning / sky
  "border-[#e6a44b] bg-[#ffcf87] text-[#5b370c]", // midday / amber
  "border-[#41b7ae] bg-[#91e0d8] text-[#104e4d]", // afternoon / teal
  "border-[#ef7eaa] bg-[#ffbed7] text-[#652344]", // evening / rose
  "border-[#a28cdb] bg-[#d9ccfa] text-[#3e2d69]", // late / lilac
  "border-[#7294e3] bg-[#c5d5fa] text-[#273d72]", // overnight / periwinkle
] as const;

export function bookingTone(scheduledAt: string, status: string): string {
  if (status === "cancelled" || status === "no_show") {
    return "border-[#c8cddd] bg-[#e9ebf1] text-[#4a5265]";
  }
  const hour = new Date(scheduledAt).getHours();
  const timeSlot = hour < 9 ? 0 : hour < 12 ? 1 : hour < 15 ? 2 : hour < 18 ? 3 : hour < 21 ? 4 : 5;
  const statusShift: Record<string, number> = {
    confirmed: 0, pending: 1, checked_in: 2, in_progress: 3, completed: 4,
  };
  return appointmentColors[(timeSlot + (statusShift[status] ?? 0)) % appointmentColors.length];
}

function BookingTile({ row, onClick, compact = false }: { row: BookingRow; onClick: () => void; compact?: boolean }) {
  return (
    <button
      type="button"
      data-testid={`button-calendar-booking-${row.id}`}
      aria-label={`${time(row.scheduled_at)} ${row.client_name ?? "Walk-in"}, ${row.status.replaceAll("_", " ")}${row.advisor_name ? `, advisor ${row.advisor_name}` : ""}`}
      onClick={onClick}
      className={cn(
        "group block w-full rounded-md border-l-[3px] border px-2 py-1.5 text-left shadow-[0_1px_2px_rgba(32,55,64,.05)] transition-[transform,opacity] hover:-translate-y-0.5 hover:opacity-85 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary",
        bookingTone(row.scheduled_at, row.status),
        row.deleted_at && "opacity-50",
        compact ? "text-[10px] leading-tight" : "min-h-[62px] text-xs leading-snug",
      )}
    >
      <span className="flex items-center justify-between gap-1 font-bold tabular-nums">
        <span>{time(row.scheduled_at)}{!compact && row.duration_min ? ` · ${row.duration_min} min` : ""}</span>
        <span className="shrink-0 text-[9px] font-semibold capitalize opacity-75">{row.status.replaceAll("_", " ")}</span>
      </span>
      <span className="block truncate font-semibold">{row.client_name ?? "Walk-in"}</span>
      {!compact && <span className="block truncate opacity-75">{row.plate_number ?? row.booking_type?.replaceAll("_", " ") ?? row.ref}</span>}
    </button>
  );
}

function CalendarHeader({ label, onNavigate }: { label: string; onNavigate: (dir: -1 | 1) => void }) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-[#e5e7f3] px-4 py-3 sm:px-5">
      <div className="flex min-w-0 items-center gap-2">
        <CalendarDays className="h-4 w-4 shrink-0 text-primary" />
        <h2 className="truncate text-sm font-bold text-[#1d2355]" data-testid="text-calendar-period">{label}</h2>
      </div>
      <div className="flex shrink-0 rounded-lg border border-[#dfe2f1] bg-white p-0.5">
        <button type="button" aria-label="Previous period" data-testid="button-previous-period" onClick={() => onNavigate(-1)} className="rounded-md p-1.5 text-[#4c5375] hover:bg-[#eef0ff] focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"><ChevronLeft className="h-4 w-4" /></button>
        <button type="button" aria-label="Next period" data-testid="button-next-period" onClick={() => onNavigate(1)} className="rounded-md p-1.5 text-[#4c5375] hover:bg-[#eef0ff] focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"><ChevronRight className="h-4 w-4" /></button>
      </div>
    </div>
  );
}

function EmptySchedule({ onNewBooking, onViewAllBookings, label = "No bookings scheduled" }: { onNewBooking: () => void; onViewAllBookings: () => void; label?: string }) {
  return (
    <div className="flex min-h-[340px] flex-col items-center justify-center px-6 py-16 text-center" data-testid="status-empty-schedule">
      <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-[#e8eaff] text-primary"><CalendarDays className="h-7 w-7" /></div>
      <h3 className="text-base font-bold text-[#1d2355]">{label}</h3>
      <p className="mt-1 max-w-xs text-sm text-[#6b7192]">There are no appointments for this period. Your bookings may be on another date.</p>
      <div className="mt-5 flex flex-wrap justify-center gap-2">
        <button type="button" data-testid="button-empty-view-all" onClick={onViewAllBookings} className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-white hover:bg-primary/85 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">View all bookings</button>
        <button type="button" data-testid="button-empty-new-booking" onClick={onNewBooking} className="rounded-lg border border-[#c9cdf7] px-4 py-2 text-sm font-semibold text-primary hover:bg-[#eef0ff] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">New booking</button>
      </div>
    </div>
  );
}

function hoursFor(rows: BookingRow[]) {
  let first = 8, last = 18;
  for (const row of rows) {
    const start = new Date(row.scheduled_at).getHours();
    const end = new Date(new Date(row.scheduled_at).getTime() + (row.duration_min || 60) * 60000).getHours();
    first = Math.min(first, start);
    last = Math.max(last, end);
  }
  return Array.from({ length: last - first + 1 }, (_, i) => first + i);
}

export function MonthCalendar({ anchorDate, rows, onNavigate, onBookingClick, onNewBooking, onViewAllBookings }: CalendarProps) {
  const year = anchorDate.getFullYear(), month = anchorDate.getMonth();
  const firstDay = new Date(year, month, 1).getDay();
  const count = new Date(year, month + 1, 0).getDate();
  const cells = [...Array<null>(firstDay).fill(null), ...Array.from({ length: count }, (_, i) => i + 1)] as (number | null)[];
  while (cells.length % 7) cells.push(null);
  const byDate = new Map<string, BookingRow[]>();
  for (const row of rows) {
    const key = dateKey(new Date(row.scheduled_at));
    byDate.set(key, [...(byDate.get(key) ?? []), row]);
  }
  return (
    <section className="overflow-hidden rounded-2xl border border-[#dfe2f1] bg-white shadow-[0_8px_30px_rgba(29,38,101,.04)]">
      <CalendarHeader label={anchorDate.toLocaleDateString("en-GB", { month: "long", year: "numeric" })} onNavigate={onNavigate} />
      {rows.length === 0 ? <EmptySchedule onNewBooking={onNewBooking} onViewAllBookings={onViewAllBookings} /> : (
        <div className="overflow-x-auto" role="region" aria-label="Month schedule" tabIndex={0}>
          <div className="min-w-[770px]">
            <div className="grid grid-cols-7 border-b border-[#e5e7f3] bg-[#f7f8ff]">{WEEKDAYS.map(day => <span key={day} className="px-3 py-2 text-center text-[11px] font-bold uppercase tracking-[.12em] text-[#717899]">{day}</span>)}</div>
            <div className="grid grid-cols-7">
              {cells.map((day, i) => {
                const key = day ? dateKey(new Date(year, month, day)) : "";
                const items = byDate.get(key) ?? [];
                return <div key={i} className={cn("min-h-[126px] border-b border-r border-[#ebeefa] p-1.5", !day && "bg-[#f8f9fe]", key === dateKey(new Date()) && "bg-[#f0f1ff]")}>
                  {day && <><span className={cn("mb-1 inline-flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold text-[#515a80]", key === dateKey(new Date()) && "bg-primary text-white")}>{day}</span><div className="space-y-1">{items.map(row => <BookingTile key={row.id} row={row} compact onClick={() => onBookingClick(row)} />)}</div></>}
                </div>;
              })}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

export function WeekCalendar({ anchorDate, rows, onNavigate, onBookingClick, onNewBooking, onViewAllBookings }: CalendarProps) {
  const start = new Date(anchorDate.getFullYear(), anchorDate.getMonth(), anchorDate.getDate() - anchorDate.getDay());
  const days = Array.from({ length: 7 }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
  const label = `${days[0].toLocaleDateString("en-GB", { day: "numeric", month: "short" })} – ${days[6].toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}`;
  const grouped = new Map<string, BookingRow[]>();
  for (const row of rows) {
    const d = new Date(row.scheduled_at);
    const key = `${dateKey(d)}-${d.getHours()}`;
    grouped.set(key, [...(grouped.get(key) ?? []), row]);
  }
  return (
    <section className="overflow-hidden rounded-2xl border border-[#dfe2f1] bg-white shadow-[0_8px_30px_rgba(29,38,101,.04)]">
      <CalendarHeader label={label} onNavigate={onNavigate} />
      {rows.length === 0 ? <EmptySchedule onNewBooking={onNewBooking} onViewAllBookings={onViewAllBookings} /> : (
        <div className="max-h-[720px] overflow-auto" role="region" aria-label="Week schedule, scroll to see all days and times" tabIndex={0}>
          <table className="w-full min-w-[950px] table-fixed border-collapse text-xs">
            <thead className="sticky top-0 z-10 bg-[#f7f8ff]"><tr><th scope="col" className="w-[74px] border-b border-r border-[#e6e8f4] px-2 py-3 text-left text-[10px] uppercase tracking-widest text-[#747c9b]">Time</th>{days.map(d => <th scope="col" key={dateKey(d)} className={cn("border-b border-r border-[#e6e8f4] px-2 py-3 text-center", dateKey(d) === dateKey(new Date()) && "bg-[#e9eaff]")}><span className="block text-[10px] font-bold uppercase tracking-widest text-[#717899]">{WEEKDAYS[d.getDay()]}</span><span className={cn("mt-1 inline-flex h-7 w-7 items-center justify-center rounded-full text-sm font-bold text-[#343d65]", dateKey(d) === dateKey(new Date()) && "bg-primary text-white")}>{d.getDate()}</span></th>)}</tr></thead>
            <tbody>{hoursFor(rows).map(hour => <tr key={hour}><th scope="row" className="border-b border-r border-[#ebeefa] px-2 py-3 align-top text-left text-[11px] font-semibold tabular-nums text-[#747c9b]">{String(hour).padStart(2, "0")}:00</th>{days.map(d => { const key = `${dateKey(d)}-${hour}`; return <td key={key} className={cn("h-[78px] border-b border-r border-[#ebeefa] p-1 align-top", dateKey(d) === dateKey(new Date()) && "bg-[#f4f5ff]")}><div className="space-y-1">{(grouped.get(key) ?? []).map(row => <BookingTile key={row.id} row={row} onClick={() => onBookingClick(row)} />)}</div></td>; })}</tr>)}</tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export function DayCalendar({ anchorDate, rows, onNavigate, onBookingClick, onNewBooking, onViewAllBookings }: CalendarProps) {
  const label = anchorDate.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  // Only advisors represented in real bookings become columns; null assignments have their own lane.
  const advisors = new Map<string, string>();
  for (const row of rows) advisors.set(row.advisor_id ?? "unassigned", row.advisor_name ?? "Unassigned");
  const lanes = [...advisors.entries()];
  const grouped = new Map<string, BookingRow[]>();
  for (const row of rows) {
    const hour = new Date(row.scheduled_at).getHours();
    const key = `${row.advisor_id ?? "unassigned"}-${hour}`;
    grouped.set(key, [...(grouped.get(key) ?? []), row]);
  }
  return (
    <section className="overflow-hidden rounded-2xl border border-[#dfe2f1] bg-white shadow-[0_8px_30px_rgba(29,38,101,.04)]">
      <CalendarHeader label={label} onNavigate={onNavigate} />
      {rows.length === 0 ? <EmptySchedule onNewBooking={onNewBooking} onViewAllBookings={onViewAllBookings} label="A clear schedule for this day" /> : (
        <div className="max-h-[760px] overflow-auto" role="region" aria-label="Day schedule by advisor, scroll to see all advisors and times" tabIndex={0}>
          <table className="w-full table-fixed border-collapse text-xs" style={{ minWidth: `${Math.max(540, 80 + lanes.length * 224)}px` }}>
            <thead className="sticky top-0 z-10 bg-[#f7f8ff]"><tr><th scope="col" className="w-20 border-b border-r border-[#e6e8f4] px-3 py-3 text-left text-[10px] font-bold uppercase tracking-widest text-[#747c9b]">Time</th>{lanes.map(([id, name]) => <th key={id} scope="col" className="border-b border-r border-[#e6e8f4] px-3 py-3 text-left"><span className="flex items-center gap-2 text-xs font-bold text-[#343d65]"><span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#e6e8ff] text-primary"><UserRound className="h-3.5 w-3.5" /></span>{name}</span></th>)}</tr></thead>
            <tbody>{hoursFor(rows).map(hour => <tr key={hour}><th scope="row" className="border-b border-r border-[#ebeefa] px-3 py-3 align-top text-left text-[11px] font-semibold tabular-nums text-[#747c9b]"><span className="flex items-center gap-1"><Clock3 className="h-3 w-3" />{String(hour).padStart(2, "0")}:00</span></th>{lanes.map(([id]) => <td key={id} className="h-[90px] border-b border-r border-[#ebeefa] p-1.5 align-top"><div className="space-y-1.5">{(grouped.get(`${id}-${hour}`) ?? []).map(row => <BookingTile key={row.id} row={row} onClick={() => onBookingClick(row)} />)}</div></td>)}</tr>)}</tbody>
          </table>
        </div>
      )}
    </section>
  );
}