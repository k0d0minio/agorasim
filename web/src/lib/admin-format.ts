import type { VariantProps } from "class-variance-authority";
import type {
  AdminRole,
  BookingStatus,
  ContentStatus,
  EnquiryKind,
  ExperienceKind,
  FeatureRequestPriority,
  FeatureRequestStatus,
  QuotePaymentKind,
  QuotePaymentStatus,
  QuoteStatus,
  RequestStatus,
} from "@/db/schema";
import type { AuditAction } from "@/lib/audit";
import type { badgeVariants } from "@/components/ui/badge";
import type { StatusTone } from "@/lib/admin-status";
import { ratePercentLabel } from "@/lib/commission";
import { formatAdminPrice } from "@/lib/money";

/**
 * The password rule, as shown under a password field. Re-exported here so the
 * client forms have one admin-facing module to import their copy from, and so
 * they never reach into `password.ts`, which is `server-only`.
 */
export { MIN_PASSWORD_LENGTH_HINT } from "@/lib/password-policy";

/**
 * The word an operator types to confirm an irreversible erasure.
 *
 * Lives here rather than in `form-schemas.ts` because both sides need it — the
 * dialog to render the instruction and arm its button, the schema to validate
 * the submission — and `form-schemas.ts` is `server-only`.
 */
export const DELETE_CONFIRMATION = "APAGAR";

/**
 * The word an operator types to confirm a cancellation that sends money back.
 *
 * Its own word rather than reusing {@link DELETE_CONFIRMATION}, because the two
 * gestures are different: one destroys a record, this one moves money and tells
 * a guest their tour is off. Deliberately **not** "CANCELAR" — the dialog's own
 * dismiss button says exactly that, and asking someone to type the word written
 * on the way out is how a confirmation gets typed by reflex.
 */
export const REFUND_CONFIRMATION = "REEMBOLSAR";

/**
 * The word an operator types to call off an event whose deposit has already
 * gone back — the quote card's "Cancelar evento". It moves no money, but it
 * ends a couple's booking of their day and cannot be undone. The dialog's own
 * way out says "Voltar", so the word on the button is not also the word on the
 * exit, which is the trap {@link REFUND_CONFIRMATION} avoids.
 */
export const EVENT_CANCEL_CONFIRMATION = "CANCELAR";

/**
 * Badge variant, taken straight from `ui/badge.tsx`. The hand-written mirror
 * this replaces had already fallen behind — it never gained `ghost` or `link`,
 * both of which the admin uses. Type-only import, so nothing is bundled.
 */
type BadgeVariant = VariantProps<typeof badgeVariants>["variant"];

/**
 * The lead lifecycle: the status badge on a row, and the columns of the Sales
 * board. One vocabulary for both — the board used to invent its own stage names
 * ("Lead") next to a table that said "New" for the same record.
 */
export const requestStatusMeta: Record<
  RequestStatus,
  { label: string; tone: StatusTone; hint: string }
> = {
  new: {
    label: "Novo",
    tone: "warning",
    hint: "Sem resposta — ainda ninguém respondeu",
  },
  contacted: {
    label: "Contactado",
    tone: "info",
    hint: "À espera da resposta do cliente",
  },
  quoted: { label: "Orçamentado", tone: "info", hint: "Orçamento enviado" },
  // JAM-693: a booking that is not paid is not a new request. Its own column,
  // so "Novo" is only the people nobody has answered yet.
  awaiting_payment: {
    label: "Pendente",
    tone: "warning",
    hint: "Reserva feita, à espera do pagamento",
  },
  booked: { label: "Reservado", tone: "success", hint: "Confirmado" },
  archived: {
    label: "Arquivado",
    tone: "neutral",
    hint: "Fechado, ou deixou de responder",
  },
};

/**
 * Statuses in picker order. Read off the meta record rather than written out
 * again: `Record<RequestStatus, …>` already forces every status to appear
 * exactly once, so the list cannot fall behind the database enum.
 */
