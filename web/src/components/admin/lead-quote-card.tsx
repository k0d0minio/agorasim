"use client";

import { useActionState, useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useFormStatus } from "react-dom";
import { Check, Copy, Pencil, Plus, RotateCw, Send, Trash2, Undo2, X } from "lucide-react";

import {
  createScratchQuote,
  discardQuote,
  newQuoteVersion,
  resendLeadQuote,
  saveQuoteDraft,
  sendBalanceRequest,
  sendLeadQuote,
  setTourQuoteCar,
  type QuoteActionState,
} from "@/app/admin/sales/actions";
import {
  ENQUIRY_KINDS,
  enquiryKindMeta,
  quotePaymentKindLabel,
  quotePaymentStatusMeta,
  quoteStatusMeta,
} from "@/lib/admin-format";
import { statusToneClass } from "@/lib/admin-status";
import { VEHICLE_CLASSES, type VehicleClass } from "@/lib/fleet";
import {
  TOUR_HOLD_SLOT_LABELS,
  TOUR_HOLD_SLOTS,
  TOUR_QUOTE_DEPOSIT_PERCENT,
  VEHICLE_CLASS_LABELS,
  WHOLE_DEPARTURE_LABEL,
  type TourHoldSlot,
} from "@/lib/tour-quote";
import { formatAdminPrice, parseAmountInput, priceInputValue } from "@/lib/money";
import {
  balanceDueKey,
  defaultDepositPercent,
  splitTotal,
  type QuoteLine,
} from "@/lib/quote-math";
import type { EnquiryKind, QuotePaymentKind, QuotePaymentStatus, QuoteStatus } from "@/db/schema";
import {
  CancelHeldQuoteDialog,
  RefundQuotePaymentDialog,
} from "@/components/admin/quote-refund-dialogs";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";

/**
 * One quote as the card shows it — plain data, formatted on the server where
 * the formatting needs a server module (the event day in words).
 */
export type QuoteCardItem = {
  id: string;
  ref: string;
  status: QuoteStatus;
  /** A cancelled quote a later version replaced — "Substituído". */
  superseded: boolean;
  eventDate: string;
  eventDateLabel: string;
  venue: string | null;
  /**
   * A tour quote's departure and car (`lib/tour-quote.ts`), or `null` for a
   * wedding or event. A tour quote is one payment. Once paid it holds its
   * whole departure (`vehicleClass: null`), or the one car the team picked.
   */
  hold: { slot: TourHoldSlot; vehicleClass: VehicleClass | null } | null;
  /**
   * Whether the team may change what the quote holds: a paid tour quote, not
   * cancelled, with a departure that is today or later (`tourCarVerdict`).
   */
  canChangeCar: boolean;
  lineItems: QuoteLine[];
  totalCents: number;
  currency: string;
  depositPercent: number;
  /** ISO — changes on every save, which is what closes an open editor. */
  updatedAt: string;
  /** ISO — the stamp "Reenviar" pins itself to. */
  sentAt: string | null;
  sentAtLabel: string | null;
  termsVersion: string | null;
  /** Whether "Nova versão" is offered — sent, unpaid, and no draft waiting. */
  canNewVersion: boolean;
  /** For a sent quote: whether the email with its current link left. */
  emailState: "sent" | "sending" | "not-sent" | null;
  /**
   * For a draft: the live tour bookings already on its event day. A paid
   * deposit takes the whole day but leaves them sold, so the card warns before
   * "Enviar" — and never blocks it.
   */
  bookingClash: { count: number; slots: ("morning" | "afternoon")[] } | null;
  /**
   * The deposit has all gone back. With the quote not cancelled, the event is
   * still held and its balance still asked for — the card warns and offers
   * "Cancelar evento".
   */
  depositRefundedInFull: boolean;
  /**
   * The T−3 flag: deposit paid, the event three days away or fewer (or past),
   * and the balance neither paid nor written off — `isBalanceFlagged`, the
   * rule the Sales board's "Saldo por pagar" panel shows too.
   */
  balanceUnpaid: boolean;
  /**
   * For a deposit-paid quote with its balance still open: what last went to
   * the couple about it (`balanceMessagesLabel`), and whether "Enviar pedido do
   * restante" is offered — not once the due date has passed. `null` otherwise.
   */
  balanceRequest: { lastSentLabel: string; canSend: boolean } | null;
  payments: {
    id: string;
    kind: QuotePaymentKind;
    amountCents: number;
    /** What has gone back on it, in total — shown beside the amount. */
    refundedAmountCents: number;
    /** The commission taken on it, as read — "13,60 € (4%)", "10 €", or `null`. */
    commissionLabel: string | null;
    dueDateLabel: string | null;
    status: QuotePaymentStatus;
    /** What is still returnable on it — the refund dialog's ceiling. */
    refundableCents: number;
    /** Paid through Stripe with something left to give back — "Reembolsar". */
    refundable: boolean;
  }[];
};

