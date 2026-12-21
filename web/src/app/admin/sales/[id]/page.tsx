import { notFound } from "next/navigation";
import { Mail, MessageCircle, Phone } from "lucide-react";
import { eq } from "drizzle-orm";
import { db, tourRequests } from "@/db";
import { departureLabel } from "@/content/logistics";
import { classicCars } from "@/content/site";
import { ceremonyTimeLabel, serviceHoursLabel } from "@/content/quote-request";
import { bookingModePt } from "@/content/emails";
import { t } from "@/i18n/config";
import { requireAdmin } from "@/lib/admin-auth";
import {
  auditActionLabel,
  bookingDisplayMeta,
  bookingDisplayStatus,
  formatDate,
  formatDateTime,
  formatRelativeTime,
  leadLocaleLabel,
  leadSourceLabel,
} from "@/lib/admin-format";
import { listAuditForEntity } from "@/lib/audit";
import { mailtoHref, whatsAppHref, type ContactContext } from "@/lib/contact-templates";
import { catalogueIndex, listCatalogue } from "@/lib/experience-catalogue";
import { toTelHref, toWhatsAppNumber } from "@/lib/phone";
import { paymentCommissionLabel, requestStatusMeta } from "@/lib/admin-format";
import { StatusTone } from "@/lib/admin-status";
import { awaitsLinkPayment, bookingRef } from "@/lib/bookings";
import { formatAdminPrice } from "@/lib/money";
import { canMarkNoShow } from "@/lib/booking-no-show";
import { refundableCents } from "@/lib/booking-refund";
import { formatDay, isDateKey, todayKey } from "@/lib/availability";
import { balanceMessagesLabel, balanceOf, isBalanceFlagged } from "@/lib/balance-schedule";
import {
  listQuoteBalanceMessages,
  paymentReminderLog,
  type QuoteBalanceMessage,
} from "@/lib/message-log";
import { canRemind, formatReminderTime } from "@/lib/payment-reminder";
import { isOpenInstalment } from "@/lib/quote-math";
import { groupMoveTargets, listMoveTargets } from "@/lib/booking-move";
import {
  listOpenDepartures,
  manualBookingPrefill,
  manualBookingTours,
} from "@/lib/manual-booking";
import {
  bookingsForLead,
  bookingSummaries,
  leadDayLabel,
  recordFromRequest,
} from "@/lib/sales";
import { bookingClashesForDrafts, quoteEmailStates } from "@/lib/quote-builder";
import {
  canCopyAsNewVersion,
  canStartQuote,
  depositRefundedInFull,
  dueInstalment,
  instalmentRefundableCents,
  listQuotesForLead,
  wasSuperseded,
  type QuoteWithPayments,
} from "@/lib/quotes";
import { AdminShell } from "@/components/admin/admin-shell";
import { CancelBookingDialog } from "@/components/admin/cancel-booking-dialog";
import { MoveBookingDialog } from "@/components/admin/move-booking-dialog";
import { NoShowToggle } from "@/components/admin/no-show-toggle";
import {
  PaymentLinkActions,
  RemindBookingButton,
} from "@/components/admin/payment-link-actions";
import { DeleteSubmissionDialog } from "@/components/admin/delete-submission-dialog";
import {
  EnquiryKindIcon,
  ExperienceIconRow,
  ExperienceNames,
} from "@/components/admin/experience-icons";
import { LeadEditForm, type CatalogueOption } from "@/components/admin/lead-edit-form";
import { LeadManualBooking } from "@/components/admin/lead-manual-booking";
import { LeadQuoteCard, type QuoteCardItem } from "@/components/admin/lead-quote-card";
import { commissionKindOf, isQuotedKind, tourHoldOf } from "@/lib/tour-quote";
import { paymentRateBps } from "@/lib/commission";
import { tourCarVerdict } from "@/lib/tour-quote-hold";
import { ArchiveLeadButton, LogContactButton } from "@/components/admin/lead-quick-actions";
import { MarketingConsent, Received } from "@/components/admin/record-meta";
import { RequestStatusSelect } from "@/components/admin/request-status-select";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

