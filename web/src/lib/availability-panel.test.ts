import { describe, expect, it } from "vitest";

import {
  MIXED,
  MIXED_LABEL,
  panelValues,
  panelWrites,
  tallyOccupants,
  valueLabel,
  warnedDepartures,
  type DayState,
} from "@/lib/availability-panel";

/** A day with each departure given as open/closed and its drivers. */
function day(
  date: string,
  morning: [boolean, number] = [true, 2],
  afternoon: [boolean, number] = [true, 2],
): DayState {
  return {
    date,
    morning: { open: morning[0], drivers: morning[1] },
    afternoon: { open: afternoon[0], drivers: afternoon[1] },
  };
}

describe("panelWrites", () => {
  it("(a) closing the morning does not reopen a closed afternoon", () => {
    const days = [day("2027-01-30", [true, 2], [false, 2])];
    const writes = panelWrites(days, { morning: "closed" });
    expect(writes).toEqual([
      { departure: "morning", dates: ["2027-01-30"], status: "closed" },
    ]);
    expect(writes.some((write) => write.departure === "afternoon")).toBe(false);
  });

  it("(b) a mixed range keeps the untouched departure's state and drivers on every day", () => {
    const days = [
      day("2027-01-30", [true, 1], [true, 2]),
      day("2027-01-31", [false, 2], [true, 2]),
      day("2027-02-01", [true, 2], [true, 2]),
    ];
    // The morning reads "Misto" and is left alone; only the afternoon is set.
    expect(panelValues(days).status.morning).toBe(MIXED);
    const writes = panelWrites(days, { afternoon: "closed" });
    expect(writes).toEqual([
      {
        departure: "afternoon",
        dates: ["2027-01-30", "2027-01-31", "2027-02-01"],
        status: "closed",
      },
    ]);
  });

  it("(b) drivers set on a mixed departure are written only where it is open", () => {
    const days = [
      day("2027-01-30", [true, 2]),
      day("2027-01-31", [false, 2]),
      day("2027-02-01", [true, 2]),
    ];
    expect(panelWrites(days, { morningDrivers: 1 })).toEqual([
      { departure: "morning", dates: ["2027-01-30", "2027-02-01"], status: "open", drivers: 1 },
    ]);
  });

  it("(c) one driver on an open departure leaves the other departure alone", () => {
    const days = [day("2027-01-30", [true, 2], [true, 1])];
    expect(panelWrites(days, { morningDrivers: 1 })).toEqual([
      { departure: "morning", dates: ["2027-01-30"], status: "open", drivers: 1 },
    ]);
  });

  it("opens a departure without resetting each day's drivers", () => {
    const days = [day("2027-01-30", [false, 1]), day("2027-01-31", [false, 2])];
    const [write] = panelWrites(days, { morning: "open" });
    expect(write).toEqual({
      departure: "morning",
      dates: ["2027-01-30", "2027-01-31"],
      status: "open",
    });
    expect(write).not.toHaveProperty("drivers");
  });

  it("writes nothing when nothing was touched", () => {
    expect(panelWrites([day("2027-01-30")], {})).toEqual([]);
  });

  it("never carries a note", () => {
    for (const write of panelWrites([day("2027-01-30")], {
      morning: "closed",
      afternoonDrivers: 1,
    })) {
      expect(write).not.toHaveProperty("note");
    }
  });
});

describe("panelValues — Misto", () => {
  it("shows Misto where the selected days differ, and the value where they agree", () => {
    const values = panelValues([
      day("2027-01-30", [true, 1], [false, 2]),
      day("2027-02-02", [true, 2], [false, 2]),
    ]);
    expect(values.status.morning).toBe("open");
    expect(values.drivers.morning).toBe(MIXED);
    expect(valueLabel(values.drivers.morning, String)).toBe(MIXED_LABEL);
    expect(MIXED_LABEL).toBe("Misto");
    expect(values.status.afternoon).toBe("closed");
    // Closed on every day: no roster to show.
    expect(values.drivers.afternoon).toBeNull();
  });
});

describe("warnedDepartures", () => {
  it("warns on a departure closed or cut to one driver", () => {
    expect(warnedDepartures({ morning: "closed" })).toEqual(["morning"]);
    expect(warnedDepartures({ afternoonDrivers: 1 })).toEqual(["afternoon"]);
    expect(warnedDepartures({ morning: "open", morningDrivers: 2 })).toEqual([]);
  });
});

describe("tallyOccupants", () => {
  const occupants = [
    { date: "2027-01-30", slot: "morning" as const, people: 4 },
    { date: "2027-01-30", slot: "afternoon" as const, people: 2 },
    { date: "2027-02-01", slot: "full_day" as const, people: 6 },
  ];

  it("counts the guests of a day for the cell", () => {
    expect(tallyOccupants(occupants, { from: "2027-01-30", to: "2027-01-30" }).pax).toBe(6);
  });

  it("counts the bookings on the warned departures across months", () => {
    expect(
      tallyOccupants(occupants, { from: "2027-01-30", to: "2027-02-02" }, ["morning"]),
    ).toEqual({ bookings: 2, pax: 10 });
  });
});
