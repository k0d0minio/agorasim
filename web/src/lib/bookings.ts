/**
 * Bookings: which drivers and which cars are already committed.
 *
 * The *price* of a booking lives in `lib/pricing.ts`, which is pure and shared
 * with the browser. What lives here is demand: the driver and vehicle counts
 * the calendar's arithmetic runs on, next to the queries they are arithmetic
 * about — the same reason `lib/availability.ts` keeps its grid logic next to
 * its rows.
 *
 * **Occupancy is a pair of pools, counted across every tour.** Since AGORA-012
 * a booking is not a number of seats out of a per-tour capacity; it is one
 * driver and one vehicle of a class (`lib/fleet.ts`) out of the shared pool a
 * departure has. So a Rural Saloia party of two and an Óbidos party of six on
 * the same 10:00 use both drivers between them and nothing else can leave,
 * which is the fact the old model could not express. Both halves live in
 * {@link SlotOccupancy}, and every count here reports both.
 *
 * Server-only: it imports `@/db`. The pure half is unit-tested through the
 * `server-only` stub, as elsewhere in this repo.
 */
import "server-only";

import { and, eq, gt, inArray, isNotNull, isNull, lt, or, sql } from "drizzle-orm";

import {
  bookings,
  db,
  tourRequests,
  type AvailabilitySlot,
  type Booking,
  type BookingStatus,
} from "@/db";
import {
  applyDepartureHolds,
  applyEventHolds,
  eventHoldKeysBetween,
  tourHoldGroups,
  tourQuoteHoldsBetween,
} from "@/lib/event-holds";
import {
  isVehicleClass,
  MAX_PARTY_ONE_DRIVER,
  noVehicles,
  SECOND_CAR,
  type OpenCar,
  type VehicleCounts,
} from "@/lib/fleet";
import type { DateKey } from "@/lib/availability";
import { todayKey } from "@/lib/date-keys";

/**
 * How long a car is held while the guest is on Stripe's payment page.
 *
 * Five minutes (Jamie, 2026-12-07, JAM-693). It was fifteen (JAM-291), never
 * agreed with the client, who asked three times that an unpaid booking hold no
 * seat. Five keeps a guest who is typing a card from losing the car to a
 * second guest, and no more. A held seat is not a booked seat: the admin
 * counts only paid bookings as booked and shows a live hold apart, as
 * "A aguardar pagamento".
 */
export const BOOKING_HOLD_MINUTES = 5;

/**
 * How long the Stripe Checkout Session of a hold stays open.
 *
 * Thirty minutes is the shortest expiry Stripe accepts, so the session outlives
 * the hold by twenty-five minutes. Two things close that gap. A new checkout on the
 * departure expires the lapsed sessions there before it takes their seats
 * (`expireLapsedCheckoutsOn` in `lib/booking-checkout.ts`). And a payment that
 * lands after its hold lapsed is confirmed only when the seats are still free
 * (`confirmPaidBooking`); when they are gone, the payment is flagged, the team
 * and the guest are told, and nothing is confirmed (JAM-697).
 */
export const CHECKOUT_SESSION_MINUTES = 30;

/** The reference a booking wears: short, stable, greppable — like `enquiryRef`. */
export function bookingRef(id: string): string {
  return `BK-${id.slice(0, 6).toUpperCase()}`;
}

/** When a hold started now would lapse. */
export function holdExpiryFrom(now: Date = new Date()): Date {
  return new Date(now.getTime() + BOOKING_HOLD_MINUTES * 60_000);
}

/** When the Stripe session of a hold started now must expire. See {@link CHECKOUT_SESSION_MINUTES}. */
export function checkoutSessionExpiryFrom(now: Date = new Date()): Date {
  return new Date(now.getTime() + CHECKOUT_SESSION_MINUTES * 60_000);
}

// ---------------------------------------------------------------------------
// What a departure has already committed
// ---------------------------------------------------------------------------

