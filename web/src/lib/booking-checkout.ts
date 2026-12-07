/**
 * The paid-booking loop: hold a car, open Stripe's payment form inside
 * `/reservar`, and confirm when the money actually arrives.
 *
 * **Confirmation is idempotent, and that is the whole design.** Two things race
 * to confirm every booking — Stripe's webhook and the guest landing back on the
 * confirmation page — and Stripe itself retries webhooks it thinks failed. Both
 * paths call {@link confirmPaidBooking}, whose update is guarded by
 * `status = 'pending'`, so exactly one caller ever wins and exactly one set of
 * emails goes out. The webhook is the authority; the return page is the safety
 * net for a webhook that is late, misconfigured, or being demonstrated on a
 * phone.
 *
 * **The car is held before the guest pays.** A `pending` booking row is
 * written first, then the Stripe session; the hold and the session are given
 * the same 30-minute deadline, so a guest who wanders off releases the driver
 * and the car by the clock (see `lib/bookings.ts`) rather than by a job that
 * has to run. A guest who presses "back" on the payment step releases them at
 * once instead ({@link releaseBookingCheckout}).
 *
 * **The guest never leaves the site.** The session is Stripe Checkout in its
 * embedded mode: Stripe's own form, mounted in the booking page from the
 * session's client secret (`components/embedded-checkout.tsx`). Nothing behind
 * it differs from the hosted page it replaced — the same session, fee, expiry
 * and webhook — and on success Stripe sends the top window to the same
 * confirmation page on our own domain.
 *
 * **Every booking is born with a credential.** The row carries a hashed
 * cancellation token from the insert (`lib/cancellation-token.ts`), because the
 * table holds no guest identity to authenticate against — the token in the
 * emailed link is the only thing that proves a booking is somebody's. The
 * plaintext the guest actually receives is minted in {@link confirmPaidBooking},
 * in the same breath as the mail that carries it, and read back by
 * `app/[locale]/reserva/cancelar/[token]`.
 *
 * **The charge belongs to the client, not to the platform.** When
 * `STRIPE_CONNECTED_ACCOUNT_ID` is set the session is created *on* that account
 * — a Stripe direct charge — so the client is the merchant of record the
 * agreement says they are, and the guest's card statement reads Agorasim. With
 * it unset the session is a plain platform charge, which is every booking taken
 * so far and remains a supported state (see `lib/stripe.ts`).
 *
 * **The commission rides along on that charge.** With Connect configured the
 * session carries an `application_fee_amount` — the agreement's 4%, floored and
 * capped by `lib/commission.ts` — which Stripe routes to the platform the
 * instant the payment succeeds, with no invoice and no transfer either way.
 * What was actually taken is read back off the charge in
 * {@link confirmPaidBooking} and written to the booking, so both sides can
 * reconcile this table against the Stripe dashboard row by row.
 *
 * **Every send is logged.** The confirmation pair goes out through
 * `lib/message-log.ts`, which claims a `message_log` row before calling the
 * provider — so what the guest was sent is a record rather than a log line, and
 * a second confirmation cannot be produced by a path that bypasses the guard
 * below. The rows are erased with the guest (`db/schema.ts`).
 *
 * **The guest is a lead from the first click.** The `tour_requests` row is
 * written up front, not on payment: an abandoned checkout is a person who
 * wanted this tour on this day and got as far as their card, which is the best
 * lead the site produces. It sits in "Pendente" on the Sales board, apart from
 * the new requests (JAM-693), and becomes "Booked" when the payment lands.
 */
import "server-only";

import { timingSafeEqual } from "node:crypto";

import { and, eq, gte, isNotNull, isNull, lte } from "drizzle-orm";

import {
  bookings,
  db,
  tourRequests,
  type AvailabilitySlot,
  type Booking,
} from "@/db";
import { MARKETING_CONSENT_VERSION } from "@/content/privacy";
import { bookingContent } from "@/content/booking";
import { t, type Locale } from "@/i18n/config";
import type { Experience } from "@/content/experiences";
import {
  checkSlotAvailable,
  formatDay,
  todayKey,
  type DateKey,
  type SlotCheck,
  type SlotRefusal,
} from "@/lib/availability";
import {
  bookingRef,
  checkoutSessionExpiryFrom,
  holdExpiryFrom,
  slotOccupancyOn,
} from "@/lib/bookings";
import { withDepartureLock } from "@/lib/departure-lock";
import {
  cancellationPath,
  isCancellationTokenConfigured,
  issueCancellationToken,
} from "@/lib/cancellation-token";
import { BOOKING_CURRENCY, formatPrice } from "@/lib/money";
import type { BookingMode, PartyCount, PricedLine } from "@/lib/pricing";
import {
  bookingLogisticsFacts,
  guestConfirmationEmail,
  guestLatePaymentEmail,
  teamLatePaymentEmail,
  teamNotificationEmail,
  titleFromCatalogue,
  type LatePaymentFacts,
  type LatePaymentReason,
} from "@/lib/booking-emails";
import { isEmailConfigured, teamRecipients } from "@/lib/email";
import { sendLoggedEmail } from "@/lib/message-log";
import { recordAuditOrWarn } from "@/lib/audit";
import { closeUnpaidLeads } from "@/lib/unpaid-leads";
import { commissionOn } from "@/lib/commission";
import { siteUrl } from "@/lib/site-origin";
import { NO_SOURCE, type StoredSource } from "@/lib/booking-source";
import {
  connectedAccountId,
  isStripeConfigured,
  isTestMode,
  onConnectedAccount,
  onOwningAccount,
  stripe,
} from "@/lib/stripe";

