import "server-only";

import { count } from "drizzle-orm";
import {
  db,
  tourRequests,
  featureRequests,
  geoContentDrafts,
  blogPostDrafts,
  socialPostDrafts,
  emailCampaignDrafts,
} from "@/db";
import type { TourRequest } from "@/db/schema";
import { t } from "@/i18n/config";
import { bookingDisplayMeta, requestStatusParam } from "@/lib/admin-format";
import { attentionRows, messageWindowStart } from "@/lib/admin-messages";
import { bookingsBetween, type BookingForCalendar } from "@/lib/bookings";
import { tourQuoteHoldsBetween, type TourQuoteHold } from "@/lib/event-holds";
import { catalogueIndex, listCatalogue, type CatalogueEntry } from "@/lib/experience-catalogue";
import { splitInvoiceList } from "@/lib/invoicing";
import { readInvoicing } from "@/lib/invoicing-read";
import { recentMessages } from "@/lib/message-log";
import { readQuoteLead } from "@/lib/quote-checkout";
import { listUnpaidBalancesDue } from "@/lib/quotes";
import {
  TOUR_HOLD_SLOT_LABELS,
  VEHICLE_CLASS_LABELS,
  WHOLE_DEPARTURE_LABEL,
} from "@/lib/tour-quote";

/*
 * The admin home's reads: "Hoje" (today's and tomorrow's departures) and
 * "Precisa de atenção" (what needs doing), each counting what the page it
 * links to lists. The row shaping is pure, so it is tested on its own.
 */

/** One departure as "Hoje" lists it — a live booking or a paid tour quote. */
export type HomeRow = {
  key: string;
  date: string;
  time: string;
  /** For the order inside a day: the 10:00 departure first. */
  order: number;
  tour: string | null;
  people: string | null;
  car: string;
  badge: (typeof bookingDisplayMeta)[keyof typeof bookingDisplayMeta];
  href: string | null;
};

/** The day sheet's times for the two departures (`DayBookings`). */
const BOOKING_TIMES = { morning: "10:00", afternoon: "14:00" } as const;
const SLOT_ORDER = { morning: 0, full_day: 0, afternoon: 1 } as const;

/** "1 pessoa" / "N pessoas", as `BookingRow` says it. */
export function peopleLabel(partySize: number): string {
  return partySize === 1 ? "1 pessoa" : `${partySize} pessoas`;
}

/** A tour's Portuguese title from the catalogue, or its slug when the catalogue lacks it. */
export function tourNamer(catalogue: CatalogueEntry[]): (slug: string) => string {
  const index = catalogueIndex(catalogue);
  return (slug) => {
    const entry = index.get(slug);
    return entry ? t(entry.title, "pt") : slug;
  };
}

/** A live booking's row. */
export function bookingRow(
  booking: Pick<
    BookingForCalendar,
    "id" | "date" | "slot" | "experienceSlug" | "partySize" | "vehicleClass" | "status" | "tourRequestId"
  >,
  tourName: (slug: string) => string,
): HomeRow {
  return {
    key: booking.id,
    date: booking.date,
    time: BOOKING_TIMES[booking.slot],
    order: SLOT_ORDER[booking.slot],
    tour: tourName(booking.experienceSlug),
    people: peopleLabel(booking.partySize),
    car: VEHICLE_CLASS_LABELS[booking.vehicleClass],
    // Every row here is live, so a `pending` one is a checkout open now.
    badge: bookingDisplayMeta[booking.status === "pending" ? "checkout" : booking.status],
    href: booking.tourRequestId ? `/admin/sales/${booking.tourRequestId}` : null,
  };
}

/**
 * A paid tour quote's row. Its tour and party are its lead's; with the lead
 * erased or missing, the row is the time, the car and "Paga", with no link.
 */
export function holdRow(
  hold: Pick<TourQuoteHold, "quoteId" | "date" | "slot" | "vehicleClass" | "tourRequestId">,
  lead: Pick<TourRequest, "experienceSlug" | "partySize" | "anonymisedAt"> | null,
  tourName: (slug: string) => string,
): HomeRow {
  const known = lead !== null && lead.anonymisedAt === null;
  return {
    key: hold.quoteId,
    date: hold.date,
    time: TOUR_HOLD_SLOT_LABELS[hold.slot],
    order: SLOT_ORDER[hold.slot],
    tour: known && lead.experienceSlug ? tourName(lead.experienceSlug) : null,
    people: known && lead.partySize !== null ? peopleLabel(lead.partySize) : null,
    car: hold.vehicleClass ? VEHICLE_CLASS_LABELS[hold.vehicleClass] : WHOLE_DEPARTURE_LABEL,
    badge: bookingDisplayMeta.confirmed,
    href: known && hold.tourRequestId ? `/admin/sales/${hold.tourRequestId}` : null,
  };
}