/**
 * What one (day, departure) has sold: drivers out, and cars out by class.
 *
 * Both counts are business-wide. The `bookings` rows they come from name a
 * tour, and the count deliberately ignores it: the whole point of AGORA-012 is
 * that a driver taken by Óbidos is a driver Rural Saloia does not have.
 */
export type SlotOccupancy = {
  /**
   * Cars out on this departure — one driver each. A private booking is one
   * car, and an open car is one car however many parties ride in it.
   */
  drivers: number;
  /** Vehicles committed, per class — counted the same way as {@link drivers}. */
  vehicles: VehicleCounts;
  /**
   * The open cars among them, with the seats their `public` parties already
   * take (`bookings.shared_car_id`). Absent or empty when no per-person party
   * rides on this departure.
   */
  openCars?: OpenCar[];
  /**
   * The quotes whose paid deposit holds this departure's whole day
   * (`lib/event-holds.ts`). Absent or empty when no event holds it; any entry
   * makes the departure unsellable, whatever the counts above say.
   */
  eventHolds?: string[];
  /**
   * The paid tour quotes that hold this whole departure, and only this one
   * (`lib/event-holds.ts`, JAM-294). Absent or empty when none does; any entry
   * makes the departure unsellable, as an event hold does.
   */
  tourHolds?: string[];
};

/** Nothing committed yet. A fresh object: callers add to it. */
export function emptyOccupancy(): SlotOccupancy {
  return { drivers: 0, vehicles: noVehicles() };
}

/**
 * The statuses that hold capacity.
 *
 * `confirmed` obviously. `pending` only while its hold is live — which is a
 * predicate on the clock, not on the status, so this list alone is not the
 * whole condition. See {@link holdsCapacity}.
 */
export const CAPACITY_HOLDING_STATUSES: BookingStatus[] = ["pending", "confirmed"];

/**
 * Whether one booking is currently holding a driver and a car.
 *
 * The pure statement of the rule the SQL below implements, so the two can be
 * compared by eye and the interesting case — a pending booking whose hold has
 * lapsed — can be tested without a database.
 */
export function holdsCapacity(
  booking: Pick<Booking, "status" | "holdExpiresAt">,
  now: Date = new Date(),
): boolean {
  if (booking.status === "confirmed") return true;
  if (booking.status !== "pending") return false;
  // An abandoned checkout releases its car by the clock. Nothing has to run
  // for this to be true — which is the point: a sweeper that fails silently
  // would leave August looking sold out.
  return booking.holdExpiresAt.getTime() > now.getTime();
}

/**
 * Whether one booking waits for its customer to pay through a payment link
 * (`lib/payment-link.ts`).
 *
 * Not a capacity rule: such a booking holds no car while it waits — only the
 * hold of an open payment does, through {@link holdsCapacity} like any
 * checkout. It is the Sales board's "Pagamento pendente", and what keeps the
 * expiry paths from closing a booking whose link still works.
 */
export function awaitsLinkPayment(
  booking: Pick<Booking, "status" | "paymentLinkTokenHash">,
): boolean {
  return booking.status === "pending" && booking.paymentLinkTokenHash !== null;
}

/** The capacity rule, in SQL. Keep in step with {@link holdsCapacity}. */
function holdsCapacitySql(now: Date) {
  return or(
    eq(bookings.status, "confirmed"),
    and(eq(bookings.status, "pending"), gt(bookings.holdExpiresAt, now)),
  );
}

/**
 * Occupancy per (day, departure) between two dates, across every tour — and
 * every deposit-paid event, which takes its whole day, and every paid tour
 * quote, which takes its whole departure or the one car the team picked
 * (`lib/event-holds.ts`).
 *
 * The map is what the calendars pass to `describeMonth` as `occupancy`, keyed
 * with `occupancySlotKey` from `lib/availability.ts`; a departure missing from
 * it has nothing committed against it. Because the checkout re-check, the
 * enquiry form, the manual booking and a booking move all read through here
 * (`slotOccupancyOn`), an event hold is refused by all of them at once.
 */
