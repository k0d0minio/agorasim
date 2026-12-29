import Link from "next/link";
import { Inbox, Percent, Plus, Receipt, Search } from "lucide-react";
import { requireAdmin } from "@/lib/admin-auth";
import { requestStatusFromParam } from "@/lib/admin-format";
import { lastAuditByEntity } from "@/lib/audit";
import { formatDay, todayKey } from "@/lib/availability";
import { balanceMessagesLabel, eventWhenLabel } from "@/lib/balance-schedule";
import { catalogueIndex, listCatalogue } from "@/lib/experience-catalogue";
import { listOpenDepartures, manualBookingTours } from "@/lib/manual-booking";
import { listQuoteBalanceMessages, type QuoteBalanceMessage } from "@/lib/message-log";
import { formatAdminPrice } from "@/lib/money";
import {
  listUnpaidBalancesDue,
  quoteRef,
  type UnpaidBalance,
  type UnpaidBalancesDue,
} from "@/lib/quotes";
import { bookedRetentionDays, countPendingRetention, retentionDays } from "@/lib/retention";
import type { SourceMonth } from "@/lib/booking-source";
import { listSalesBoard, listSourceCounts } from "@/lib/sales";
import { AdminShell } from "@/components/admin/admin-shell";
import { buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PlaceholderPanel } from "@/components/admin/placeholder-panel";
import { SalesBoard } from "@/components/admin/sales-board";
import { SalesSearchResults } from "@/components/admin/sales-search-results";
import { SourceCountsPanel } from "@/components/admin/source-counts-panel";
import { SubjectExportForm } from "@/components/admin/subject-export-form";
import {
  UnpaidBalancesPanel,
  type UnpaidBalanceItem,
} from "@/components/admin/unpaid-balances-panel";

// Reads live data — never prerender at build time.
export const dynamic = "force-dynamic";

/** "Saldo por pagar" when it is not read — a search, or a read that failed. */
const NO_UNPAID_BALANCES: UnpaidBalancesDue = { upcoming: [], past: [], pastTotal: 0 };

/**
 * Sales — every enquiry and every booking, on one board.
 *
 * This screen replaces three: Submissions (a table of website enquiries), the
 * CRM pipeline (a board of example leads) and Bookings (a table of example
 * bookings). All three mocks are gone with them — every card here is a lead
 * somebody actually sent. For a while it kept a table view and a row of filters
 * as well, and the result was one screen wearing three toolbars. The board won:
 * the columns *are* the status filter, triage is the daily job, and everything
 * the table did that the board doesn't lives on a card's own detail page.
 *
 * Each column holds its newest records up to a bound (see `SALES_STAGE_LIMIT`)
 * while its header shows the true total — a full column is visibly capped, not
 * quietly wrong. A search (`?q=`) is the way past the cap: matches are served
 * server-side against name, e-mail and phone across every stage, and shown as
 * one flat list with the count.
 *
 * `?fase=` opens the board on one stage (`requestStatusParam`) — the admin
 * home's quick-access cards link here with it. An unknown value is ignored.
 */