/** One day's rows, by time; a booking before a hold at the same time. */
export function rowsOn(rows: HomeRow[], date: string): HomeRow[] {
  return rows.filter((row) => row.date === date).sort((a, b) => a.order - b.order);
}

/** Today's and tomorrow's departures, from the calendar day sheet's own reads. */
export async function readDepartures(today: string, tomorrow: string, now: Date) {
  const [bookings, holds, catalogue] = await Promise.all([
    bookingsBetween({ from: today, to: tomorrow, now }),
    tourQuoteHoldsBetween({ from: today, to: tomorrow }),
    listCatalogue(),
  ]);
  const leads = await Promise.all(
    holds.map((hold) => (hold.tourRequestId ? readQuoteLead(hold.tourRequestId) : null)),
  );
  const tourName = tourNamer(catalogue);
  const rows = [
    ...bookings.map((booking) => bookingRow(booking, tourName)),
    ...holds.map((hold, i) => holdRow(hold, leads[i], tourName)),
  ];
  return { today: rowsOn(rows, today), tomorrow: rowsOn(rows, tomorrow) };
}

/** A read the home can do without: `null` when it failed, and the error logged. */
export function orNull<T>(read: Promise<T>): Promise<T | null> {
  return read.catch((err): null => {
    console.error(err);
    return null;
  });
}

/**
 * The six `GROUP BY status` reads behind the counts line and "Pedidos novos",
 * in one `db.batch`: Neon's HTTP driver opens a connection per query.
 */
export function readCounts() {
  return db.batch([
    db
      .select({ status: tourRequests.status, n: count() })
      .from(tourRequests)
      .groupBy(tourRequests.status),
    db
      .select({ status: featureRequests.status, n: count() })
      .from(featureRequests)
      .groupBy(featureRequests.status),
    db
      .select({ status: geoContentDrafts.status, n: count() })
      .from(geoContentDrafts)
      .groupBy(geoContentDrafts.status),
    db
      .select({ status: blogPostDrafts.status, n: count() })
      .from(blogPostDrafts)
      .groupBy(blogPostDrafts.status),
    db
      .select({ status: socialPostDrafts.status, n: count() })
      .from(socialPostDrafts)
      .groupBy(socialPostDrafts.status),
    db
      .select({ status: emailCampaignDrafts.status, n: count() })
      .from(emailCampaignDrafts)
      .groupBy(emailCampaignDrafts.status),
  ]);
}

/** One row of "Precisa de atenção". */
export type AttentionItem = { label: string; href: string };

/**
 * "Precisa de atenção": each kind with its count, linking to the page that
 * lists it. A kind at 0 is left out, and so is one whose read failed
 * (`newRequests` is null when the counts read failed; it logged).
 */
export async function readAttention(
  now: Date,
  today: string,
  newRequestsRead: Promise<number | null>,
): Promise<AttentionItem[]> {
  const [newRequests, unpaid, overdue, messages] = await Promise.all([
    newRequestsRead,
    // "Saldo por pagar" on the Sales board.
    orNull(listUnpaidBalancesDue({ now }).then((due) => due.upcoming.length + due.pastTotal)),
    // "Em atraso" on "Para faturar", read for today as that page reads it.
    orNull(
      readInvoicing().then(
        ({ entries, marks }) =>
          splitInvoiceList(entries, marks, { day: today, today }).overdue.length,
      ),
    ),
    // The notifications page's own "Precisa de atenção".
    orNull(recentMessages(messageWindowStart(now)).then((rows) => attentionRows(rows, now).length)),
  ]);
  const items: { n: number | null; one: string; many: string; href: string }[] = [
    {
      n: newRequests,
      one: "pedido novo",
      many: "pedidos novos",
      href: `/admin/sales?fase=${requestStatusParam.new}`,
    },
    { n: unpaid, one: "saldo por pagar", many: "saldos por pagar", href: "/admin/sales" },
    {
      n: overdue,
      one: "fatura em atraso",
      many: "faturas em atraso",
      href: "/admin/sales/faturar",
    },
    {
      n: messages,
      one: "mensagem a verificar",
      many: "mensagens a verificar",
      href: "/admin/notifications",
    },
  ];
  return items.flatMap((item) =>
    item.n === null || item.n === 0
      ? []
      : [{ label: `${item.n} ${item.n === 1 ? item.one : item.many}`, href: item.href }],
  );
}
