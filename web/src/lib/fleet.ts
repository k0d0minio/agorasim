/**
 * The fleet, and the two things it is scarce in: **drivers and cars**.
 *
 * This is the correction AGORA-012 exists for. The booking engine used to model
 * a calendar *per tour* — opening a Saturday morning for Rural Saloia said
 * nothing about Óbidos, and both tours could sell the same morning to different
 * people. That is not the business. Diogo & Rita are **two drivers across four
 * classic cars** (info PDF §1.5): at most two tours can leave at once, in either
 * of the two daily slots, *across the whole offer*. A Rural Saloia booking at
 * 10:00 consumes a driver the Óbidos tour can no longer use.
 *
 * So capacity is a pair of pools per (day, departure):
 *
 * - **Drivers** — how many tours can leave at all. Two, and Rita can say fewer
 *   for a given departure from the calendar.
 * - **Vehicles** — which car the party actually needs, by class. Three small
 *   classics carry 3 guests each, the VW T3 carries 8, the modern van carries
 *   6, and the Óbidos route runs in a non-classic touring vehicle (§2.6) so
 *   that it consumes a driver **without** ever taking a classic off the Saloia
 *   routes.
 *
 * **One booking is one driver and one vehicle — except a party of 9 to 14**
 * (JAM-692, Diogo 13/11 and 27/11). Up to 8 guests need one driver; more than
 * 8 ride in the VW T3 *and* the modern van, on both drivers: 8 + 6 = 14, the
 * team's stated maximum, with no third driver. Such a booking keeps
 * `classic-van` as its class and takes the modern van as its second car
 * ({@link needsSecondCar}); it is never an open car others join.
 *
 * **A per-person booking shares its car; a group booking does not.** Diogo
 * sells an *open* group tour — other people can join the same car — and a
 * private one (feedback round 1, 2026-10-12). So a `public` booking joins a car
 * of the same tour on the same departure that already carries `public` guests,
 * when that car has the seats, and opens a car only when none has room
 * ({@link joinableCar}). A `private` booking takes its car whole, as every
 * booking did before. One car is still one driver, however many parties ride
 * in it.
 *
 * **The open group rides in the VW T3** (JAM-290, feedback round 2,
 * 2026-11-12). The car a `public` party opens on a classic route is the van
 * while it is free: eight guests and one driver, where three small classics
 * used to send both drivers out for two couples and refuse the third. With the
 * VW out — full, or with a private group — the second driver takes a small
 * classic for a party of up to three, or the 6-seat modern van for a party of
 * four to six (JAM-692, {@link carToOpen}).
 *
 * **Deliberately pure.** No `server-only`, no imports: the availability engine
 * runs this server-side to decide what may be sold, and the booking form runs
 * the same functions in the browser to grey out what cannot be — same data,
 * same rule, no drift. `lib/pricing.ts` is pure for exactly the same reason.
 */

/**
 * What kind of vehicle a booking needs.
 *
 * A class, not a registration plate: which of the three small classics goes
 * out is Diogo's call on the morning, and a booking engine that assigned
 * "the 2CV" would be inventing a decision nobody asked it to make. What it has
 * to get right is that a fourth party of three cannot be sold a small classic
 * when only three exist.
 */
export type VehicleClass = "classic-small" | "classic-van" | "modern-van" | "touring";

/**
 * Every class, in the order the admin lists them. Also the database enum
 * `vehicle_class` (`db/schema.ts`): a new class here needs a migration that
 * adds the value (`drizzle/0048_modern_van.sql`).
 */
export const VEHICLE_CLASSES = [
  "classic-small",
  "classic-van",
  "modern-van",
  "touring",
] as const satisfies readonly VehicleClass[];

export function isVehicleClass(value: unknown): value is VehicleClass {
  return (VEHICLE_CLASSES as readonly string[]).includes(value as string);
}