export default async function AdminSalesPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; fase?: string }>;
}) {
  const { q, fase } = await searchParams;
  const query = q?.trim();
  const initialStage = requestStatusFromParam(fase);

  // Every operator can triage; only owners can export guest data below.
  const viewer = await requireAdmin();
  const isOwner = viewer.role === "owner";

  const now = new Date();
  const [{ records, totalEnquiries, countsByStatus }, catalogue, openDays, unpaid, sourceMonths] =
    await Promise.all([
      listSalesBoard(query),
      listCatalogue(),
      // The picker behind every card's "Registar reserva": one read for the
      // whole board, shared by all of them. See `lib/manual-booking.ts`.
      listOpenDepartures(),
      // "Saldo por pagar" — the T−3 flag, computed on every render of the
      // board (a search hides it). A panel that cannot be read is left out
      // rather than taking the board down with it.
      query
        ? Promise.resolve<UnpaidBalancesDue>(NO_UNPAID_BALANCES)
        : listUnpaidBalancesDue({ now }).catch((err): UnpaidBalancesDue => {
            console.error("[sales] unpaid balances could not be read", err);
            return NO_UNPAID_BALANCES;
          }),
      // "Origem das reservas". Not read for a search, and never a reason for
      // the board not to load: a failed read hides the panel.
      query
        ? Promise.resolve<SourceMonth[]>([])
        : listSourceCounts(now).catch((err): SourceMonth[] => {
            console.error("[sales] source counts could not be read", err);
            return [];
          }),
    ]);

  const [lastChanged, pendingRetention, balanceMessages] = await Promise.all([
    // One query for the whole page's "last changed by" lines, not one per row.
    lastAuditByEntity(
      "tour_request",
      records.map((record) => record.id),
    ),
    countPendingRetention(),
    listQuoteBalanceMessages(
      [...unpaid.upcoming, ...unpaid.past].map(({ quote }) => quote.id),
    ).catch((err) => {
      console.error("[sales] balance messages could not be read", err);
      return new Map<string, QuoteBalanceMessage[]>();
    }),
  ]);

  const today = todayKey(now);
  const toUnpaidItem = ({ quote, payment, leadName }: UnpaidBalance): UnpaidBalanceItem => ({
    quoteId: quote.id,
    href: quote.tourRequestId ? `/admin/sales/${quote.tourRequestId}` : null,
    ref: quoteRef(quote.id),
    couple: leadName ?? "—",
    eventDateLabel: formatDay(quote.eventDate, "pt"),
    whenLabel: eventWhenLabel(quote.eventDate, today),
    venue: quote.venue,
    amountLabel: formatAdminPrice(payment.amountCents, payment.currency),
    messagesLabel: balanceMessagesLabel(balanceMessages.get(quote.id)),
  });
  const index = catalogueIndex(catalogue);
  // The tours a phone booking can be recorded against — active signature
  // routes, the same set the Calendar's "Nova reserva" sheet sells.
  const sellableTours = manualBookingTours(catalogue);
  const countLabel = `${totalEnquiries} ${totalEnquiries === 1 ? "pedido" : "pedidos"}`;

  return (
    <AdminShell width="wide">
      {/*
        Lead lookup — "where is that couple's enquiry?". No query shows the
        board; any query searches every lead, reaching past the per-stage cap.
      */}
      <div className="mb-6 flex flex-wrap items-end gap-3">
        <form method="get" className="min-w-0 flex-1 basis-full sm:basis-auto">
          <label htmlFor="sales-search" className="text-sm font-medium">
            Procurar pedidos
          </label>
          <div className="relative mt-1.5 max-w-md">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input
              id="sales-search"
              name="q"
              type="search"
              defaultValue={query}
              placeholder="Nome, e-mail ou telefone"
              className="pl-9"
            />
          </div>
        </form>
        {/* A quote with no enquiry behind it — a personalised tour, a wedding or
            an event agreed on the phone (`createQuoteFromScratch`). */}
        {/* The payments and refunds to invoice by hand (JAM-528). */}
        <Link href="/admin/sales/faturar" className={buttonVariants({ variant: "outline" })}>
          <Receipt className="size-4" />
          Para faturar
        </Link>
        {/* The commission paid to the platform, month by month (JAM-699). */}
        <Link href="/admin/sales/comissoes" className={buttonVariants({ variant: "outline" })}>
          <Percent className="size-4" />
          Comissões
        </Link>
        <Link href="/admin/sales/new" className={buttonVariants()}>
          <Plus className="size-4" />
          Novo orçamento
        </Link>
      </div>

      {query ? null : (
        <UnpaidBalancesPanel
          upcoming={unpaid.upcoming.map(toUnpaidItem)}
          past={unpaid.past.map(toUnpaidItem)}
          hiddenPast={Math.max(0, unpaid.pastTotal - unpaid.past.length)}
        />
      )}

      {query ? (
        <SalesSearchResults
          records={records}
          query={query}
          catalogue={index}
          lastChanged={lastChanged}
          now={now}
        />
      ) : records.length === 0 ? (
        <PlaceholderPanel
          icon={Inbox}
          title="Ainda não há pedidos"
          description="Quando alguém preencher o formulário do site, o pedido aparece aqui como cartão no quadro."
        />
      ) : (
        <SalesBoard
          records={records}
          catalogue={index}
          countsByStatus={countsByStatus}
          lastChanged={lastChanged}
          now={now}
          openDays={openDays}
          tours={sellableTours}
          initialStage={initialStage}
        />
      )}

      {sourceMonths.length > 0 ? <SourceCountsPanel months={sourceMonths} /> : null}

      <div className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
        {query ? null : (
          <span className="flex items-center gap-1.5">
            <Inbox className="size-3.5" />
            {countLabel}
          </span>
        )}
        {/* The retention policy, made visible. A scheduled job that quietly
            erases data nobody knew was scheduled to go is how surprises happen. */}
        <span>
          Os pedidos que não deram reserva são anonimizados ao fim de {retentionDays()} dias
          {pendingRetention > 0 ? ` · ${pendingRetention} na próxima limpeza` : ""}
        </span>
        <span>
          As reservas ficam completas até {bookedRetentionDays()} dias depois do evento; depois só fica o que a fatura e o período fiscal pedem
        </span>
      </div>

      {/* Owner-only, because a subject-access export is a bulk read of guest
          PII — exactly what a collaborator account is not for. */}
      {isOwner ? (
        <div className="mt-8">
          <SubjectExportForm />
        </div>
      ) : null}
    </AdminShell>
  );
}