/**
 * Start a checkout: the lead, the hold, and the Stripe session.
 *
 * Returns the session's client secret, which the browser mounts Stripe's form
 * with — the secret is scoped to this one session and is what Stripe's own
 * hosted page would have carried in its URL. Returns the refusal instead when
 * the departure re-check says no. Throws only for genuinely unexpected
 * failures — a basket with nothing priced is refused by the caller before it
 * gets here.
 *
 * **The re-check and the hold run under the departure's lock**
 * (`lib/departure-lock.ts`), so two guests paying for the last seat in the
 * same second give one hold and one refusal. The Stripe call comes after the
 * lock is released: the hold is already written, and a slow Stripe must not
 * keep the next guest waiting for the departure.
 */
export async function startBookingCheckout(options: {
  guest: {
    name: string;
    email: string;
    phone: string | null;
    message: string | null;
    /** The tax number for the fatura, already checked (`lib/tax-id.ts`). */
    taxId?: string | null;
    marketingConsent: boolean;
  };
  locale: Locale;
  date: DateKey;
  slot: AvailabilitySlot;
  mode: BookingMode;
  party: PartyCount;
  /**
   * The departure re-check (`checkSlotAvailable`, with its occupancy read),
   * run here under the departure's lock. Its fit is what the hold writes: the
   * class of car taken out of the pool, and the open car a per-person party
   * rides in — the car it joins, or a fresh id when it opens one. The car that
   * was checked as free is the car that is committed, with no other writer in
   * between.
   */
  assign: () => Promise<SlotCheck>;
  experience: Experience;
  addOns: Experience[];
  lines: PricedLine[];
  totalCents: number;
  /**
   * Where the guest's visit started, cleaned by `sourceFromForm` (JAM-506).
   * Written on the lead and on the booking. It decides nothing here.
   */
  source?: StoredSource;
}): Promise<{ ok: true; clientSecret: string; bookingId: string } | SlotRefusal> {
  const {
    guest,
    locale,
    date,
    slot,
    mode,
    party,
    assign,
    experience,
    addOns,
    lines,
    totalCents,
    source = NO_SOURCE,
  } = options;

  const partySize = party.adults + party.children + party.infants;
  const now = new Date();
  const holdExpiresAt = holdExpiryFrom(now);
  const sessionExpiresAt = checkoutSessionExpiryFrom(now);

  // A lapsed hold on this departure may still have an open Stripe session: the
  // session lives longer than the hold (`CHECKOUT_SESSION_MINUTES`). Close
  // those sessions before this guest takes their seats, so the guest who left
  // cannot pay for them afterwards. Best effort: a failure here never costs
  // this sale, and `confirmPaidBooking` re-checks a late payment.
  await expireLapsedCheckoutsOn(date, slot, now).catch((err) => {
    console.error(`[booking] couldn't close the lapsed checkouts of ${date} ${slot}`, err);
  });

  /**
   * The booking's own credential, hashed onto the row from the moment it
   * exists — so no booking is ever tokenless and the cancel route has exactly
   * one question to ask of a link.
   *
   * The plaintext is deliberately dropped here rather than returned: the guest
   * is about to be shown Stripe's form, and the confirmation email that will
   * eventually carry the link is composed in another request entirely (see
   * {@link confirmPaidBooking}), which cannot recover a plaintext from a hash.
   * Issuing the link the guest actually receives therefore belongs to that
   * path, and re-issuing there replaces this digest.
   *
   * A missing `BOOKING_TOKEN_SECRET` must not cost a sale. It is logged and the
   * column is left null, which every reader treats as "no self-serve
   * cancellation, talk to the team" — the safe direction to fail in.
   */
  let cancellationTokenHash: string | null = null;
  if (isCancellationTokenConfigured()) {
    cancellationTokenHash = (await issueCancellationToken()).digest;
  } else {
    console.error(
      "[booking] BOOKING_TOKEN_SECRET is not set — this booking gets no cancel link",
    );
  }

  const held = await withDepartureLock(date, slot, async () => {
    const fit = await assign();
    if (!fit.ok) return fit;
    const { vehicleClass, sharedCarId } = fit;

    const [lead] = await db
      .insert(tourRequests)
      .values({
        name: guest.name,
        email: guest.email,
        phone: guest.phone,
        taxId: guest.taxId ?? null,
        locale,
        kind: "tour",
        experienceSlug: experience.slug,
        addOns: addOns.map((entry) => entry.slug),
        partySize,
        preferredDate: date,
        message: guest.message,
        // "Pendente", not "Booked": nothing has been paid yet, and not "New"
        // either — an unpaid booking is not a request nobody answered
        // (JAM-693). The webhook moves it to "Booked".
        status: "awaiting_payment",
        // Distinguishes a checkout from a plain enquiry on the Sales board, and
        // is what makes "how many people started paying?" answerable.
        source: "booking",
        landingUtmSource: source.landingUtmSource,
        landingReferrerHost: source.landingReferrerHost,
        marketingConsent: guest.marketingConsent,
        marketingConsentAt: guest.marketingConsent ? now : null,
        marketingConsentVersion: guest.marketingConsent ? MARKETING_CONSENT_VERSION : null,
      })
      .returning({ id: tourRequests.id });

    const [booking] = await db
      .insert(bookings)
      .values({
        tourRequestId: lead.id,
        date,
        slot,
        mode,
        adults: party.adults,
        children: party.children,
        infants: party.infants,
        // One driver and one car of this class, out of the departure's shared
        // pool — see the occupancy rule in lib/bookings.ts. A per-person party
        // that joins an open car takes a seat in it and no car of its own.
        vehicleClass,
        sharedCarId,
        experienceSlug: experience.slug,
        addOns: addOns.map((entry) => entry.slug),
        partySize,
        amountCents: totalCents,
        currency: BOOKING_CURRENCY,
        priceBreakdown: lines,
        locale,
        holdExpiresAt,
        cancellationTokenHash,
        landingUtmSource: source.landingUtmSource,
        landingReferrerHost: source.landingReferrerHost,
      })
      .returning({ id: bookings.id });

    return { ok: true as const, booking, vehicleClass };
  });
  if (!held.ok) return held;
  const { booking, vehicleClass } = held;

  /**
   * The platform's commission on this sale, as an application fee — and only
   * when there is a connected account for it to be split away from.
   *
   * A direct charge is what makes the split possible: the money is the
   * client's, and Stripe routes the fee to the platform out of it at the moment
   * of payment (agreement §3). Without a connected account there is no split to
   * make — the charge is the platform's own — and Stripe rejects an
   * `application_fee_amount` on it outright. So the field is present exactly
   * when Connect is, which is also what keeps every booking taken so far
   * chargeable on a deployment that has not switched yet.
   */
  const applicationFeeCents = connectedAccountId()
    ? commissionOn("tour", totalCents).feeCents
    : null;

  const base = siteUrl();
  const byslug = new Map<string, Experience>(
    [experience, ...addOns].map((entry) => [entry.slug, entry]),
  );

  /**
   * What one priced line is called on Stripe's payment form. The slug names
   * the experience; `unit` says which band of the price list the line is —
   * and the guest sees exactly the split the summary card showed them.
   */
  const lineName = (line: PricedLine): string => {
    const title = t(byslug.get(line.slug)!.title, locale);
    if (line.unit === "group") return `${title} — ${t(bookingContent.labels.privateGroup, locale)}`;
    if (line.unit === "child") return `${title} — ${t(bookingContent.labels.childrenLine, locale)}`;
    return title;
  };

  try {
    const session = await stripe().checkout.sessions.create(
      {
        mode: "payment",
        // Stripe's form inside our page rather than a page of Stripe's own.
        // `embedded_page` is this API version's name for embedded Checkout.
        ui_mode: "embedded_page",
        // Payment methods come from the Stripe dashboard rather than being listed
        // here, so enabling MB WAY or Multibanco — which Portuguese guests will
        // expect — is a switch the team can flip without a deploy.
        line_items: lines.map((line) => ({
          quantity: line.quantity,
          price_data: {
            currency: BOOKING_CURRENCY,
            unit_amount: line.unitCents,
            product_data: {
              name: lineName(line),
              description:
                line.unit === "child"
                  ? undefined
                  : t(byslug.get(line.slug)!.tagline, locale) || undefined,
            },
          },
        })),
        customer_email: guest.email,
        client_reference_id: booking.id,
        // On the session and on the payment intent: the first is what the webhook
        // reads, the second is what a refund in the Stripe dashboard shows the
        // person issuing it.
        metadata: {
          bookingId: booking.id,
          date,
          slot,
          mode,
          partySize: String(partySize),
          vehicleClass,
        },
        payment_intent_data: {
          metadata: { bookingId: booking.id, date, ref: bookingRef(booking.id) },
          // Checkout carries the fee here rather than on the session: what is
          // being split is the payment intent this session will create.
          ...(applicationFeeCents !== null
            ? { application_fee_amount: applicationFeeCents }
            : {}),
        },
        // Stripe's shortest expiry, which outlives the hold. See
        // `CHECKOUT_SESSION_MINUTES` for what closes the gap.
        expires_at: Math.floor(sessionExpiresAt.getTime() / 1000),
        locale: locale === "pt" ? "pt" : "en",
        // Where a completed payment sends the page — the same confirmation
        // page the hosted checkout's `success_url` used, on our own domain.
        // "always" rather than Stripe's `if_required`, so a card and a
        // redirect-based method end in the same place and the confirmation
        // page's webhook-race fallback runs for both.
        //
        // There is no `cancel_url` in embedded mode: going back is the booking
        // page's own button, which calls `releaseBookingCheckout`.
        redirect_on_completion: "always",
        return_url: `${base}/${locale}/reservar/confirmacao?session_id={CHECKOUT_SESSION_ID}`,
      },
      // Direct charge: with the connected account configured this session,
      // its payment intent and its charge are all created on the client's
      // account, and the platform never becomes the merchant of record.
      // Unconfigured, this is `undefined` and the call is the platform-only
      // one it has always been.
      onConnectedAccount(),
    );

    if (!session.client_secret) {
      throw new Error("Stripe returned an embedded session with no client secret");
    }

    await db
      .update(bookings)
      .set({ stripeSessionId: session.id, updatedAt: new Date() })
      .where(eq(bookings.id, booking.id));

    return { ok: true, clientSecret: session.client_secret, bookingId: booking.id };
  } catch (err) {
    // The hold would lapse on its own in a few minutes, but a car held for a
    // checkout that never started is a car nobody can book for no reason.
    await db
      .update(bookings)
      .set({
        status: "cancelled",
        cancelledAt: new Date(),
        // Nobody called this off — Stripe did, by not giving us a session.
        cancelledVia: "system",
        updatedAt: new Date(),
      })
      .where(eq(bookings.id, booking.id))
      .catch(() => undefined);
    throw err;
  }
}

