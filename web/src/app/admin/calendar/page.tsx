import { requireAdmin } from "@/lib/admin-auth";
import {
  addMonths,
  describeMonth,
  formatDay,
  formatMonth,
  isDateKey,
  listAvailabilityRows,
  monthBounds,
  monthGrid,
  monthOf,
  todayKey,
  WEEKDAY_INITIALS,
} from "@/lib/availability";
import {
  bookingsBetween,
  countSlotOccupancy,
  paymentLinkBookingsBetween,
} from "@/lib/bookings";
import { eventHoldsBetween, tourQuoteHoldsBetween } from "@/lib/event-holds";
import {
  TOUR_HOLD_SLOT_LABELS,
  VEHICLE_CLASS_LABELS,
  WHOLE_DEPARTURE_LABEL,
} from "@/lib/tour-quote";
import { quoteRef } from "@/lib/quotes";
import type { Occupant } from "@/lib/availability-panel";
import type { Selection } from "@/lib/calendar-selection";
import { catalogueIndex, listCatalogue } from "@/lib/experience-catalogue";
import { manualBookingTours } from "@/lib/manual-booking";
import { t } from "@/i18n/config";
import { AdminShell } from "@/components/admin/admin-shell";
import {
  AvailabilityCalendar,
  type CalendarDay,
  type CalendarEvent,
  type CalendarMonth,
} from "@/components/admin/availability-calendar";

// Reads live data — never prerender at build time.
export const dynamic = "force-dynamic";

/**
 * How many months follow the current one in the Agenda's scroll (JAM-715).
 * Not `CALENDAR_HORIZON_MONTHS`, which still bounds what the team may sell.
 */
const SCROLL_MONTHS = 12;

/** A list grouped by its `date`, in the order it came. */
function byDate<T extends { date: string }>(list: T[]): Record<string, T[]> {
  return list.reduce<Record<string, T[]>>((groups, entry) => {
    (groups[entry.date] ??= []).push(entry);
    return groups;
  }, {});
}

/**
 * The availability calendar: which days the team is off.
 *
 * This is the supply side of the booking engine and the screen the team opens
 * most often. Every departure is on sale unless the team closes it
 * (`open-by-default`).
 *
 * **One calendar, not one per tour.** The constraint is two drivers across
 * four cars for the whole business (AGORA-012), so there is one calendar and
 * every tour draws on it.
 *
 * **One scroll, not a pager** (JAM-715): the current month and the next
 * twelve, one under another, all read here. The URL carries the selection
 * (`?from=&to=`), so a reload comes back to the days the operator was
 * planning.
 */
export default async function AdminCalendarPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string }>;
}) {
  await requireAdmin();

  const today = todayKey();
  const params = await searchParams;

  const first = monthOf(today);
  const monthKeys = Array.from({ length: SCROLL_MONTHS + 1 }, (_, i) => addMonths(first, i));
  const start = monthBounds(first).first;
  const end = monthBounds(monthKeys[monthKeys.length - 1]).last;

  // The selection the calendar left in the address. Past days, and days past
  // the scroll, cannot be selected, so a stale link to one is no selection.
  const selectedFrom =
    isDateKey(params.from) && params.from >= today && params.from <= end ? params.from : null;
  const selectedTo =
    selectedFrom && isDateKey(params.to) && params.to >= selectedFrom && params.to <= end
      ? params.to
      : null;
  const initialSelection: Selection | null = selectedFrom
    ? { anchor: selectedFrom, end: selectedTo }
    : null;

  // Supply and demand, read together: the drivers and cars each departure has,
  // minus the ones already out (confirmed bookings, plus holds that have not
  // lapsed) — on any tour, which is the whole point. The catalogue names the
  // tours behind those bookings for the day sheet.
  const [rows, occupancy, catalogue, bookings, linkBookings, events, tourHolds] =
    await Promise.all([
      listAvailabilityRows(start, end),
      countSlotOccupancy({ from: start, to: end }),
      listCatalogue(),
      bookingsBetween({ from: start, to: end }),
      // The payment-link bookings: listed apart in the day sheet, never counted.
      paymentLinkBookingsBetween({ from: start, to: end }),
      // The deposit-paid weddings and events that hold their whole day — the
      // occupancy above already refuses those days; this is who and where, for
      // the day sheet (`lib/event-holds.ts`).
      eventHoldsBetween({ from: start, to: end }),
      // The paid tour quotes, each holding its departure or one car — counted in
      // the occupancy above; listed beside the events so the hold has a name.
      tourQuoteHoldsBetween({ from: start, to: end }),
    ]);

  // The team's view: today, tomorrow and blocked departures are theirs to sell
  // on the phone (D-4), so the grid and the day sheet are described as they
  // sell — `readMonth`'s reading, over the rows of the whole scroll at once.
  const days: CalendarDay[] = monthKeys.flatMap((month) =>
    describeMonth({ month, rows, occupancy, today, audience: "team" }).map((day) => ({
      ...day,
      // Formatted here because the date helpers are server-only; the client
      // component renders the string it is given.
      longLabel: formatDay(day.date, "pt"),
    })),
  );
  const months: CalendarMonth[] = monthKeys.map((month) => ({
    month,
    label: formatMonth(month, "pt"),
    grid: monthGrid(month),
  }));

  // The day sheet lists who is actually coming, so the client needs the tour
  // names and the bookings grouped by date — both shaped here, server-side.
  const index = catalogueIndex(catalogue);
  const experienceNames = Object.fromEntries(
    [...index.entries()].map(([slug, entry]) => [slug, t(entry.title, "pt")]),
  );
  // The tours the "Nova reserva" sheet can sell: active signature tours only.
  // The manual path records cash sales against the two flagships; a retired
  // tour takes no new money, and anything else is an add-on, not a tour.
  const tours = manualBookingTours(catalogue);

  const eventsByDate = events.reduce<Record<string, CalendarEvent[]>>((groups, event) => {
    (groups[event.date] ??= []).push({
      ref: quoteRef(event.quoteId),
      tourRequestId: event.tourRequestId,
      kind: event.kind,
      name: event.name,
      venue: event.venue,
    });
    return groups;
  }, {});
  for (const hold of tourHolds) {
    (eventsByDate[hold.date] ??= []).push({
      ref: quoteRef(hold.quoteId),
      tourRequestId: hold.tourRequestId,
      kind: "tour",
      name: hold.name,
      venue: null,
      hold: `${TOUR_HOLD_SLOT_LABELS[hold.slot]} · ${
        hold.vehicleClass ? VEHICLE_CLASS_LABELS[hold.vehicleClass] : WHOLE_DEPARTURE_LABEL
      }`,
    });
  }

  // Who the day cell's "N pax" and the warning's "N reservas" count: paid
  // bookings, and paid tour quotes with their lead's party size.
  const occupants: Occupant[] = [
    ...bookings
      .filter((booking) => booking.status === "confirmed")
      .map((booking) => ({ date: booking.date, slot: booking.slot, people: booking.partySize })),
    ...tourHolds.map((hold) => ({
      date: hold.date,
      slot: hold.slot,
      people: hold.partySize ?? 0,
    })),
  ];

  return (
    <AdminShell width="wide">
      <AvailabilityCalendar
        today={today}
        months={months}
        weekdays={WEEKDAY_INITIALS.pt}
        days={days}
        bookingsByDate={byDate(bookings)}
        linkBookingsByDate={byDate(linkBookings)}
        eventsByDate={eventsByDate}
        occupants={occupants}
        experienceNames={experienceNames}
        tours={tours}
        initialSelection={initialSelection}
      />
    </AdminShell>
  );
}