export const REQUEST_STATUSES = Object.keys(requestStatusMeta) as RequestStatus[];

/**
 * Each stage as the Sales board's `?fase=` value: the column's label,
 * lower-case and without accents, so a link reads as the column it opens.
 */
export const requestStatusParam: Record<RequestStatus, string> = {
  new: "novo",
  contacted: "contactado",
  quoted: "orcamentado",
  awaiting_payment: "pendente",
  booked: "reservado",
  archived: "arquivado",
};

/** The stage a `?fase=` value names, or `undefined` for anything else. */
export function requestStatusFromParam(value: string | undefined): RequestStatus | undefined {
  return REQUEST_STATUSES.find((status) => requestStatusParam[status] === value);
}

/**
 * Where a booking's money is, as the admin says it.
 *
 * Kept apart from {@link requestStatusMeta}: a lead's stage is where the *team*
 * is with a person, and this is what happened to a *payment*. A booking whose
 * lead reads "Reservado" can perfectly well be refunded, and one vocabulary for
 * both would have to lie about one of them.
 */
export const bookingStatusMeta: Record<
  BookingStatus,
  { label: string; tone: StatusTone }
> = {
  pending: { label: "Pagamento pendente", tone: "warning" },
  confirmed: { label: "Paga", tone: "success" },
  cancelled: { label: "Cancelada", tone: "neutral" },
  expired: { label: "Expirada", tone: "neutral" },
  refunded: { label: "Reembolsada", tone: "info" },
};

/**
 * A booking's state as the admin shows it: the stored status, read against the
 * clock (JAM-291).
 *
 * A `pending` row is three different things. With a live hold it is a guest on
 * the payment form now: "A aguardar pagamento", apart from the booked seats.
 * With a lapsed hold and a payment link it waits for the guest to pay the link:
 * "Pagamento pendente". With a lapsed hold and no link it is a checkout that
 * nobody finished: "Expirada" at once, even before the weekly retention job
 * writes `expired` on the row (`expireLapsedHolds`).
 */
export type BookingDisplayStatus = BookingStatus | "checkout";

export const bookingDisplayMeta: Record<
  BookingDisplayStatus,
  { label: string; tone: StatusTone }
> = {
  ...bookingStatusMeta,
  checkout: { label: "A aguardar pagamento", tone: "warning" },
};

export function bookingDisplayStatus(
  booking: {
    status: BookingStatus;
    holdExpiresAt: Date;
    paymentLinkTokenHash: string | null;
  },
  now: Date = new Date(),
): BookingDisplayStatus {
  if (booking.status !== "pending") return booking.status;
  if (booking.holdExpiresAt.getTime() > now.getTime()) return "checkout";
  return booking.paymentLinkTokenHash !== null ? "pending" : "expired";
}

/**
 * Where a quote is, as the Orçamento card says it. `superseded` is not a
 * database status — it is a `cancelled` quote a later version replaced
 * (`wasSuperseded` in `lib/quotes.ts`), and it reads differently to Rita from
 * one she called off.
 */
export const quoteStatusMeta: Record<
  QuoteStatus | "superseded",
  { label: string; tone: StatusTone }
> = {
  draft: { label: "Rascunho", tone: "neutral" },
  sent: { label: "Enviado", tone: "warning" },
  deposit_paid: { label: "Sinal pago", tone: "info" },
  paid: { label: "Pago", tone: "success" },
  cancelled: { label: "Cancelado", tone: "neutral" },
  superseded: { label: "Substituído", tone: "neutral" },
};

/** The two instalments of a quote, by name. */
export const quotePaymentKindLabel: Record<QuotePaymentKind, string> = {
  deposit: "Sinal",
  balance: "Saldo",
  other: "Outro pagamento",
};

/** Where one instalment is. */
export const quotePaymentStatusMeta: Record<
  QuotePaymentStatus,
  { label: string; tone: StatusTone }