export type ConfirmationOutcome =
  | { status: "confirmed"; booking: Booking; alreadyConfirmed: false }
  | { status: "confirmed"; booking: Booking; alreadyConfirmed: true }
  | { status: "unknown-session" }
  | { status: "not-payable"; booking: Booking };

/**
 * Mark a booking paid, move its lead to "Booked", and send the two emails.
 *
 * Called by the Stripe webhook and by the page the guest lands on afterwards.
 * The `status = 'pending'` guard on the update is what makes that safe: the
 * second caller finds nothing to update, learns the booking is already
 * confirmed, and returns without sending a second confirmation email.
 *
 * Emails are best-effort by design. The money has been taken and the booking is
 * recorded; failing this call because a mail server was slow would make Stripe
 * retry a webhook that already succeeded.
 */
export async function confirmPaidBooking(options: {
  sessionId: string;
  paymentIntentId?: string | null;
  /** Resolves experience slugs to names for the emails. */
  catalogue: Map<string, Experience>;
  /**
   * The locale of the path the guest is standing on as this runs — `pt` for
   * `/pt/reservar/confirmacao`, `en` for `/en/…`.
   *
   * The booking already carries the language it was made in, and the two agree
   * in the ordinary case because Stripe returns the guest to a `return_url`
   * built from that same locale. This is what settles the case where they do
   * not: the confirmation the guest is reading *right now*, in the language
   * they are reading it in, is the better evidence of which language to write
   * to them in, so it wins and is written back to the booking.
   *
   * Omitted by the Stripe webhook, which has no path — it confirms from the
   * language recorded at checkout.
   */
  pathLocale?: Locale;
}): Promise<ConfirmationOutcome> {
  const { sessionId, paymentIntentId, catalogue, pathLocale } = options;
  const now = new Date();

  const [existing] = await db
    .select()
    .from(bookings)
    .where(eq(bookings.stripeSessionId, sessionId))
    .limit(1);

  if (!existing) return { status: "unknown-session" };
  if (existing.status === "confirmed") {
    return { status: "confirmed", booking: existing, alreadyConfirmed: true };
  }
  if (existing.latePaymentAt) {
    // Already flagged to the team (JAM-697): it is theirs now. Never confirmed
    // from here, even if the seats have since come free — the team may already
    // have refunded or moved the guest — and never alerted twice.
    return { status: "not-payable", booking: existing };
  }
  if (existing.status !== "pending") {
    // Expired or cancelled and then paid anyway — possible with a delayed
    // payment method. Left alone deliberately: the car may have been resold,
    // and quietly confirming it could double-book it. The team and the guest
    // are told instead (JAM-697), and a person decides.
    console.error(
      `[booking] ${bookingRef(existing.id)} was paid but is ${existing.status} — needs a human`,
    );
    // A booking that was confirmed and *then* cancelled has been paid once
    // already and dealt with since: this is that payment's event arriving
    // again, not new money.
    if (!existing.confirmedAt && (existing.status === "expired" || existing.status === "cancelled")) {
      const flagged = await flagLatePayment(existing, paymentIntentId, now);
      await alertLatePayment(flagged, existing.status, paymentIntentId, catalogue);
      return { status: "not-payable", booking: flagged };
    }
    return { status: "not-payable", booking: existing };
  }
  if (existing.holdExpiresAt.getTime() <= now.getTime()) {
    // Paid after the hold lapsed: the Stripe session outlives the hold
    // (`CHECKOUT_SESSION_MINUTES`), and another guest may have taken the
    // seats since. Confirm only if they are still free.
    const reclaimed = await reclaimLapsedHold(existing, now);
    if (!reclaimed) {
      console.error(
        `[booking] ${bookingRef(existing.id)} was paid after its hold lapsed and its seats are gone — needs a human`,
      );
      const flagged = await flagLatePayment(existing, paymentIntentId, now);
      await alertLatePayment(flagged, "seats-gone", paymentIntentId, catalogue);
      return { status: "not-payable", booking: flagged };
    }
  }

  /**
   * The cancel link's credential, minted *here* rather than at checkout.
   *
   * The digest written when the row was inserted has no plaintext anywhere —
   * `startBookingCheckout` drops it deliberately, because the confirmation
   * email is composed in a different request and a hash cannot be un-hashed.
   * So the link the guest actually receives is issued in the same breath as the
   * mail that carries it, and the digest below replaces the placeholder. The
   * booking is never tokenless in between: the old digest stays valid until the
   * new one lands in the same UPDATE that confirms the booking.
   *
   * Only the winner of the guard below writes its digest, and only the winner
   * sends the mail — so the link a guest receives and the digest on their row
   * are always the same pair. The loser of the race (or a webhook retry) mints
   * a token, writes nothing, and drops it: a booking already confirmed never
   * has its credential rotated out from under a link sitting in somebody's
   * inbox.
   */
  const issued = isCancellationTokenConfigured()
    ? await issueCancellationToken()
    : null;
  if (!issued) {
    console.error(
      `[booking] BOOKING_TOKEN_SECRET is not set — ${bookingRef(existing.id)} gets no cancel link`,
    );
  }

  const commission = await readCommissionAudit(
    paymentIntentId ?? existing.stripePaymentIntentId,
    existing,
  );

  const [confirmed] = await db
    .update(bookings)
    .set({
      status: "confirmed",
      confirmedAt: now,
      stripePaymentIntentId: paymentIntentId ?? existing.stripePaymentIntentId,
      ...commission,
      ...(issued ? { cancellationTokenHash: issued.digest } : {}),
      // Persisted, not just used for the mail: the Sales board, the admin's
      // "write to this guest" templates and this page all have to agree about
      // which language this person reads.
      ...(pathLocale && pathLocale !== existing.locale ? { locale: pathLocale } : {}),
      updatedAt: now,
    })
    // The guard. Two callers race here; exactly one row comes back. A booking
    // flagged as a late payment is the team's to decide, never this call's.
    .where(
      and(
        eq(bookings.id, existing.id),
        eq(bookings.status, "pending"),
        isNull(bookings.latePaymentAt),
      ),
    )
    .returning();

  if (!confirmed) {
    const [after] = await db
      .select()
      .from(bookings)
      .where(eq(bookings.id, existing.id))
      .limit(1);
    return { status: "confirmed", booking: after ?? existing, alreadyConfirmed: true };
  }

  let lead: typeof tourRequests.$inferSelect | undefined;
  if (confirmed.tourRequestId) {
    [lead] = await db
      .update(tourRequests)
      .set({
        status: "booked",
        ...(pathLocale && pathLocale !== existing.locale ? { locale: pathLocale } : {}),
        updatedAt: now,
      })
      .where(eq(tourRequests.id, confirmed.tourRequestId))
      .returning();
  }

  await recordAuditOrWarn({
    // Nobody pressed anything — the actor is Stripe. Same shape the retention
    // job uses for the same reason.
    actorUserId: null,
    action: "booking.confirmed",
    entityType: "booking",
    entityId: confirmed.id,
    after: {
      ref: bookingRef(confirmed.id),
      date: confirmed.date,
      partySize: confirmed.partySize,
      amountCents: confirmed.amountCents,
    },
    ipAddress: null,
  });

  await sendConfirmationEmails(confirmed, lead, catalogue, issued?.token ?? null);

  return { status: "confirmed", booking: confirmed, alreadyConfirmed: false };
}