export async function countSlotOccupancy(options: {
  from: DateKey;
  to: DateKey;
  now?: Date;
}): Promise<Map<string, SlotOccupancy>> {
  const { from, to, now = new Date() } = options;

  const [rows, holds, tourHolds] = await Promise.all([
    db
      .select({
        date: bookings.date,
        slot: bookings.slot,
        vehicleClass: bookings.vehicleClass,
        sharedCarId: bookings.sharedCarId,
        experienceSlug: bookings.experienceSlug,
        bookings: sql<number>`count(*)::int`,
        seats: sql<number>`coalesce(sum(${bookings.partySize}), 0)::int`,
        convoys: sql<number>`(count(*) filter (where ${bookings.partySize} > ${MAX_PARTY_ONE_DRIVER}))::int`,
      })
      .from(bookings)
      .where(
        and(sql`${bookings.date} between ${from} and ${to}`, holdsCapacitySql(now)),
      )
      .groupBy(
        bookings.date,
        bookings.slot,
        bookings.vehicleClass,
        bookings.sharedCarId,
        bookings.experienceSlug,
      ),
    eventHoldKeysBetween({ from, to }),
    tourQuoteHoldsBetween({ from, to }),
  ]);

  // A paid tour quote with a car is one more private car on its departure,
  // counted in the same tally as the bookings. One without a car holds its
  // whole departure (`lib/tour-quote.ts`).
  return applyDepartureHolds(
    applyEventHolds(tallyOccupancy([...rows, ...tourHoldGroups(tourHolds)]), holds),
    tourHolds,
  );
}

/**
 * One group of live bookings, as {@link countSlotOccupancy} reads them: the
 * bookings of one departure that share a class, a tour and a car label.
 */
export type OccupancyGroup = {
  date: DateKey;
  slot: AvailabilitySlot;
  vehicleClass: string;
  /** Null for a private booking, and for a per-person one sold before sharing. */
  sharedCarId: string | null;
  experienceSlug: string;
  /** How many bookings are in the group. */
  bookings: number;
  /** Their guests, infants included. */
  seats: number;
  /**
   * Of those bookings, the parties of 9 to 14: each also takes the modern van
   * and the second driver (JAM-692, {@link SECOND_CAR}). Absent means none.
   */
  convoys?: number;
};

/**
 * Turn grouped bookings into occupancy per departure — the arithmetic half of
 * {@link countSlotOccupancy}, pure so it can be tested without a database.
 *
 * A group with no car label is that many cars: each of those bookings took a
 * car whole. A group with a label is one open car, whatever the number of
 * parties in it — the whole point of the per-person tour. A party of 9 to 14
 * is one more driver and the modern van on top of its VW (JAM-692).
 */
export function tallyOccupancy(groups: readonly OccupancyGroup[]): Map<string, SlotOccupancy> {
  const byKey = new Map<string, SlotOccupancy>();
  for (const group of groups) {
    const key = `${group.date}#${group.slot}`;
    const entry = byKey.get(key) ?? emptyOccupancy();
    const cars = group.sharedCarId ? 1 : group.bookings;
    // A party of 9 to 14 never rides in an open car, so a labelled group
    // carries at most one: the guard is for a row written before that rule.
    const convoys = group.sharedCarId
      ? Math.min(1, group.convoys ?? 0)
      : (group.convoys ?? 0);
    entry.drivers += cars + convoys;
    entry.vehicles[SECOND_CAR] += convoys;
    // A row whose class the fleet no longer knows still took a driver: it is
    // counted against the roster and simply not against any car, which errs
    // towards showing a departure as fuller than the fleet can prove. Nobody
    // joins such a car either: its seats are not known.
    if (isVehicleClass(group.vehicleClass)) {
      entry.vehicles[group.vehicleClass] += cars;
      if (group.sharedCarId) {
        entry.openCars = [
          ...(entry.openCars ?? []),
          {
            id: group.sharedCarId,
            experienceSlug: group.experienceSlug,
            vehicleClass: group.vehicleClass,
            seatsTaken: group.seats,
          },
        ];
      }
    }
    byKey.set(key, entry);
  }
  return byKey;
}

