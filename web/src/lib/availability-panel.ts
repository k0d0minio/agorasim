import { DRIVERS_PER_SLOT } from "@/lib/fleet";

/**
 * The Agenda's "Disponibilidade" panel, as pure rules (JAM-715).
 *
 * One panel serves one day or a stretch: Manhã Aberta / Fechada, Tarde Aberta
 * / Fechada, and Condutores 2 / 1 for each open departure. Across a stretch
 * whose days differ a control reads "Misto" until the owner sets it, and
 * "Guardar" writes only what the owner touched: a departure left alone keeps
 * each day's own status and drivers, and the note is never written.
 *
 * Pure, so the browser, the server action and the tests share it.
 */

export type Departure = "morning" | "afternoon";

export const DEPARTURES: readonly Departure[] = ["morning", "afternoon"];

/** One departure of one day, as the panel reads it. */
export type DepartureState = { open: boolean; drivers: number };

/** One day, both departures. */
export type DayState = { date: string } & Record<Departure, DepartureState>;

/** What a control shows when the selected days disagree. */
export const MIXED = "mixed";
export const MIXED_LABEL = "Misto";

export type StatusValue = "open" | "closed" | typeof MIXED;
/** `null` when the departure is open on none of the days: there is no roster to show. */
export type DriversValue = number | typeof MIXED | null;

/** What the panel shows before the owner touches anything. */
export type PanelValues = {
  status: Record<Departure, StatusValue>;
  drivers: Record<Departure, DriversValue>;
};

/** One value when every entry agrees, {@link MIXED} when they do not. */
function agreed<T>(values: T[]): T | typeof MIXED {
  return values.every((value) => value === values[0]) ? values[0] : MIXED;
}

/**
 * The panel's starting values over the selected days. The drivers are read
 * from the days the departure is open on: a closed departure sells nothing,
 * whatever its roster says.
 */
export function panelValues(days: readonly DayState[]): PanelValues {
  const status = {} as Record<Departure, StatusValue>;
  const drivers = {} as Record<Departure, DriversValue>;
  for (const departure of DEPARTURES) {
    status[departure] =
      days.length === 0
        ? "open"
        : agreed(days.map((day) => (day[departure].open ? "open" : "closed")));
    const open = days.filter((day) => day[departure].open);
    drivers[departure] =
      open.length === 0 ? null : agreed(open.map((day) => day[departure].drivers));
  }
  return { status, drivers };
}

/** The label a control shows: its value, or "Misto". */
export function valueLabel<T>(value: T | typeof MIXED, label: (value: T) => string): string {
  return value === MIXED ? MIXED_LABEL : label(value);
}

/** The controls the owner touched. Absent means untouched. */
export type PanelChanges = {
  morning?: "open" | "closed";
  afternoon?: "open" | "closed";
  morningDrivers?: number;
  afternoonDrivers?: number;
};

/** The drivers control of a departure, by the field name the form posts. */
export const DRIVERS_FIELD: Record<Departure, "morningDrivers" | "afternoonDrivers"> = {
  morning: "morningDrivers",
  afternoon: "afternoonDrivers",
};

/**
 * One write to one departure over some days: its status, and the roster when
 * the owner set one. `drivers` absent keeps each day's own.
 */
export type DepartureWrite = {
  departure: Departure;
  dates: string[];
  status: "open" | "closed";
  drivers?: number;
};

/**
 * Turn the touched controls into the per-departure writes.
 *
 * - A departure set to Fechada is closed on every day; its roster is kept.
 * - Set to Aberta, it is opened on every day, with the roster the owner set,
 *   or each day's own when the drivers were not touched.
 * - Only the drivers touched: they are written on the days the departure is
 *   open, and a closed day stays closed.
 * - Nothing touched — "Misto" left alone included: no write at all.
 */
export function panelWrites(
  days: readonly DayState[],
  changes: PanelChanges,
): DepartureWrite[] {
  const writes: DepartureWrite[] = [];
  for (const departure of DEPARTURES) {
    const status = changes[departure];
    const drivers = changes[DRIVERS_FIELD[departure]];
    if (status === "closed") {
      writes.push({ departure, dates: days.map((day) => day.date), status: "closed" });
    } else if (status === "open") {
      writes.push({
        departure,
        dates: days.map((day) => day.date),
        status: "open",
        ...(drivers === undefined ? {} : { drivers }),
      });
    } else if (drivers !== undefined) {
      const dates = days.filter((day) => day[departure].open).map((day) => day.date);
      if (dates.length > 0) writes.push({ departure, dates, status: "open", drivers });
    }
  }
  return writes;
}

/**
 * The departures a change takes off sale or cuts below the full roster — the
 * ones whose bookings the warning counts. Bookings are never cancelled.
 */
export function warnedDepartures(changes: PanelChanges): Departure[] {
  return DEPARTURES.filter(
    (departure) =>
      changes[departure] === "closed" ||
      (changes[DRIVERS_FIELD[departure]] ?? DRIVERS_PER_SLOT) < DRIVERS_PER_SLOT,
  );
}

/**
 * One paid booking, or one paid tour-quote hold, as the calendar counts it.
 * A tour quote that holds the whole day (`full_day`) sits on both departures.
 */
export type Occupant = {
  date: string;
  slot: Departure | "full_day";
  /** Its guests. */
  people: number;
};

/**
 * How many paid bookings and tour-quote holds sit on the given departures over
 * a stretch, and their guests — the day cell's "N pax" and the warning's
 * "N reservas" both read it.
 */
export function tallyOccupants(
  occupants: readonly Occupant[],
  stretch: { from: string; to: string },
  departures: readonly Departure[] = DEPARTURES,
): { bookings: number; pax: number } {
  let bookings = 0;
  let pax = 0;
  for (const occupant of occupants) {
    if (occupant.date < stretch.from || occupant.date > stretch.to) continue;
    const on =
      occupant.slot === "full_day"
        ? departures.length > 0
        : departures.includes(occupant.slot);
    if (!on) continue;
    bookings += 1;
    pax += occupant.people;
  }
  return { bookings, pax };
}