> = {
  pending: { label: "Por pagar", tone: "warning" },
  issued: { label: "Link de pagamento enviado", tone: "warning" },
  paid: { label: "Pago", tone: "success" },
  refunded: { label: "Reembolsado", tone: "info" },
  cancelled: { label: "Anulado", tone: "neutral" },
};

export const featureRequestStatusMeta: Record<
  FeatureRequestStatus,
  { label: string; tone: StatusTone }
> = {
  new: { label: "Nova", tone: "warning" },
  planned: { label: "Planeada", tone: "info" },
  in_progress: { label: "Em curso", tone: "info" },
  completed: { label: "Concluída", tone: "success" },
  declined: { label: "Recusada", tone: "neutral" },
};

export const FEATURE_REQUEST_STATUSES = Object.keys(
  featureRequestStatusMeta,
) as FeatureRequestStatus[];

export const featureRequestPriorityMeta: Record<
  FeatureRequestPriority,
  { label: string; variant: BadgeVariant }
> = {
  low: { label: "Baixa", variant: "outline" },
  medium: { label: "Média", variant: "secondary" },
  high: { label: "Alta", variant: "secondary" },
  urgent: { label: "Urgente", variant: "destructive" },
};

export const FEATURE_REQUEST_PRIORITIES = Object.keys(
  featureRequestPriorityMeta,
) as FeatureRequestPriority[];

export const adminRoleMeta: Record<
  AdminRole,
  { label: string; variant: BadgeVariant; description: string }
> = {
  owner: {
    label: "Responsável",
    variant: "default",
    description:
      "Acesso total, incluindo as contas da equipa, o registo de atividade e exportar ou eliminar dados de clientes.",
  },
  collaborator: {
    label: "Colaborador",
    variant: "secondary",
    description:
      "Tudo o que é operação. Sem contas da equipa e sem exportar ou eliminar dados de clientes.",
  },
};

/** Roles in picker order — read off the meta record, so it cannot fall behind. */
export const ADMIN_ROLES = Object.keys(adminRoleMeta) as AdminRole[];

/** Whether a team account can sign in. */
export const accountStatusMeta: Record<"active" | "disabled", { label: string; tone: StatusTone }> = {
  active: { label: "Ativa", tone: "success" },
  disabled: { label: "Desativada", tone: "neutral" },
};

/**
 * Plain-language labels for audit actions, read as "{who} {label}, {when}".
 *
 * `Record<AuditAction, …>` on purpose: adding an action to `AUDIT_ACTIONS`
 * without giving it a label stops the build, rather than shipping an audit view
 * that renders a raw `tour_request.bulk_deleted` at an operator.
 */
