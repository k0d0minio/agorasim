import type { Locale, Localized } from "@/i18n/config";

/**
 * The wedding and event quote form — everything both copies of it share.
 *
 * Two pages ask the same question in two voices: `/casamentos` asks a couple
 * about their wedding, `/eventos` asks a company about its day out. What
 * changes between them is the wording of the labels, which each page owns
 * (`weddingsContent.quote`, `events.quote`), and which of the optional fields
 * it asks; what does not change are the service-hours options, and every
 * sentence the *form itself* says back — sending, sent, and the three ways a
 * submission can fail.
 *
 * Those live here so a fixed typo is fixed once, in both languages, on both
 * pages. `content/tour-request.ts` is the same idea for `/reservar`; the two
 * forms are deliberately not merged, because a tour enquiry picks an
 * experience off the catalogue and a quote enquiry names a venue.
 */

/** The shape each page fills in with its own voice. */
export type QuoteFormCopy = {
  title: Localized;
  lead: Localized;
  labels: {
    names: Localized;
    email: Localized;
    phone: Localized;
    date: Localized;
    venue: Localized;
    venuePlaceholder: Localized;
    /**
     * Absent where the page does not ask. `/eventos` asks how long the cars
     * are wanted for. `/casamentos` does not: Agorasim prices a wedding per
     * event, not per hour, and asks the ceremony time instead.
     */
    hours?: Localized;
    /** Absent where the page does not ask. Only `/casamentos` sets it. */
    ceremonyTime?: Localized;
    car: Localized;
    /** The "no preference" option at the top of the car picker. */
    carNone: Localized;
    /**
     * Absent where the page does not ask. `/casamentos` leaves it out: the
     * number of guests does not change what Agorasim sells at a wedding.
     * `/eventos` keeps it.
     */
    partySize?: Localized;
    message: Localized;
    messagePlaceholder: Localized;
    submit: Localized;
  };
};

/**
 * How long the cars are wanted for.
 *
 * Keyed, not free text: the option a guest picks is stored as `half-day`
 * whichever language they picked it in, so the Sales board reads the same
 * thing for a Portuguese couple and an English one. A select that posted its
 * own label would have put "Full day (up to 8h)" in a Portuguese admin screen.
 */
export const SERVICE_HOURS = [
  {
    value: "half-day",
    label: { pt: "Meio dia (até 4h)", en: "Half day (up to 4h)" } as Localized,
  },
  {
    value: "full-day",
    label: { pt: "Dia inteiro (até 8h)", en: "Full day (up to 8h)" } as Localized,
  },
  {
    value: "unsure",
    label: { pt: "Ainda não sabemos", en: "We don't know yet" } as Localized,
  },
] as const;

export type ServiceHours = (typeof SERVICE_HOURS)[number]["value"];

/** True for a value the picker could actually have produced. */
export function isServiceHours(value: string): value is ServiceHours {
  return SERVICE_HOURS.some((option) => option.value === value);
}

/**
 * The stored key as a sentence, or, for a key this build no longer offers,
 * "—" in Portuguese and the key itself otherwise.
 */
export function serviceHoursLabel(value: string, locale: Locale): string {
  const option = SERVICE_HOURS.find((entry) => entry.value === value);
  if (option) return option.label[locale];
  return locale === "pt" ? "—" : value;
}

/**
 * A `type="time"` value, `HH:MM` on the 24-hour clock. A browser that posts
 * seconds (`HH:MM:SS`) passes too, and the seconds are dropped.
 */
const TIME_OF_DAY_RE = /^([01]\d|2[0-3]):([0-5]\d)(:[0-5]\d)?$/;

/** The time as `HH:MM`, or null for anything a time field could not post. */
export function parseCeremonyTime(value: string): string | null {
  const match = TIME_OF_DAY_RE.exec(value);
  return match ? `${match[1]}:${match[2]}` : null;
}

/**
 * The stored ceremony time as the team reads it. Postgres hands a `time`
 * column back as `HH:MM:SS`, and nobody books a ceremony to the second.
 */
export function ceremonyTimeLabel(value: string): string {
  return value.slice(0, 5);
}

/** Everything the form says on its own behalf, in both languages. */
export const quoteRequestShared = {
  labels: {
    submitting: { pt: "A enviar…", en: "Sending…" } as Localized,
    /** Optional on purpose — see `quote-actions.ts`. Said, not implied. */
    optional: { pt: "(opcional)", en: "(optional)" } as Localized,
  },

  placeholders: {
    partySize: { pt: "Ex.: 40", en: "e.g. 40" } as Localized,
    /** The order of the date field, in the words of the page (JAM-320). */
    date: { pt: "DD/MM/AAAA", en: "DD/MM/YYYY" } as Localized,
  },

  /** Read to a screen reader with the date field: the placeholder is not a label. */
  hints: {
    date: {
      pt: "Formato: dia, mês, ano. Por exemplo, 12/06/2027.",
      en: "Format: day, month, year. For example, 12/06/2027.",
    } as Localized,
  },

  success: {
    title: { pt: "Pedido enviado!", en: "Request sent!" } as Localized,
    body: {
      pt: "Obrigado. Respondemos em 24–48h com uma proposta à vossa medida.",
      en: "Thank you. We reply within 24–48h with a proposal made for you.",
    } as Localized,
  },

  errors: {
    name: { pt: "Indique o seu nome.", en: "Please enter your name." } as Localized,
    email: {
      pt: "Indique um email válido.",
      en: "Please enter a valid email address.",
    } as Localized,
    dateFormat: {
      pt: "Escreva a data como DD/MM/AAAA. Por exemplo, 12/06/2027.",
      en: "Write the date as DD/MM/YYYY. For example, 12/06/2027.",
    } as Localized,
    datePast: {
      pt: "Essa data já passou. Escolha uma data a partir de hoje.",
      en: "That date is in the past. Choose a date from today.",
    } as Localized,
    generic: {
      pt: "Não foi possível enviar o pedido. Tente novamente.",
      en: "We could not send your request. Please try again.",
    } as Localized,
    rateLimited: {
      pt: "Recebemos vários pedidos seus. Aguarde alguns minutos antes de enviar outro.",
      en: "We have received several requests from you. Please wait a few minutes before sending another.",
    } as Localized,
  },
} as const;
