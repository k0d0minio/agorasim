"use client";

import { bookingModePt } from "@/content/emails";
import {
  useActionState,
  useCallback,
  useEffect,
  useState,
  useSyncExternalStore,
} from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useFormStatus } from "react-dom";
import { UserRoundPlus, X } from "lucide-react";

import {
  changeBookingCar,
  saveAvailability,
  saveDayNote,
  type AvailabilityActionState,
} from "@/app/admin/calendar/actions";
import type { DaySlots, SlotAvailability } from "@/lib/availability";
import type { BookingStatus, EnquiryKind } from "@/db/schema";
import {
  bookingDisplayMeta,
  enquiryKindMeta,
  type BookingDisplayStatus,
} from "@/lib/admin-format";
import { StatusTone } from "@/lib/admin-status";
import {
  DEPARTURES,
  DRIVERS_FIELD,
  MIXED,
  MIXED_LABEL,
  panelValues,
  tallyOccupants,
  warnedDepartures,
  type DayState,
  type Departure,
  type Occupant,
  type PanelChanges,
} from "@/lib/availability-panel";
import {
  afterTap,
  selectedDays,
  stretchOf,
  type Selection,
  type Stretch,
} from "@/lib/calendar-selection";
import { departureShortTime } from "@/content/logistics";
import {
  CLASS_SEATS,
  carChoices,
  DRIVERS_PER_SLOT,
  freeSeats,
  VEHICLE_CLASSES,
  type VehicleClass,
} from "@/lib/fleet";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { SectionHeading } from "@/components/admin/section-heading";
import {
  ManualBookingDialog,
  type ManualBookingTour,
} from "@/components/admin/manual-booking-dialog";

/**
 * The availability calendar — Diogo & Rita's morning screen (JAM-715).
 *
 * Every departure is on sale unless the team closes it (`open-by-default`).
 *
 * - **One scroll.** The current month and the next twelve, one under another.
 *   The weekday row and "Hoje", which scrolls back to this month, stay at the
 *   top while the months scroll under them.
 * - **A day reads in a word:** "Fechado", "Evento", "Cheio" or "N pax" — the
 *   guests on paid bookings and paid tour quotes — with "½ fechado" when one
 *   departure is closed and "1 condutor" when a departure on sale has one
 *   driver. Today is marked; past days are muted and cannot be tapped.
 * - **Tap a day** and its sheet opens; **tap another** and every day between
 *   the two is selected, across months too; tap the selection to clear it
 *   (`lib/calendar-selection.ts`). The selection rides in the URL
 *   (`?from=&to=`).
 * - **The sheet** lists the day — its departures and bookings, the shared
 *   cars, the open checkouts, the payment links, the events, "Nova reserva"
 *   and the note — and ends with the "Disponibilidade" panel, which serves one
 *   day or a stretch (`lib/availability-panel.ts`).
 * - From `sm` up the sheet is a panel beside the calendar; on a phone it is a
 *   bottom sheet that leaves the calendar tappable for the second tap.
 */

/**
 * A day, plus the one thing the client cannot work out for itself: its name.
 *
 * `formatDay` lives in `lib/availability.ts`, which is `server-only` because it
 * also holds the queries — so the page formats the label and sends it down,
 * rather than this component shipping a second copy of the date maths.
 */
export type CalendarDay = DaySlots & { longLabel: string };

/** One month of the scroll: its key, its name, and its Monday-first grid. */
export type CalendarMonth = { month: string; label: string; grid: (string | null)[] };

/**
 * One booking, as the day sheet lists it.
 *
 * Built server-side (`bookingsBetween` and `paymentLinkBookingsBetween` in
 * `lib/bookings.ts`), which is where the reference and the guest's name come
 * from: the booking row knows the lead only by id, the lead holds the name,
 * and both are cheaper to join once in SQL than to explain to a client
 * component.
 */
export type CalendarBooking = {
  /** The booking's id — what "Mudar de carro" posts. */
  id: string;
  /** `BK-XXXXXX` — the reference the guest was quoted. Precomputed, server-side. */
  ref: string;
  /** The lead's id — the day sheet links through to its sales page. Nullable after erasure. */
  tourRequestId: string | null;
  /** The guest's name, from the lead. Null once the lead's data has been erased. */
  name: string | null;
  experienceSlug: string;
  slot: "morning" | "afternoon";
  partySize: number;
  status: BookingStatus;
  /** Per person (`public`) or the group's own car (`private`). */
  mode: "public" | "private";
  vehicleClass: VehicleClass;
  /** The open car it rides in. Null when the booking has a car of its own. */
  sharedCarId: string | null;
};

/**
 * One deposit-paid wedding or event holding a whole day, as the day sheet
 * lists it (`eventHoldsBetween` in `lib/event-holds.ts`). Its day is off sale
 * for every tour, both departures, while the quote holds it.
 */
export type CalendarEvent = {
  /** `QT-XXXXXX` — the quote's reference. Precomputed, server-side. */
  ref: string;
  /** The lead's id — the sheet links through to its sales page. Null after erasure. */
  tourRequestId: string | null;
  /** Wedding or event; null when the enquiry is gone. */
  kind: EnquiryKind | null;
  /** The couple's or client's name, from the lead. Null once erased. */
  name: string | null;
  venue: string | null;
  /**
   * A paid tour quote's departure and what it holds there, in words ("Manhã
   * (10:00) · Partida inteira"), or absent for a wedding or event. A tour
   * quote holds its departure or one car, not the day, and never marks a
   * conflict: the bookings on its departure keep their car.
   */
  hold?: string;
};

/** Each departure's hour, as the calendar's own texts say it. */
const SLOT_TIME: Record<string, string> = { morning: "10:00", afternoon: "14:00" };

/** Each departure's heading in the day sheet. */
const SLOT_LABEL: Record<string, string> = {
  morning: "Manhã · 10:00",
  afternoon: "Tarde · 14:00",
};