/**
 * One live booking, as the calendar's day sheet lists it.
 *
 * The guest's *name* lives on the lead, never on the booking — the `bookings`
 * row holds only commercial facts (§AGORA), which is why this join goes to
 * `tourRequests` for it and why the name is nullable: a lead erased on request
 * leaves the booking, and the booking must still render, name-less.
 *
 * `ref` is the display reference the guest was quoted (`bookingRef`). It is
 * computed here, server-side, rather than shipped as a client copy of the
 * same string logic.
 */
export type BookingForCalendar = {
  id: string;
  ref: string;
  tourRequestId: string | null;
  name: string | null;
  date: DateKey;
  experienceSlug: string;
  /** Never `full_day` here: the query filters it to the two operational
   *  departures, the same way the 0012 migration moved its rows to `morning`. */
  slot: "morning" | "afternoon";
  partySize: number;
  status: BookingStatus;
  /** Per person (`public`) or the group's own car (`private`). */
  mode: Booking["mode"];
  vehicleClass: Booking["vehicleClass"];
  /** The open car it rides in — the day sheet groups by it. Null for a car of its own. */
  sharedCarId: string | null;
};

/**
 * The live bookings between two dates, newest consideration aside in day and
 * departure order.
 *
 * "Live" is the same predicate the occupancy and the availability calendar run
 * on — {@link holdsCapacitySql}: paid, or pending with a hold that has not
 * lapsed. Anything else is history nobody is due to host, which is why a
 * cancelled seat does not appear on the day sheet beside the guests who are
 * actually coming.
 */
export async function bookingsBetween(options: {
  from: DateKey;
  to: DateKey;
  now?: Date;
}): Promise<BookingForCalendar[]> {
  const { from, to, now = new Date() } = options;

  const rows = await db
    .select({
      id: bookings.id,
      tourRequestId: bookings.tourRequestId,
      name: tourRequests.name,
      date: bookings.date,
      experienceSlug: bookings.experienceSlug,
      slot: bookings.slot,
      partySize: bookings.partySize,
      status: bookings.status,
      mode: bookings.mode,
      vehicleClass: bookings.vehicleClass,
      sharedCarId: bookings.sharedCarId,
    })
    .from(bookings)
    .leftJoin(tourRequests, eq(bookings.tourRequestId, tourRequests.id))
    .where(
      and(
        sql`${bookings.date} between ${from} and ${to}`,
        // `full_day` is enum history (see db/schema.ts §0012) — the calendar
        // only ever hosts the 10:00 and 14:00 departures, so dead rows do not
        // even cross the wire. The `slot` ternary below narrows the type.
        inArray(bookings.slot, ["morning", "afternoon"]),
        holdsCapacitySql(now),
      ),
    )
    // Oldest first inside a departure, so a shared car lists its parties in
    // the order they joined it.
    .orderBy(bookings.date, bookings.slot, bookings.createdAt);

  return rows.map((row) => ({
    ...row,
    ref: bookingRef(row.id),
    slot: row.slot === "full_day" ? "morning" : row.slot,
  }));
}

/**
 * The payment-link bookings between two dates: `pending`, a link emailed
 * (`payment_link_sent_at`), not paid. A separate read from
 * {@link bookingsBetween}, which leaves them out through
 * {@link holdsCapacitySql}: such a booking holds no seat (`hold_expires_at =
 * now` in `createManualBooking`), so the Calendar's day sheet lists it apart,
 * and nothing counts it.
 */