/**
 * The Orçamento card on a wedding or event lead — build, send and replace the
 * quote without leaving the Sales board.
 *
 * Everything the card does is one server action in `app/admin/sales/actions.ts`
 * over `lib/quote-builder.ts`; the card's own logic is presentation and the live
 * preview of the money, which computes with the very functions the server
 * writes with (`lib/quote-math.ts`). Every control is a default-size button or
 * input — 44px and 48px tall — and nothing is set below 12px, per the admin's
 * phone rules.
 */
export function LeadQuoteCard({
  leadId,
  guestEmail,
  prefill,
  canStart,
  quotes,
  leadKind,
}: {
  leadId: string;
  guestEmail: string;
  /** The enquiry's own answers, for a new quote's first draft. */
  prefill: { eventDate: string; venue: string };
  canStart: boolean;
  quotes: QuoteCardItem[];
  /**
   * What the lead is. A tour lead (from "Novo orçamento") holds a departure and
   * takes one payment; a wedding or event starts from its own deposit.
   */
  leadKind: EnquiryKind;
}) {
  const tourLead = leadKind === "tour";
  // The number of quotes when "Criar orçamento" was pressed. A saved draft
  // makes it stale, and that — not an effect — is what closes the form.
  const [creatingAt, setCreatingAt] = useState<number | null>(null);
  const creating = creatingAt === quotes.length;
  // The last action's success message, kept here because the card outlives the
  // refresh that follows an action — the button that ran it may not (a sent
  // draft loses "Enviar", a discarded one loses every action).
  const [notice, setNotice] = useState<{ ref: string; message: string } | null>(null);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Orçamento</CardTitle>
        <CardDescription>
          O orçamento deste pedido: preparar, enviar ao cliente e, se for preciso, substituir
          por uma nova versão.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        {notice ? (
          <p className="rounded-lg bg-muted/60 px-3 py-2 text-sm" role="status">
            <span className="font-mono">{notice.ref}</span> · {notice.message}
          </p>
        ) : null}

        {canStart ? (
          creating ? (
            <QuoteForm
              mode={{ kind: "create", leadId }}
              initial={{
                eventDate: prefill.eventDate,
                venue: prefill.venue,
                depositPercent: String(defaultDepositPercent(leadKind)),
                lines: [],
                hold: tourLead ? DEFAULT_HOLD : null,
              }}
              onCancel={() => setCreatingAt(null)}
            />
          ) : (
            <div>
              <Button type="button" onClick={() => setCreatingAt(quotes.length)}>
                <Plus className="size-4" />
                Criar orçamento
              </Button>
            </div>
          )
        ) : null}

        {quotes.length === 0 && !canStart ? (
          <p className="text-sm text-muted-foreground">Ainda não há orçamento.</p>
        ) : null}

        {quotes.map((quote) => (
          <QuoteEntry
            key={quote.id}
            quote={quote}
            guestEmail={guestEmail}
            onNotice={(message) => setNotice({ ref: quote.ref, message })}
          />
        ))}
      </CardContent>
    </Card>
  );
}

/** "2 reservas de passeio neste dia (10:00, 14:00)" — the clash in words. */
function clashWords(clash: NonNullable<QuoteCardItem["bookingClash"]>): string {
  const times = clash.slots.map((slot) => (slot === "morning" ? "10:00" : "14:00")).join(", ");
  return `${clash.count} ${clash.count === 1 ? "reserva" : "reservas"} de passeio neste dia (${times})`;
}

