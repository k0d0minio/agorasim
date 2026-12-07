import { describe, expect, it } from "vitest";
import {
  featureRequestPriorityEnum,
  featureRequestStatusEnum,
  requestStatusEnum,
} from "@/db/schema";
import {
  FEATURE_REQUEST_PRIORITIES,
  FEATURE_REQUEST_STATUSES,
  REQUEST_STATUSES,
  auditDetails,
  bookingDisplayMeta,
  bookingDisplayStatus,
  formatDate,
  paymentCommissionLabel,
  formatRelativeTime,
  requestStatusFromParam,
  requestStatusMeta,
  requestStatusParam,
} from "./admin-format";

describe("formatDate", () => {
  it("formats a Date the pt-PT way — day, month, year", () => {
    // Constructed from local parts, so the assertion holds in any timezone.
    expect(formatDate(new Date(2026, 6, 31))).toBe("31/07/2026");
  });

  it("zero-pads single-digit days and months", () => {
    expect(formatDate(new Date(2026, 0, 5))).toBe("05/01/2026");
  });

  it("accepts a timestamp string and a Date interchangeably", () => {
    const iso = "2026-07-31T12:00:00.000Z";
    expect(formatDate(iso)).toBe(formatDate(new Date(iso)));
  });

  it("renders an em dash for a missing value", () => {
    expect(formatDate(null)).toBe("—");
    expect(formatDate("")).toBe("—");
  });

  it("renders an em dash rather than 'Invalid Date' for unparseable input", () => {
    expect(formatDate("not a date")).toBe("—");
    expect(formatDate(new Date("nonsense"))).toBe("—");
  });
});

const now = new Date("2026-07-31T12:00:00Z");
const ago = (ms: number) => new Date(now.getTime() - ms);

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

describe("formatRelativeTime", () => {
  it("collapses the last minute to 'agora mesmo'", () => {
    expect(formatRelativeTime(ago(5 * SECOND), now)).toBe("agora mesmo");
    expect(formatRelativeTime(ago(59 * SECOND), now)).toBe("agora mesmo");
  });

  it("counts down in the largest unit that still reads naturally", () => {
    expect(formatRelativeTime(ago(MINUTE), now)).toBe("há 1 min");
    expect(formatRelativeTime(ago(59 * MINUTE), now)).toBe("há 59 min");
    expect(formatRelativeTime(ago(3 * HOUR), now)).toBe("há 3 h");
    expect(formatRelativeTime(ago(2 * DAY), now)).toBe("há 2 d");
    expect(formatRelativeTime(ago(10 * DAY), now)).toBe("há 1 sem.");
    expect(formatRelativeTime(ago(45 * DAY), now)).toBe("há 1 mês");
    expect(formatRelativeTime(ago(400 * DAY), now)).toBe("há 1 ano");
  });

  it("gives months and years a plural once there is more than one", () => {
    expect(formatRelativeTime(ago(100 * DAY), now)).toBe("há 3 meses");
    expect(formatRelativeTime(ago(800 * DAY), now)).toBe("há 2 anos");
  });

  it("does not claim a future timestamp already happened", () => {
    expect(formatRelativeTime(new Date(now.getTime() + HOUR), now)).toBe("agora mesmo");
  });

  it("accepts an ISO string and rejects nonsense", () => {
    expect(formatRelativeTime("2026-07-31T09:00:00Z", now)).toBe("há 3 h");
    expect(formatRelativeTime(null, now)).toBe("—");
    expect(formatRelativeTime("not a date", now)).toBe("—");
  });
});

/**
 * The picker lists are read off their meta records rather than written out
 * again. These assertions are the "cannot drift from the database" claim made
 * executable: add a value to a `pgEnum` without giving it a label and the
 * matching test fails.
 */
describe("status lists track the database enums", () => {
  it("covers every tour-request status, in enum order", () => {
    expect(REQUEST_STATUSES).toEqual([...requestStatusEnum.enumValues]);
  });

  it("covers every feature-request status, in enum order", () => {
    expect(FEATURE_REQUEST_STATUSES).toEqual([...featureRequestStatusEnum.enumValues]);
  });

  it("covers every feature-request priority, in enum order", () => {
    expect(FEATURE_REQUEST_PRIORITIES).toEqual([...featureRequestPriorityEnum.enumValues]);
  });
});