/**
 * The hour one booking leaves at, in the "11:00" form: the tour's own clock
 * time from `departureShortTime` — the Óbidos morning leaves at 11:00 — or the
 * part of the day where the tour gives no hour.
 */
function bookingTime(booking: CalendarBooking): string {
  const clock = departureShortTime(booking.experienceSlug, booking.slot).pt;
  const match = /^(\d{1,2})h(\d{2})$/.exec(clock);
  return match ? `${match[1].padStart(2, "0")}:${match[2]}` : clock;
}

/**
 * "2 clássicos, 1 T3" — the cars a departure still has free, in words.
 *
 * Both forms per class, because Portuguese agrees in number and "2 clássico"
 * is not a sentence. `T3` is the van's name rather than a word, so it does not
 * inflect; `carrinha` is the modern van the second driver takes (JAM-692);
 * `turismo` is the class of the non-classic touring vehicle (§2.6).
 */
const CLASS_WORDS: Record<VehicleClass, { one: string; many: string }> = {
  "classic-small": { one: "clássico", many: "clássicos" },
  "classic-van": { one: "T3", many: "T3" },
  "modern-van": { one: "carrinha", many: "carrinhas" },
  touring: { one: "turismo", many: "turismos" },
};

function carsLeft(slot: SlotAvailability): string {
  const parts = VEHICLE_CLASSES.filter((entry) => slot.vehiclesLeft[entry] > 0).map(
    (entry) => {
      const left = slot.vehiclesLeft[entry];
      const words = CLASS_WORDS[entry];
      return `${left} ${left === 1 ? words.one : words.many}`;
    },
  );
  return parts.length > 0 ? parts.join(", ") : "sem veículos";
}

/** "1 lugar em carros partilhados" — seats still for sale per person, or null. */
function openSeatsLeft(slot: SlotAvailability): string | null {
  const seats = slot.openCars.reduce((sum, car) => sum + freeSeats(car), 0);
  if (seats === 0) return null;
  return `${seats} ${seats === 1 ? "lugar" : "lugares"} em carros partilhados`;
}

/**
 * "3 de nov. de 2026" — a date the operator can check against the one they meant.
 *
 * Fixed to UTC: a day key is a day, not an instant, and a browser in Auckland
 * must not read `2026-11-03` back as the 4th.
 */
const dayFormatter = new Intl.DateTimeFormat("pt-PT", {
  timeZone: "UTC",
  day: "numeric",
  month: "short",
  year: "numeric",
});

function readableDay(date: string): string {
  return dayFormatter.format(new Date(`${date}T00:00:00Z`));
}

/** "23 dias" / "1 dia". */
function dayCount(n: number): string {
  return `${n} ${n === 1 ? "dia" : "dias"}`;
}

/** "3 de out. de 2026" or "7 dias, de 3 de out. de 2026 a 9 de out. de 2026". */
function stretchWords(stretch: Stretch, n: number): string {
  if (stretch.from === stretch.to) return readableDay(stretch.from);
  return `${dayCount(n)}, de ${readableDay(stretch.from)} a ${readableDay(stretch.to)}`;
}

/**
 * A departure on sale with fewer drivers than the roster — "1 condutor".
 * A blocked or past departure is not: it sells nothing either way.
 */
function shortHanded(slot: SlotAvailability): boolean {
  return !slot.past && !slot.blocked && slot.drivers < DRIVERS_PER_SLOT;
}

/**
 * "1 de 2 condutores livres · 1 de folga" — a departure's drivers in words.
 *
 * Counted out of the roster, not out of the departure's own count: "1 de 1"
 * would hide that a driver is off.
 */
function driverWords(slot: SlotAvailability): string {
  const off = Math.max(0, DRIVERS_PER_SLOT - slot.drivers);
  const offWords = off > 0 ? ` · ${off} de folga` : "";
  if (slot.driversLeft === 0) return `sem condutores livres${offWords}`;
  return `${slot.driversLeft} de ${DRIVERS_PER_SLOT} condutores livres${offWords}`;
}

/** One departure, spoken for a screen reader and for the day sheet. */
function slotSentence(slot: SlotAvailability): string {
  const short = SLOT_TIME[slot.slot] ?? slot.slot;
  if (slot.heldByEvent) return `${short} ocupada por um evento`;
  if (slot.heldByTour) return `${short} ocupada por um passeio privado`;
  if (slot.blocked) return `${short} bloqueada`;
  // An open car can still sell a seat with every driver out: say both facts.
  const seats = openSeatsLeft(slot);
  const withSeats = (sentence: string) => (seats ? `${sentence}, ${seats}` : sentence);
  if (slot.driversLeft === 0) return withSeats(`${short} ${driverWords(slot)}`);
  if (!slot.hasRoom) return `${short} sem veículos livres`;
  return withSeats(`${short} ${driverWords(slot)}, ${carsLeft(slot)}`);
}

/**
 * The one word a future day shows — the first that applies: "Fechado" (both
 * departures closed), "Evento" (a deposit-paid event holds the day), "Cheio"
 * (no departure left on sale has room), or "N pax" — nothing when nobody is
 * coming, so an empty day is just its number.
 */
function dayWord(day: CalendarDay, pax: number): string | null {
  if (day.slots.every((slot) => slot.blocked)) return "Fechado";
  if (day.slots.some((slot) => slot.heldByEvent)) return "Evento";
  const onSale = day.slots.filter((slot) => !slot.past && !slot.blocked);
  if (onSale.every((slot) => !slot.hasRoom)) return "Cheio";
  return pax > 0 ? `${pax} pax` : null;
}

