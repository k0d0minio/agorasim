import "server-only";

import { and, eq, isNotNull } from "drizzle-orm";

import { bookings, db, quotePayments, quotes, refunds, tourRequests } from "@/db";
import {
  bookingCategory,
  buildCommissionReport,
  quoteCategory,
  splitReturnedFee,
  type CommissionReport,
  type CommissionSource,
  type RefundEntry,
} from "@/lib/commission-report";
import { isTourQuote } from "@/lib/tour-quote";

/**
 * Every paid Stripe payment with its commission, read from the rows that
 * already hold Stripe's figure (JAM-699). No call to Stripe: the fee was read
 * back from the charge when the payment was recorded.
 *
 * Paid means what "Para faturar" means by it (`invoicing-read.ts`): a tour
 * booking with a confirmation and a Stripe payment, an instalment with a paid
 * date and a Stripe payment. A transfer written off by hand never went through
 * Stripe and took no commission.
 */
export async function readCommissionReport(): Promise<CommissionReport> {
  const [bookingRows, instalmentRows, refundRows] = await Promise.all([
    db
      .select({
        id: bookings.id,
        paidAt: bookings.confirmedAt,
        refundedAt: bookings.refundedAt,
        paymentLinkTokenHash: bookings.paymentLinkTokenHash,
        amountCents: bookings.amountCents,
        feeCents: bookings.applicationFeeCents,
        refundedFeeCents: bookings.refundedFeeCents,
      })
      .from(bookings)
      .where(and(isNotNull(bookings.confirmedAt), isNotNull(bookings.stripePaymentIntentId))),
    db
      .select({
        id: quotePayments.id,
        paidAt: quotePayments.paidAt,
        refundedAt: quotePayments.refundedAt,
        amountCents: quotePayments.amountCents,
        feeCents: quotePayments.applicationFeeCents,
        refundedFeeCents: quotePayments.refundedFeeCents,
        quoteKind: quotes.kind,
        holdVehicleClass: quotes.holdVehicleClass,
        leadKind: tourRequests.kind,
      })
      .from(quotePayments)
      .innerJoin(quotes, eq(quotes.id, quotePayments.quoteId))
      .leftJoin(tourRequests, eq(tourRequests.id, quotes.tourRequestId))
      .where(
        and(isNotNull(quotePayments.paidAt), isNotNull(quotePayments.stripePaymentIntentId)),
      ),
    db
      .select({
        bookingId: refunds.bookingId,
        quotePaymentId: refunds.quotePaymentId,
        amountCents: refunds.amountCents,
        refundedAt: refunds.refundedAt,
      })
      .from(refunds),
  ]);

  // Each payment's refunds, keyed by the payment's id.
  const ledger = new Map<string, RefundEntry[]>();
  for (const row of refundRows) {
    const key = row.bookingId ?? row.quotePaymentId;
    if (!key) continue;
    const list = ledger.get(key) ?? [];
    list.push({ refundedAt: row.refundedAt, amountCents: row.amountCents });
    ledger.set(key, list);
  }

  const sources: CommissionSource[] = [];
  for (const row of bookingRows) {
    if (!row.paidAt) continue;
    sources.push({
      category: bookingCategory(row),
      paidAt: row.paidAt,
      amountCents: row.amountCents,
      feeCents: row.feeCents,
      returnedFees: splitReturnedFee(
        row.refundedFeeCents,
        ledger.get(row.id) ?? [],
        row.refundedAt ?? row.paidAt,
      ),
    });
  }
  for (const row of instalmentRows) {
    if (!row.paidAt) continue;
    const category = quoteCategory(
      isTourQuote({ kind: row.quoteKind, holdVehicleClass: row.holdVehicleClass }),
      row.leadKind,
    );
    sources.push({
      category,
      paidAt: row.paidAt,
      amountCents: row.amountCents,
      feeCents: row.feeCents,
      returnedFees: splitReturnedFee(
        row.refundedFeeCents,
        ledger.get(row.id) ?? [],
        row.refundedAt ?? row.paidAt,
      ),
    });
  }

  return buildCommissionReport(sources);
}