/** One car on the road, as the team would name it. */
export type Vehicle = {
  id: string;
  /**
   * What it is called out loud — the admin calendar's legend reads this, and
   * only the admin calendar does, so it is written in Portuguese like the rest
   * of that console. Four of the six are proper nouns and read the same in
   * either language.
   */
  name: string;
  class: VehicleClass;
  /** Guests it carries. Everyone counts, infants included: the cars are small. */
  seats: number;
};

/**
 * The real fleet (info PDF §1.5, §2.6; the modern van, Diogo 13/11 and 27/11).
 *
 * The modern van is the second driver's car when the VW T3 is full or out
 * (JAM-692). It is not a classic and the site does not show it; its model is
 * not in the sources, so it is named by what it is until Diogo says.
 *
 * The touring vehicle's exact seat count is not in the sources either. It is
 * recorded at the VW's 8, the most one driver takes, rather than at a number
 * nobody gave us; a party above it on Óbidos is refused.
 */
export const FLEET: readonly Vehicle[] = [
  { id: "citroen-2cv", name: "Citroën 2CV", class: "classic-small", seats: 3 },
  { id: "renault-4l", name: "Renault 4L", class: "classic-small", seats: 3 },
  { id: "fiat-600", name: "Fiat 600", class: "classic-small", seats: 3 },
  { id: "vw-t3", name: "VW T3", class: "classic-van", seats: 8 },
  { id: "modern-van", name: "Carrinha moderna", class: "modern-van", seats: 6 },
  { id: "touring", name: "Viatura de turismo", class: "touring", seats: 8 },
];

/** How many of each class exist. The denominator of every vehicle pool. */
export const FLEET_SIZE: Record<VehicleClass, number> = VEHICLE_CLASSES.reduce(
  (sizes, vehicleClass) => {
    sizes[vehicleClass] = FLEET.filter((car) => car.class === vehicleClass).length;
    return sizes;
  },
  { "classic-small": 0, "classic-van": 0, "modern-van": 0, touring: 0 } as Record<VehicleClass, number>,
);

/** The most guests one vehicle of a class can carry. */
export const CLASS_SEATS: Record<VehicleClass, number> = VEHICLE_CLASSES.reduce(
  (seats, vehicleClass) => {
    seats[vehicleClass] = Math.max(
      0,
      ...FLEET.filter((car) => car.class === vehicleClass).map((car) => car.seats),
    );
    return seats;
  },
  { "classic-small": 0, "classic-van": 0, "modern-van": 0, touring: 0 } as Record<VehicleClass, number>,
);

/**
 * "2 clássicos, 1 T3" — the admin calendar's words for each class.
 *
 * Both forms per class, because Portuguese agrees in number and "2 clássico"
 * is not a sentence. `T3` is the van's name rather than a word, so it does not
 * inflect; `carrinha` is the modern van the second driver takes (JAM-692);
 * `turismo` is the class of the non-classic touring vehicle (§2.6).
 */
export const CLASS_WORDS: Record<VehicleClass, { one: string; many: string }> = {
  "classic-small": { one: "clássico", many: "clássicos" },
  "classic-van": { one: "T3", many: "T3" },
  "modern-van": { one: "carrinha", many: "carrinhas" },
  touring: { one: "turismo", many: "turismos" },
};

/**
 * One booking's car, as the calendar's shared-car heading names it: the vans
 * wear their names; a small classic stays "clássico", because which of the
 * three goes out is Diogo's call.
 */
export function carName(vehicleClass: VehicleClass): string {
  return vehicleClass === "classic-van"
    ? "VW T3"
    : vehicleClass === "modern-van"
      ? "Carrinha moderna"
      : CLASS_WORDS[vehicleClass].one;
}

/**
 * Drivers on a normal departure. **Two, business-wide** — not two per tour.
 *
 * Rita can lower it for one departure from the calendar (someone is at a
 * wedding, someone is ill). She cannot raise it: Diogo and Rita are the two
 * drivers, and two drivers carry the team's whole maximum of 14 (JAM-692).
 */