// Reads live data — never prerender at build time.
export const dynamic = "force-dynamic";

/**
 * One lead, in full.
 *
 * The list can only ever show a summary, and everything an operator actually
 * wants to *do* with a lead — reply to it, correct it, note what was agreed,
 * archive it, erase it on request — used to have nowhere to live but a table
 * row. This page is that place: the enquiry as it arrived, the ways to reach the
 * person, the editable record, and the history of who did what to it.
 */
export default async function AdminLeadPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const viewer = await requireAdmin();
  const isOwner = viewer.role === "owner";

  const { id } = await params;

  // A hand-typed or stale URL is a 404, not a 500 from the uuid cast.
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();

  const [lead] = await db.select().from(tourRequests).where(eq(tourRequests.id, id)).limit(1);
  if (!lead) notFound();

  const [catalogue, history, leadBookings, openDays, leadQuotes] = await Promise.all([
    listCatalogue(),
    listAuditForEntity("tour_request", lead.id),
    bookingsForLead(lead.id),
    // The "Registar reserva" picker: every departure still on sale between now
    // and the horizon, so a booking taken on the phone never needs the Calendar.
    listOpenDepartures(),
    // Weddings and events — a tour is sold, never quoted, unless the team
    // raised it from "Novo orçamento" (`lib/tour-quote.ts`).
    isQuotedKind(lead)
      ? listQuotesForLead(lead.id)
      : Promise.resolve<QuoteWithPayments[]>([]),
  ]);
  const [emailStates, clashes, balanceMessages] = await Promise.all([
    quoteEmailStates(leadQuotes.filter((quote) => quote.status === "sent")),
    // Tours already sold on a draft's event day — the builder warns before
    // "Enviar", because a paid deposit takes the whole day but cannot un-sell them.
    bookingClashesForDrafts(leadQuotes),
    // What went to the couple about the balance — the line above "Enviar
    // pedido do restante".
    listQuoteBalanceMessages(
      leadQuotes.filter((quote) => quote.status === "deposit_paid").map((quote) => quote.id),
    ).catch((err) => {
      console.error("[sales] balance messages could not be read", err);
      return new Map<string, QuoteBalanceMessage[]>();
    }),
  ]);

  const today = todayKey();

  /** The lead's NIF, then each quote's NIF that says something else (JAM-527). */
  const taxIds: { key: string; taxId: string }[] = [];
  if (lead.taxId) taxIds.push({ key: lead.id, taxId: lead.taxId });
  for (const quote of leadQuotes) {
    if (quote.taxId && !taxIds.some((entry) => entry.taxId === quote.taxId)) {
      taxIds.push({ key: quote.id, taxId: quote.taxId });
    }
  }

  /** The Orçamento card's rows — plain data, the days already in words. */
  const quoteItems: QuoteCardItem[] = leadQuotes.map((quote) => ({
    id: quote.id,
    status: quote.status,
    superseded: wasSuperseded(quote, leadQuotes),
    eventDate: quote.eventDate,
    eventDateLabel: formatDay(quote.eventDate, "pt"),
    venue: quote.venue,
    hold: tourHoldOf(quote),
    canChangeCar: tourCarVerdict(quote, today) === "ok",
    lineItems: quote.lineItems,
    totalCents: quote.totalCents,
    currency: quote.currency,
    depositPercent: quote.depositPercent,
    updatedAt: quote.updatedAt.toISOString(),
    sentAt: quote.sentAt?.toISOString() ?? null,
    sentAtLabel: quote.sentAt ? formatDateTime(quote.sentAt) : null,
    termsVersion: quote.termsVersion,
    canNewVersion: canCopyAsNewVersion(quote, leadQuotes),
    emailState: emailStates.get(quote.id) ?? null,
    bookingClash: clashes.get(quote.id) ?? null,
    depositRefundedInFull: depositRefundedInFull(quote.payments),
    balanceUnpaid: isBalanceFlagged(quote, today),
    balanceRequest: (() => {
      const balance = balanceOf(quote.payments);
      if (quote.status !== "deposit_paid" || !balance || !isOpenInstalment(balance)) return null;
      return {
        lastSentLabel: balanceMessagesLabel(balanceMessages.get(quote.id)),
        canSend: dueInstalment(quote).kind !== "closed",
      };
    })(),
    payments: quote.payments.map((payment) => {
      // What is still returnable — the ceiling the refund dialog offers and
      // validates against, computed once here.
      const refundableCents = instalmentRefundableCents(payment);
      return {
        id: payment.id,
        kind: payment.kind,
        amountCents: payment.amountCents,
        refundedAmountCents: payment.refundedAmountCents,
        commissionLabel: paymentCommissionLabel({
          amountCents: payment.amountCents,
          feeCents: payment.applicationFeeCents,
          rateBps: paymentRateBps(commissionKindOf(quote), payment.commissionRateBps),
        }),
        dueDateLabel: payment.dueDate ? formatDay(payment.dueDate, "pt") : null,
        status: payment.status,
        refundableCents,
        // "Reembolsar" is offered only where it can work: money taken through
        // Stripe and not all of it given back. A transfer written off has no
        // charge to refund against.
        refundable:
          payment.status === "paid" &&
          payment.stripePaymentIntentId !== null &&
          refundableCents > 0,
      };
    }),
  }));

  /**
   * Where each paid booking could be moved to — the bad-weather reschedule's
   * picker, built here because the calendar reads are server-side.
   *
   * Only for `confirmed` rows: nothing else can be moved (see
   * `lib/booking-move.ts`), and scanning three months of the calendar for a
   * booking that was cancelled in March would be two queries spent on a dialog
   * that is never rendered.
   */
  const moveOptions = new Map(
    await Promise.all(
      leadBookings
        .filter((booking) => booking.status === "confirmed")
        .map(
          async (booking) =>
            [
              booking.id,
              groupMoveTargets(
                await listMoveTargets(booking),
                booking.experienceSlug,
              ),
            ] as const,
        ),
    ),
  );

  const index = catalogueIndex(catalogue);
  // The same join the board does, for one lead: without it this page shows
  // neither the money nor the reference the guest was actually given.
  const record = recordFromRequest(lead, (await bookingSummaries([lead.id])).get(lead.id));
  const now = new Date();

  // "Lembrar" (JAM-292): the reminders each booking had, and which booking can
  // have one now. Only the newest booking, and only a lead with an email.
  const reminderLogs = await paymentReminderLog(
    leadBookings.flatMap((booking) => (booking.paymentLinkTokenHash ? [booking.id] : [])),
  );
  const canBeReminded = (booking: (typeof leadBookings)[number]) =>
    booking.id === leadBookings[0]?.id &&
    Boolean(lead.email) &&
    !lead.anonymisedAt &&
    canRemind(booking, { reminded: reminderLogs.has(booking.id), now });

  const experienceName = lead.experienceSlug
    ? (index.get(lead.experienceSlug) && t(index.get(lead.experienceSlug)!.title, "pt")) ??
      lead.experienceSlug
    : null;

  const context: ContactContext = {
    name: lead.name,
    locale: lead.locale,
    experience: experienceName,
  };

  const leadSource = leadSourceLabel(lead.source);
  /** A booking's departure in words; "—" for a stored slot that is neither morning nor afternoon. */
  const bookingDeparture = (experienceSlug: string, slot: string) =>
    slot === "morning" || slot === "afternoon" ? t(departureLabel(experienceSlug, slot), "pt") : "—";
  const tel = toTelHref(lead.phone);
  const whatsAppNumber = toWhatsAppNumber(lead.phone);

  /**
   * Weddings and events are quoted by hand. Tours are sold, not quoted — but
   * the one the team raised from "Novo orçamento" is.
   */
  const hasQuotes = isQuotedKind(lead);
  /** The enquiry's own words: an event's date and venue, a tour's preferences. */
  const isQuote = lead.kind !== "tour";
  const preferredCarId = lead.preferredCar;
  const preferredCarName = preferredCarId
    ? (classicCars.find((car) => car.id === preferredCarId)?.name ?? null)
    : null;
  // The tours the manual sheet can sell — active signature routes, exactly as
  // the Calendar's mount picks them. A retired route takes no new money.
  const sellableTours = manualBookingTours(catalogue);

  const options: CatalogueOption[] = catalogue.map((entry) => ({
    slug: entry.slug,
    label: t(entry.title, "pt"),
    icon: entry.icon,
    kind: entry.kind,
    active: entry.active,
  }));

  return (
    <AdminShell>
      <div className="flex flex-col gap-6">
        {/* The way back to the board is the app bar's up arrow — the shell
            derives it from the route, so the page no longer draws its own. */}

        {/* Who, what, and where in the pipeline — the header answers all three. */}
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <EnquiryKindIcon kind={lead.kind} />
                  <CardTitle className="text-2xl">{lead.name}</CardTitle>
                </div>
                <CardDescription className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                  {record.bookingRef ? (
                    <>
                      {/* What the guest quotes — see SalesRecord.bookingRef. */}
                      <span className="font-mono">{record.bookingRef}</span>
                      <span aria-hidden>·</span>
                    </>
                  ) : null}
                  <span>
                    Recebido <Received at={lead.createdAt} /> ({formatDateTime(lead.createdAt)})
                  </span>
                  <span aria-hidden>·</span>
                  <span>{leadLocaleLabel(lead.locale)}</span>
                  {leadSource ? (
                    <>
                      <span aria-hidden>·</span>
                      <span>{leadSource}</span>
                    </>
                  ) : null}
                </CardDescription>
              </div>
              <RequestStatusSelect id={lead.id} status={lead.status} name={lead.name} />
            </div>
          </CardHeader>

          <CardContent className="flex flex-col gap-5">
            {/*
              Reaching the person. Each link opens their own mail app or WhatsApp
              with an opening message already written in the language they wrote
              to us in — the admin cannot send mail itself, and pretending
              otherwise with a dead "Send" button would be worse than this.
            */}
            <div className="flex flex-wrap gap-2">
              <Button asChild variant="outline">
                <a href={mailtoHref(lead.email, context)}>
                  <Mail className="size-4" />
                  Email
                </a>
              </Button>
              {tel ? (
                <Button asChild variant="outline">
                  <a href={tel}>
                    <Phone className="size-4" />
                    Telefonar
                  </a>
                </Button>
              ) : null}
              {whatsAppNumber ? (
                <Button asChild variant="outline">
                  <a
                    href={whatsAppHref(whatsAppNumber, context)}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <MessageCircle className="size-4" />
                    WhatsApp
                  </a>
                </Button>
              ) : null}
              <LogContactButton
                id={lead.id}
                lastContactedAt={lead.lastContactedAt?.toISOString() ?? null}
              />
              {/*
                The phone booking, taken here rather than in the Calendar. Not
                offered on an anonymised lead: the retention job has already
                erased the person this booking would be for, and the fields
                would prefill blank.
              */}
              {lead.anonymisedAt ? null : (
                <LeadManualBooking
                  lead={manualBookingPrefill(lead, sellableTours)}
                  days={openDays}
                  tours={sellableTours}
                />
              )}
              <ArchiveLeadButton id={lead.id} archived={lead.status === "archived"} />
              {isOwner ? (
                <DeleteSubmissionDialog
                  id={lead.id}
                  name={lead.name}
                  redirectTo="/admin/sales"
                />
              ) : null}
            </div>

            <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-muted-foreground">Email</dt>
                <dd className="break-all">
                  <a href={`mailto:${lead.email}`} className="hover:underline">
                    {lead.email}
                  </a>
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Telefone</dt>
                <dd>{lead.phone ?? "—"}</dd>
              </div>
              {/* The tax number for the fatura (JAM-527): typed at the booking or
                  the enquiry, or on a quote's payment step. A quote's own number
                  is shown too when it differs from the lead's. */}
              <div>
                <dt className="text-muted-foreground">NIF (fatura)</dt>
                <dd className="break-all">
                  {taxIds.length > 0
                    ? taxIds.map((entry) => (
                        <span key={entry.key} className="block">
                          {entry.taxId}
                        </span>
                      ))
                    : "—"}
                </dd>
              </div>
              {/* A tour's route and extras. A wedding or event is quoted line
                  by line, so the row would only show the catalogue it never uses. */}
              {isQuote ? null : (
                <div>
                  <dt className="text-muted-foreground">Experiência</dt>
                  <dd className="flex flex-wrap items-center gap-2">
                    <ExperienceIconRow
                      experienceSlug={lead.experienceSlug}
                      addOns={lead.addOns}
                      catalogue={index}
                    />
                    <ExperienceNames
                      experienceSlug={lead.experienceSlug}
                      addOns={lead.addOns}
                      catalogue={index}
                    />
                  </dd>
                </div>
              )}
              {/* A wedding enquiry no longer asks the head count, so an empty
                  row would only be noise. A tour always carries one. */}
              {lead.partySize ? (
                <div>
                  <dt className="text-muted-foreground">Pessoas</dt>
                  <dd>{lead.partySize}</dd>
                </div>
              ) : null}
              <div>
                {/* A tour is asked when they'd *prefer* to come; a wedding has
                    a date, and calling it a preference reads as a guess. */}
                <dt className="text-muted-foreground">
                  {isQuote ? "Data do evento" : "Data preferida"}
                </dt>
                <dd>{leadDayLabel(lead.preferredDate) ?? "—"}</dd>
              </div>

              {/*
                What a quote is written from, and what a tour enquiry never
                carries. Shown for every wedding and event row, empty ones
                included: "Local —" is the operator's cue to ask on the phone,
                where a missing row is just a row they never knew to look for.
              */}
              {isQuote ? (
                <>
                  <div>
                    <dt className="text-muted-foreground">Local</dt>
                    <dd>{lead.venue ?? "—"}</dd>
                  </div>
                  {/*
                    A wedding is priced per event, so its form asks when the
                    ceremony starts. An event still asks how long for. A
                    wedding lead from before the change keeps its hours row,
                    so the value the couple gave is never hidden.
                  */}
                  {lead.kind === "wedding" ? (
                    <div>
                      <dt className="text-muted-foreground">Hora da cerimónia</dt>
                      <dd>{lead.ceremonyTime ? ceremonyTimeLabel(lead.ceremonyTime) : "—"}</dd>
                    </div>
                  ) : null}
                  {lead.kind !== "wedding" || lead.serviceHours ? (
                    <div>
                      <dt className="text-muted-foreground">Horas de serviço</dt>
                      <dd>
                        {lead.serviceHours ? serviceHoursLabel(lead.serviceHours, "pt") : "—"}
                      </dd>
                    </div>
                  ) : null}
                  <div>
                    <dt className="text-muted-foreground">Carro preferido</dt>
                    <dd>{preferredCarName ?? "—"}</dd>
                  </div>
                </>
              ) : null}

              <div>
                <dt className="text-muted-foreground">Fase</dt>
                <dd>
                  <Badge className={StatusTone[requestStatusMeta[record.status].tone]}>
                    {requestStatusMeta[record.status].label}
                  </Badge>
                </dd>
              </div>
              {/* Where the guest's visit started (JAM-506). */}
              <div>
                <dt className="text-muted-foreground">Origem</dt>
                <dd className="break-all">{record.source}</dd>
              </div>
            </dl>

            {/*
              The consent record, read-only on purpose: it evidences what this
              person agreed to and when (GDPR Art. 7(1)), and a record that can
              be edited afterwards evidences nothing.
            */}
            {lead.marketingConsent ? (
              <MarketingConsent
                at={lead.marketingConsentAt}
                version={lead.marketingConsentVersion}
              />
            ) : (
              <p className="text-xs text-muted-foreground">
                Sem autorização de marketing — este endereço serve apenas para responder ao
                pedido.
              </p>
            )}

            {lead.anonymisedAt ? (
              <p className="text-xs text-muted-foreground">
                Anonimizado pela limpeza automática a {formatDateTime(lead.anonymisedAt)}.
              </p>
            ) : null}

            {lead.message ? (
              <div>
                <p className="mb-1 text-sm text-muted-foreground">Nas palavras do cliente</p>
                <p className="rounded-lg bg-muted/60 px-3 py-2 text-sm whitespace-pre-wrap">
                  {lead.message}
                </p>
              </div>
            ) : null}
          </CardContent>
        </Card>

        {/*
          The quote, for the jobs that are quoted rather than sold — and only
          while the person is still on file: an anonymised lead has nobody to
          send an offer to.
        */}
        {hasQuotes && !lead.anonymisedAt ? (
          <LeadQuoteCard
            leadId={lead.id}
            guestEmail={lead.email}
            prefill={{
              // The enquiry's date is free text ("finais de agosto"); only a
              // real calendar day prefills the quote's.
              eventDate:
                lead.preferredDate && isDateKey(lead.preferredDate) ? lead.preferredDate : "",
              venue: lead.venue ?? "",
            }}
            canStart={canStartQuote(leadQuotes)}
            quotes={quoteItems}
            leadKind={lead.kind}
          />
        ) : null}

        <LeadEditForm
          lead={{
            id: lead.id,
            name: lead.name,
            email: lead.email,
            phone: lead.phone,
            kind: lead.kind,
            experienceSlug: lead.experienceSlug,
            addOns: lead.addOns,
            partySize: lead.partySize,
            preferredDate: lead.preferredDate,
            message: lead.message,
            internalNotes: lead.internalNotes,
          }}
          options={options}
        />

        {/*
          The money, and the one thing that can be done to it.

          A booking's own state used to be invisible here: the header carries
          the reference and the total for a *live* booking, and a cancelled or
          refunded one simply vanished from the card — which is precisely the
          one an operator goes looking for. Every booking behind the lead is
          listed instead, newest first.
        */}
        {leadBookings.length > 0 ? (
          <Card>
            <CardHeader>
              <CardTitle>Reservas</CardTitle>
              <CardDescription>
                O que foi vendido a esta pessoa, e o que aconteceu ao pagamento.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-5">
              {leadBookings.map((booking) => (
                <div
                  key={booking.id}
                  className="flex flex-col gap-3 border-l-2 pl-3 first:border-primary"
                >
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                    <span className="font-mono">{bookingRef(booking.id)}</span>
                    {/* Read against the clock: a lapsed checkout reads
                        "Expirada" at once, not "Pagamento pendente" (JAM-291). */}
                    <Badge
                      className={StatusTone[bookingDisplayMeta[bookingDisplayStatus(booking)].tone]}
                    >
                      {bookingDisplayMeta[bookingDisplayStatus(booking)].label}
                    </Badge>
                    {booking.noShowAt ? (
                      <Badge className={StatusTone.warning}>Faltou</Badge>
                    ) : null}
                    <span aria-hidden>·</span>
                    <span>
                      {formatDate(booking.date)} ·{" "}
                      {bookingDeparture(booking.experienceSlug, booking.slot)}
                    </span>
                    <span aria-hidden>·</span>
                    <span>{bookingModePt(booking.mode)}</span>
                    <span aria-hidden>·</span>
                    <span>
                      {booking.partySize} {booking.partySize === 1 ? "pessoa" : "pessoas"}
                    </span>
                  </div>

                  <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
                    <div>
                      {/* "Pago" only where money came in: a link booking is a
                          total asked for, not a total paid. */}
                      <dt className="text-muted-foreground">
                        {booking.confirmedAt ? "Pago" : "Total"}
                      </dt>
                      <dd>{formatAdminPrice(booking.amountCents, booking.currency)}</dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground">Reembolsado</dt>
                      <dd>
                        {booking.refundedAmountCents > 0
                          ? formatAdminPrice(booking.refundedAmountCents, booking.currency)
                          : "—"}
                        {booking.refundedAmountCents > 0 &&
                        booking.refundedAmountCents < booking.amountCents ? (
                          <Badge variant="outline" className="ml-2">
                            parcial
                          </Badge>
                        ) : null}
                        {booking.refundedAt ? (
                          <span className="text-muted-foreground">
                            {" "}
                            · {formatDateTime(booking.refundedAt)}
                          </span>
                        ) : null}
                      </dd>
                    </div>

                    {/*
                      The commission, and only on the bookings that have one:
                      every booking taken before Connect was configured was a
                      plain platform charge with no fee on it, and a "Comissão —"
                      row on all of those would be noise standing in for a fact.

                      Both halves together, because neither reads as anything
                      alone: §6 returns commission in proportion to a refund, and
                      "€6,80 devolvidos" is only checkable next to the €13,60 it
                      came out of.
                    */}
                    {booking.applicationFeeCents !== null ? (
                      <div>
                        <dt className="text-muted-foreground">Comissão</dt>
                        <dd>
                          {formatAdminPrice(booking.applicationFeeCents, booking.currency)}
                          {booking.refundedFeeCents > 0 ? (
                            <span className="text-muted-foreground">
                              {" "}
                              ·{" "}
                              {formatAdminPrice(
                                booking.refundedFeeCents,
                                booking.currency,
                              )}{" "}
                              devolvidos
                            </span>
                          ) : null}
                        </dd>
                      </div>
                    ) : null}

                    {/*
                      A refund that returned the guest's money and left the
                      commission behind is the one state nobody can see from
                      Stripe without knowing to look — so it is said here, on the
                      screen an operator is already on, rather than left to a
                      reconciliation next month. It resolves itself when Stripe
                      redelivers the event; what it must not do is stay silent.
                    */}
                    {booking.refundedAmountCents > 0 &&
                    booking.applicationFeeCents !== null &&
                    booking.refundedFeeCents === 0 ? (
                      <p className="text-xs text-muted-foreground sm:col-span-2">
                        A comissão ainda não consta como devolvida — se não mudar,
                        confirmar no Stripe.
                      </p>
                    ) : null}
                  </dl>

                  {/*
                    A booking that waits on its payment link: when the link
                    went, that it holds no car, and the two things the team
                    can do about it. It confirms itself when the customer pays.
                  */}
                  {awaitsLinkPayment(booking) && !reminderLogs.has(booking.id) ? (
                    <div className="flex flex-col gap-2 text-sm">
                      <p className="text-muted-foreground">
                        Link de pagamento enviado
                        {booking.paymentLinkSentAt
                          ? ` ${formatDateTime(booking.paymentLinkSentAt)}`
                          : ""}
                        . Não guarda o carro até o cliente pagar.
                      </p>
                      <PaymentLinkActions
                        bookingId={booking.id}
                        bookingRef={bookingRef(booking.id)}
                      />
                    </div>
                  ) : null}

                  {/*
                    A site checkout the team reminded (JAM-292). It is a link
                    booking now: it holds no car and confirms itself when the
                    guest pays. "Lembrar" sends the reminder again with a new
                    link, and "Anular link" calls the booking off.
                  */}
                  {awaitsLinkPayment(booking) && reminderLogs.has(booking.id) ? (
                    <div className="flex flex-col gap-2 text-sm">
                      <p className="text-muted-foreground">
                        {reminderLogs.get(booking.id)?.lastSentAt
                          ? `Lembrete enviado ${formatReminderTime(reminderLogs.get(booking.id)!.lastSentAt!)}.`
                          : "O email do lembrete não saiu."}{" "}
                        Não guarda o carro até o cliente pagar.
                      </p>
                      <PaymentLinkActions
                        bookingId={booking.id}
                        bookingRef={bookingRef(booking.id)}
                        reminder
                      />
                    </div>
                  ) : null}

                  {/*
                    A site checkout the guest left without paying, not yet
                    reminded: one tap emails them a new payment link.
                  */}
                  {!awaitsLinkPayment(booking) && canBeReminded(booking) ? (
                    <div className="flex flex-col gap-2 text-sm">
                      <p className="text-muted-foreground">
                        O cliente saiu do checkout sem pagar. O lembrete envia-lhe por email um
                        link de pagamento novo. Não guarda o carro até o cliente pagar.
                      </p>
                      <RemindBookingButton
                        bookingId={booking.id}
                        bookingRef={bookingRef(booking.id)}
                        className="sm:max-w-xs"
                      />
                    </div>
                  ) : null}

                  {/*
                    Only a paid booking can be called off: everything else is
                    already over, and the action would refuse anyway (see
                    `lib/booking-refund.ts`). Rendering it regardless would be a
                    button whose only outcome is an error message.
                  */}
                  {booking.status === "confirmed" ? (
                    <div className="flex flex-wrap items-center gap-2">
                      {/*
                        Moving comes first, and cancelling second, because that
                        is the client's own weather policy: reschedule, and
                        refund only in extreme conditions (info PDF §1.4).
                      */}
                      <MoveBookingDialog
                        booking={{
                          id: booking.id,
                          ref: bookingRef(booking.id),
                          current: `${formatDay(booking.date, "pt")} · ${bookingDeparture(booking.experienceSlug, booking.slot)}`,
                        }}
                        guestName={lead.name}
                        options={moveOptions.get(booking.id) ?? []}
                      />
                      <CancelBookingDialog
                        booking={{
                          id: booking.id,
                          ref: bookingRef(booking.id),
                          amountCents: booking.amountCents,
                          refundedAmountCents: booking.refundedAmountCents,
                          currency: booking.currency,
                          date: booking.date,
                        }}
                        guestName={lead.name}
                      />
                      {refundableCents(booking) === 0 ? (
                        <span className="text-xs text-muted-foreground">
                          Já não há valor por devolver — o cancelamento liberta o carro.
                        </span>
                      ) : null}
                    </div>
                  ) : null}

                  {/*
                    The no-show mark: set on the day (or after) of a paid tour,
                    cleared whenever it is set. Its only effect is that the
                    guest is not sent the next morning's thank-you — see
                    `lib/booking-no-show.ts`.
                  */}
                  {booking.noShowAt || canMarkNoShow(booking) ? (
                    <NoShowToggle
                      bookingId={booking.id}
                      bookingRef={bookingRef(booking.id)}
                      marked={booking.noShowAt !== null}
                    />
                  ) : null}

                  {booking.cancelledAt ? (
                    <p className="text-xs text-muted-foreground">
                      Cancelada a {formatDateTime(booking.cancelledAt)}
                      {booking.cancelledVia === "admin"
                        ? " pela equipa"
                        : booking.cancelledVia === "guest"
                          ? " pelo cliente"
                          : ""}
                      .
                    </p>
                  ) : null}
                </div>
              ))}
            </CardContent>
          </Card>
        ) : null}

        {/* Who did what to this record. The audit log already held it; there was
            simply nowhere on a lead to read it. */}
        <Card>
          <CardHeader>
            <CardTitle>Histórico</CardTitle>
            <CardDescription>
              Todas as alterações a este pedido, da mais recente para a mais antiga.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {history.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                Ainda nada — ninguém mexeu neste pedido desde que chegou.
              </p>
            ) : (
              <ol className="flex flex-col gap-3">
                {history.map((entry) => (
                  <li key={entry.id} className="flex flex-col gap-0.5 border-l-2 pl-3 text-sm">
                    <span>
                      <span className="font-medium">
                        {entry.actorName ?? "Tarefa automática"}
                      </span>{" "}
                      {auditActionLabel(entry.action)}
                    </span>
                    <time
                      dateTime={entry.createdAt.toISOString()}
                      title={formatDateTime(entry.createdAt)}
                      className="text-xs text-muted-foreground"
                    >
                      {formatRelativeTime(entry.createdAt, now)}
                    </time>
                  </li>
                ))}
              </ol>
            )}
          </CardContent>
        </Card>
      </div>
    </AdminShell>
  );
}