/** A departure as the panel reads it: open unless closed, and its roster. */
function dayState(day: CalendarDay): DayState {
  const state = (departure: Departure) => {
    const slot = day.slots.find((entry) => entry.slot === departure);
    return { open: !slot?.blocked, drivers: slot?.drivers ?? DRIVERS_PER_SLOT };
  };
  return { date: day.date, morning: state("morning"), afternoon: state("afternoon") };
}

/** A submit button that knows the form is in flight. */
function SubmitButton({
  children,
  variant,
  pendingLabel,
  disabled,
}: {
  children: React.ReactNode;
  variant?: React.ComponentProps<typeof Button>["variant"];
  pendingLabel: string;
  disabled?: boolean;
}) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" variant={variant} disabled={pending || disabled}>
      {pending ? pendingLabel : children}
    </Button>
  );
}

/**
 * The wedding or event holding this day, and the paid tour quotes: kind, who,
 * where, what it holds, and the quote's reference, linking through to the lead.
 *
 * **The clash marker.** A deposit is paid through Stripe and cannot be
 * refused, so it can land on a day that already has tours sold. Those bookings
 * stay exactly as they are — the marker says how many, and sorting it out is
 * Rita's call, by phone (D-3 in the run `event-holds-capacity`).
 */
function DayEvents({
  events,
  bookingCount,
}: {
  events: CalendarEvent[];
  bookingCount: number;
}) {
  if (events.length === 0) return null;

  return (
    <div className="flex flex-col gap-1.5 border-t pt-3">
      <p className="text-sm font-medium">
        {events.every((event) => event.hold) ? "Orçamento pago neste dia" : "Evento neste dia"}
      </p>
      {events.map((event) => {
        const kind = event.kind ? enquiryKindMeta[event.kind].label : "Evento";
        const row = (
          <>
            <Badge variant="secondary">{kind}</Badge>
            <span className="text-sm font-medium">{event.name ?? event.ref}</span>
            {event.name ? (
              <span className="font-mono text-xs text-muted-foreground">{event.ref}</span>
            ) : null}
            {event.venue ? (
              <span className="text-sm text-muted-foreground">{event.venue}</span>
            ) : null}
            <span aria-hidden>·</span>
            <span className="text-sm text-muted-foreground">{event.hold ?? "Dia inteiro"}</span>
            {bookingCount > 0 && !event.hold ? (
              <Badge className={StatusTone.danger}>
                Conflito: {bookingCount} {bookingCount === 1 ? "reserva" : "reservas"} neste dia
              </Badge>
            ) : null}
          </>
        );
        return event.tourRequestId ? (
          <Link
            key={event.ref}
            href={`/admin/sales/${event.tourRequestId}`}
            className="flex min-h-11 flex-wrap items-center gap-x-2 gap-y-1 rounded-lg bg-muted/40 px-2 py-1.5 transition-colors hover:bg-muted/70 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
          >
            {row}
          </Link>
        ) : (
          <div
            key={event.ref}
            className="flex min-h-11 flex-wrap items-center gap-x-2 gap-y-1 rounded-lg bg-muted/40 px-2 py-1.5"
          >
            {row}
          </div>
        );
      })}
    </div>
  );
}

/**
 * The day's departures, each with its paid bookings — car by car.
 *
 * **A shared car is one box.** Per-person parties that ride together are drawn
 * inside one frame headed with the car's class and its seats, so the driver's
 * list for the morning reads car by car. Each paid party in it can be moved to
 * another car of its tour, or to a car of its own ({@link ChangeCar}).
 */
function DayDepartures({
  day,
  bookings,
  experienceNames,
}: {
  day: CalendarDay;
  bookings: CalendarBooking[];
  experienceNames: Record<string, string>;
}) {
  return (
    <div className="flex flex-col gap-3">
      {day.slots.map((departure) => {
        const rows = bookings.filter(
          (booking) => booking.slot === departure.slot && isPaid(booking),
        );
        return (
          <div key={departure.slot} className="flex flex-col gap-1.5">
            <p className="text-sm font-medium">{SLOT_LABEL[departure.slot] ?? departure.slot}</p>
            <p className="text-xs text-muted-foreground">{slotSentence(departure)}</p>
            {carsOf(rows).map((car) =>
              car.sharedCarId ? (
                <div
                  key={car.sharedCarId}
                  className="flex flex-col gap-1.5 rounded-lg border border-dashed p-2"
                >
                  <p className="text-xs font-medium text-muted-foreground">
                    {sharedCarHeading(car.rows)}
                  </p>
                  {car.rows.map((booking) => (
                    <div key={booking.ref} className="flex flex-col gap-1">
                      <BookingRow booking={booking} experienceNames={experienceNames} />
                      <ChangeCar booking={booking} departure={departure} />
                    </div>
                  ))}
                </div>
              ) : (
                <BookingRow
                  key={car.rows[0].ref}
                  booking={car.rows[0]}
                  experienceNames={experienceNames}
                />
              ),
            )}
          </div>
        );
      })}
    </div>
  );
}

/**
 * Bookings listed apart from the departures, under a heading: the guests on
 * the payment form now ("A aguardar pagamento" — their seats are held for a
 * few minutes, but they are not booked seats, JAM-291), and the payment links
 * sent ("Link enviado — sem lugar guardado" — no seat held at all).
 */
function BookingList({
  title,
  bookings,
  display,
  experienceNames,
}: {
  title: string;
  bookings: CalendarBooking[];
  display: BookingDisplayStatus;
  experienceNames: Record<string, string>;
}) {
  if (bookings.length === 0) return null;
  return (
    <div className="flex flex-col gap-1.5 border-t pt-3">
      <p className="text-sm font-medium">{title}</p>
      {bookings.map((booking) => (
        <BookingRow
          key={booking.ref}
          booking={booking}
          display={display}
          experienceNames={experienceNames}
        />
      ))}
    </div>
  );
}

/**
 * A departure's bookings, car by car, in the order the cars were first sold:
 * every party sharing an open car together, every other booking on its own.
 */