/**
 * The commission columns of a booking, as written at confirmation. Absent keys
 * are left as they are on the row rather than nulled.
 */
type CommissionAudit = Partial<
  Pick<
    Booking,
    | "applicationFeeCents"
    | "commissionRateBps"
    | "commissionBound"
    | "stripeChargeId"
    | "stripeConnectedAccountId"
  >
>;

/**
 * What the platform was actually paid on this booking, read off the charge.
 *
 * **Stripe's figure is the record, not ours.** The agreement's promise (§8) is
 * that every commission is checkable in the Stripe dashboard by both sides, so
 * the column that has to match it holds what Stripe took — not what checkout
 * asked for. The two disagreeing is a real event worth seeing: a session paid
 * after the price list moved under it, or a fee the dashboard adjusted. It is
 * logged rather than corrected, because the money has already moved and the
 * charge is the truth about where it went.
 *
 * The rate and the bound are still ours: they say *why* that number, and there
 * is nothing on the Stripe object to read them from.
 *
 * **Never throws.** This runs between a successful payment and the row that
 * says so; a Stripe read failing here must not cost the guest their
 * confirmation, so it costs the audit columns instead and says so in the logs.
 * Nothing else reads them yet — `refund-machinery` is where they start to
 * matter — and a null is recoverable from Stripe later, while an unconfirmed
 * paid booking is a phone call.
 */
