import "server-only";

import { and, eq, isNotNull } from "drizzle-orm";

import { bookings, db, quotePayments, quotes, tourRequests } from "@/db";
import {
  buildCommissionReport,
  type CommissionCategory,
  type CommissionReport,
  type CommissionSource,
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
  const [bookingRows, instalmentRows] = await Promise.all([
    db
      .select({
        paidAt: bookings.confirmedAt,
        amountCents: bookings.amountCents,
        feeCents: bookings.applicationFeeCents,
        refundedFeeCents: bookings.refundedFeeCents,
      })
      .from(bookings)
      .where(and(isNotNull(bookings.confirmedAt), isNotNull(bookings.stripePaymentIntentId))),
    db
      .select({
        paidAt: quotePayments.paidAt,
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
  ]);

  const sources: CommissionSource[] = [];
  for (const row of bookingRows) {
    if (!row.paidAt) continue;
    sources.push({
      category: "tour",
      paidAt: row.paidAt,
      amountCents: row.amountCents,
      feeCents: row.feeCents,
      refundedFeeCents: row.refundedFeeCents,
    });
  }
  for (const row of instalmentRows) {
    if (!row.paidAt) continue;
    const category: CommissionCategory = isTourQuote({
      kind: row.quoteKind,
      holdVehicleClass: row.holdVehicleClass,
    })
      ? "tour-quote"
      : row.leadKind === "wedding"
        ? "wedding"
        : "event";
    sources.push({
      category,
      paidAt: row.paidAt,
      amountCents: row.amountCents,
      feeCents: row.feeCents,
      refundedFeeCents: row.refundedFeeCents,
    });
  }

  return buildCommissionReport(sources);
}