function carsOf(
  rows: CalendarBooking[],
): { sharedCarId: string | null; rows: CalendarBooking[] }[] {
  const cars: { sharedCarId: string | null; rows: CalendarBooking[] }[] = [];
  for (const booking of rows) {
    const car = booking.sharedCarId
      ? cars.find((entry) => entry.sharedCarId === booking.sharedCarId)
      : undefined;
    if (car) car.rows.push(booking);
    else cars.push({ sharedCarId: booking.sharedCarId, rows: [booking] });
  }
  return cars;
}

/**
 * Whether a live booking is a booked seat: paid. The rest of the live rows are
 * holds — `bookingsBetween` sends only paid bookings and holds that have not
 * lapsed — so `pending` there is a guest on the payment form now.
 */
function isPaid(booking: CalendarBooking): boolean {
  return booking.status === "confirmed";
}

/**
 * The car a booking takes, by name. The van is the open group's car (JAM-290)
 * and wears its name; a small classic stays "clássico", because which of the
 * three goes out is Diogo's call.
 */
function carName(vehicleClass: VehicleClass): string {
  return vehicleClass === "classic-van"
    ? "VW T3"
    : vehicleClass === "modern-van"
      ? "Carrinha moderna"
      : CLASS_WORDS[vehicleClass].one;
}

/** "Carro partilhado · VW T3 · 6 de 8 lugares" — the box's heading. Paid parties only. */
function sharedCarHeading(rows: CalendarBooking[]): string {
  const vehicleClass = rows[0].vehicleClass;
  const taken = rows.reduce((sum, booking) => sum + booking.partySize, 0);
  return `Carro partilhado · ${carName(vehicleClass)} · ${taken} de ${CLASS_SEATS[vehicleClass]} lugares`;
}

/**
 * One booking: the guest, the reference, the payment state, the tour, its
 * hour, the party and the car — linking through to the customer's sales page.
 */
function BookingRow({
  booking,
  display,
  experienceNames,
}: {
  booking: CalendarBooking;
  /** How the state reads; by default a live `pending` row is a checkout open now. */
  display?: BookingDisplayStatus;
  experienceNames: Record<string, string>;
}) {
  const meta =
    bookingDisplayMeta[display ?? (booking.status === "pending" ? "checkout" : booking.status)];
  const experience = experienceNames[booking.experienceSlug] ?? booking.experienceSlug;
  const party = booking.partySize === 1 ? "1 pessoa" : `${booking.partySize} pessoas`;
  const row = (
    <>
      <span className="text-sm font-medium">{booking.name ?? booking.ref}</span>
      {booking.name ? (
        <span className="font-mono text-xs text-muted-foreground">{booking.ref}</span>
      ) : null}
      <Badge className={StatusTone[meta.tone]}>{meta.label}</Badge>
      <span className="text-sm text-muted-foreground">{experience}</span>
      <span className="text-sm text-muted-foreground">{bookingModePt(booking.mode)}</span>
      <span aria-hidden>·</span>
      <span className="text-sm text-muted-foreground">{bookingTime(booking)}</span>
      <span aria-hidden>·</span>
      <span className="text-sm text-muted-foreground">{party}</span>
      <span aria-hidden>·</span>
      <span className="text-sm text-muted-foreground">{carName(booking.vehicleClass)}</span>
    </>
  );
  return booking.tourRequestId ? (
    <Link
      href={`/admin/sales/${booking.tourRequestId}`}
      className="flex min-h-11 flex-wrap items-center gap-x-2 gap-y-1 rounded-lg bg-muted/40 px-2 py-1.5 transition-colors hover:bg-muted/70 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
    >
      {row}
    </Link>
  ) : (
    <div className="flex min-h-11 flex-wrap items-center gap-x-2 gap-y-1 rounded-lg bg-muted/40 px-2 py-1.5">
      {row}
    </div>
  );
}

/**
 * "Mudar de carro" — move one paid per-person party to another car on its
 * departure, or to a car of its own.
 *
 * Offers exactly what `moveBookingToCar` accepts, by the same `carChoices`
 * from `lib/fleet.ts`, over the departure the page described. Nothing is
 * offered on a pending hold, on a departure that has left, or when no other
 * car can take the party.
 */
function ChangeCar({
  booking,
  departure,
}: {
  booking: CalendarBooking;
  departure: SlotAvailability;
}) {
  const [state, action] = useActionState<AvailabilityActionState, FormData>(
    changeBookingCar,
    {},
  );
  if (booking.status !== "confirmed" || !booking.sharedCarId || departure.past) return null;

  const { join, canOpenNew } = carChoices({
    cars: departure.openCars,
    party: {
      sharedCarId: booking.sharedCarId,
      experienceSlug: booking.experienceSlug,
      partySize: booking.partySize,
    },
    free: departure,
  });
  if (join.length === 0 && !canOpenNew) return null;

  const fieldId = `car-${booking.id}`;
  return (
    <form action={action} className="flex flex-wrap items-center gap-2 pl-2">
      <input type="hidden" name="bookingId" value={booking.id} />
      <Label htmlFor={fieldId} className="sr-only">
        Mudar {booking.name ?? booking.ref} de carro
      </Label>
      <select
        id={fieldId}
        name="target"
        className="h-11 min-w-0 flex-1 rounded-md border bg-background px-2 text-sm"
      >
        {join.map((car) => {
          const free = freeSeats(car);
          return (
            <option key={car.id} value={car.id}>
              Outro {CLASS_WORDS[car.vehicleClass].one} partilhado · {free}{" "}
              {free === 1 ? "lugar livre" : "lugares livres"}
            </option>
          );
        })}
        {canOpenNew ? <option value="new">Um carro novo</option> : null}
      </select>
      <SubmitButton variant="outline" pendingLabel="A mudar…">
        Mudar de carro
      </SubmitButton>
      {state.error ? (
        <p role="alert" className="w-full text-xs text-destructive">
          {state.error}
        </p>
      ) : null}
    </form>
  );
}

