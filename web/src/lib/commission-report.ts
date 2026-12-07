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
 * **A fee counts in the month of its payment, a returned fee in the month of
 * its refund**, in Europe/Lisbon, as the Stripe dashboard counts them. The
 * payment rows keep only the total fee returned, so it is shared out across
 * that payment's refunds (`refunds`, one row per refund) in proportion to what
 * each refund gave back, which is how §6 returns it. A refund made before the
 * ledger existed has no row: its fee counts on the payment's last refund date.
 *
 * A payment with no fee recorded (taken while Stripe Connect was not set up)
 * took no commission: it is counted, not summed, so the page can say so.
 */

/** Where a payment came from, as the page groups it. */
export type CommissionCategory =
  | "tour"
  | "tour-link"
  | "tour-quote"
  | "wedding"
  | "event"
  | "event-unknown";

export const COMMISSION_CATEGORY_ORDER: readonly CommissionCategory[] = [
  "tour",
  "tour-link",
  "tour-quote",
  "wedding",
  "event",
  "event-unknown",
];

export const COMMISSION_CATEGORY_LABELS: Record<CommissionCategory, string> = {
  tour: "Passeios reservados no site",
  "tour-link": "Passeios pagos por link",
  "tour-quote": "Passeios por orçamento",
  wedding: "Casamentos",
  event: "Eventos",
  // The lead was deleted, and the quote alone does not say which it was.
  "event-unknown": "Casamentos ou eventos (pedido apagado)",
};

/** The category of a tour booking: booked on the site, or paid by an emailed link. */
export function bookingCategory(booking: { paymentLinkTokenHash: string | null }): CommissionCategory {
  return booking.paymentLinkTokenHash === null ? "tour" : "tour-link";
}

/**
 * The category of a quote's payment. A tour quote is one; otherwise the lead
 * says wedding or event. With no lead left (deleted), it cannot be told.
 */
export function quoteCategory(isTour: boolean, leadKind: string | null): CommissionCategory {
  if (isTour) return "tour-quote";
  if (leadKind === "wedding") return "wedding";
  if (leadKind === null) return "event-unknown";
  return "event";
}

/** One refund of a payment, from the refund ledger. */
export type RefundEntry = { refundedAt: Date; amountCents: number };

/**
 * The fee returned on a payment, shared out across its refunds in proportion
 * to what each gave back, the remainder on the last so the parts add up to the
 * total. With no ledger row, the whole of it on `fallbackAt`.
 */
export function splitReturnedFee(
  refundedFeeCents: number,
  refunds: readonly RefundEntry[],
  fallbackAt: Date,
): { at: Date; feeCents: number }[] {
  if (refundedFeeCents <= 0) return [];
  const ordered = [...refunds].sort((a, b) => a.refundedAt.getTime() - b.refundedAt.getTime());
  const refundedCents = ordered.reduce((sum, refund) => sum + refund.amountCents, 0);
  if (ordered.length === 0 || refundedCents <= 0) {
    return [{ at: fallbackAt, feeCents: refundedFeeCents }];
  }
  let given = 0;
  return ordered.map((refund, index) => {
    const feeCents =
      index === ordered.length - 1
        ? refundedFeeCents - given
        : Math.round((refundedFeeCents * refund.amountCents) / refundedCents);
    given += feeCents;
    return { at: refund.refundedAt, feeCents };
  });
}

/** One paid payment, as read from its row. */
export type CommissionSource = {
  category: CommissionCategory;
  /** When it was paid. */
  paidAt: Date;
  /** What the guest paid. */
  amountCents: number;
  /** Stripe's application fee on it; `null` when none was taken. */
  feeCents: number | null;
  /** The fee that went back, by refund date (`splitReturnedFee`). */
  returnedFees: { at: Date; feeCents: number }[];
};

/** Sums for one category, or for a whole month. */
export type CommissionSums = {
  /** Payments with a fee, in the month they were paid. */
  count: number;
  /** What those payments were. */
  paidCents: number;
  feeCents: number;
  /** Fee returned with refunds made in the month. */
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

function addPayment(sums: CommissionSums, amountCents: number, feeCents: number): void {
  sums.count += 1;
  sums.paidCents += amountCents;
  sums.feeCents += feeCents;
  sums.netCents += feeCents;
}

function addReturned(sums: CommissionSums, feeCents: number): void {
  sums.refundedFeeCents += feeCents;
  sums.netCents -= feeCents;
}

function emptyMonth(month: string): CommissionMonth {
  return {
    month,
    label: monthLabel(month),
    byCategory: Object.fromEntries(
      COMMISSION_CATEGORY_ORDER.map((category) => [category, emptySums()]),
    ) as Record<CommissionCategory, CommissionSums>,
    total: emptySums(),
    withoutFee: 0,
  };
}

/** Groups the paid payments by month and by category, with the totals. */
export function buildCommissionReport(sources: readonly CommissionSource[]): CommissionReport {
  const months = new Map<string, CommissionMonth>();
  const total = emptySums();
  let withoutFee = 0;

  const monthOf = (at: Date): CommissionMonth => {
    const key = businessMonth(at);
    let month = months.get(key);
    if (!month) {
      month = emptyMonth(key);
      months.set(key, month);
    }
    return month;
  };

  for (const source of sources) {
    const paidMonth = monthOf(source.paidAt);
    if (source.feeCents === null) {
      paidMonth.withoutFee += 1;
      withoutFee += 1;
      continue;
    }
    addPayment(paidMonth.byCategory[source.category], source.amountCents, source.feeCents);
    addPayment(paidMonth.total, source.amountCents, source.feeCents);
    addPayment(total, source.amountCents, source.feeCents);

    for (const returned of source.returnedFees) {
      const month = monthOf(returned.at);
      addReturned(month.byCategory[source.category], returned.feeCents);
      addReturned(month.total, returned.feeCents);
      addReturned(total, returned.feeCents);
    }
  }

  return {
    months: [...months.values()].sort((a, b) => b.month.localeCompare(a.month)),
    total,
    withoutFee,
  };
}
