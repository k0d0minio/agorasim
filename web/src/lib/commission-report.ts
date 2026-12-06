/**
 * "Comissões" (JAM-699): the platform's commission, month by month.
 *
 * Diogo asked (12/10) where to see the commissions already paid to Jamie. Each
 * fee is already on its row: `bookings.application_fee_cents` for a tour booked
 * on the site, `quote_payments.application_fee_cents` for each instalment of a
 * quote. Both are Stripe's own figure, read back from the charge, so a month
 * here adds up to the application fees the Stripe dashboard shows. What went
 * back with a refund (§6, in proportion) is `refunded_fee_cents` on the same
 * rows.
 *
 * **Pure**, like `lib/invoicing.ts`: the database read is in
 * `commission-report-read.ts`, the arithmetic and the grouping here.
 *
 * **A month is the month of the payment**, in Europe/Lisbon. Commission given
 * back on a refund counts in the month of the payment it came from, so a
 * month's net is what that month's payments finally left with the platform.
 *
 * A payment with no fee recorded (taken while Stripe Connect was not set up)
 * took no commission: it is counted, not summed, so the page can say so.
 */

/** Where a payment came from, as the page groups it. */
export type CommissionCategory = "tour" | "tour-quote" | "wedding" | "event";

export const COMMISSION_CATEGORY_ORDER: readonly CommissionCategory[] = [
  "tour",
  "tour-quote",
  "wedding",
  "event",
];

export const COMMISSION_CATEGORY_LABELS: Record<CommissionCategory, string> = {
  tour: "Passeios reservados no site",
  "tour-quote": "Passeios por orçamento",
  wedding: "Casamentos",
  event: "Eventos",
};

/** One paid payment, as read from its row. */
export type CommissionSource = {
  category: CommissionCategory;
  /** When it was paid. */
  paidAt: Date;
  /** What the guest paid. */
  amountCents: number;
  /** Stripe's application fee on it; `null` when none was taken. */
  feeCents: number | null;
  /** How much of the fee went back with refunds. */
  refundedFeeCents: number;
};

/** Sums for one category, or for a whole month. */
export type CommissionSums = {
  /** Payments with a fee. */
  count: number;
  /** What those payments were. */
  paidCents: number;
  feeCents: number;
  refundedFeeCents: number;
  /** `feeCents − refundedFeeCents`: what stayed with the platform. */
  netCents: number;
};

export type CommissionMonth = {
  /** `YYYY-MM`. */
  month: string;
  /** "novembro de 2026". */
  label: string;
  byCategory: Record<CommissionCategory, CommissionSums>;
  total: CommissionSums;
  /** Paid payments with no fee recorded. */
  withoutFee: number;
};

export type CommissionReport = {
  /** Newest month first. */
  months: CommissionMonth[];
  total: CommissionSums;
  withoutFee: number;
};

const monthFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Lisbon",
  year: "numeric",
  month: "2-digit",
});

const monthLabelFormatter = new Intl.DateTimeFormat("pt-PT", {
  timeZone: "UTC",
  month: "long",
  year: "numeric",
});

/** The `YYYY-MM` of an instant, as the business's calendar has it. */
export function businessMonth(at: Date): string {
  return monthFormatter.format(at).slice(0, 7);
}

/** `2026-11` → "novembro de 2026". */
export function monthLabel(month: string): string {
  return monthLabelFormatter.format(new Date(`${month}-15T12:00:00Z`));
}

function emptySums(): CommissionSums {
  return { count: 0, paidCents: 0, feeCents: 0, refundedFeeCents: 0, netCents: 0 };
}

function add(sums: CommissionSums, source: CommissionSource & { feeCents: number }): void {
  sums.count += 1;
  sums.paidCents += source.amountCents;
  sums.feeCents += source.feeCents;
  sums.refundedFeeCents += source.refundedFeeCents;
  sums.netCents += source.feeCents - source.refundedFeeCents;
}

function emptyMonth(month: string): CommissionMonth {
  return {
    month,
    label: monthLabel(month),
    byCategory: {
      tour: emptySums(),
      "tour-quote": emptySums(),
      wedding: emptySums(),
      event: emptySums(),
    },
    total: emptySums(),
    withoutFee: 0,
  };
}

/** Groups the paid payments by month and by category, with the totals. */
export function buildCommissionReport(sources: readonly CommissionSource[]): CommissionReport {
  const months = new Map<string, CommissionMonth>();
  const total = emptySums();
  let withoutFee = 0;

  for (const source of sources) {
    const key = businessMonth(source.paidAt);
    let month = months.get(key);
    if (!month) {
      month = emptyMonth(key);
      months.set(key, month);
    }
    if (source.feeCents === null) {
      month.withoutFee += 1;
      withoutFee += 1;
      continue;
    }
    const withFee = { ...source, feeCents: source.feeCents };
    add(month.byCategory[source.category], withFee);
    add(month.total, withFee);
    add(total, withFee);
  }

  return {
    months: [...months.values()].sort((a, b) => b.month.localeCompare(a.month)),
    total,
    withoutFee,
  };
}
