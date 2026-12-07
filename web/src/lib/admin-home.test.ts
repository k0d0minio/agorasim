import { describe, expect, it } from "vitest";

import { bookingRow, holdRow, peopleLabel } from "@/lib/admin-home";

/**
 * The admin home's "Hoje" rows — the pure shaping. The reads are typed and
 * covered by the build, per the convention in `sales.test.ts`.
 */

const LEAD = "aaaaaaaa-1111-4111-8111-111111111111";
const noCatalogue = (slug: string) => slug;

describe("peopleLabel", () => {
  it("says 1 pessoa for one and N pessoas otherwise", () => {
    expect(peopleLabel(1)).toBe("1 pessoa");
    expect(peopleLabel(4)).toBe("4 pessoas");
  });
});

describe("bookingRow", () => {
  it("shows the slug when the catalogue does not know the tour", () => {
    const row = bookingRow(
      {
        id: "b1",
        date: "2026-12-07",
        slot: "afternoon",
        experienceSlug: "gone-tour",
        partySize: 2,
        vehicleClass: "classic-van",
        status: "confirmed",
        tourRequestId: LEAD,
      },
      noCatalogue,
    );
    expect(row.tour).toBe("gone-tour");
    expect(row.time).toBe("14:00");
    expect(row.people).toBe("2 pessoas");
    expect(row.badge.label).toBe("Paga");
    expect(row.href).toBe(`/admin/sales/${LEAD}`);
  });
});

describe("holdRow", () => {
  it("leaves out the tour, the people and the link when the lead is erased", () => {
    const row = holdRow(
      {
        quoteId: "q1",
        date: "2026-12-07",
        slot: "morning",
        vehicleClass: null,
        tourRequestId: LEAD,
      },
      { experienceSlug: "sintra", partySize: 3, anonymisedAt: new Date("2026-11-01") },
      noCatalogue,
    );
    expect(row.tour).toBeNull();
    expect(row.people).toBeNull();
    expect(row.href).toBeNull();
    expect(row.badge.label).toBe("Paga");
  });
});