export const DRIVERS_PER_SLOT = 2;

/** The ceiling any roster write stops at. See {@link DRIVERS_PER_SLOT}. */
export const MAX_DRIVERS_PER_SLOT = DRIVERS_PER_SLOT;

/**
 * The most guests one driver takes: **8**, the VW T3's seats. Up to this a
 * booking is one driver and one car; above it, two of each (JAM-692).
 */
export const MAX_PARTY_ONE_DRIVER = CLASS_SEATS["classic-van"];

/**
 * The car the second driver takes beside the VW T3 for a party above
 * {@link MAX_PARTY_ONE_DRIVER}: the modern van.
 */
export const SECOND_CAR: VehicleClass = "modern-van";

/**
 * The largest party the site sells online: **14**, the VW T3's 8 and the
 * modern van's 6 on both drivers (Diogo 13/11 and 27/11, JAM-692).
 *
 * Whether a party above 8 should book online or go to the enquiry form is
 * Jamie's call with the client; until then it books online. Above 14 the form
 * points at the enquiry form.
 */
export const MAX_PARTY_ONLINE = MAX_PARTY_ONE_DRIVER + CLASS_SEATS[SECOND_CAR];

// ---------------------------------------------------------------------------
// Which car a tour needs
// ---------------------------------------------------------------------------

/**
 * What a route is driven in. `classic` is the Saloia offer — the cars *are*
 * the experience; `touring` is Óbidos, which departs from Lisbon in a
 * comfortable non-classic vehicle (§2.6) and so never touches the classics.
 */
export type RouteKind = "classic" | "touring";

/**
 * Routes that are not driven in the classic cars, by slug.
 *
 * A set rather than a column on the catalogue: which vehicle a route needs is
 * a fact about the road to Óbidos, not something the catalogue editor should
 * be able to change from a phone and accidentally re-point at the 2CV. A route
 * this set does not name is a classic-car route, which is the whole of the
 * Saloia offer and the safe default — it consumes the scarcer pool.
 */
export const TOURING_ROUTES: ReadonlySet<string> = new Set(["obidos-medieval-villages"]);

export function routeKindOf(experienceSlug: string): RouteKind {
  return TOURING_ROUTES.has(experienceSlug) ? "touring" : "classic";
}

/**
 * The departures a tour runs, by slug (JAM-702): Óbidos leaves in the morning
 * only. A tour this map does not name runs both departures.
 *
 * One rule for the browser and the server, like {@link slotFitsParty}: the
 * picker hides a departure this says no to, and the checkout refuses it.
 * Óbidos afternoon bookings already made keep their labels in
 * `content/logistics.ts`.
 */
export const TOUR_DEPARTURES: Readonly<Record<string, readonly string[]>> = {
  "obidos-medieval-villages": ["morning"],
};

/** Whether this tour runs this departure ({@link TOUR_DEPARTURES}). */
export function tourRunsDeparture(experienceSlug: string, slot: string): boolean {
  const departures = TOUR_DEPARTURES[experienceSlug];
  return departures ? departures.includes(slot) : true;
}

/**
 * The vehicle a booking needs, or exactly why it cannot have one.
 *
 * `secondCar` is set only for a party above {@link MAX_PARTY_ONE_DRIVER}: the
 * modern van the second driver takes beside the VW T3. Such a booking needs
 * two drivers and both cars free.
 */
export type VehicleAssignment =
  | { ok: true; vehicleClass: VehicleClass; secondCar?: VehicleClass }
  | { ok: false; reason: "empty-party" }
  | { ok: false; reason: "party-too-large"; max: number };

