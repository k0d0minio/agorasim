import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CheckCircle2, Clock, HelpCircle } from "lucide-react";

import { bookingContent } from "@/content/booking";
import { bookingEmails } from "@/content/emails";
import { departureLabel, meetingPoints } from "@/content/logistics";
import { isLocale, t, type Locale } from "@/i18n/config";
import { formatDay } from "@/lib/availability";
import { confirmPaidBooking } from "@/lib/booking-checkout";
import { bookingRef } from "@/lib/bookings";
import { listCatalogue } from "@/lib/experience-catalogue";
import { formatPrice } from "@/lib/money";
import { href } from "@/lib/routes";
import { isStripeConfigured, onOwningAccount, stripe } from "@/lib/stripe";
import { Spot } from "@/components/brand/spot";
import { Section } from "@/components/section";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";

/** Reads a live Stripe session — never prerendered, never cached. */
export const dynamic = "force-dynamic";

/**
 * Where Stripe sends a guest after they pay.
 *
 * Deliberately not in `lib/routes.ts`: it is a transactional page reached once,
 * from an external redirect, with a session id in the query. It has no place in
 * the nav, the sitemap or the hreflang set, and it carries a `noindex` so a
 * crawler that finds the URL in a referrer log does not put "Booking confirmed"
 * into search results.
 *
 * **It also reconciles.** The webhook is the authority on payment, but it can
 * be late, and on a fresh deployment it can be misconfigured — which would
 * leave a guest who has paid staring at "confirming…" forever. So this page
 * asks Stripe directly whether the session is paid and, if it is, runs the same
 * idempotent confirmation the webhook runs. Whichever gets there first does the
 * work and sends the emails; the other finds it already done.
 */
export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export default async function BookingConfirmationPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ session_id?: string }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const l: Locale = locale;
  const c = bookingContent.confirmation;

  const sessionId = (await searchParams).session_id?.trim();

  const state = sessionId ? await resolve(sessionId, l) : { kind: "unknown" as const };

  return (
    // A shorter top on a phone: the drawing, the heading and the booking details
    // must all fit in the first screen at 375 × 667.
    <Section className="pt-8 sm:pt-20">
      <div className="mx-auto max-w-xl">
        {state.kind === "confirmed" ? (
          <>
            <Spot className="mb-4 w-28 sm:w-48" />
            <Panel
              tone="good"
              icon={<CheckCircle2 className="size-5" />}
              title={t(c.title, l)}
              lead={t(c.lead, l)}
            >
              <dl className="mt-6 space-y-2 border-t pt-4 text-sm">
                <Row label={t(c.reference, l)} value={state.ref} />
                <Row label={t(bookingContent.labels.experience, l)} value={state.experience} />
                <Row label={t(bookingEmails.guest.labels.date, l)} value={state.date} />
                <Row label={t(bookingEmails.guest.labels.departure, l)} value={state.departure} />
                {state.meetingPoint ? (
                  <Row
                    label={t(bookingEmails.guest.labels.meetingPoint, l)}
                    value={state.meetingPoint.address}
                    href={state.meetingPoint.mapsUrl}
                  />
                ) : null}
                <Row
                  label={t(bookingEmails.guest.labels.party, l)}
                  value={String(state.partySize)}
                />
                <Row label={t(bookingContent.labels.total, l)} value={state.total} />
              </dl>
              <p className="mt-4 text-sm text-muted-foreground">{t(c.emailNote, l)}</p>
            </Panel>
          </>
        ) : state.kind === "late-payment" ? (
          <Panel
            tone="wait"
            icon={<Clock className="size-5" />}
            title={t(c.latePaymentTitle, l)}
            lead={t(c.latePaymentLead, l)}
          >
            <dl className="mt-6 space-y-2 border-t pt-4 text-sm">
              <Row label={t(c.reference, l)} value={state.ref} />
              <Row label={t(bookingContent.labels.experience, l)} value={state.experience} />
              <Row label={t(bookingEmails.guest.labels.date, l)} value={state.date} />
              <Row label={t(bookingEmails.latePayment.labels.paid, l)} value={state.total} />
            </dl>
          </Panel>
        ) : state.kind === "pending" ? (
          <Panel
            tone="wait"
            icon={<Clock className="size-5" />}
            title={t(c.pendingTitle, l)}
            lead={t(c.pendingLead, l)}
          />
        ) : (
          <Panel
            tone="wait"
            icon={<HelpCircle className="size-5" />}
            title={t(c.unknownTitle, l)}
            lead={t(c.unknownLead, l)}
          />
        )}

        <div className="mt-8 flex flex-wrap gap-3">
          <Button asChild size="lg">
            <Link href={href(l, "home")}>{t(c.backHome, l)}</Link>
          </Button>
          <Button asChild size="lg" variant="outline">
            <Link href={href(l, "contactos")}>{t(c.contactUs, l)}</Link>
          </Button>
        </div>
      </div>
    </Section>
  );
}

