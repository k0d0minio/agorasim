import { describe, expect, it } from "vitest";

import {
  bookingCategory,
  buildCommissionReport,
  businessMonth,
  monthLabel,
  quoteCategory,
  splitReturnedFee,
  type CommissionSource,
} from "@/lib/commission-report";

const paid = (overrides: Partial<CommissionSource>): CommissionSource => ({
  category: "tour",
  paidAt: new Date("2026-11-10T10:00:00Z"),
  amountCents: 34000,
  feeCents: 1360,
  returnedFees: [],
  ...overrides,
});

describe("businessMonth", () => {
  it("reads the month on the Lisbon calendar", () => {
    // 23:30 UTC on 31 October is still October in Lisbon (UTC+0 in winter)...
    expect(businessMonth(new Date("2026-10-31T23:30:00Z"))).toBe("2026-10");
    // ...but 23:30 UTC on 31 May is 00:30 on 1 June in Lisbon (UTC+1).
    expect(businessMonth(new Date("2026-05-31T23:30:00Z"))).toBe("2026-06");
  });

  it("names the month in Portuguese", () => {
    expect(monthLabel("2026-11")).toBe("novembro de 2026");
  });
});

describe("buildCommissionReport", () => {
  it("sums bookings and quotes by month and by category, newest month first", () => {
    const report = buildCommissionReport([
      paid({}),
      paid({ category: "wedding", amountCents: 300000, feeCents: 18000 }),
      paid({ category: "tour-quote", amountCents: 50000, feeCents: 2000 }),
      paid({ category: "event", paidAt: new Date("2026-12-02T10:00:00Z"), amountCents: 100000, feeCents: 6000 }),
    ]);

    expect(report.months.map((m) => m.month)).toEqual(["2026-12", "2026-11"]);
    const november = report.months[1];
    expect(november.byCategory.tour).toMatchObject({ count: 1, feeCents: 1360, netCents: 1360 });
    expect(november.byCategory.wedding.feeCents).toBe(18000);
    expect(november.byCategory["tour-quote"].feeCents).toBe(2000);
    expect(november.total).toMatchObject({ count: 3, paidCents: 384000, feeCents: 21360 });
    expect(report.total).toMatchObject({ count: 4, feeCents: 27360, netCents: 27360 });
  });

  it("counts a returned fee in the month of its refund, as Stripe does", () => {
    const report = buildCommissionReport([
      paid({ returnedFees: [{ at: new Date("2026-12-03T10:00:00Z"), feeCents: 680 }] }),
    ]);
    const [december, november] = report.months;
    expect(november.total).toMatchObject({ feeCents: 1360, refundedFeeCents: 0, netCents: 1360 });
    expect(december.total).toMatchObject({ count: 0, refundedFeeCents: 680, netCents: -680 });
    expect(december.byCategory.tour.refundedFeeCents).toBe(680);
    expect(report.total.netCents).toBe(680);
  });

  it("counts a payment with no fee recorded without adding it in", () => {
    const report = buildCommissionReport([paid({ feeCents: null }), paid({})]);
    expect(report.withoutFee).toBe(1);
    expect(report.months[0].withoutFee).toBe(1);
    expect(report.total).toMatchObject({ count: 1, paidCents: 34000, feeCents: 1360 });
  });

  it("is empty with nothing paid", () => {
    expect(buildCommissionReport([])).toMatchObject({ months: [], withoutFee: 0, total: { feeCents: 0 } });
  });
});

describe("splitReturnedFee", () => {
  const nov = new Date("2026-11-20T10:00:00Z");
  const dec = new Date("2026-12-05T10:00:00Z");

  it("shares the fee out across the refunds in proportion, adding up to the total", () => {
    const parts = splitReturnedFee(
      1001,
      [
        { refundedAt: dec, amountCents: 20000 },
        { refundedAt: nov, amountCents: 10000 },
      ],
      dec,
    );
    expect(parts).toEqual([
      { at: nov, feeCents: 334 },
      { at: dec, feeCents: 667 },
    ]);
  });

  it("puts the whole fee on the fallback date when the ledger has no row", () => {
    expect(splitReturnedFee(680, [], nov)).toEqual([{ at: nov, feeCents: 680 }]);
  });

  it("returns nothing when no fee went back", () => {
    expect(splitReturnedFee(0, [{ refundedAt: nov, amountCents: 500 }], nov)).toEqual([]);
  });
});

describe("categories", () => {
  it("tells a site booking from one paid by an emailed link", () => {
    expect(bookingCategory({ paymentLinkTokenHash: null })).toBe("tour");
    expect(bookingCategory({ paymentLinkTokenHash: "hash" })).toBe("tour-link");
  });

  it("files a quote by its tour hold or its lead, and never guesses without a lead", () => {
    expect(quoteCategory(true, null)).toBe("tour-quote");
    expect(quoteCategory(false, "wedding")).toBe("wedding");
    expect(quoteCategory(false, "event")).toBe("event");
    expect(quoteCategory(false, null)).toBe("event-unknown");
  });
});