/**
 * Which car this party needs on this route — the smallest that carries it.
 *
 * Up to three guests take one small classic, four to eight take the T3, and
 * nine to fourteen take the T3 and the modern van on both drivers (JAM-692).
 * Above fourteen is refused. Óbidos takes the touring vehicle whatever the
 * party size, up to its seats, which is what stops it depleting the classic
 * fleet.
 *
 * This is the whole answer for a `private` party. A `public` party that opens
 * a car asks {@link carToOpen}, which starts from this answer.
 *
 * Party size is *everyone*, infants included — an infant occupies a seat in a
 * 2CV exactly as much as an adult does.
 */
export function assignVehicle(
  experienceSlug: string,
  partySize: number,
): VehicleAssignment {
  if (!Number.isInteger(partySize) || partySize < 1) {
    return { ok: false, reason: "empty-party" };
  }
  if (partySize > MAX_PARTY_ONLINE) {
    return { ok: false, reason: "party-too-large", max: MAX_PARTY_ONLINE };
  }
  if (routeKindOf(experienceSlug) === "touring") {
    return partySize <= CLASS_SEATS.touring
      ? { ok: true, vehicleClass: "touring" }
      : { ok: false, reason: "party-too-large", max: CLASS_SEATS.touring };
  }
  if (partySize <= CLASS_SEATS["classic-small"]) {
    return { ok: true, vehicleClass: "classic-small" };
  }
  if (partySize <= MAX_PARTY_ONE_DRIVER) return { ok: true, vehicleClass: "classic-van" };
  return { ok: true, vehicleClass: "classic-van", secondCar: SECOND_CAR };
}

/** Whether a party this size needs both drivers: the VW T3 and the modern van. */
export function needsSecondCar(experienceSlug: string, partySize: number): boolean {
  const assignment = assignVehicle(experienceSlug, partySize);
  return assignment.ok && assignment.secondCar !== undefined;
}

/** Drivers a booking with this assignment takes: two with a second car, else one. */
export function driversFor(assignment: { secondCar?: VehicleClass }): number {
  return assignment.secondCar ? 2 : 1;
}

/**
 * Whether the drivers and cars left on a departure carry this assignment: a
 * driver per car, and every car it names free.
 */
export function poolsCarry(
  free: { driversLeft: number; vehiclesLeft: VehicleCounts },
  assignment: { vehicleClass: VehicleClass; secondCar?: VehicleClass },
): boolean {
  if (free.driversLeft < driversFor(assignment)) return false;
  if (free.vehiclesLeft[assignment.vehicleClass] < 1) return false;
  return !assignment.secondCar || free.vehiclesLeft[assignment.secondCar] > 0;
}

// ---------------------------------------------------------------------------
// Pools
// ---------------------------------------------------------------------------

/** A count per vehicle class — free ones, or committed ones. */
export type VehicleCounts = Record<VehicleClass, number>;

/** A fresh all-zero tally. Never share one: callers add to it. */
export function noVehicles(): VehicleCounts {
  return { "classic-small": 0, "classic-van": 0, "modern-van": 0, touring: 0 };
}

/** `a - b` per class, floored at zero. What is left of a pool. */
export function remainingVehicles(
  fleet: VehicleCounts,
  used: VehicleCounts,
): VehicleCounts {
  const left = noVehicles();
  for (const vehicleClass of VEHICLE_CLASSES) {
    left[vehicleClass] = Math.max(0, fleet[vehicleClass] - used[vehicleClass]);
  }
  return left;
}

/** Whether any vehicle at all is free. */
export function anyVehicleFree(free: VehicleCounts): boolean {
  return VEHICLE_CLASSES.some((vehicleClass) => free[vehicleClass] > 0);
}

// ---------------------------------------------------------------------------
// Open cars — the per-person tour, shared
// ---------------------------------------------------------------------------

/**
 * Which half of the price list a party buys from, and so whether it shares.
 *
 * `public` is the open group tour, priced per person: it rides with other
 * `public` parties of the same tour. `private` is the group tour: a car of its
 * own. The same two words as `BookingMode` in `lib/pricing.ts`, restated
 * because this file imports nothing.
 */