export async function paymentLinkBookingsBetween(options: {
  from: DateKey;
  to: DateKey;
}): Promise<BookingForCalendar[]> {
  const { from, to } = options;

  const rows = await db
    .select({
      id: bookings.id,
      tourRequestId: bookings.tourRequestId,
      name: tourRequests.name,
      date: bookings.date,
      experienceSlug: bookings.experienceSlug,
      slot: bookings.slot,
      partySize: bookings.partySize,
      status: bookings.status,
      mode: bookings.mode,
      vehicleClass: bookings.vehicleClass,
      sharedCarId: bookings.sharedCarId,
    })
    .from(bookings)
    .leftJoin(tourRequests, eq(bookings.tourRequestId, tourRequests.id))
    .where(
      and(
        sql`${bookings.date} between ${from} and ${to}`,
        inArray(bookings.slot, ["morning", "afternoon"]),
        eq(bookings.status, "pending"),
        isNotNull(bookings.paymentLinkSentAt),
      ),
    )
    .orderBy(bookings.date, bookings.slot, bookings.createdAt);

  return rows.map((row) => ({
    ...row,
    ref: bookingRef(row.id),
    slot: row.slot === "full_day" ? "morning" : row.slot,
  }));
}

/**
 * One booking the day-before reminder is about — the row, the guest behind it,
 * and nothing about the money.
 *
 * Name and email come from the enquiry and are null when there is none, or
 * when retention has anonymised it (a row whose lead was erased keeps the
 * booking and loses the person): the caller counts that as a reminder it could
 * not send, never as a failure.
 */
export type BookingToRemind = {
  id: string;
  tourRequestId: string | null;
  name: string | null;
  email: string | null;
  locale: Booking["locale"];
  date: DateKey;
  /** `bookings.moveSeq` — the reminder's own half of the date-bound key. */
  moveSeq: number;
  experienceSlug: string;
  slot: "morning" | "afternoon";
  mode: Booking["mode"];
  adults: number;
  children: number;
  infants: number;
  partySize: number;
  addOns: string[];
};

/**
 * Which bookings on `date` are owed a reminder: the paid ones, and only those.
 *
 * Deliberately *not* {@link holdsCapacitySql}. A pending hold occupies a car
 * for {@link BOOKING_HOLD_MINUTES} minutes while somebody is on Stripe's page; it is nobody's tour
 * yet, and "tomorrow is the big day" to a guest who never paid is a mail that
 * reads as a booking they did not make. Cancelled, expired and refunded rows
 * are history. Cash bookings are `confirmed` from birth, so they are in.
 *
 * Split out of the query so the filter can be read as SQL in a test — the
 * status list is the whole decision, and it is one word.
 */
export function remindableOnSql(date: DateKey) {
  return and(
    eq(bookings.date, date),
    eq(bookings.status, "confirmed"),
    // `full_day` is enum history — see {@link bookingsBetween}.
    inArray(bookings.slot, ["morning", "afternoon"]),
  );
}

/**
 * The confirmed bookings on one day, with what the reminder needs to be
 * written — see {@link remindableOnSql} for which ones.
 */
export async function confirmedBookingsOn(date: DateKey): Promise<BookingToRemind[]> {
  const rows = await db
    .select({
      id: bookings.id,
      tourRequestId: bookings.tourRequestId,
      name: tourRequests.name,
      email: tourRequests.email,
      anonymisedAt: tourRequests.anonymisedAt,
      locale: bookings.locale,
      date: bookings.date,
      moveSeq: bookings.moveSeq,
      experienceSlug: bookings.experienceSlug,
      slot: bookings.slot,
      mode: bookings.mode,
      adults: bookings.adults,
      children: bookings.children,
      infants: bookings.infants,
      partySize: bookings.partySize,
      addOns: bookings.addOns,
    })
    .from(bookings)
    .leftJoin(tourRequests, eq(bookings.tourRequestId, tourRequests.id))
    .where(remindableOnSql(date))
    .orderBy(bookings.slot, bookings.createdAt);

  return rows.map(({ anonymisedAt, ...row }) => ({
    ...row,
    // Retention overwrites an anonymised enquiry's address with a placeholder;
    // that is nobody to write to, the same as no enquiry at all.
    name: anonymisedAt ? null : row.name,
    email: anonymisedAt ? null : row.email,
    slot: row.slot === "full_day" ? "morning" : row.slot,
  }));
}