async function readCommissionAudit(
  paymentIntentId: string | null | undefined,
  booking: Pick<Booking, "id" | "amountCents">,
): Promise<CommissionAudit> {
  if (!paymentIntentId || !isStripeConfigured()) return {};

  try {
    // The account comes back with the charge rather than being read from the
    // environment: `onOwningAccount` falls back to the platform for a booking
    // taken before Connect was configured, and the column has to say which of
    // the two this charge actually lives on.
    const { charge, account } = await onOwningAccount(async (options) => {
      const intent = await stripe().paymentIntents.retrieve(
        paymentIntentId,
        { expand: ["latest_charge"] },
        options,
      );
      return {
        charge:
          intent.latest_charge && typeof intent.latest_charge !== "string"
            ? intent.latest_charge
            : null,
        account: options?.stripeAccount ?? null,
      };
    });

    if (!charge) {
      console.warn(
        `[booking] ${bookingRef(booking.id)} was paid but ${paymentIntentId} has no charge yet`,
      );
      return {};
    }

    const feeCents = charge.application_fee_amount ?? null;
    const audit: CommissionAudit = {
      stripeChargeId: charge.id,
      stripeConnectedAccountId: account,
    };

    // No fee is the ordinary answer on a platform-only deployment, and on every
    // booking taken before Connect existed. The charge id is still worth having.
    if (feeCents === null) return audit;

    const expected = commissionOn("tour", booking.amountCents);
    if (expected.feeCents !== feeCents) {
      console.error(
        `[booking] ${bookingRef(booking.id)}: Stripe took ${feeCents} in commission, ` +
          `the agreement's rate on ${booking.amountCents} is ${expected.feeCents} — ` +
          "recording what Stripe took",
      );
    }

    return {
      ...audit,
      applicationFeeCents: feeCents,
      commissionRateBps: expected.rateBps,
      commissionBound: expected.bound,
    };
  } catch (err) {
    console.error(
      `[booking] couldn't read the commission on ${bookingRef(booking.id)} from ${paymentIntentId}`,
      err,
    );
    return {};
  }
}