export const auditActionLabels: Record<AuditAction, string> = {
  "admin_user.signed_in": "entrou",
  "admin_user.signed_out": "saiu",
  "admin_user.sessions_revoked": "saiu de todos os dispositivos",
  "admin_user.created": "criou uma conta",
  "admin_user.disabled": "desativou uma conta",
  "admin_user.enabled": "reativou uma conta",
  "admin_user.password_changed": "mudou a palavra-passe",
  "tour_request.status_changed": "mudou o estado de um pedido",
  "tour_request.updated": "editou os dados de um pedido",
  "tour_request.contact_logged": "registou um contacto",
  "tour_request.deleted": "eliminou um pedido",
  "tour_request.exported": "exportou os dados de um cliente",
  "tour_request.anonymised_by_retention": "anonimizou pedidos expirados",
  "feature_request.created": "escreveu uma ideia",
  "feature_request.status_changed": "mudou o estado de uma ideia",
  "experience.created": "adicionou uma experiência",
  "experience.updated": "editou uma experiência",
  "experience.image_uploaded": "enviou a fotografia de uma experiência",
  "experience.archived": "arquivou uma experiência",
  "experience.restored": "restaurou uma experiência",
  "experience.reordered": "reordenou as experiências",
  "experience.deleted": "eliminou uma experiência",
  "availability.opened": "pôs dias à venda",
  "availability.closed": "bloqueou dias",
  "availability.cleared": "limpou dias da Agenda",
  "availability.roster_changed": "mudou os condutores ou a nota de um dia",
  "booking.created": "registou uma reserva",
  "booking.confirmed": "uma reserva foi paga e confirmada",
  "booking.expired": "uma reserva não foi paga a tempo",
  "booking.cancelled": "cancelou uma reserva",
  "invoice.marked": "marcou uma fatura emitida",
  "invoice.unmarked": "retirou a marca de fatura emitida",
  "booking.refunded": "cancelou e reembolsou uma reserva",
  "booking.moved": "mudou uma reserva de partida",
  "booking.car_changed": "mudou uma reserva de carro",
  "booking.no_show_marked": "marcou uma falta numa reserva",
  "booking.no_show_cleared": "retirou a falta de uma reserva",
  "booking.payment_link_sent": "enviou o link de pagamento",
  "booking.payment_reminder_sent": "enviou um lembrete de pagamento",
  "quote.created": "criou um orçamento",
  "quote.updated": "editou um orçamento",
  "quote.discarded": "descartou um rascunho de orçamento",
  "quote.sent": "enviou um orçamento",
  "quote.resent": "reenviou um orçamento com um novo link",
  "quote.balance_requested": "enviou o pedido do restante",
  "quote.superseded": "substituiu um orçamento por uma nova versão",
  "quote.payment_refunded": "reembolsou um pagamento de um orçamento",
  "quote.cancelled": "cancelou um evento",
  "quote.hold_changed": "mudou o que um orçamento de passeio retém",
  "blog_post.updated": "editou um artigo do blog",
  "blog_post.published": "publicou um artigo no blog",
  "blog_post.unpublished": "retirou um artigo do blog",
  "email.opted_out": "um cliente deixou de receber o agradecimento",
  "cron.dispatch": "dispatcher diário executado",
  "cron.backup": "cópia de segurança diária da base de dados executada",
};

/**
 * The three kinds of job a lead can be about, as the admin words them. Mirrors
 * `enquiryKindEnum`; the icons live in `lib/experience-icons.ts`.
 */
export const enquiryKindMeta: Record<EnquiryKind, { label: string }> = {
  tour: { label: "Passeio" },
  wedding: { label: "Casamento" },
  event: { label: "Evento" },
};

export const ENQUIRY_KINDS = Object.keys(enquiryKindMeta) as EnquiryKind[];

/**
 * Which door of ours a lead came in by (`tour_requests.source`), as the
 * customer page words it. An unknown value has no label and is not shown.
 */
const leadSourceLabels: Record<string, string> = {
  website: "pelo site",
  phone: "por telefone",
  booking: "reserva online",
};

/** The label for a stored lead source, or `null` for a value with none. */
export function leadSourceLabel(source: string): string | null {
  return leadSourceLabels[source] ?? null;
}

/** The language a lead wrote in, as the customer page words it. */
const leadLocaleLabels: Record<string, string> = {
  pt: "em português",
  en: "em inglês",
};

/** The label for a stored locale, or "—" for a value with none. */
export function leadLocaleLabel(locale: string): string {
  return leadLocaleLabels[locale] ?? "—";
}

/** Catalogue entry kinds, as the editor words them. */
export const experienceKindMeta: Record<
  ExperienceKind,
  { label: string; hint: string; variant: BadgeVariant }
> = {
  signature: {
    label: "Principal",
    hint: "O passeio principal, em destaque na página inicial e na página de experiências.",
    variant: "default",
  },
  complement: {
    label: "Extra",
    hint: "Um extra que o cliente pode juntar à experiência principal.",
    variant: "secondary",
  },
};

export const EXPERIENCE_KINDS = Object.keys(experienceKindMeta) as ExperienceKind[];

/**
 * Where an article is in its review, as the Blog studio words it.
 *
 * The database enum is shared by every generated-content table
 * (`content_status`), so all four values have to render — but only two of them
 * are reachable from this screen: the loader writes `draft`, the studio writes
 * `published`, and unpublishing goes back to `draft`. `in_review` and
 * `approved` are the pipeline's own vocabulary and are shown, not offered.
 */