/**
 * "Nova reserva" — one button per departure the team could still sell. A
 * closed departure is offered (the phone booking may take it, D-4), behind a
 * question; a spent or event-held one would only be refused by the action, so
 * it is not offered at all. `bookable` is the team's here.
 */
function NewBooking({
  day,
  tours,
  onPick,
}: {
  day: CalendarDay;
  tours: ManualBookingTour[];
  onPick: (slot: SlotAvailability) => void;
}) {
  const offered = day.slots.filter(
    (slot) => !slot.past && slot.bookable && (slot.slot === "morning" || slot.slot === "afternoon"),
  );
  if (offered.length === 0 || tours.length === 0) return null;
  return (
    <div role="group" aria-label="Nova reserva" className="flex flex-col gap-2 border-t pt-3">
      <p className="text-sm font-medium">Nova reserva</p>
      <div className="flex flex-wrap gap-2">
        {offered.map((slot) => (
          <Button
            key={slot.slot}
            type="button"
            variant="secondary"
            className="gap-2"
            onClick={() => onPick(slot)}
          >
            <UserRoundPlus className="size-4" />
            {SLOT_LABEL[slot.slot]}
          </Button>
        ))}
      </div>
    </div>
  );
}

/**
 * The team's note on the day, under "Mais opções". Saving it never changes
 * whether the day is closed or how many drivers it has.
 */
function DayNote({
  date,
  note,
  onNote,
  onDone,
}: {
  date: string;
  note: string;
  onNote: (note: string) => void;
  onDone: (message: string) => void;
}) {
  const [save, saveAction] = useActionState<AvailabilityActionState, FormData>(
    saveDayNote,
    {},
  );
  // On the state object, not on a `done` boolean: `useActionState` returns a
  // fresh object per result.
  useEffect(() => {
    if (save.ok) onDone(save.message ?? "");
  }, [save, onDone]);

  const fieldId = `day-${date}-note`;
  return (
    <details className="group border-t pt-3">
      <summary className="flex min-h-11 cursor-pointer touch-manipulation items-center text-sm font-medium">
        Mais opções
      </summary>

      <form action={saveAction} className="mt-2 flex flex-col gap-4">
        <input type="hidden" name="date" value={date} />
        <input type="hidden" name="note" value={note} />

        <div className="flex flex-col gap-1.5">
          <Label htmlFor={fieldId}>Nota (só a equipa vê)</Label>
          <Input
            id={fieldId}
            value={note}
            onChange={(event) => onNote(event.target.value)}
            placeholder="Casamento, revisão do carro…"
            autoComplete="off"
            enterKeyHint="done"
          />
        </div>

        {save.error ? (
          <p className="text-sm text-destructive" role="alert">
            {save.error}
          </p>
        ) : null}

        <SubmitButton pendingLabel="A guardar…">Guardar</SubmitButton>
      </form>
    </details>
  );
}

/** Two or more toggles, one pressed — or none, with "Misto", while the days differ. */
function Choices<T extends string | number>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T | typeof MIXED | null;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap items-center gap-2">
      <span className="min-w-24 text-sm font-medium">{label}</span>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={value === option.value}
          onClick={() => onChange(option.value)}
          className={cn(
            "min-h-11 min-w-11 touch-manipulation rounded-lg border px-4 text-sm transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
            value === option.value
              ? "border-primary bg-primary/10 font-semibold text-primary"
              : "border-border text-muted-foreground",
          )}
        >
          {option.label}
        </button>
      ))}
      {value === MIXED ? (
        <span className="text-sm text-muted-foreground">{MIXED_LABEL}</span>
      ) : null}
    </div>
  );
}

/** "Manhã" / "Tarde", as the panel names a departure. */
const DEPARTURE_LABEL: Record<Departure, string> = { morning: "Manhã", afternoon: "Tarde" };

/**
 * The "Disponibilidade" panel — one day or a stretch.
 *
 * Manhã and Tarde, each Aberta / Fechada, and Condutores 2 / 1 for each open
 * departure. Where the selected days differ a control reads "Misto" until the
 * owner sets it. "Guardar" posts only the controls the owner touched
 * (`saveAvailability`), and before it writes a change that closes a departure
 * or cuts it to one driver, the panel says how many bookings stay on it (D-8).
 */
