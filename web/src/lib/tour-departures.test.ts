import { describe, expect, it, vi } from "vitest";

/**
 * The departures each tour runs (JAM-702): Óbidos leaves in the morning only,
 * Rural Saloia in the morning and the afternoon. One rule, `tourRunsDeparture`
 * in `lib/fleet.ts`, read by the browser picker and by the server's re-check.
 *
 * No availability row is stored in these tests, so every departure is open:
 * a refusal here is the tour's, not the calendar's.
 */
vi.mock("@/db", async () => {
  const schema = await vi.importActual<typeof import("@/db/schema")>("@/db/schema");
  const chain = {
    select: () => chain,
    from: () => chain,
    where: () => chain,
    limit: async () => [],
  };
  return { ...schema, db: chain };
});

const { tourRunsDeparture, slotFitsParty, FLEET_SIZE } = await import("@/lib/fleet");
const { checkSlotAvailable, describeSlot, fitsParty } = await import("@/lib/availability");
const { departureUsable } = await import("@/components/booking-date-picker");

const OBIDOS = "obidos-medieval-villages";
const SALOIA = "rural-saloia";
const today = "2026-08-10";
const date = "2026-08-15";

describe("tourRunsDeparture", () => {
  it("runs Óbidos in the morning only", () => {
    expect(tourRunsDeparture(OBIDOS, "morning")).toBe(true);
    expect(tourRunsDeparture(OBIDOS, "afternoon")).toBe(false);
  });

  it("runs Rural Saloia in the morning and the afternoon", () => {
    expect(tourRunsDeparture(SALOIA, "morning")).toBe(true);
    expect(tourRunsDeparture(SALOIA, "afternoon")).toBe(true);
  });

  it("keeps both departures for a tour the map does not name", () => {
    expect(tourRunsDeparture("some-other-tour", "afternoon")).toBe(true);
  });
});

describe("slotFitsParty, per departure", () => {
  const free = { driversLeft: 2, vehiclesLeft: FLEET_SIZE, openSeats: {} };

  it("does not fit Óbidos on the afternoon", () => {
    expect(slotFitsParty({ ...free, slot: "morning" }, OBIDOS, 2)).toBe(true);
    expect(slotFitsParty({ ...free, slot: "afternoon" }, OBIDOS, 2)).toBe(false);
    expect(slotFitsParty({ ...free, slot: "afternoon" }, OBIDOS, 2, "public")).toBe(false);
  });

  it("fits Rural Saloia on both departures", () => {
    expect(slotFitsParty({ ...free, slot: "morning" }, SALOIA, 2)).toBe(true);
    expect(slotFitsParty({ ...free, slot: "afternoon" }, SALOIA, 2)).toBe(true);
  });
});

describe("departureUsable (the browser picker)", () => {
  const slot = (name: "morning" | "afternoon") => ({
    slot: name,
    driversLeft: 2,
    vehiclesLeft: FLEET_SIZE,
    openSeats: {},
  });

  it("offers Óbidos the morning only", () => {
    expect(departureUsable(slot("morning"), OBIDOS, 2, "public")).toBe(true);
    expect(departureUsable(slot("afternoon"), OBIDOS, 2, "public")).toBe(false);
    expect(departureUsable(slot("afternoon"), OBIDOS)).toBe(false);
  });

  it("offers Rural Saloia both departures", () => {
    expect(departureUsable(slot("morning"), SALOIA, 2, "public")).toBe(true);
    expect(departureUsable(slot("afternoon"), SALOIA, 2, "public")).toBe(true);
  });
});

describe("fitsParty, per departure", () => {
  for (const audience of ["online", "team"] as const) {
    const open = (name: "morning" | "afternoon") =>
      describeSlot({ date, slot: name, row: undefined, today, audience });

    it(`refuses Óbidos on the afternoon as unavailable (${audience})`, () => {
      expect(fitsParty(open("afternoon"), OBIDOS, 2)).toEqual({
        ok: false,
        reason: "unavailable",
      });
      expect(fitsParty(open("morning"), OBIDOS, 2).ok).toBe(true);
    });

    it(`accepts Rural Saloia on the afternoon (${audience})`, () => {
      expect(fitsParty(open("afternoon"), SALOIA, 2).ok).toBe(true);
    });
  }
});

describe("checkSlotAvailable, per departure", () => {
  for (const audience of ["online", "team"] as const) {
    it(`refuses an Óbidos afternoon submission (${audience})`, async () => {
      for (const mode of ["public", "private"] as const) {
        expect(
          await checkSlotAvailable({
            experienceSlug: OBIDOS,
            date,
            slot: "afternoon",
            partySize: 2,
            mode,
            today,
            audience,
          }),
        ).toEqual({ ok: false, reason: "unavailable" });
      }
    });

    it(`accepts Óbidos on the morning and Rural Saloia on the afternoon (${audience})`, async () => {
      const obidos = await checkSlotAvailable({
        experienceSlug: OBIDOS,
        date,
        slot: "morning",
        partySize: 2,
        today,
        audience,
      });
      const saloia = await checkSlotAvailable({
        experienceSlug: SALOIA,
        date,
        slot: "afternoon",
        partySize: 2,
        today,
        audience,
      });
      expect(obidos.ok).toBe(true);
      expect(saloia.ok).toBe(true);
    });
  }
});