type ResolvedBooking =
  | {
      kind: "confirmed";
      ref: string;
      date: string;
      experience: string;
      departure: string;
      /** Absent for a tour the logistics map does not name — never guessed. */
      meetingPoint: { address: string; mapsUrl: string } | null;
      partySize: number;
      total: string;
    }
  | {
      /** Paid, but the booking could not take it — the team decides (JAM-697). */
      kind: "late-payment";
      ref: string;
      date: string;
      experience: string;
      total: string;
    }
  | { kind: "pending" }
  | { kind: "unknown" };

/**
 * Work out what actually happened, and finish the job if the webhook hasn't.
 *
 * Every failure here — Stripe unreachable, an unknown session, a database
 * error — resolves to "pending" rather than to an error page. The guest's money
 * has left their account; the worst thing this page can do is tell them
 * something went wrong when it did not.
 */
async function resolve(sessionId: string, locale: Locale): Promise<ResolvedBooking> {
  if (!isStripeConfigured()) return { kind: "unknown" };

  try {
    // `onOwningAccount` rather than a bare retrieve: with Connect configured the
    // session lives on the client's account, and a booking taken before that
    // switch still lives on the platform's. Both have to resolve, or a guest who
    // has paid is told their booking is pending.
    const session = await onOwningAccount((account) =>
      stripe().checkout.sessions.retrieve(sessionId, undefined, account),
    );
    if (session.payment_status !== "paid") return { kind: "pending" };

    const catalogue = await listCatalogue();
    const outcome = await confirmPaidBooking({
      sessionId,
      paymentIntentId:
        typeof session.payment_intent === "string"
          ? session.payment_intent
          : (session.payment_intent?.id ?? null),
      catalogue: new Map(catalogue.map((entry) => [entry.slug, entry])),
      // The `/pt` or `/en` this page was reached on. Whichever of this page and
      // the webhook gets to the booking first sends the confirmation, and when
      // it is this one, the guest's mail goes out in the language of the page
      // they are looking at.
      pathLocale: locale,
    });

    const name = (slug: string) => {
      const entry = catalogue.find((candidate) => candidate.slug === slug);
      return entry ? t(entry.title, locale) : slug;
    };

    // Flagged for the team: the same story the guest's email tells, not
    // "confirming…" for a booking that will not confirm on its own.
    if (outcome.status === "not-payable" && outcome.booking.latePaymentAt) {
      const booking = outcome.booking;
      return {
        kind: "late-payment",
        ref: bookingRef(booking.id),
        date: formatDay(booking.date, locale),
        experience: [booking.experienceSlug, ...booking.addOns].map(name).join(" · "),
        total: formatPrice(booking.amountCents, locale, booking.currency),
      };
    }

    if (outcome.status !== "confirmed") return { kind: "pending" };

    const booking = outcome.booking;

    return {
      kind: "confirmed",
      ref: bookingRef(booking.id),
      date: formatDay(booking.date, locale),
      experience: [booking.experienceSlug, ...booking.addOns].map(name).join(" · "),
      departure: t(departureLabel(booking.experienceSlug, booking.slot), locale),
      meetingPoint: meetingPoints[booking.experienceSlug] ?? null,
      partySize: booking.partySize,
      total: formatPrice(booking.amountCents, locale, booking.currency),
    };
  } catch (err) {
    console.error(`[checkout] couldn't resolve session ${sessionId}`, err);
    return { kind: "pending" };
  }
}

function Row({ label, value, href }: { label: string; value: string; href?: string }) {
  return (
    <div className="flex justify-between gap-4">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right font-medium">
        {href ? (
          <a href={href} className="underline hover:text-primary">
            {value}
          </a>
        ) : (
          value
        )}
      </dd>
    </div>
  );
}

function Panel({
  tone,
  icon,
  title,
  lead,
  children,
}: {
  tone: "good" | "wait";
  icon: React.ReactNode;
  title: string;
  lead: string;
  children?: React.ReactNode;
}) {
  return (
    <Card>
      <CardContent className="p-6">
        <div
          className={
            tone === "good"
              ? "flex size-11 items-center justify-center rounded-xl bg-primary/10 text-primary"
              : "flex size-11 items-center justify-center rounded-xl bg-muted text-muted-foreground"
          }
        >
          {icon}
        </div>
        <h1 className="mt-4 font-heading text-2xl font-semibold">{title}</h1>
        <p className="mt-2 text-muted-foreground">{lead}</p>
        {children}
      </CardContent>
    </Card>
  );
}
