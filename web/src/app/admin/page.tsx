import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { count } from "drizzle-orm";
import {
  db,
  tourRequests,
  featureRequests,
  geoContentDrafts,
  blogPostDrafts,
  socialPostDrafts,
  emailCampaignDrafts,
} from "@/db";
import type { ContentStatus, FeatureRequestStatus } from "@/db/schema";
import { AdminShell } from "@/components/admin/admin-shell";
import { InDevLegend, InDevMarker } from "@/components/admin/in-dev-marker";
import { requireAdmin } from "@/lib/admin-auth";
import { bookingDisplayMeta, requestStatusParam } from "@/lib/admin-format";
import { attentionRows, messageWindowStart } from "@/lib/admin-messages";
import { adminAreas } from "@/lib/admin-nav";
import { bookingsBetween } from "@/lib/bookings";
import { addDays, formatDay, todayKey } from "@/lib/date-keys";
import { tourQuoteHoldsBetween } from "@/lib/event-holds";
import { catalogueIndex, listCatalogue } from "@/lib/experience-catalogue";
import { carName } from "@/lib/fleet";
import { splitInvoiceList } from "@/lib/invoicing";
import { readInvoicing } from "@/lib/invoicing-read";
import { recentMessages } from "@/lib/message-log";
import { listUnpaidBalancesDue } from "@/lib/quotes";
import {
  TOUR_HOLD_SLOT_LABELS,
  VEHICLE_CLASS_LABELS,
  WHOLE_DEPARTURE_LABEL,
} from "@/lib/tour-quote";
import { departureLabels } from "@/content/logistics";
import { t } from "@/i18n/config";
import { Badge } from "@/components/ui/badge";
import { Card, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";

// Reads live counts — never prerender at build time.
export const dynamic = "force-dynamic";

/** One departure as "Hoje" lists it — a live booking or a paid tour quote. */
type Departure = {
  key: string;
  date: string;
  /** Morning first: a whole-day hold leaves in the morning too. */
  order: number;
  time: string;
  experience: string | null;
  partySize: number | null;
  car: string;
  paid: { label: string; variant: React.ComponentProps<typeof Badge>["variant"] };
  href: string | null;
};

/**
 * The departure's time as the tour states it (`content/logistics.ts`), or the
 * calendar's "Manhã · 10:00" / "Tarde · 14:00" for a tour with no label.
 */
function departureTime(experienceSlug: string | null, slot: "morning" | "afternoon"): string {
  const label = experienceSlug ? departureLabels[experienceSlug]?.[slot] : undefined;
  if (label) return t(label, "pt");
  return slot === "morning" ? "Manhã · 10:00" : "Tarde · 14:00";
}

/**
 * Today's and tomorrow's departures, from the calendar day view's own sources.
 * `null` when a read failed: the block is left out and the home still loads.
 */
async function readDepartures(today: string, tomorrow: string, now: Date) {
  try {
    const [bookings, holds, catalogue] = await Promise.all([
      bookingsBetween({ from: today, to: tomorrow, now }),
      tourQuoteHoldsBetween({ from: today, to: tomorrow }),
      listCatalogue(),
    ]);
    const index = catalogueIndex(catalogue);
    const experienceName = (slug: string) => {
      const entry = index.get(slug);
      return entry ? t(entry.title, "pt") : slug;
    };
    const departures: Departure[] = [
      ...bookings.map((booking) => ({
        key: booking.id,
        date: booking.date,
        order: booking.slot === "afternoon" ? 1 : 0,
        time: departureTime(booking.experienceSlug, booking.slot),
        experience: experienceName(booking.experienceSlug),
        partySize: booking.partySize,
        car: carName(booking.vehicleClass),
        // Every row here is live, so a `pending` one is a checkout open now.
        paid: bookingDisplayMeta[booking.status === "pending" ? "checkout" : booking.status],
        href: booking.tourRequestId ? `/admin/sales/${booking.tourRequestId}` : null,
      })),
      // A paid tour quote holds its departure or one car — paid in one go.
      ...holds.map((hold) => ({
        key: hold.quoteId,
        date: hold.date,
        order: hold.slot === "afternoon" ? 1 : 0,
        time:
          hold.slot === "full_day"
            ? TOUR_HOLD_SLOT_LABELS.full_day
            : departureTime(hold.experienceSlug, hold.slot),
        experience: hold.experienceSlug ? experienceName(hold.experienceSlug) : null,
        partySize: hold.partySize,
        car: hold.vehicleClass ? VEHICLE_CLASS_LABELS[hold.vehicleClass] : WHOLE_DEPARTURE_LABEL,
        paid: bookingDisplayMeta.confirmed,
        href: hold.tourRequestId ? `/admin/sales/${hold.tourRequestId}` : null,
      })),
    ];
    return departures.sort((a, b) => a.order - b.order);
  } catch (err) {
    console.error("[admin] today's departures could not be read", err);
    return null;
  }
}

/** A count behind "Precisa de atenção", or `null` when its read failed (logged). */
function countOrNull(read: Promise<number>, what: string): Promise<number | null> {
  return read.catch((err): null => {
    console.error(`[admin] ${what} could not be read`, err);
    return null;
  });
}

const REVIEW: ContentStatus[] = ["draft", "in_review"];
const PUBLISHED: ContentStatus[] = ["published"];
const OPEN_FEATURE: FeatureRequestStatus[] = ["new", "planned", "in_progress"];

/** Total the rows of a `GROUP BY status` result that match one of `statuses`. */
function tally<S extends string>(rows: { status: S; n: number }[], statuses: readonly S[]): number {
  return rows.reduce((total, row) => (statuses.includes(row.status) ? total + row.n : total), 0);
}

export default async function AdminDashboardPage() {
  const viewer = await requireAdmin();

  const now = new Date();
  const today = todayKey(now);
  const tomorrow = addDays(today, 1);

  /*
   * One `GROUP BY status` per table instead of a `count()` per stat. Neon's HTTP
   * driver opens a connection per query, so the old ten stats meant ten round
   * trips on every render of a `force-dynamic` page; `db.batch` sends these six
   * as a single request and the per-status arithmetic happens here. The reads
   * behind "Hoje" and "Precisa de atenção" go alongside; each counts what the
   * page it links to lists, and one that fails is left out (logged), as the
   * Sales board does for "Saldo por pagar".
   */
  const [
    [requests, features, geo, blog, social, email],
    departures,
    unpaidCount,
    overdueCount,
    failedCount,
  ] = await Promise.all([
    readCounts(),
    readDepartures(today, tomorrow, now),
    // "Saldo por pagar": the rows it lists, and the past ones it says it left out.
    countOrNull(
      listUnpaidBalancesDue({ now }).then((unpaid) => unpaid.upcoming.length + unpaid.pastTotal),
      "unpaid balances",
    ),
    // "Em atraso" on "Para faturar".
    countOrNull(
      readInvoicing().then(
        ({ entries, marks }) => splitInvoiceList(entries, marks, { day: today, today }).overdue.length,
      ),
      "overdue invoices",
    ),
    // The notifications page's own "Precisa de atenção": «Falhou» and «Por confirmar».
    countOrNull(
      recentMessages(messageWindowStart(now)).then((rows) => attentionRows(rows, now).length),
      "failed messages",
    ),
  ]);

  const drafts = [geo, blog, social, email];
  const draftsToReview = drafts.reduce((total, rows) => total + tally(rows, REVIEW), 0);
  const publishedCount = drafts.reduce((total, rows) => total + tally(rows, PUBLISHED), 0);
  const newCount = tally(requests, ["new"]);

  /*
   * What needs doing, one row per kind, each linking to where it is done. A
   * kind with nothing to show is left out; a kind whose read failed too.
   */
  const attentionCounts = [
    { label: "Pedidos novos", count: newCount, href: `/admin/sales?fase=${requestStatusParam.new}` },
    { label: "Saldo por pagar", count: unpaidCount, href: "/admin/sales" },
    { label: "Faturas em atraso", count: overdueCount, href: "/admin/sales/faturar" },
    { label: "Mensagens que falharam", count: failedCount, href: "/admin/notifications" },
  ];
  const attention = attentionCounts.filter((item) => item.count !== null && item.count > 0);
  const nothingPending = attentionCounts.every((item) => item.count === 0);

  const days = [today, tomorrow].map((date) => ({
    date,
    label: formatDay(date, "pt"),
    rows: departures?.filter((departure) => departure.date === date) ?? [],
  }));

  return (
    <AdminShell>
      <div className="flex flex-col gap-8">
        {departures ? (
          <section aria-labelledby="hoje" className="flex flex-col gap-3">
            <h2
              id="hoje"
              className="font-heading text-sm font-semibold text-muted-foreground uppercase tracking-wide"
            >
              Hoje
            </h2>
            {days.map((day) => (
              <div key={day.date} className="flex flex-col gap-1.5">
                <h3 className="text-sm font-medium first-letter:uppercase">{day.label}</h3>
                {day.rows.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Sem partidas.</p>
                ) : (
                  <ul className="flex flex-col gap-1.5">
                    {day.rows.map((departure) => (
                      <li key={departure.key}>
                        <DepartureRow departure={departure} />
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </section>
        ) : null}

        <section aria-labelledby="atencao" className="flex flex-col gap-3">
          <h2
            id="atencao"
            className="font-heading text-sm font-semibold text-muted-foreground uppercase tracking-wide"
          >
            Precisa de atenção
          </h2>
          {nothingPending ? (
            <p className="text-sm text-muted-foreground">Nada pendente.</p>
          ) : (
            <ul className="flex flex-col gap-1.5">
              {attention.map((item) => (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    className="flex min-h-11 items-center justify-between gap-2 rounded-lg bg-muted/40 px-3 py-1.5 text-sm transition-colors hover:bg-muted/70 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
                  >
                    <span className="font-medium">{item.label}</span>
                    <span className="flex items-center gap-1 tabular-nums">
                      {item.count}
                      <ArrowRight className="size-3.5" aria-hidden />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section>
          <h2 className="sr-only">Resumo</h2>
          {/*
            The two counts the team acts on first stay links: each opens the
            Sales board on its own stage (`?fase=`), so it matches the column.
          */}
          <p className="text-sm text-muted-foreground">
            <Link
              href={`/admin/sales?fase=${requestStatusParam.new}`}
              className="underline-offset-4 hover:underline"
            >
              {newCount} pedidos novos
            </Link>
            {" · "}
            <Link
              href={`/admin/sales?fase=${requestStatusParam.booked}`}
              className="underline-offset-4 hover:underline"
            >
              {tally(requests, ["booked"])} reservados
            </Link>
            {` · ${draftsToReview} rascunhos por rever · ${publishedCount} publicados · ${tally(features, OPEN_FEATURE)} sugestões em aberto`}
          </p>
        </section>

        <section className="flex flex-col gap-4">
          <h2 className="font-heading text-sm font-semibold text-muted-foreground uppercase tracking-wide">
            Áreas
          </h2>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {adminAreas(viewer.role).map(({ href, icon: Icon, label, cardTitle, description, dev }) => (
              <Link
                key={href}
                href={href}
                className="group/section rounded-xl focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
              >
                <Card className="h-full transition-colors group-hover/section:ring-foreground/20">
                  <CardHeader>
                    <div className="flex items-start justify-between">
                      <div className="flex size-9 items-center justify-center rounded-lg bg-primary/10 text-primary">
                        <Icon className="size-4.5" />
                      </div>
                      {/*
                        The same dot used in both navs, not a third signal: an
                        area in development is marked here and banners itself.
                      */}
                      {dev && <InDevMarker className="mt-3" />}
                    </div>
                    <CardTitle className="mt-2 flex items-center gap-1">
                      {cardTitle ?? label}
                      <ArrowRight className="size-4 -translate-x-1 opacity-0 transition-all group-hover/section:translate-x-0 group-hover/section:opacity-100" />
                    </CardTitle>
                    <CardDescription>{description}</CardDescription>
                  </CardHeader>
                </Card>
              </Link>
            ))}
          </div>
          <InDevLegend />
        </section>
      </div>
    </AdminShell>
  );
}

/** One departure: time, tour, party, car and whether it is paid, linking to the lead. */
function DepartureRow({ departure }: { departure: Departure }) {
  const party =
    departure.partySize === null
      ? null
      : departure.partySize === 1
        ? "1 pessoa"
        : `${departure.partySize} pessoas`;
  const row = (
    <>
      <span className="text-sm font-medium">{departure.time}</span>
      {departure.experience ? (
        <span className="text-sm text-muted-foreground">{departure.experience}</span>
      ) : null}
      {party ? <span className="text-sm text-muted-foreground">{party}</span> : null}
      <span className="text-sm text-muted-foreground">{departure.car}</span>
      <Badge variant={departure.paid.variant}>{departure.paid.label}</Badge>
    </>
  );
  return departure.href ? (
    <Link
      href={departure.href}
      className="flex min-h-11 flex-wrap items-center gap-x-2 gap-y-1 rounded-lg bg-muted/40 px-2 py-1.5 transition-colors hover:bg-muted/70 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
    >
      {row}
    </Link>
  ) : (
    <div className="flex min-h-11 flex-wrap items-center gap-x-2 gap-y-1 rounded-lg bg-muted/40 px-2 py-1.5">
      {row}
    </div>
  );
}

/** The six `GROUP BY status` reads behind the counts, in one `db.batch`. */
function readCounts() {
  return db.batch([
    db
      .select({ status: tourRequests.status, n: count() })
      .from(tourRequests)
      .groupBy(tourRequests.status),
    db
      .select({ status: featureRequests.status, n: count() })
      .from(featureRequests)
      .groupBy(featureRequests.status),
    db
      .select({ status: geoContentDrafts.status, n: count() })
      .from(geoContentDrafts)
      .groupBy(geoContentDrafts.status),
    db
      .select({ status: blogPostDrafts.status, n: count() })
      .from(blogPostDrafts)
      .groupBy(blogPostDrafts.status),
    db
      .select({ status: socialPostDrafts.status, n: count() })
      .from(socialPostDrafts)
      .groupBy(socialPostDrafts.status),
    db
      .select({ status: emailCampaignDrafts.status, n: count() })
      .from(emailCampaignDrafts)
      .groupBy(emailCampaignDrafts.status),
  ]);
}