export const blogStatusMeta: Record<
  ContentStatus,
  { label: string; tone: StatusTone; hint: string }
> = {
  draft: {
    label: "Rascunho",
    tone: "neutral",
    hint: "Escrito e à sua espera — ninguém o vê no site",
  },
  in_review: {
    label: "Em revisão",
    tone: "info",
    hint: "A ser revisto antes de lhe chegar",
  },
  approved: {
    label: "Aprovado",
    tone: "warning",
    hint: "Revisto e pronto a publicar",
  },
  published: {
    label: "Publicado",
    tone: "success",
    hint: "No site, em português e em inglês",
  },
};

/**
 * Labels for actions nothing writes any more, still present in old rows. The
 * bulk actions went with the Sales table's row checkboxes; the log is
 * append-only, so their entries are history that must keep rendering.
 */
const retiredAuditActionLabels: Record<string, string> = {
  "tour_request.bulk_status_changed": "mudou o estado de vários pedidos",
  "tour_request.bulk_deleted": "eliminou vários pedidos",
};

/** Label for an action string read back from the database. */
export function auditActionLabel(action: string): string {
  return (
    auditActionLabels[action as AuditAction] ?? retiredAuditActionLabels[action] ?? action
  );
}

/**
 * The recorded fields of an audit entry the log shows, each with its
 * Portuguese label and how its value reads. A field not listed here (quoteRef,
 * copiedFrom, replacedBy and any other) is left out: the log never shows a raw
 * key or value.
 */
const auditFields: Record<
  string,
  { label: string; format: "cents" | "date" | "dateTime" | "yesNo" | "text" }
> = {
  amountCents: { label: "Valor", format: "cents" },
  refundedAmountCents: { label: "Valor devolvido", format: "cents" },
  refundRequestedCents: { label: "Valor a devolver", format: "cents" },
  applicationFeeCents: { label: "Comissão", format: "cents" },
  refundedFeeCents: { label: "Comissão devolvida", format: "cents" },
  totalCents: { label: "Total", format: "cents" },
  priceCents: { label: "Preço", format: "cents" },
  date: { label: "Data", format: "date" },
  termsVersion: { label: "Termos de venda", format: "date" },
  at: { label: "Contacto", format: "dateTime" },
  noShowAt: { label: "Falta marcada", format: "dateTime" },
  createdAt: { label: "Recebido", format: "dateTime" },
  refundFailed: { label: "Reembolso falhou", format: "yesNo" },
  active: { label: "No site", format: "yesNo" },
  published: { label: "Publicado", format: "yesNo" },
  disabled: { label: "Conta desativada", format: "yesNo" },
  paymentLink: { label: "Link de pagamento", format: "yesNo" },
  consentWithdrawn: { label: "Autorização de marketing retirada", format: "yesNo" },
  hasNote: { label: "Com nota", format: "yesNo" },
  ref: { label: "Reserva", format: "text" },
  bookingRef: { label: "Reserva", format: "text" },
  documentNumber: { label: "Número do documento", format: "text" },
  partySize: { label: "Pessoas", format: "text" },
  days: { label: "Dias", format: "text" },
  title: { label: "Título", format: "text" },
  name: { label: "Nome", format: "text" },
};

/**
 * The recorded fields of an audit entry, one Portuguese line each: cents as
 * euros, dates in pt-PT, true and false as Sim and Não, a null or missing
 * value as "—". A field recorded on both sides reads
 * "{label}: era {antes}, passou a {depois}". Fields with no label are left out.
 */