/**
 * A booking owed the post-tour thank-you — the reminder's row shape, minus
 * the party and the departure the thank-you never mentions.
 */
export type BookingToThank = Pick<
  BookingToRemind,
  "id" | "tourRequestId" | "name" | "email" | "locale" | "date" | "experienceSlug"
>;

/**
 * Which bookings on `date` are owed a thank-you: the reminder's rule (paid,
 * on one of the two departures — {@link remindableOnSql}) and one more — the
 * team did not mark the guest as a no-show. A guest who never turned up is not
 * thanked for a tour they did not take.
 *
 * The date is the booking's *current* one, so a booking moved to a new day is
 * thanked after that day and never after the day it left.
 */
export function thankableOnSql(date: DateKey) {
  return and(remindableOnSql(date), isNull(bookings.noShowAt));
}

/** The bookings on one day owed a thank-you — see {@link thankableOnSql}. */
export async function bookingsToThankOn(date: DateKey): Promise<BookingToThank[]> {
  const rows = await db
    .select({
      id: bookings.id,
      tourRequestId: bookings.tourRequestId,
      name: tourRequests.name,
      email: tourRequests.email,
      anonymisedAt: tourRequests.anonymisedAt,
      locale: bookings.locale,
      date: bookings.date,
      experienceSlug: bookings.experienceSlug,
    })
    .from(bookings)
    .leftJoin(tourRequests, eq(bookings.tourRequestId, tourRequests.id))
    .where(thankableOnSql(date))
    .orderBy(bookings.slot, bookings.createdAt);

  return rows.map(({ anonymisedAt, ...row }) => ({
    ...row,
    // As for the reminder: an anonymised enquiry is nobody to write to.
    name: anonymisedAt ? null : row.name,
    email: anonymisedAt ? null : row.email,
  }));
}

/**
 * Occupancy of one departure — what the checkout re-checks against, in the
 * same statement shape as the bulk count above.
 */
export async function slotOccupancyOn(
  date: DateKey,
  slot: AvailabilitySlot,
  now: Date = new Date(),
): Promise<SlotOccupancy> {
  const map = await countSlotOccupancy({ from: date, to: date, now });
  return map.get(`${date}#${slot}`) ?? emptyOccupancy();
}

/**
 * Mark lapsed holds as `expired`.
 *
 * **Cosmetics, not correctness.** The car is already free — `holdsCapacity` and
 * the SQL above both stop counting a pending row the moment its hold passes, so
 * nothing about availability depends on this having run. What it buys is an
 * admin screen that says "expired" instead of "pending" next to a checkout
 * somebody abandoned in March, and a `pending` list that means what it says.
 *
 * Runs from the scheduled retention job, which is weekly — which is fine,
 * precisely because it is cosmetics.
 */
export async function expireLapsedHolds(
  now: Date = new Date(),
): Promise<{ expired: number; leadIds: string[] }> {
  const rows = await db
    .update(bookings)
    .set({ status: "expired", updatedAt: now })
    .where(
      and(
        eq(bookings.status, "pending"),
        lt(bookings.holdExpiresAt, now),
        // A payment link holds nothing and still works until its departure is
        // past: only then is the booking over (`lib/payment-link.ts`).
        or(isNull(bookings.paymentLinkTokenHash), lt(bookings.date, todayKey(now))),
      ),
    )
    .returning({ id: bookings.id, tourRequestId: bookings.tourRequestId });

  // The leads behind them, for the caller to move out of `Pendente`
  // (`closeUnpaidLeads`, JAM-693). Not done here: this module is read by every
  // page that counts seats, and the audit trail does not belong in that path.
  return {
    expired: rows.length,
    leadIds: rows.flatMap((row) => (row.tourRequestId ? [row.tourRequestId] : [])),
  };
}