/** Both confirmation emails. Never throws — see the module note. */
async function sendConfirmationEmails(
  booking: Booking,
  lead: typeof tourRequests.$inferSelect | undefined,
  catalogue: Map<string, Experience>,
  /**
   * The plaintext cancellation token, for the link in the guest's copy. `null`
   * when none could be minted, and then the mail simply carries no link — see
   * `BookingEmailFacts.cancelUrl`.
   *
   * It reaches this function as an argument and leaves it inside one URL: it is
   * a credential, so it is never logged, never audited and never written to the
   * row in plaintext (`lib/cancellation-token.ts`).
   */
  cancelToken: string | null,
): Promise<void> {
  if (!lead) {
    console.warn(
      `[booking] ${bookingRef(booking.id)} has no lead row — no confirmation sent`,
    );
    return;
  }
  if (!isEmailConfigured()) return;

  const locale = booking.locale;
  const facts = {
    ref: bookingRef(booking.id),
    guestName: lead.name,
    guestEmail: lead.email,
    guestPhone: lead.phone,
    locale,
    date: formatDay(booking.date, locale),
    ...bookingLogisticsFacts(booking, titleFromCatalogue(catalogue), locale),
    partySize: booking.partySize,
    total: formatPrice(booking.amountCents, locale, booking.currency),
    adminUrl: `${siteUrl()}/admin/sales/${lead.id}`,
    cancelUrl: cancelToken
      ? `${siteUrl()}${cancellationPath(locale, cancelToken)}`
      : null,
  };

  const team = teamRecipients();
  /**
   * Both mails go through the log, keyed on this booking: one
   * `booking-confirmation` to the guest and one to the team.
   *
   * Belt and braces with the `status = 'pending'` guard above rather than a
   * replacement for it — the guard already means only one caller reaches this
   * function, and the log's unique index means a path that ever bypassed it
   * still cannot put a second confirmation in the guest's inbox. It is also
   * what makes the send answerable: "was this guest's confirmation actually
   * sent?" is now a row rather than a line in last week's logs.
   */
  const subject = {
    kind: "booking-confirmation",
    bookingId: booking.id,
    tourRequestId: lead.id,
  } as const;

  const results = await Promise.all([
    sendLoggedEmail({ ...subject, recipient: "guest" }, guestConfirmationEmail(facts)),
    team.length > 0
      ? sendLoggedEmail(
          { ...subject, recipient: "team" },
          teamNotificationEmail(facts, team),
        )
      : Promise.resolve({ status: "skipped", reason: "no-recipient" } as const),
  ]);

  for (const [who, result] of [["guest", results[0]], ["team", results[1]]] as const) {
    // `duplicate` is a send that already happened, not a failure — the loser of
    // a race, or a webhook Stripe retried.
    if (result.status === "sent" || result.status === "duplicate") continue;
    console.error(
      `[booking] ${facts.ref} confirmed but the ${who} email was not sent (${result.reason})`,
    );
  }
}

/**
 * The payment in the Stripe dashboard, for the team's late-payment alert.
 *
 * The account segment names the client's connected account when Connect is
 * on, so the link opens the right account from the platform's login and is
 * harmless from the client's own; `test/` keeps a UAT payment from opening the
 * live dashboard, where it does not exist.
 */
export function stripePaymentUrl(paymentIntentId: string): string {
  const account = connectedAccountId();
  return [
    "https://dashboard.stripe.com",
    ...(account ? [account] : []),
    ...(isTestMode() ? ["test"] : []),
    "payments",
    paymentIntentId,
  ].join("/");
}

/**
 * Mark a booking as paid-but-unplaceable (JAM-697), so that nothing after this
 * confirms it on its own — see `bookings.latePaymentAt`. Records the payment
 * intent too, for the team's Stripe link.
 *
 * Throws on a database failure, deliberately: an unflagged booking could be
 * confirmed later onto seats the team has given away, and a webhook that
 * fails here is one Stripe retries.
 */
async function flagLatePayment(
  booking: Booking,
  paymentIntentId: string | null | undefined,
  now: Date,
): Promise<Booking> {
  const [flagged] = await db
    .update(bookings)
    .set({
      latePaymentAt: now,
      stripePaymentIntentId: paymentIntentId ?? booking.stripePaymentIntentId,
      updatedAt: now,
    })
    .where(and(eq(bookings.id, booking.id), isNull(bookings.latePaymentAt)))
    .returning();
  return flagged ?? { ...booking, latePaymentAt: now };
}

/**
 * Money arrived for a booking that cannot take its seats (JAM-697): tell the
 * team, with what they need to act, and tell the guest the team will call.
 *
 * **No refund here, by decision.** The team chooses between giving the money
 * back and moving the guest to another departure, and an automatic refund
 * would take that choice away from them. The booking stays as it is —
 * unconfirmed — so nobody is double-booked.
 *
 * **At most once each.** Both the webhook and the guest's return page reach
 * this for the same payment, and Stripe retries; the message log's key (this
 * kind, the recipient, this booking) is what keeps it to one mail apiece.
 *
 * Never throws: the caller answers Stripe, and a failed mail must not make
 * Stripe retry a webhook that has nothing left to do.
 */
