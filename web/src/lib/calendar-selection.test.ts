import { describe, expect, it } from "vitest";

import { afterTap, selectedDays, stretchOf } from "@/lib/calendar-selection";

/** Two taps, as the calendar makes them. */
function twoTaps(first: string, second: string) {
  const selection = afterTap(afterTap(null, first), second);
  if (!selection) throw new Error("the second tap cleared the selection");
  return selection;
}

describe("the selection from two taps", () => {
  it("selects one day on the first tap", () => {
    const selection = afterTap(null, "2027-01-30");
    expect(selection).toEqual({ anchor: "2027-01-30", end: null });
    expect(selectedDays(selection!)).toEqual(["2027-01-30"]);
  });

  it("selects every day between two days in different months", () => {
    const days = selectedDays(twoTaps("2027-01-30", "2027-02-02"));
    expect(days).toEqual(["2027-01-30", "2027-01-31", "2027-02-01", "2027-02-02"]);
    expect(days).toHaveLength(4);
  });

  it("gives the same days when the second tap falls before the first", () => {
    const selection = twoTaps("2027-02-02", "2027-01-30");
    expect(stretchOf(selection)).toEqual({ from: "2027-01-30", to: "2027-02-02" });
    expect(selectedDays(selection)).toHaveLength(4);
  });

  it("clears a lone day tapped again", () => {
    expect(afterTap({ anchor: "2027-01-30", end: null }, "2027-01-30")).toBeNull();
  });

  it("clears a stretch when a day inside it is tapped", () => {
    const selection = twoTaps("2027-01-30", "2027-02-02");
    expect(afterTap(selection, "2027-01-31")).toBeNull();
    expect(afterTap(selection, "2027-02-02")).toBeNull();
  });

  it("starts again from a day tapped outside a stretch", () => {
    const selection = twoTaps("2027-01-30", "2027-02-02");
    expect(afterTap(selection, "2027-02-10")).toEqual({ anchor: "2027-02-10", end: null });
  });

  it("crosses a year", () => {
    expect(selectedDays(twoTaps("2026-12-30", "2027-01-02"))).toEqual([
      "2026-12-30",
      "2026-12-31",
      "2027-01-01",
      "2027-01-02",
    ]);
  });
});