export function auditDetails(
  before: Record<string, unknown> | null,
  after: Record<string, unknown> | null,
): string[] {
  const keys = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]);
  return [...keys].flatMap((key) => {
    const field = auditFields[key];
    if (!field) return [];
    if (before && after && key in before && key in after) {
      return [
        `${field.label}: era ${auditValue(field.format, before[key])}, passou a ${auditValue(field.format, after[key])}`,
      ];
    }
    const value = after && key in after ? after[key] : before?.[key];
    return [`${field.label}: ${auditValue(field.format, value)}`];
  });
}

/** One recorded value in plain Portuguese; "—" for null, missing or a value of another shape. */
function auditValue(
  format: (typeof auditFields)[string]["format"],
  value: unknown,
): string {
  switch (format) {
    case "cents":
      return typeof value === "number" ? formatAdminPrice(value) : "—";
    case "date":
      return typeof value === "string" ? formatDate(value) : "—";
    case "dateTime":
      return typeof value === "string" ? formatDateTime(value) : "—";
    case "yesNo":
      return typeof value === "boolean" ? (value ? "Sim" : "Não") : "—";
    case "text":
      return typeof value === "string" || typeof value === "number" ? String(value) : "—";
  }
}

const dateFormatter = new Intl.DateTimeFormat("pt-PT", {
  day: "2-digit",
  month: "short",
  year: "numeric",
});

const dateTimeFormatter = new Intl.DateTimeFormat("pt-PT", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

function toDate(value: Date | string | null): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Format a timestamp/date for compact display in admin tables. */
export function formatDate(value: Date | string | null): string {
  const date = toDate(value);
  return date ? dateFormatter.format(date) : "—";
}

/** Full date *and* time — used as the title/secondary line next to an age. */
export function formatDateTime(value: Date | string | null): string {
  const date = toDate(value);
  return date ? dateTimeFormatter.format(date) : "—";
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;
const MONTH = 30 * DAY;
const YEAR = 365 * DAY;

/**
 * How long ago something happened, in the largest unit that still reads
 * naturally: "agora mesmo", "há 12 min", "há 3 h", "há 2 d", "há 5 sem.",
 * "há 3 meses".
 *
 * Triage is the job on Submissions and Feature requests, and for triage the age
 * of a lead matters far more than its calendar date — so this is the primary
 * line, with `formatDateTime` as the exact value behind it.
 */
export function formatRelativeTime(
  value: Date | string | null,
  now: Date = new Date(),
): string {
  const date = toDate(value);
  if (!date) return "—";

  const diff = now.getTime() - date.getTime();
  // Clock skew, or a date in the future: don't claim it happened in the past.
  if (diff < 0) return "agora mesmo";
  if (diff < MINUTE) return "agora mesmo";
  if (diff < HOUR) return `há ${Math.floor(diff / MINUTE)} min`;
  if (diff < DAY) return `há ${Math.floor(diff / HOUR)} h`;
  if (diff < WEEK) return `há ${Math.floor(diff / DAY)} d`;
  if (diff < MONTH) return `há ${Math.floor(diff / WEEK)} sem.`;
  // Months and years are spelled out, so they take a singular: "há 1 mês".
  if (diff < YEAR) {
    const months = Math.floor(diff / MONTH);
    return `há ${months} ${months === 1 ? "mês" : "meses"}`;
  }
  const years = Math.floor(diff / YEAR);
  return `há ${years} ${years === 1 ? "ano" : "anos"}`;
}

/**
 * The commission taken on one payment, as the refund dialog names it
 * (JAM-699): the fee Stripe actually took, in euros, with the percent only
 * when the fee is exactly that percent of the payment. A tour fee held at the
 * €10 minimum or the €50 maximum reads in euros alone. `null` when no fee was
 * taken on the payment.
 */
export function paymentCommissionLabel(payment: {
  amountCents: number;
  feeCents: number | null;
  rateBps: number;
}): string | null {
  const { amountCents, feeCents, rateBps } = payment;
  if (feeCents === null) return null;
  const money = formatAdminPrice(feeCents);
  const atRate = Math.round((amountCents * rateBps) / 10_000);
  return feeCents === atRate ? `${money} (${ratePercentLabel(rateBps)})` : money;
}