async function alertLatePayment(
  booking: Booking,
  reason: LatePaymentReason,
  paymentIntentId: string | null | undefined,
  catalogue: Map<string, Experience>,
): Promise<void> {
  try {
    let lead: typeof tourRequests.$inferSelect | undefined;
    if (booking.tourRequestId) {
      [lead] = await db
        .select()
        .from(tourRequests)
        .where(eq(tourRequests.id, booking.tourRequestId))
        .limit(1);
    }

    const intent = paymentIntentId ?? booking.stripePaymentIntentId;
    // Formatted per reader: the guest's mail in the language they booked in,
    // the team's always in Portuguese — dates, departure and money included.
    const factsIn = (locale: Locale): LatePaymentFacts => {
      const logistics = bookingLogisticsFacts(booking, titleFromCatalogue(catalogue), locale);
      return {
        ref: bookingRef(booking.id),
        reason,
        guestName: lead?.name ?? null,
        guestEmail: lead?.email ?? null,
        guestPhone: lead?.phone ?? null,
        // Reported, not obeyed, in the team's copy.
        locale: booking.locale,
        date: formatDay(booking.date, locale),
        experience: logistics.experience,
        departure: logistics.departure,
        partyLabel: logistics.partyLabel,
        total: formatPrice(booking.amountCents, locale, booking.currency),
        stripeUrl: intent ? stripePaymentUrl(intent) : null,
        adminUrl: lead ? `${siteUrl()}/admin/sales/${lead.id}` : `${siteUrl()}/admin/sales`,
      };
    };
    const facts = factsIn("pt");

    const subject = {
      kind: "booking-late-payment",
      bookingId: booking.id,
      tourRequestId: lead?.id ?? null,
    } as const;

    const team = teamRecipients();
    const sends: [string, Promise<{ status: string; reason?: string }>][] = [];
    if (team.length > 0) {
      sends.push([
        "team",
        sendLoggedEmail({ ...subject, recipient: "team" }, teamLatePaymentEmail(facts, team)),
      ]);
    } else {
      console.error(`[booking] ${facts.ref}: no team address — the late-payment alert went nowhere`);
    }
    if (lead) {
      sends.push([
        "guest",
        sendLoggedEmail(
          { ...subject, recipient: "guest" },
          guestLatePaymentEmail({
            ...factsIn(booking.locale),
            guestName: lead.name,
            guestEmail: lead.email,
          }),
        ),
      ]);
    }

    for (const [who, pending] of sends) {
      const result = await pending;
      if (result.status === "sent" || result.status === "duplicate") continue;
      console.error(
        `[booking] ${facts.ref} late-payment ${who} email was not sent (${result.reason})`,
      );
    }
  } catch (err) {
    console.error(`[booking] ${bookingRef(booking.id)}: the late-payment alert failed`, err);
  }
}

/**
 * Close a booking that will never be paid — the Stripe session expired, or the
 * payment failed outright.
 *
 * The car is already free (the hold lapsed with the session), so this is about
 * the record saying what happened. The lead leaves "Pendente", which is for
 * bookings still waiting for their money, for "Arquivado" (`closeUnpaidLeads`,
 * JAM-693). It is not thrown away: the card keeps "Lembrar" while the
 * departure is ahead, and somebody who got as far as a payment page is still
 * worth a phone call.
 */
export async function closeUnpaidBooking(options: {
  sessionId: string;
  status: "expired" | "cancelled";
}): Promise<void> {
  const now = new Date();

  /*
    A payment link outlives its checkout. The customer opened the form and
    left, or a delayed payment failed: the link still works until the
    departure is past, so the booking stays `pending` and only gives the car
    back. The next tap on the link opens a new session (`lib/payment-link.ts`).
  */
  const [released] = await db
    .update(bookings)
    .set({ stripeSessionId: null, holdExpiresAt: now, updatedAt: now })
    .where(
      and(
        eq(bookings.stripeSessionId, options.sessionId),
        eq(bookings.status, "pending"),
        isNotNull(bookings.paymentLinkTokenHash),
        gte(bookings.date, todayKey(now)),
      ),
    )
    .returning({ id: bookings.id });
  if (released) return;

  const [closed] = await db
    .update(bookings)
    .set({
      status: options.status,
      cancelledAt: options.status === "cancelled" ? now : null,
      // A failed payment, not a person: neither the guest nor the team decided
      // this. `expired` is not a cancellation at all, so it records no path.
      cancelledVia: options.status === "cancelled" ? "system" : null,
      updatedAt: now,
    })
    .where(
      and(
        eq(bookings.stripeSessionId, options.sessionId),
        // Never walk back a confirmed booking. A late `expired` event after a
        // successful payment must not un-sell a tour.
        eq(bookings.status, "pending"),
      ),
    )
    .returning();

  if (!closed) return;

  // The booking is over unpaid: its lead leaves `Pendente` (JAM-693).
  if (closed.tourRequestId) await closeUnpaidLeads([closed.tourRequestId], now);

  await recordAuditOrWarn({
    actorUserId: null,
    action: "booking.expired",
    entityType: "booking",
    entityId: closed.id,
    after: { ref: bookingRef(closed.id), date: closed.date, status: options.status },
    ipAddress: null,
  });
}

/**
 * Take the seats of a booking whose hold lapsed back, if they are still free.
 *
 * The same re-check and guarded claim as a payment link's "Pagar"
 * (`lib/payment-link.ts`), under the departure's lock, so a guest starting a
 * checkout for the same seats in the same second waits and then reads this
 * booking. The team's audience: the guest booked inside the notice when they
 * started, and only capacity binds now. Returns false when the seats are gone
 * or the check cannot be read: the payment then waits for a person, which is
 * a phone call and never an overbooked car.
 */