export type SeatingMode = "public" | "private";

/**
 * One open car on a departure: a car that carries `public` parties of one tour.
 *
 * Its id is `bookings.shared_car_id`, the label its parties have in common. A
 * car is not a row of its own, so what it carries is the sum of the parties
 * that wear its id.
 */
export type OpenCar = {
  id: string;
  /** The tour it drives. A party on another route never rides in it. */
  experienceSlug: string;
  vehicleClass: VehicleClass;
  /** Guests already aboard, infants included — they take a seat like anyone. */
  seatsTaken: number;
};

/** Seats an open car can still sell. Never negative. */
export function freeSeats(car: Pick<OpenCar, "vehicleClass" | "seatsTaken">): number {
  return Math.max(0, CLASS_SEATS[car.vehicleClass] - car.seatsTaken);
}

/**
 * The open car a `public` party joins, or `null` when no car of its tour has
 * room for the whole party.
 *
 * The tightest fit wins: a couple joins the 2CV with one guest aboard before
 * the T3 with four, so the T3's seats stay for a party only the T3 can take.
 * Ties go to the lower id, so the server and a test agree on which car.
 * A party is never split across two cars.
 */
export function joinableCar<Car extends OpenCar>(
  cars: readonly Car[],
  experienceSlug: string,
  partySize: number,
): Car | null {
  let best: Car | null = null;
  for (const car of cars) {
    if (car.experienceSlug !== experienceSlug) continue;
    const free = freeSeats(car);
    if (free < partySize) continue;
    if (!best) {
      best = car;
      continue;
    }
    const bestFree = freeSeats(best);
    if (free < bestFree || (free === bestFree && car.id < best.id)) best = car;
  }
  return best;
}

/**
 * The car a party opens on a departure when it joins none — the one place the
 * rule is written, for the checkout, the browser and "Mudar de carro" alike.
 *
 * A `private` party takes the smallest car that carries it
 * ({@link assignVehicle}). A `public` party on a classic route opens, in
 * Diogo's order (JAM-290, JAM-692):
 *
 * 1. the VW T3 while it is free — eight seats and one driver;
 * 2. else, with the second driver, a small classic for a party of up to
 *    three — "or a small classic if the van is not needed" (Diogo);
 * 3. else the modern van, for up to six: a party of four to six, or a party
 *    of up to three once the small classics are out.
 *
 * A party that none of those carries is still assigned the VW, and the caller
 * finds none free. A party of 9 to 14 takes the VW and the modern van whatever
 * its mode: it fills both cars, so there is nothing to share.
 *
 * `vehiclesLeft` is what is free on the departure. The answer is a class, not
 * a promise: the caller still checks that a driver and a car of it are free.
 */
export function carToOpen(
  experienceSlug: string,
  partySize: number,
  mode: SeatingMode,
  vehiclesLeft: VehicleCounts,
): VehicleAssignment {
  const assignment = assignVehicle(experienceSlug, partySize);
  if (!assignment.ok || mode !== "public") return assignment;
  if (routeKindOf(experienceSlug) !== "classic" || assignment.secondCar) return assignment;
  if (vehiclesLeft["classic-van"] > 0) return { ok: true, vehicleClass: "classic-van" };
  const small = partySize <= CLASS_SEATS["classic-small"];
  if (small && vehiclesLeft["classic-small"] > 0) {
    return { ok: true, vehicleClass: "classic-small" };
  }
  if (vehiclesLeft[SECOND_CAR] > 0 && partySize <= CLASS_SEATS[SECOND_CAR]) {
    return { ok: true, vehicleClass: SECOND_CAR };
  }
  return small
    ? { ok: true, vehicleClass: "classic-small" }
    : { ok: true, vehicleClass: "classic-van" };
}

