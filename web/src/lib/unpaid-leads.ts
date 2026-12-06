/**
 * Leads whose unpaid booking is over leave `Pendente` (JAM-693).
 *
 * `Pendente` is for a booking that still waits for its money: a guest on the
 * payment form, or a payment link that still works. Once the booking closes
 * unpaid — its Stripe session expired, its payment failed, or the weekly job
 * found its hold long lapsed — the lead moves to `Arquivado`, the stage for
 * leads that closed or stopped answering. "Lembrar" still works from there
 * while the departure is ahead (`lib/payment-reminder.ts`), and the team can
 * move the card back by hand.
 *
 * Only a lead still in `Pendente` moves: one a person put elsewhere stays. And
 * only when nothing behind it is still live — no paid booking, and no other
 * pending one (a newer checkout, or a payment link that still works).
 */
import "server-only";

import { and, eq, inArray, sql } from "drizzle-orm";

import { bookings, db, tourRequests } from "@/db";
import { recordAuditOrWarn } from "@/lib/audit";

/** Move these leads from `Pendente` to `Arquivado`, where that is due. Returns the ids moved. */
export async function closeUnpaidLeads(leadIds: readonly string[], now: Date): Promise<string[]> {
  const ids = [...new Set(leadIds)];
  if (ids.length === 0) return [];

  const moved = await db
    .update(tourRequests)
    .set({ status: "archived", updatedAt: now })
    .where(
      and(
        inArray(tourRequests.id, ids),
        eq(tourRequests.status, "awaiting_payment"),
        sql`not exists (select 1 from ${bookings} where ${bookings.tourRequestId} = ${tourRequests.id} and ${bookings.status} in ('pending', 'confirmed'))`,
      ),
    )
    .returning({ id: tourRequests.id });

  for (const { id } of moved) {
    await recordAuditOrWarn({
      // Nobody pressed anything: the booking closed unpaid.
      actorUserId: null,
      action: "tour_request.status_changed",
      entityType: "tour_request",
      entityId: id,
      before: { status: "awaiting_payment" },
      after: { status: "archived", reason: "booking-unpaid" },
      ipAddress: null,
    });
  }
  return moved.map(({ id }) => id);
}
