import { describe, expect, it } from "vitest";

import {
  buildCommissionReport,
  businessMonth,
  monthLabel,
  type CommissionSource,
} from "@/lib/commission-report";

const paid = (overrides: Partial<CommissionSource>): CommissionSource => ({
  category: "tour",
  paidAt: new Date("2026-11-10T10:00:00Z"),
  amountCents: 34000,
  feeCents: 1360,
  refundedFeeCents: 0,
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

  it("takes the commission given back with a refund off the month of the payment", () => {
    const report = buildCommissionReport([paid({ feeCents: 1360, refundedFeeCents: 680 })]);
    expect(report.months[0].total).toMatchObject({
      feeCents: 1360,
      refundedFeeCents: 680,
      netCents: 680,
    });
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