describe("the Pendente stage (JAM-693)", () => {
  it("is its own column, after Orçamentado and before Reservado", () => {
    const labels = REQUEST_STATUSES.map((status) => requestStatusMeta[status].label);
    expect(labels).toEqual(["Novo", "Contactado", "Orçamentado", "Pendente", "Reservado", "Arquivado"]);
  });

  it("opens from ?fase=pendente", () => {
    expect(requestStatusParam.awaiting_payment).toBe("pendente");
    expect(requestStatusFromParam("pendente")).toBe("awaiting_payment");
  });
});

describe("bookingDisplayStatus — a pending booking read against the clock (JAM-291)", () => {
  const now = new Date("2026-08-15T10:00:00Z");
  const live = new Date("2026-08-15T10:05:00Z");
  const lapsed = new Date("2026-08-15T09:55:00Z");
  const label = (booking: Parameters<typeof bookingDisplayStatus>[0]) =>
    bookingDisplayMeta[bookingDisplayStatus(booking, now)].label;

  it("shows a checkout open now as waiting for payment", () => {
    expect(
      label({ status: "pending", holdExpiresAt: live, paymentLinkTokenHash: null }),
    ).toBe("A aguardar pagamento");
  });

  it("shows a lapsed checkout as expired at once, not as a pending payment", () => {
    expect(
      label({ status: "pending", holdExpiresAt: lapsed, paymentLinkTokenHash: null }),
    ).toBe("Expirada");
  });

  it("keeps a payment link that waits as a pending payment", () => {
    expect(
      label({ status: "pending", holdExpiresAt: lapsed, paymentLinkTokenHash: "digest" }),
    ).toBe("Pagamento pendente");
  });

  it("leaves every other status as stored", () => {
    expect(
      label({ status: "confirmed", holdExpiresAt: lapsed, paymentLinkTokenHash: null }),
    ).toBe("Paga");
  });
});

describe("paymentCommissionLabel (JAM-699)", () => {
  it("names the fee and its percent when the fee is exactly the rate", () => {
    // A €340 tour quote: 4% is €13.60.
    expect(paymentCommissionLabel({ amountCents: 34000, feeCents: 1360, rateBps: 400 })).toBe(
      "13,60\u00a0€ (4%)",
    );
    // A €3,000 wedding deposit: 6% is €180.
    expect(paymentCommissionLabel({ amountCents: 300000, feeCents: 18000, rateBps: 600 })).toBe(
      "180\u00a0€ (6%)",
    );
  });

  it("names only the euros when the €10 minimum set the fee", () => {
    // A €150 tour quote: 4% would be €6, the minimum makes it €10.
    expect(paymentCommissionLabel({ amountCents: 15000, feeCents: 1000, rateBps: 400 })).toBe(
      "10\u00a0€",
    );
  });

  it("names only the euros when the €50 maximum set the fee", () => {
    expect(paymentCommissionLabel({ amountCents: 200000, feeCents: 5000, rateBps: 400 })).toBe(
      "50\u00a0€",
    );
  });

  it("says nothing when no fee was taken", () => {
    expect(paymentCommissionLabel({ amountCents: 34000, feeCents: null, rateBps: 400 })).toBeNull();
  });
});

describe("auditDetails", () => {
  it("reads a field with one value as label and value", () => {
    expect(auditDetails(null, { published: true })).toEqual(["Publicado: Sim"]);
    expect(auditDetails({ name: "Ana" }, null)).toEqual(["Nome: Ana"]);
  });

  it("shows a dash for a value of the wrong type, as for a null", () => {
    expect(auditDetails(null, { amountCents: "1250", active: null })).toEqual([
      "Valor: —",
      "No site: —",
    ]);
  });

  it("reads a field with two values as before and after", () => {
    expect(auditDetails({ published: false }, { published: true })).toEqual([
      "Publicado: era Não, passou a Sim",
    ]);
  });

  it("leaves out fields with no label", () => {
    expect(auditDetails(null, { quoteRef: "QT-1", other: 1 })).toEqual([]);
  });
});