/** One quote: its summary, and the actions its state allows. */
function QuoteEntry({
  quote,
  guestEmail,
  onNotice,
}: {
  quote: QuoteCardItem;
  guestEmail: string;
  onNotice: (message: string) => void;
}) {
  // The quote's `updatedAt` when "Editar" was pressed: a save moves it, which
  // closes the editor on the refreshed render without an effect.
  const [editingAt, setEditingAt] = useState<string | null>(null);
  const editing = editingAt === quote.updatedAt;
  const status = quoteStatusMeta[quote.superseded ? "superseded" : quote.status];
  const money = (cents: number) => formatAdminPrice(cents, quote.currency);

  if (editing && quote.status === "draft") {
    return (
      <div className="flex flex-col gap-3 border-l-2 border-primary pl-3">
        <p className="font-mono text-sm">{quote.ref}</p>
        <QuoteForm
          mode={{ kind: "edit", quoteId: quote.id }}
          initial={{
            eventDate: quote.eventDate,
            venue: quote.venue ?? "",
            depositPercent: String(quote.depositPercent),
            lines: quote.lineItems.map((line) => ({
              label: line.label,
              quantity: String(line.quantity),
              unit: priceInputValue(line.unitCents) || "0",
            })),
            hold: quote.hold,
          }}
          onCancel={() => setEditingAt(null)}
        />
      </div>
    );
  }

  return (
    <div
      className={`flex flex-col gap-3 border-l-2 pl-3 ${
        quote.status === "cancelled" ? "opacity-70" : "border-primary"
      }`}
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
        <span className="font-mono">{quote.ref}</span>
        <Badge className={statusToneClass[status.tone]}>{status.label}</Badge>
        {quote.balanceUnpaid ? (
          <Badge className={statusToneClass.warning}>Saldo por pagar</Badge>
        ) : null}
        <span aria-hidden>·</span>
        <span>{quote.eventDateLabel}</span>
      </div>

      <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
        {quote.hold ? (
          <div>
            <dt className="text-muted-foreground">Partida e carro</dt>
            <dd>
              {TOUR_HOLD_SLOT_LABELS[quote.hold.slot]} ·{" "}
              {quote.hold.vehicleClass
                ? VEHICLE_CLASS_LABELS[quote.hold.vehicleClass]
                : WHOLE_DEPARTURE_LABEL}
            </dd>
          </div>
        ) : null}
        <div>
          <dt className="text-muted-foreground">Local</dt>
          <dd>{quote.venue ?? "—"}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Total</dt>
          <dd className="font-medium">{money(quote.totalCents)}</dd>
        </div>
        {quote.sentAtLabel ? (
          <div>
            <dt className="text-muted-foreground">Enviado</dt>
            <dd>
              {quote.sentAtLabel}
              {quote.termsVersion ? (
                <span className="text-muted-foreground"> · termos de {quote.termsVersion}</span>
              ) : null}
            </dd>
          </div>
        ) : null}
      </dl>

      <ul className="flex flex-col gap-1 text-sm">
        {quote.lineItems.map((line, index) => (
          <li key={index} className="flex justify-between gap-3">
            <span>
              {line.quantity > 1 ? `${line.quantity} × ` : ""}
              {line.label}
            </span>
            <span className="shrink-0 tabular-nums">{money(line.unitCents * line.quantity)}</span>
          </li>
        ))}
      </ul>

      <ul className="flex flex-col gap-2 text-sm">
        {quote.payments.map((payment) => {
          const meta = quotePaymentStatusMeta[payment.status];
          return (
            <li key={payment.id} className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="font-medium">
                {quote.hold
                  ? "Pagamento"
                  : `${quotePaymentKindLabel[payment.kind]}${
                      payment.kind === "deposit" ? ` (${quote.depositPercent}%)` : ""
                    }`}
              </span>
              <span className="tabular-nums">{money(payment.amountCents)}</span>
              {payment.dueDateLabel ? (
                <span className="text-muted-foreground">até {payment.dueDateLabel}</span>
              ) : null}
              <Badge className={statusToneClass[meta.tone]}>{meta.label}</Badge>
              {payment.refundedAmountCents > 0 && payment.status !== "refunded" ? (
                <span className="text-muted-foreground">
                  reembolsado {money(payment.refundedAmountCents)}
                </span>
              ) : null}
              {payment.refundable ? (
                <RefundQuotePaymentDialog
                  // Remounts once the refund lands and the row's total moves, so the
                  // dialog opens again for a second refund with the new maximum.
                  key={`${payment.id}:${payment.refundedAmountCents}`}
                  payment={{
                    id: payment.id,
                    label: quotePaymentKindLabel[payment.kind],
                    kind: payment.kind,
                    amountCents: payment.amountCents,
                    refundedAmountCents: payment.refundedAmountCents,
                    commissionLabel: payment.commissionLabel,
                  }}
                  refundableCents={payment.refundableCents}
                  quote={{
                    ref: quote.ref,
                    currency: quote.currency,
                    eventDateLabel: quote.eventDateLabel,
                    cancelled: quote.status === "cancelled",
                    depositRefundedInFull: quote.depositRefundedInFull,
                  }}
                />
              ) : null}
            </li>
          );
        })}
      </ul>

      {quote.hold && quote.canChangeCar ? (
        <TourCarControl quote={quote} hold={quote.hold} onNotice={onNotice} />
      ) : null}

      {quote.status === "deposit_paid" && quote.balanceRequest ? (
        <div className="flex flex-col gap-2">
          <p className="text-sm text-muted-foreground" role="status">
            {quote.balanceRequest.lastSentLabel}
          </p>
          {quote.balanceRequest.canSend ? (
            <div>
              <ConfirmedQuoteAction
                action={sendBalanceRequest}
                onNotice={onNotice}
                fields={{ quoteId: quote.id }}
                trigger={{ label: "Enviar pedido do restante", icon: <Send className="size-4" />, variant: "outline" }}
                title={`Enviar o pedido do restante do orçamento ${quote.ref}?`}
                description={`O cliente recebe agora, em ${guestEmail}, o pedido do restante com um link novo para pagar. Os links anteriores deixam de funcionar. O pedido automático 15 dias antes do evento continua a ser enviado.`}
                confirm={{ label: "Enviar", pending: "A enviar…" }}
              />
            </div>
          ) : (
            <p className="text-sm text-destructive" role="status">
              O prazo do restante terminou. A página do orçamento já não aceita o pagamento — trate
              dele com o cliente.
            </p>
          )}
        </div>
      ) : null}

      {quote.depositRefundedInFull && quote.status !== "cancelled" ? (
        <div className="flex flex-col gap-2 rounded-lg border border-destructive/40 p-3">
          <p className="text-sm text-destructive" role="status">
            O sinal foi reembolsado na totalidade, mas o evento continua marcado
            {quote.payments.some(
              (payment) =>
                payment.kind === "balance" &&
                (payment.status === "pending" || payment.status === "issued"),
            )
              ? " e o saldo ainda vai ser pedido"
              : ""}
            . Se o evento não se realiza, cancele-o.
          </p>
          <div>
            <CancelHeldQuoteDialog
              quote={{ id: quote.id, ref: quote.ref, eventDateLabel: quote.eventDateLabel }}
            />
          </div>
        </div>
      ) : null}

      {quote.status === "sent" && quote.emailState === "not-sent" ? (
        <p className="text-sm text-destructive" role="status">
          O email não foi enviado. Use «Reenviar» para mandar um novo link ao cliente.
        </p>
      ) : null}
      {quote.status === "sent" && quote.emailState === "sending" ? (
        <p className="text-xs text-muted-foreground" role="status">
          O email está a ser enviado — se não mudar, confirme em Notificações.
        </p>
      ) : null}

      {quote.status === "draft" && quote.bookingClash ? (
        <p className="text-sm text-destructive" role="status">
          Já há {clashWords(quote.bookingClash)}. Com o sinal pago, o evento ocupa o
          dia inteiro e estas reservas mantêm-se — resolva-as antes ou depois de
          enviar.
        </p>
      ) : null}

      {quote.status === "draft" ? (
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" onClick={() => setEditingAt(quote.updatedAt)}>
            <Pencil className="size-4" />
            Editar
          </Button>
          <ConfirmedQuoteAction
            action={sendLeadQuote}
            onNotice={onNotice}
            fields={{ quoteId: quote.id }}
            trigger={{ label: "Enviar orçamento", icon: <Send className="size-4" /> }}
            title={`Enviar o orçamento ${quote.ref}?`}
            description={`O cliente recebe por email, em ${guestEmail}, o orçamento de ${money(quote.totalCents)} com o link para a página onde ${quote.hold ? "paga o passeio. A partida só fica reservada com o pagamento" : "paga o sinal"}. Depois de enviado já não pode ser editado — só substituído por uma nova versão.${
              quote.bookingClash
                ? ` Atenção: já há ${clashWords(quote.bookingClash)}; o sinal pago fecha o dia a novos passeios, mas não cancela estas.`
                : ""
            }`}
            confirm={{ label: "Enviar", pending: "A enviar…" }}
          />
          <ConfirmedQuoteAction
            action={discardQuote}
            onNotice={onNotice}
            fields={{ quoteId: quote.id }}
            trigger={{ label: "Descartar rascunho", icon: <Trash2 className="size-4" />, variant: "ghost" }}
            title={`Descartar o rascunho ${quote.ref}?`}
            description="O rascunho é posto de parte e o cliente não recebe nada."
            confirm={{ label: "Descartar", pending: "A descartar…", variant: "destructive" }}
          />
        </div>
      ) : null}

      {quote.status === "sent" ? (
        <div className="flex flex-wrap gap-2">
          {quote.canNewVersion ? (
            <ConfirmedQuoteAction
              action={newQuoteVersion}
              onNotice={onNotice}
              fields={{ quoteId: quote.id }}
              trigger={{ label: "Nova versão", icon: <Copy className="size-4" />, variant: "outline" }}
              title={`Nova versão do orçamento ${quote.ref}?`}
              description="Cria um rascunho igual a este para alterar. O orçamento enviado continua válido até enviar a nova versão — nesse momento o link antigo deixa de funcionar."
              confirm={{ label: "Criar nova versão", pending: "A criar…" }}
            />
          ) : null}
          {quote.sentAt ? (
            <ConfirmedQuoteAction
              action={resendLeadQuote}
              onNotice={onNotice}
              fields={{ quoteId: quote.id, sentAt: quote.sentAt }}
              trigger={{ label: "Reenviar", icon: <RotateCw className="size-4" />, variant: "outline" }}
              title={`Reenviar o orçamento ${quote.ref}?`}
              description={`O cliente recebe outra vez o orçamento, em ${guestEmail}, com um link novo. O link anterior deixa de funcionar. Se o email do cliente estava errado, corrija-o primeiro nos dados do pedido.`}
              confirm={{ label: "Reenviar", pending: "A reenviar…" }}
            />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/**
 * What a paid tour quote holds, and the button that changes it (JAM-294).
 *
 * A quote that holds its whole departure offers "Escolher carro": the group
 * uses one car, and the remainder of the departure is on sale again. A quote
 * that holds one car offers "Reter a partida inteira", which undoes it.
 */
function TourCarControl({
  quote,
  hold,
  onNotice,
}: {
  quote: QuoteCardItem;
  hold: NonNullable<QuoteCardItem["hold"]>;
  onNotice: (message: string) => void;
}) {
  const [vehicleClass, setVehicleClass] = useState<VehicleClass>(VEHICLE_CLASSES[0]);
  const departure = TOUR_HOLD_SLOT_LABELS[hold.slot];

  if (hold.vehicleClass) {
    return (
      <div className="flex flex-col gap-2 rounded-lg border p-3">
        <p className="text-sm text-muted-foreground">
          Este orçamento retém um condutor e um carro. O resto da partida está à venda.
        </p>
        <div>
          <ConfirmedQuoteAction
            action={setTourQuoteCar}
            onNotice={onNotice}
            fields={{ quoteId: quote.id, vehicleClass: "" }}
            trigger={{
              label: "Reter a partida inteira",
              icon: <Undo2 className="size-4" />,
              variant: "outline",
            }}
            title={`Reter a partida inteira no orçamento ${quote.ref}?`}
            description={`O orçamento volta a reter a partida inteira (${departure}, ${quote.eventDateLabel}): todos os condutores e carros que estão livres. A partida deixa de estar à venda. As reservas já feitas nessa partida mantêm-se.`}
            confirm={{ label: "Reter a partida", pending: "A guardar…" }}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3 rounded-lg border p-3">
      <p className="text-sm text-muted-foreground">
        Este orçamento retém a partida inteira. Se o grupo usa um só carro, escolha-o: o resto da
        partida volta a estar à venda.
      </p>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${quote.id}-group-car`}>Carro do grupo</Label>
        <Select
          id={`${quote.id}-group-car`}
          value={vehicleClass}
          onChange={(event) => setVehicleClass(event.target.value as VehicleClass)}
        >
          {VEHICLE_CLASSES.map((option) => (
            <option key={option} value={option}>
              {VEHICLE_CLASS_LABELS[option]}
            </option>
          ))}
        </Select>
      </div>
      <div>
        <ConfirmedQuoteAction
          action={setTourQuoteCar}
          onNotice={onNotice}
          fields={{ quoteId: quote.id, vehicleClass }}
          trigger={{ label: "Escolher carro", icon: <Check className="size-4" />, variant: "outline" }}
          title={`Escolher o carro do orçamento ${quote.ref}?`}
          description={`O grupo usa: ${VEHICLE_CLASS_LABELS[vehicleClass]}. O orçamento passa a reter um condutor e esse carro (${departure}, ${quote.eventDateLabel}), e o resto da partida volta a estar à venda.`}
          confirm={{ label: "Escolher", pending: "A guardar…" }}
        />
      </div>
    </div>
  );
}

type QuoteAction = (state: QuoteActionState, formData: FormData) => Promise<QuoteActionState>;

function SubmitButton({
  label,
  pending: pendingLabel,
  variant,
}: {
  label: string;
  pending: string;
  variant?: "default" | "destructive";
}) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" variant={variant ?? "default"} disabled={pending}>
      {pending ? pendingLabel : label}
    </Button>
  );
}

/**
 * A button that asks first, then runs one quote action — every action on a
 * quote either emails a couple or changes what they can open, so none of them
 * is a single tap. A failure is read back under the button; a success is handed
 * to the card (`onNotice`) and the page refreshes so the card shows the quote
 * as it now is — the button itself may not survive that refresh.
 */
function ConfirmedQuoteAction({
  action,
  onNotice,
  fields,
  trigger,
  title,
  description,
  confirm,
}: {
  action: QuoteAction;
  onNotice: (message: string) => void;
  fields: Record<string, string>;
  trigger: { label: string; icon: ReactNode; variant?: "default" | "outline" | "ghost" };
  title: string;
  description: string;
  confirm: { label: string; pending: string; variant?: "default" | "destructive" };
}) {
  const router = useRouter();
  const [state, formAction] = useActionState<QuoteActionState, FormData>(action, {});
  // The action state the dialog was opened on. A successful answer is a new
  // state object, which closes it; an error keeps it open to say why; opening
  // it again after a success works because it is opened *on* that success.
  const [openedOn, setOpenedOn] = useState<QuoteActionState | null>(null);
  const open = openedOn !== null && (openedOn === state || !state.ok);

  useEffect(() => {
    if (!state.ok) return;
    if (state.message) onNotice(state.message);
    router.refresh();
    // `onNotice` is a fresh closure every render; the state object is the trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, router]);

  return (
    <div className="flex flex-col gap-1">
      <Button type="button" variant={trigger.variant ?? "default"} onClick={() => setOpenedOn(state)}>
        {trigger.icon}
        {trigger.label}
      </Button>
      {state.error ? (
        <p className="text-xs text-destructive" role="alert">
          {state.error}
        </p>
      ) : null}

      <Dialog open={open} onOpenChange={(next) => setOpenedOn(next ? state : null)}>
        <DialogContent>
          <form action={formAction} className="flex flex-col gap-4">
            {Object.entries(fields).map(([name, value]) => (
              <input key={name} type="hidden" name={name} value={value} />
            ))}
            <DialogHeader>
              <DialogTitle>{title}</DialogTitle>
              <DialogDescription>{description}</DialogDescription>
            </DialogHeader>
            {state.error ? (
              <p className="text-sm text-destructive" role="alert">
                {state.error}
              </p>
            ) : null}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpenedOn(null)}>
                Voltar
              </Button>
              <SubmitButton {...confirm} />
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

type LineDraft = { label: string; quantity: string; unit: string };

const EMPTY_LINE: LineDraft = { label: "", quantity: "1", unit: "" };

/** A tour quote's departure, as the form holds it. The form asks no car (JAM-294). */
type HoldDraft = { slot: TourHoldSlot };

/** What a new tour quote's form starts on: the morning. */
const DEFAULT_HOLD: HoldDraft = { slot: "morning" };

/** "2026-08-01" → "1 de agosto de 2026", for the live preview. */
function dayLabel(key: string): string {
  return new Intl.DateTimeFormat("pt-PT", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${key}T00:00:00Z`));
}

/**
 * The builder's form — create a draft, edit one, or ("Novo orçamento") create
 * the customer and the draft together.
 *
 * The total is not typed: it is the sum of the lines, shown live with the
 * deposit and the balance it splits into and the day the balance falls due, so
 * Rita sees the figures the couple will see before she saves. A line that does
 * not parse yet simply does not count towards the preview; the server says
 * which line is wrong when she saves.
 *
 * A tour quote (`lib/tour-quote.ts`) asks its departure instead of the deposit
 * share: it is one payment, and it holds its whole departure once paid.
 */
function QuoteForm({
  mode,
  initial,
  onCancel,
}: {
  mode: { kind: "create"; leadId: string } | { kind: "edit"; quoteId: string } | { kind: "new" };
  initial: {
    eventDate: string;
    venue: string;
    depositPercent: string;
    lines: LineDraft[];
    /** A tour quote's departure; `null` for a wedding or event. */
    hold: HoldDraft | null;
  };
  /** "Voltar". A successful save closes the form through the refresh instead. */
  onCancel: () => void;
}) {
  const router = useRouter();
  // A mode never changes for one mounted form, so the hook order is stable.
  const [state, formAction] = useActionState<QuoteActionState, FormData>(
    mode.kind === "new" ? createScratchQuote : saveQuoteDraft,
    {},
  );
  const [kind, setKind] = useState<EnquiryKind>(initial.hold ? "tour" : "wedding");
  const [eventDate, setEventDate] = useState(initial.eventDate);
  const [depositPercent, setDepositPercent] = useState(initial.depositPercent);
  // Whether Rita has typed in the deposit field: once she has, it is hers and
  // a change of kind leaves it alone.
  const [depositEdited, setDepositEdited] = useState(false);
  const [hold, setHold] = useState<HoldDraft>(initial.hold ?? DEFAULT_HOLD);
  const [lines, setLines] = useState<LineDraft[]>(
    initial.lines.length > 0 ? initial.lines : [EMPTY_LINE],
  );
  // "Novo orçamento" picks the kind; an existing lead's form is what its lead is.
  const tour = mode.kind === "new" ? kind === "tour" : initial.hold !== null;

  // The refreshed render carries the saved quote, and the parent closes this
  // form from it (see `creatingAt` / `editingAt`). "Novo orçamento" leaves
  // through the action's redirect instead.
  useEffect(() => {
    if (state.ok) router.refresh();
  }, [state, router]);

  const totalCents = lines.reduce((sum, line) => {
    const unit = parseAmountInput(line.unit);
    const quantity = Number(line.quantity || "1");
    return unit !== null && Number.isInteger(quantity) && quantity > 0
      ? sum + unit * quantity
      : sum;
  }, 0);
  const percent = tour ? TOUR_QUOTE_DEPOSIT_PERCENT : Number(depositPercent);
  const split =
    totalCents > 0 && Number.isInteger(percent) && percent >= 1 && percent <= 100
      ? splitTotal(totalCents, percent)
      : null;
  const due = balanceDueKey(eventDate);
  const money = (cents: number) => formatAdminPrice(cents);
  // Advisory only — the schema is the real refusal of a past date, and this is
  // Rita's own clock, not the business's Europe/Lisbon one; close enough for a
  // hint she can act on before saving.
  const today = new Date().toISOString().slice(0, 10);
  const hasBalance = split !== null && split.balanceCents > 0;
  const balanceAlreadyDue = hasBalance && due !== null && due <= today;

  const update = (index: number, patch: Partial<LineDraft>) =>
    setLines((current) => current.map((line, i) => (i === index ? { ...line, ...patch } : line)));

  const id =
    mode.kind === "create" ? `new-${mode.leadId}` : mode.kind === "edit" ? mode.quoteId : "scratch";

  return (
    <form action={formAction} className="flex flex-col gap-4">
      {mode.kind === "create" ? (
        <input type="hidden" name="leadId" value={mode.leadId} />
      ) : mode.kind === "edit" ? (
        <input type="hidden" name="quoteId" value={mode.quoteId} />
      ) : null}

      {mode.kind === "new" ? (
        <fieldset className="flex flex-col gap-4">
          <legend className="mb-1 text-sm font-medium">Cliente</legend>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${id}-name`}>Nome</Label>
              <Input id={`${id}-name`} name="name" autoComplete="off" required />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${id}-email`}>Email</Label>
              <Input
                id={`${id}-email`}
                name="email"
                type="email"
                inputMode="email"
                autoComplete="off"
                required
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${id}-phone`}>Telefone (opcional)</Label>
              <Input id={`${id}-phone`} name="phone" type="tel" inputMode="tel" autoComplete="off" />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${id}-locale`}>Idioma do orçamento</Label>
              <Select id={`${id}-locale`} name="locale" defaultValue="pt">
                <option value="pt">Português</option>
                <option value="en">Inglês</option>
              </Select>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${id}-kind`}>Tipo</Label>
              <Select
                id={`${id}-kind`}
                name="kind"
                value={kind}
                onChange={(event) => {
                  const next = event.target.value as EnquiryKind;
                  // The deposit follows the kind until Rita types her own.
                  if (!depositEdited) {
                    setDepositPercent(String(defaultDepositPercent(next)));
                  }
                  setKind(next);
                }}
              >
                {ENQUIRY_KINDS.map((option) => (
                  <option key={option} value={option}>
                    {enquiryKindMeta[option].label}
                  </option>
                ))}
              </Select>
            </div>
          </div>
        </fieldset>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-date`}>{tour ? "Data do passeio" : "Data do evento"}</Label>
          <Input
            id={`${id}-date`}
            name="eventDate"
            type="date"
            required
            min={today}
            value={eventDate}
            onChange={(event) => setEventDate(event.target.value)}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-venue`}>{tour ? "Ponto de encontro (opcional)" : "Local"}</Label>
          <Input
            id={`${id}-venue`}
            name="venue"
            autoComplete="off"
            defaultValue={initial.venue}
          />
        </div>
      </div>

      {tour ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-slot`}>Partida</Label>
            <Select
              id={`${id}-slot`}
              name="holdSlot"
              value={hold.slot}
              onChange={(event) => setHold({ slot: event.target.value as TourHoldSlot })}
            >
              {TOUR_HOLD_SLOTS.map((slot) => (
                <option key={slot} value={slot}>
                  {TOUR_HOLD_SLOT_LABELS[slot]}
                </option>
              ))}
            </Select>
          </div>
          <p className="text-xs text-muted-foreground sm:col-span-2">
            Pago de uma vez. A partida só fica reservada quando o cliente paga, e fica inteira
            para este grupo.
          </p>
        </div>
      ) : null}

      <fieldset className="flex flex-col gap-3">
        <legend className="mb-1 text-sm font-medium">Linhas do orçamento</legend>
        {lines.map((line, index) => (
          <div key={index} className="flex flex-col gap-2 rounded-lg border p-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${id}-label-${index}`}>Descrição</Label>
              <Input
                id={`${id}-label-${index}`}
                name="lineLabel"
                autoComplete="off"
                placeholder={
                  tour ? "Passeio personalizado, 4 horas" : "Carro clássico com motorista, 6 horas"
                }
                value={line.label}
                onChange={(event) => update(index, { label: event.target.value })}
              />
            </div>
            <div className="flex items-end gap-2">
              <div className="flex w-24 flex-col gap-1.5">
                <Label htmlFor={`${id}-qty-${index}`}>Qtd.</Label>
                <Input
                  id={`${id}-qty-${index}`}
                  name="lineQuantity"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  step={1}
                  value={line.quantity}
                  onChange={(event) => update(index, { quantity: event.target.value })}
                />
              </div>
              <div className="flex flex-1 flex-col gap-1.5">
                <Label htmlFor={`${id}-unit-${index}`}>Preço unitário (€)</Label>
                <Input
                  id={`${id}-unit-${index}`}
                  name="lineUnit"
                  inputMode="decimal"
                  autoComplete="off"
                  value={line.unit}
                  onChange={(event) => update(index, { unit: event.target.value })}
                />
              </div>
              {lines.length > 1 ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={`Remover a linha ${index + 1}`}
                  onClick={() => setLines((current) => current.filter((_, i) => i !== index))}
                >
                  <X className="size-4" />
                </Button>
              ) : null}
            </div>
          </div>
        ))}
        <div>
          <Button
            type="button"
            variant="outline"
            onClick={() => setLines((current) => [...current, EMPTY_LINE])}
          >
            <Plus className="size-4" />
            Acrescentar linha
          </Button>
        </div>
      </fieldset>

      {tour ? (
        <input type="hidden" name="depositPercent" value={String(TOUR_QUOTE_DEPOSIT_PERCENT)} />
      ) : (
        <div className="flex w-32 flex-col gap-1.5">
          <Label htmlFor={`${id}-deposit`}>Sinal (%)</Label>
          <Input
            id={`${id}-deposit`}
            name="depositPercent"
            type="number"
            inputMode="numeric"
            min={1}
            max={100}
            step={1}
            value={depositPercent}
            onChange={(event) => {
              setDepositEdited(true);
              setDepositPercent(event.target.value);
            }}
          />
        </div>
      )}

      <dl className="grid grid-cols-2 gap-x-6 gap-y-2 rounded-lg bg-muted/60 px-3 py-2 text-sm" aria-live="polite">
        <dt className="text-muted-foreground">Total</dt>
        <dd className="text-right font-medium tabular-nums">{money(totalCents)}</dd>
        {tour ? (
          <>
            <dt className="text-muted-foreground">Pagamento</dt>
            <dd className="text-right tabular-nums">{split ? money(split.depositCents) : "—"}</dd>
          </>
        ) : (
          <>
            <dt className="text-muted-foreground">Sinal</dt>
            <dd className="text-right tabular-nums">{split ? money(split.depositCents) : "—"}</dd>
            <dt className="text-muted-foreground">Saldo</dt>
            <dd className="text-right tabular-nums">
              {split ? money(split.balanceCents) : "—"}
              {hasBalance && due ? (
                <span className="block text-xs text-muted-foreground">até {dayLabel(due)}</span>
              ) : null}
            </dd>
          </>
        )}
      </dl>

      {balanceAlreadyDue ? (
        <p className="text-xs text-primary" role="status">
          O saldo vence na véspera do evento, e esse dia já chegou — confirme o pagamento com o
          cliente antes de enviar.
        </p>
      ) : null}

      {state.error ? (
        <p className="text-sm text-destructive" role="alert">
          {state.error}
        </p>
      ) : null}

      <div className="flex flex-wrap gap-2">
        <SubmitButton
          label={
            mode.kind === "new"
              ? "Criar orçamento"
              : mode.kind === "create"
                ? "Criar rascunho"
                : "Guardar rascunho"
          }
          pending="A guardar…"
        />
        <Button type="button" variant="outline" onClick={onCancel}>
          Voltar
        </Button>
      </div>
    </form>
  );
}

/**
 * "Novo orçamento" — the builder's form on its own page, with the customer's
 * fields above it. A tour is the first kind offered, as Diogo asked for it
 * first; the kind select switches the form to a wedding or an event.
 */
export function ScratchQuoteForm() {
  const router = useRouter();
  return (
    <QuoteForm
      mode={{ kind: "new" }}
      initial={{
        eventDate: "",
        venue: "",
        // The form opens on a tour, which ignores it; switching to a wedding
        // or an event sets that kind's deposit (see the kind select).
        depositPercent: String(defaultDepositPercent("tour")),
        lines: [],
        hold: DEFAULT_HOLD,
      }}
      onCancel={() => router.push("/admin/sales")}
    />
  );
}
