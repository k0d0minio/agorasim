import Link from "next/link";
import { ArrowRight } from "lucide-react";
import type { ContentStatus, FeatureRequestStatus } from "@/db/schema";
import { AdminShell } from "@/components/admin/admin-shell";
import { InDevLegend, InDevMarker } from "@/components/admin/in-dev-marker";
import { requireAdmin } from "@/lib/admin-auth";
import { requestStatusParam } from "@/lib/admin-format";
import {
  orNull,
  readAttention,
  readCounts,
  readDepartures,
  type HomeRow,
} from "@/lib/admin-home";
import { adminAreas } from "@/lib/admin-nav";
import { addDays, todayKey } from "@/lib/date-keys";
import { Badge } from "@/components/ui/badge";
import { Card, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";

// Reads live counts — never prerender at build time.
export const dynamic = "force-dynamic";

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
   * The six status counts go in one `db.batch` (`readCounts`). "Hoje" and
   * "Precisa de atenção" read alongside, from `lib/admin-home.ts`. A read
   * that fails leaves its part out and is logged; the page still loads.
   */
  const countsRead = orNull(readCounts());
  const [counts, departures, attention] = await Promise.all([
    countsRead,
    orNull(readDepartures(today, tomorrow, now)),
    readAttention(
      now,
      today,
      countsRead.then((rows) => (rows ? tally(rows[0], ["new"]) : null)),
    ),
  ]);
  const newCount = counts ? tally(counts[0], ["new"]) : null;

  const summary = counts
    ? (() => {
        const [requests, features, geo, blog, social, email] = counts;
        const drafts = [geo, blog, social, email];
        return {
          booked: tally(requests, ["booked"]),
          draftsToReview: drafts.reduce((total, rows) => total + tally(rows, REVIEW), 0),
          publishedCount: drafts.reduce((total, rows) => total + tally(rows, PUBLISHED), 0),
          openFeatures: tally(features, OPEN_FEATURE),
        };
      })()
    : null;

  return (
    <AdminShell>
      <div className="flex flex-col gap-8">
        {departures ? (
          <section aria-label="Hoje" className="flex flex-col gap-4">
            {[
              { label: "Hoje", rows: departures.today },
              { label: "Amanhã", rows: departures.tomorrow },
            ].map((day) => (
              <div key={day.label} className="flex flex-col gap-1.5">
                <h2 className="font-heading text-sm font-semibold text-muted-foreground uppercase tracking-wide">
                  {day.label}
                </h2>
                {day.rows.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Nenhuma partida.</p>
                ) : (
                  <ul className="flex flex-col gap-1.5">
                    {day.rows.map((row) => (
                      <li key={row.key}>
                        <DepartureRow row={row} />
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
          {attention.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nada por tratar.</p>
          ) : (
            <ul className="flex flex-col gap-1.5">
              {attention.map((item) => (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    className="flex min-h-11 items-center justify-between gap-2 rounded-lg bg-muted/40 px-3 py-1.5 text-sm font-medium transition-colors hover:bg-muted/70 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
                  >
                    {item.label}
                    <ArrowRight className="size-3.5" aria-hidden />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        {summary ? (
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
                {summary.booked} reservados
              </Link>
              {` · ${summary.draftsToReview} rascunhos por rever · ${summary.publishedCount} publicados · ${summary.openFeatures} sugestões em aberto`}
            </p>
          </section>
        ) : null}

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

/** One departure: time, tour, people, car and the badge, linking to the lead when it has one. */
function DepartureRow({ row }: { row: HomeRow }) {
  const content = (
    <>
      <span className="text-sm font-medium">{row.time}</span>
      {row.tour ? <span className="text-sm text-muted-foreground">{row.tour}</span> : null}
      {row.people ? <span className="text-sm text-muted-foreground">{row.people}</span> : null}
      <span className="text-sm text-muted-foreground">{row.car}</span>
      <Badge variant={row.badge.variant}>{row.badge.label}</Badge>
    </>
  );
  return row.href ? (
    <Link
      href={row.href}
      className="flex min-h-11 flex-wrap items-center gap-x-2 gap-y-1 rounded-lg bg-muted/40 px-2 py-1.5 transition-colors hover:bg-muted/70 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
    >
      {content}
    </Link>
  ) : (
    <div className="flex min-h-11 flex-wrap items-center gap-x-2 gap-y-1 rounded-lg bg-muted/40 px-2 py-1.5">
      {content}
    </div>
  );
}