/**
 * The most seats one open car of each tour can still sell — what a guest's
 * browser needs to know about the open cars, and all it is told.
 *
 * A party fits an open car when it fits the emptiest one, so the largest
 * figure per tour answers the browser's question without a car id or a
 * stranger's party size in the payload. Tours with no free seat are left out.
 */
export function mostOpenSeats(cars: readonly OpenCar[]): Record<string, number> {
  const most: Record<string, number> = {};
  for (const car of cars) {
    const free = freeSeats(car);
    if (free > (most[car.experienceSlug] ?? 0)) most[car.experienceSlug] = free;
  }
  return most;
}

/**
 * Whether a departure with these pools free can take this party on this route.
 *
 * Shared by both sides on purpose: the server decides what may be sold with
 * it, and the browser greys out the days that would say no with the very same
 * function, over the very same numbers from the public payload. The two cannot
 * disagree about a Saturday because there is only one rule.
 *
 * A `public` party also fits when an open car of its tour has the seats
 * ({@link mostOpenSeats}) — it rides there and needs no driver or car of its
 * own. Otherwise it needs a driver per car {@link carToOpen} names, and those
 * cars ({@link poolsCarry}): two of each for a party of 9 to 14. `mode`
 * defaults to `private`, the stricter answer, so a caller that does not say
 * never sells a seat in a stranger's car.
 *
 * Where `free.slot` names the departure, a tour that does not run it
 * ({@link tourRunsDeparture}) never fits.
 */
export function slotFitsParty(
  free: {
    slot?: string;
    driversLeft: number;
    vehiclesLeft: VehicleCounts;
    openSeats?: Readonly<Record<string, number>>;
  },
  experienceSlug: string,
  partySize: number,
  mode: SeatingMode = "private",
): boolean {
  if (free.slot !== undefined && !tourRunsDeparture(experienceSlug, free.slot)) return false;
  const assignment = carToOpen(experienceSlug, partySize, mode, free.vehiclesLeft);
  if (!assignment.ok) return false;
  if (
    mode === "public" &&
    !assignment.secondCar &&
    (free.openSeats?.[experienceSlug] ?? 0) >= partySize
  ) {
    return true;
  }
  return poolsCarry(free, assignment);
}

/**
 * Where the team may move one `public` party on its own departure — "Mudar de
 * carro" on the day sheet.
 *
 * - `join`: the other open cars of its tour with room for the whole party.
 * - `newCarClass`: the car a new car would be ({@link carToOpen}: the VW T3
 *   while it is free, else a small classic for up to three, else the modern
 *   van for up to six), or null when the
 *   party cannot open one. It can when a driver and a car of that class are
 *   free, and the party is not alone in its car already (alone, a new car
 *   changes nothing but the label).
 * - `canOpenNew`: whether `newCarClass` names a car.
 *
 * Pure, so the day sheet offers exactly what the server action accepts.
 */
export function carChoices<Car extends OpenCar>(options: {
  cars: readonly Car[];
  /** The party being moved, in the car it rides in now. */
  party: { sharedCarId: string; experienceSlug: string; partySize: number };
  free: { driversLeft: number; vehiclesLeft: VehicleCounts };
}): { join: Car[]; canOpenNew: boolean; newCarClass: VehicleClass | null } {
  const { cars, party, free } = options;
  const current = cars.find((car) => car.id === party.sharedCarId);
  const join = cars.filter(
    (car) =>
      car.id !== party.sharedCarId &&
      car.experienceSlug === party.experienceSlug &&
      freeSeats(car) >= party.partySize,
  );
  const assignment = carToOpen(
    party.experienceSlug,
    party.partySize,
    "public",
    free.vehiclesLeft,
  );
  const alone = !current || current.seatsTaken <= party.partySize;
  const newCarClass =
    assignment.ok && !assignment.secondCar && !alone && poolsCarry(free, assignment)
      ? assignment.vehicleClass
      : null;
  return { join, canOpenNew: newCarClass !== null, newCarClass };
}