async function reclaimLapsedHold(booking: Booking, now: Date): Promise<boolean> {
  try {
    return await withDepartureLock(booking.date, booking.slot, async () => {
      const fit = await checkSlotAvailable({
        experienceSlug: booking.experienceSlug,
        date: booking.date,
        slot: booking.slot,
        partySize: booking.partySize,
        mode: booking.mode,
        occupancy: await slotOccupancyOn(booking.date, booking.slot, now),
        audience: "team",
      });
      if (!fit.ok) return false;
      // Guarded on the lapsed hold: a second caller (the webhook and the
      // confirmation page race) finds the hold live again, claims nothing,
      // and goes on to the confirm guard, which settles the race.
      const [held] = await db
        .update(bookings)
        .set({
          holdExpiresAt: holdExpiryFrom(now),
          vehicleClass: fit.vehicleClass,
          sharedCarId: fit.sharedCarId,
          updatedAt: now,
        })
        .where(
          and(
            eq(bookings.id, booking.id),
            eq(bookings.status, "pending"),
            isNull(bookings.latePaymentAt),
            lte(bookings.holdExpiresAt, now),
          ),
        )
        .returning({ id: bookings.id });
      if (held) return true;
      const [current] = await db
        .select({ holdExpiresAt: bookings.holdExpiresAt })
        .from(bookings)
        .where(eq(bookings.id, booking.id))
        .limit(1);
      return current !== undefined && current.holdExpiresAt.getTime() > now.getTime();
    });
  } catch (err) {
    console.error(`[booking] couldn't re-check the seats of ${bookingRef(booking.id)}`, err);
    return false;
  }
}

/**
 * Close the open Stripe sessions of the lapsed holds on one departure, and the
 * bookings behind them.
 *
 * A hold lasts `BOOKING_HOLD_MINUTES` and its session `CHECKOUT_SESSION_MINUTES`,
 * because Stripe accepts no shorter session. In between, the seats are free for
 * other guests while the first guest can still pay. A new checkout on the
 * departure calls this first: once Stripe has expired a session, nobody can pay
 * it. A session that Stripe will not expire (already paid, already expired, or
 * Stripe out of reach) is left to its webhook, and a late payment is re-checked
 * by {@link confirmPaidBooking}. Returns how many sessions it closed.
 */
export async function expireLapsedCheckoutsOn(
  date: DateKey,
  slot: AvailabilitySlot,
  now: Date = new Date(),
): Promise<number> {
  if (!isStripeConfigured()) return 0;
  const lapsed = await db
    .select({ sessionId: bookings.stripeSessionId })
    .from(bookings)
    .where(
      and(
        eq(bookings.date, date),
        eq(bookings.slot, slot),
        eq(bookings.status, "pending"),
        isNotNull(bookings.stripeSessionId),
        lte(bookings.holdExpiresAt, now),
      ),
    );

  let closed = 0;
  for (const { sessionId } of lapsed) {
    if (!sessionId) continue;
    try {
      await onOwningAccount((options) =>
        stripe().checkout.sessions.expire(sessionId, {}, options),
      );
    } catch (err) {
      console.warn(`[booking] Stripe did not expire ${sessionId}`, err);
      continue;
    }
    await closeUnpaidBooking({ sessionId, status: "expired" });
    closed += 1;
  }
  return closed;
}

/**
 * The checkout session a client secret belongs to, or `null` when the value is
 * not shaped like one. Stripe's client secrets are the session id with
 * `_secret_` and a random part appended; nothing is trusted on the strength of
 * this parse — it only says which session to go and ask Stripe about.
 */
export function sessionIdFromClientSecret(clientSecret: string): string | null {
  const match = /^(cs_(?:test|live)_[A-Za-z0-9]+)_secret_[A-Za-z0-9]+$/.exec(clientSecret);
  return match ? match[1] : null;
}

/** Equal strings, compared in constant time — a secret is being checked. */
function sameSecret(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * The guest pressed "back" on the payment step: end their checkout now and
 * give the car back, rather than holding it for the rest of the half hour.
 *
 * Without this, a guest who goes back to change their party size and pays
 * again is competing with their own abandoned hold — and with two cars in the
 * fleet, that first hold can be the reason the second attempt is told the day
 * is gone.
 *
 * **Only the guest's own, unpaid checkout.** The caller holds a client secret,
 * which Stripe gave only to the browser that started this session; the secret
 * is checked against the session Stripe returns, so a session id alone — which
 * appears in URLs and logs — releases nothing. The booking must still be
 * `pending` here and the session still `open` at Stripe: a payment that has
 * gone through is never expired out from under the guest, and a second press
 * finds nothing left to do.
 *
 * Expiring the session is the release. The `checkout.session.expired` webhook
 * then closes the booking as it does for any lapsed checkout; the same close is
 * run here as well so the car is free the moment this returns, whether or not
 * the webhook has arrived yet — {@link closeUnpaidBooking} is guarded by
 * `status = 'pending'`, so whichever runs second changes nothing.
 */
export async function releaseBookingCheckout(
  clientSecret: string,
): Promise<"released" | "ignored"> {
  const sessionId = sessionIdFromClientSecret(clientSecret);
  if (!sessionId || !isStripeConfigured()) return "ignored";

  const [booking] = await db
    .select({ id: bookings.id })
    .from(bookings)
    .where(and(eq(bookings.stripeSessionId, sessionId), eq(bookings.status, "pending")))
    .limit(1);
  if (!booking) return "ignored";

  const session = await onOwningAccount((options) =>
    stripe().checkout.sessions.retrieve(sessionId, {}, options),
  );
  if (!session.client_secret || !sameSecret(session.client_secret, clientSecret)) {
    return "ignored";
  }
  if (session.status !== "open") return "ignored";

  await onOwningAccount((options) =>
    stripe().checkout.sessions.expire(sessionId, {}, options),
  );
  await closeUnpaidBooking({ sessionId, status: "expired" });
  return "released";
}