function AvailabilityPanel({
  stretch,
  days,
  occupants,
  changes,
  onChange,
  onSaved,
}: {
  stretch: Stretch;
  days: CalendarDay[];
  occupants: Occupant[];
  changes: PanelChanges;
  onChange: (changes: PanelChanges) => void;
  onSaved: (message: string) => void;
}) {
  const [state, action] = useActionState<AvailabilityActionState, FormData>(
    saveAvailability,
    {},
  );
  useEffect(() => {
    if (state.ok) onSaved(state.message ?? "");
  }, [state, onSaved]);

  const values = panelValues(days.map(dayState));
  const touched = Object.values(changes).some((value) => value !== undefined);
  const warned = warnedDepartures(changes);
  const n = warned.length > 0 ? tallyOccupants(occupants, stretch, warned).bookings : 0;
  const where = stretch.from === stretch.to ? "neste dia" : "nestes dias";
  const warning =
    n === 0
      ? null
      : n === 1
        ? `1 reserva ${where} — continua marcada.`
        : `${n} reservas ${where} — continuam marcadas.`;

  return (
    <form action={action} className="flex flex-col gap-3 border-t pt-3">
      <SectionHeading>Disponibilidade</SectionHeading>
      <input type="hidden" name="from" value={stretch.from} />
      <input type="hidden" name="to" value={stretch.to} />
      {DEPARTURES.map((departure) => {
        const status = changes[departure] ?? values.status[departure];
        const field = DRIVERS_FIELD[departure];
        const drivers = changes[field] ?? values.drivers[departure];
        return (
          <div key={departure} className="flex flex-col gap-2">
            {changes[departure] ? (
              <input type="hidden" name={departure} value={changes[departure]} />
            ) : null}
            {changes[field] !== undefined ? (
              <input type="hidden" name={field} value={changes[field]} />
            ) : null}
            <Choices<"open" | "closed">
              label={DEPARTURE_LABEL[departure]}
              value={status}
              options={[
                { value: "open", label: "Aberta" },
                { value: "closed", label: "Fechada" },
              ]}
              onChange={(value) => {
                const next: PanelChanges = { ...changes };
                next[departure] = value;
                onChange(next);
              }}
            />
            {status !== "closed" ? (
              <Choices<number>
                label="Condutores"
                value={drivers}
                options={[
                  { value: 2, label: "2" },
                  { value: 1, label: "1" },
                ]}
                onChange={(value) => {
                  const next: PanelChanges = { ...changes };
                  next[field] = value;
                  onChange(next);
                }}
              />
            ) : null}
          </div>
        );
      })}
      {warning ? (
        <p className="rounded-lg bg-muted px-3 py-2 text-sm font-medium" role="status">
          {warning}
        </p>
      ) : null}
      {state.error ? (
        <p className="text-sm text-destructive" role="alert">
          {state.error}
        </p>
      ) : null}
      <SubmitButton pendingLabel="A guardar…" disabled={!touched}>
        Guardar
      </SubmitButton>
    </form>
  );
}

/** Whether the screen is `sm` or wider — where the sheet is a side panel. */
const SM_QUERY = "(min-width: 40rem)";

function subscribeToWidth(onChange: () => void): () => void {
  const query = window.matchMedia(SM_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

function useWide(): boolean {
  return useSyncExternalStore(
    subscribeToWidth,
    () => window.matchMedia(SM_QUERY).matches,
    () => false,
  );
}

/**
 * The sheet for the selection: the day's sheet for one day, the panel alone
 * for a stretch. A side panel from `sm` up; a bottom sheet on a phone, which
 * is not modal, so the calendar above it takes the second tap.
 *
 * Admin spec S7, one modal at a time: "Nova reserva" and its question are
 * modals of their own, so the bottom sheet hides while they are up and comes
 * back on cancel. What the owner typed lives up here, so it survives that.
 */
function SelectionSheet({
  wide,
  stretch,
  days,
  bookings,
  linkBookings,
  events,
  occupants,
  experienceNames,
  tours,
  onClose,
  onDone,
}: {
  wide: boolean;
  stretch: Stretch;
  /** The selected days, in order. */
  days: CalendarDay[];
  /** The live bookings of the one selected day. */
  bookings: CalendarBooking[];
  /** The payment-link bookings of the one selected day. */
  linkBookings: CalendarBooking[];
  /** The events and paid tour quotes of the one selected day. */
  events: CalendarEvent[];
  occupants: Occupant[];
  experienceNames: Record<string, string>;
  tours: ManualBookingTour[];
  onClose: () => void;
  /** A write landed, with its read-back. */
  onDone: (message: string) => void;
}) {
  const day = stretch.from === stretch.to ? days[0] : undefined;
  const [changes, setChanges] = useState<PanelChanges>({});
  const [note, setNote] = useState(day?.slots.find((slot) => slot.note)?.note ?? "");
  const [asking, setAsking] = useState<SlotAvailability | null>(null);
  const [bookingSlot, setBookingSlot] = useState<"morning" | "afternoon" | null>(null);
  const childOpen = asking !== null || bookingSlot !== null;
  const booked = useCallback(() => onDone(""), [onDone]);

  // The title only: each departure's drivers-and-cars line is under its own
  // heading in the sheet, and said once.
  const title = day ? day.longLabel : stretchWords(stretch, days.length);

  const pick = (slot: SlotAvailability) => {
    const departure = slot.slot === "afternoon" ? "afternoon" : "morning";
    if (slot.blocked) setAsking(slot);
    else setBookingSlot(departure);
  };

  const body = (
    <>
      {day ? (
        <>
          <DayDepartures day={day} bookings={bookings} experienceNames={experienceNames} />
          <BookingList
            title="A aguardar pagamento"
            bookings={bookings.filter((booking) => !isPaid(booking))}
            display="checkout"
            experienceNames={experienceNames}
          />
          <BookingList
            title="Link enviado — sem lugar guardado"
            bookings={linkBookings}
            display="pending"
            experienceNames={experienceNames}
          />
          <DayEvents events={events} bookingCount={bookings.length} />
          <NewBooking day={day} tours={tours} onPick={pick} />
          <DayNote date={day.date} note={note} onNote={setNote} onDone={onDone} />
        </>
      ) : null}
      <AvailabilityPanel
        stretch={stretch}
        days={days}
        occupants={occupants}
        changes={changes}
        onChange={setChanges}
        onSaved={onDone}
      />
    </>
  );

  return (
    <>
      {wide ? (
        <aside
          aria-label={title}
          className="sticky top-[calc(4.5rem+env(safe-area-inset-top))] flex max-h-[calc(100dvh-6rem)] flex-col gap-4 overflow-y-auto rounded-xl border bg-card p-4"
        >
          <div className="flex items-start gap-2">
            <SectionHeading className="min-w-0 flex-1">{title}</SectionHeading>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Fechar"
              onClick={onClose}
            >
              <X className="size-5" />
            </Button>
          </div>
          {body}
        </aside>
      ) : (
        <Sheet
          open={!childOpen}
          modal={false}
          onOpenChange={(open) => {
            if (!open) onClose();
          }}
        >
          <SheetContent
            side="bottom"
            closeLabel="Fechar"
            // Not modal: a tap on the calendar picks the stretch's other end
            // rather than closing the sheet.
            onInteractOutside={(event) => event.preventDefault()}
            // No description: the sheet's first lines are the departures.
            aria-describedby={undefined}
            className="gap-4 rounded-t-2xl data-[side=bottom]:max-h-[60dvh] p-4 pb-[max(env(safe-area-inset-bottom),1rem)]"
          >
            <SheetHeader className="p-0 pr-10">
              <SheetTitle>{title}</SheetTitle>
            </SheetHeader>
            {body}
          </SheetContent>
        </Sheet>
      )}

      {asking && day ? (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setAsking(null);
          }}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Fechada ao público — reservar mesmo assim?</DialogTitle>
              <DialogDescription>
                {SLOT_LABEL[asking.slot]} · {day.longLabel}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              {/* Safe action nearest the thumb (T5): the footer paints in
                  reverse on a phone. */}
              <Button type="button" variant="outline" onClick={() => setAsking(null)}>
                Cancelar
              </Button>
              <Button
                type="button"
                onClick={() => {
                  setBookingSlot(asking.slot === "afternoon" ? "afternoon" : "morning");
                  setAsking(null);
                }}
              >
                Nova reserva
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}

      {bookingSlot && day ? (
        <ManualBookingDialog
          // The sheet already knows the day and the departure.
          departure={{ kind: "fixed", date: day.date, openSlots: [bookingSlot] }}
          tours={tours}
          onDone={booked}
          open
          onOpenChange={(open) => {
            if (!open) setBookingSlot(null);
          }}
          showTrigger={false}
        />
      ) : null}
    </>
  );
}

/** The calendar's address, carrying the selection. */
function calendarHref(selection: Selection | null): string {
  if (!selection) return "/admin/calendar";
  const { from, to } = stretchOf(selection);
  const params = new URLSearchParams({ from });
  if (selection.end !== null) params.set("to", to);
  return `/admin/calendar?${params.toString()}`;
}

export function AvailabilityCalendar({
  today,
  months,
  weekdays,
  days,
  bookingsByDate,
  linkBookingsByDate,
  eventsByDate,
  occupants,
  experienceNames,
  tours,
  initialSelection,
}: {
  /** The business's today, `YYYY-MM-DD`. */
  today: string;
  /** The current month and the next twelve, in order. */
  months: CalendarMonth[];
  weekdays: readonly string[];
  days: CalendarDay[];
  /** Live bookings grouped by date — the day sheet's rows. */
  bookingsByDate: Record<string, CalendarBooking[]>;
  /** Payment-link bookings grouped by date — listed apart, never counted. */
  linkBookingsByDate: Record<string, CalendarBooking[]>;
  /** Deposit-paid events and paid tour quotes grouped by date. */
  eventsByDate: Record<string, CalendarEvent[]>;
  /** Paid bookings and paid tour quotes — "N pax" and the warning's count. */
  occupants: Occupant[];
  /** Tour slug → name in Portuguese, for the day sheet's rows. */
  experienceNames: Record<string, string>;
  /** Active signature tours, for the manual-booking sheet. */
  tours: ManualBookingTour[];
  /** The selection the URL carried here. */
  initialSelection: Selection | null;
}) {
  const router = useRouter();
  const wide = useWide();
  const [selection, setSelection] = useState<Selection | null>(initialSelection);
  // The last write's read-back, shown at the top until the next tap.
  const [notice, setNotice] = useState<string | null>(null);

  const byDate = new Map(days.map((day) => [day.date, day]));
  const stretch = selection ? stretchOf(selection) : null;
  const chosen = selection
    ? selectedDays(selection).flatMap((date) => byDate.get(date) ?? [])
    : [];
  const single = stretch !== null && stretch.from === stretch.to;

  const occupantsByDate = new Map<string, Occupant[]>();
  for (const occupant of occupants) {
    occupantsByDate.set(occupant.date, [...(occupantsByDate.get(occupant.date) ?? []), occupant]);
  }

  // On sale this month: every departure still to come that nobody blocked.
  const thisMonth = days.filter((day) => day.date.startsWith(months[0]?.month ?? ""));
  const openSlots = thisMonth.flatMap((day) =>
    day.slots.filter((slot) => !slot.past && !slot.blocked),
  );
  const toursLeft = openSlots.reduce((sum, slot) => sum + slot.driversLeft, 0);

  /**
   * Keep the address in step with the selection, so a reload comes back to
   * it. `replaceState` rather than a navigation: Next.js syncs its router with
   * it, and a tap must not refetch the calendar.
   */
  function select(next: Selection | null) {
    setSelection(next);
    setNotice(null);
    window.history.replaceState(null, "", calendarHref(next));
  }

  // Stable, and it has to be: the sheet calls it from effects that list it as
  // a dependency. A fresh function each render would re-fire those effects on
  // the render `router.refresh()` itself causes, and refresh in a loop.
  const finish = useCallback(
    (message: string) => {
      setSelection(null);
      setNotice(message || null);
      window.history.replaceState(null, "", calendarHref(null));
      router.refresh();
    },
    [router],
  );

  /** "Hoje": back to this month, at the top of the scroll. */
  function scrollToToday() {
    document
      .getElementById(`month-${months[0]?.month}`)
      ?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  return (
    <div className="flex flex-col gap-4 sm:grid sm:grid-cols-[minmax(0,1fr)_15rem] sm:items-start lg:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="flex min-w-0 flex-col">
        {/* Under the app bar, over the months: "Hoje", the last write's
            read-back, and the weekday row. */}
        <div className="sticky top-[calc(3.5rem+env(safe-area-inset-top))] z-20 flex flex-col gap-1 bg-background pt-1 pb-1">
          <div className="flex items-center gap-2">
            <p role="status" className="min-w-0 flex-1 text-sm text-muted-foreground">
              {notice ?? ""}
            </p>
            <Button type="button" variant="outline" onClick={scrollToToday}>
              Hoje
            </Button>
          </div>
          <div
            aria-hidden
            className="grid grid-cols-7 gap-0.5 text-center text-xs font-medium text-muted-foreground"
          >
            {weekdays.map((initial, i) => (
              <span key={i} className="py-1">
                {initial}
              </span>
            ))}
          </div>
        </div>

        {months.map((entry, index) => (
          <section
            key={entry.month}
            id={`month-${entry.month}`}
            aria-labelledby={`month-${entry.month}-title`}
            className="flex scroll-mt-[calc(8rem+env(safe-area-inset-top))] flex-col gap-2 pt-4"
          >
            <SectionHeading id={`month-${entry.month}-title`}>{entry.label}</SectionHeading>
            <div className="grid grid-cols-7 gap-0.5">
              {entry.grid.map((date, i) => {
                if (date === null) return <span key={`blank-${i}`} />;
                const day = byDate.get(date);
                if (!day) return <span key={date} />;
                return (
                  <DayCell
                    key={date}
                    day={day}
                    today={date === today}
                    pax={
                      tallyOccupants(occupantsByDate.get(date) ?? [], { from: date, to: date })
                        .pax
                    }
                    selected={stretch !== null && date >= stretch.from && date <= stretch.to}
                    anchor={selection?.anchor === date && selection.end === null}
                    onTap={() => select(afterTap(selection, date))}
                  />
                );
              })}
            </div>
            {index === 0 ? (
              <p className="text-sm text-muted-foreground">
                {openSlots.length} {openSlots.length === 1 ? "partida" : "partidas"} à venda
                este mês · ainda é possível vender {toursLeft}{" "}
                {toursLeft === 1 ? "passeio" : "passeios"}
              </p>
            ) : null}
          </section>
        ))}

        {/* A tap's visible feedback is the ring on the tiles — nothing a
            screen reader says out loud. This region is mounted whatever the
            selection's state, so the text arrives into a region already there. */}
        <p role="status" className="sr-only">
          {stretch ? `Escolhido: ${stretchWords(stretch, chosen.length)}.` : ""}
        </p>

        {/* Room to scroll the last weeks above the bottom sheet on a phone. */}
        {stretch && !wide ? <div aria-hidden className="h-[60dvh]" /> : null}
      </div>

      {stretch && chosen.length > 0 ? (
        <SelectionSheet
          key={`${stretch.from}/${stretch.to}`}
          wide={wide}
          stretch={stretch}
          days={chosen}
          bookings={single ? (bookingsByDate[stretch.from] ?? []) : []}
          linkBookings={single ? (linkBookingsByDate[stretch.from] ?? []) : []}
          events={single ? (eventsByDate[stretch.from] ?? []) : []}
          occupants={occupants}
          experienceNames={experienceNames}
          tours={tours}
          onClose={() => select(null)}
          onDone={finish}
        />
      ) : null}
    </div>
  );
}

/**
 * One day of the grid: its number, and its word — "Fechado", "Evento",
 * "Cheio" or "N pax" — with "½ fechado" and "1 condutor" under it. A ≥44px
 * target; past days are muted and cannot be tapped.
 */
function DayCell({
  day,
  today,
  pax,
  selected,
  anchor,
  onTap,
}: {
  day: CalendarDay;
  today: boolean;
  pax: number;
  selected: boolean;
  anchor: boolean;
  onTap: () => void;
}) {
  const dayNumber = Number(day.date.slice(8));
  const past = day.slots.every((slot) => slot.past);
  const closed = day.slots.filter((slot) => slot.blocked).length;
  const fullyClosed = closed === day.slots.length;
  const word = dayWord(day, pax);
  const half = closed > 0 && !fullyClosed;
  const oneDriver = day.slots.some(shortHanded);
  const marks = [word, half ? "½ fechado" : null, oneDriver ? "1 condutor" : null].filter(
    (mark): mark is string => mark !== null,
  );

  return (
    <button
      type="button"
      disabled={past}
      onClick={onTap}
      aria-current={today ? "date" : undefined}
      aria-pressed={past ? undefined : selected}
      aria-label={
        past
          ? `${day.longLabel} — já passou`
          : `${day.longLabel} — ${marks.length > 0 ? `${marks.join(", ")}. ` : ""}${day.slots.map(slotSentence).join(", ")}`
      }
      className={cn(
        // 44px floor in both directions on a phone; beside the side panel the
        // columns share what is left. `overflow-hidden` is the guarantee that
        // a cell cannot push its neighbour sideways whatever its words.
        "relative flex min-h-14 min-w-11 touch-manipulation sm:min-w-0 flex-col items-center justify-start gap-0.5 overflow-hidden rounded-lg border px-0.5 py-1 text-sm transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none disabled:cursor-not-allowed",
        past
          ? "border-transparent text-muted-foreground/40"
          : fullyClosed
            ? "border-transparent bg-muted text-muted-foreground hover:bg-muted/80"
            : "border-border bg-card hover:bg-muted/50",
        selected && "bg-primary/10 ring-2 ring-primary/60",
        anchor && "ring-foreground/70",
      )}
    >
      <span
        className={cn(
          "leading-tight",
          today && "rounded-full bg-primary px-1.5 font-semibold text-primary-foreground",
        )}
      >
        {dayNumber}
      </span>
      {past ? null : (
        <span aria-hidden className="flex flex-col items-center text-[10px] leading-tight">
          {word ? (
            <span className={cn(word.endsWith(" pax") && "text-muted-foreground")}>{word}</span>
          ) : null}
          {half ? <span className="text-muted-foreground">½ fechado</span> : null}
          {oneDriver ? <span className="text-muted-foreground">1 condutor</span> : null}
        </span>
      )}
    </button>
  );
}
