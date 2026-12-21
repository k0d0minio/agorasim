/**
 * Turning a confirmed booking into the two emails it causes.
 *
 * Pure — it takes facts and returns {@link EmailMessage}s. Sending is
 * `lib/email.ts`'s job, and keeping the two apart is what lets the wording, the
 * substitution, the escaping and the "what if there are no add-ons" case be
 * unit-tested without a mail server or a fake API key.
 *
 * **Both parts, every time.** Each message carries the branded HTML from
 * `lib/email-layout.ts` *and* a plain text alternative, assembled from the same
 * strings in `content/emails.ts`. The text part is not a fallback nobody reads:
 * it is what a text-only client shows, what a screen reader in some setups
 * prefers, and one of the things spam filters look for before trusting an HTML
 * mail from a young sending domain.
 *
 * No `server-only` marker here for the same reason as before: there is nothing
 * in it that would be unsafe in a bundle, and it imports nothing that would be.
 */
import { classicCars, site, taglines } from "@/content/site";
import { bookingEmails } from "@/content/emails";
import {
  departureLabel,
  departureTimeFollowsByEmail,
  meetingPoints,
} from "@/content/logistics";
import { ceremonyTimeLabel, serviceHoursLabel } from "@/content/quote-request";
import { termsContent, termsSection } from "@/content/terms";
import type { Booking, EnquiryKind } from "@/db/schema";
import { t, type Locale, type Localized } from "@/i18n/config";
import type { EmailMessage } from "@/lib/email";
import {
  emailButton,
  emailContacts,
  emailDetails,
  emailDivider,
  emailDocument,
  emailEyebrow,
  emailHeading,
  emailNote,
  emailPalette,
  emailParagraph,
  emailParagraphWithLink,
  emailSpacer,
  escapeHtml,
  type DetailRow,
} from "@/lib/email-layout";
import { formatDay } from "@/lib/date-keys";
import { fillTemplate } from "@/lib/fill-template";
import { href } from "@/lib/routes";
import { siteUrl, siteUrlLabel } from "@/lib/site-origin";

/** Everything the two emails need to know, already formatted for reading. */
export type BookingEmailFacts = {
  ref: string;
  guestName: string;
  guestEmail: string;
  guestPhone: string | null;
  /**
   * The language the guest booked and confirmed in — the `/pt` or `/en` prefix
   * of the path they were standing on. Decides the guest's mail entirely, and
   * is reported (not obeyed) in the team's.
   */
  locale: Locale;
  /** "Saturday, 15 August 2026" — already in the guest's language. */
  date: string;
  /** "Rural Saloia — grupo privado" — name plus how it was sold. */
  experience: string;
  /** "Manhã · 10h00" — the departure, in the guest's language. */
  departure: string;
  /**
   * True when the tour's departure has no clock time yet — `content/logistics.ts`
   * decides, the caller asks. The confirmation then promises the hour in
   * writing rather than sending a guest away with "at your departure time" and
   * no time anywhere in the mail, and the team's copy says who owes it.
   */
  departureTimeFollows: boolean;
  /** Where to be, with the team's own maps pin. `null` when the tour has none. */
  meetingPoint: { address: string; mapsUrl: string } | null;
  /** Add-on names, in the guest's language. Empty when there are none. */
  addOns: string[];
  partySize: number;
  /** "2 adultos · 1 criança (4–12)" — already in the guest's language. */
  partyLabel: string;
  /** "€340" — already formatted. */
  total: string;
  /** Deep link to the lead on the Sales board, for the team's copy. */
  adminUrl: string;
  /**
   * The guest's own cancel link — absolute, and carrying the plaintext token
   * this mail is the only place that will ever hold (`lib/cancellation-token.ts`).
   *
   * `null` when the booking has no usable token, and then the whole block is
   * omitted: the 48-hour promise still stands on the phone numbers below it,
   * and a confirmation offering a link that cannot know the guest is worse than
   * one that never offered it.
   */
  cancelUrl: string | null;
};

const [diogo, rita] = site.contacts;

/**
 * A footer line with the site's address linked in place of `{site}`.
 *
 * Split-escape-join rather than substitute-then-escape: the anchor has to reach
 * the client as markup while the sentence around it stays inert text, and doing
 * it the other way round would escape the link into visible angle brackets — or,
 * worse, teach the codebase that HTML may be interpolated before escaping.
 */
function footerWithSiteLink(template: string): string {
  const origin = siteUrl();
  return template
    .split("{site}")
    .map(escapeHtml)
    .join(
      `<a href="${origin}" style="color:${emailPalette.textMuted};text-decoration:underline;">${escapeHtml(siteUrlLabel(origin))}</a>`,
    );
}

/** Where the terms of sale live for this locale, absolute — a mail has no base. */
function termsUrl(locale: Locale): string {
  return `${siteUrl()}${href(locale, "termos")}`;
}

/**
 * The withdrawal line, with the terms of sale linked in place of `{terms}`.
 *
 * Split-escape-join for the same reason as {@link footerWithSiteLink}: the
 * anchor has to reach the client as markup while the sentence around it stays
 * inert text. The label comes from `terms.ts`, so the link reads the same here
 * as it does above the pay button.
 */
function withdrawalWithTermsLink(locale: Locale): string {
  const label = t(termsContent.checkoutNotice.linkLabel, locale);
  return t(bookingEmails.guest.withdrawalNote, locale)
    .split("{terms}")
    .map(escapeHtml)
    .join(
      `<a href="${termsUrl(locale)}" style="color:${emailPalette.textMuted};text-decoration:underline;">${escapeHtml(label)}</a>`,
    );
}

/** Plain text: drops the empty lines an omitted section would otherwise leave. */
function textLines(lines: (string | null)[]): string {
  return lines.filter((line) => line !== null).join("\n");
}

/**
 * "2 adultos · 1 criança (4–12)" — the party, in the guest's language.
 *
 * Bands with nobody in them are simply not said, so a couple reads "2 adultos"
 * rather than "2 adultos · 0 crianças · 0 bebés". Falls back to the bare head
 * count for a row priced before the bands existed, where every band is zero and
 * the total is not.
 */
export function partyLabel(
  party: { adults: number; children: number; infants: number; partySize: number },
  locale: Locale,
): string {
  const w = bookingEmails.guest.partyWords;
  const label = [
    [party.adults, w.adult, w.adults] as const,
    [party.children, w.child, w.children] as const,
    [party.infants, w.infant, w.infants] as const,
  ]
    .filter(([count]) => count > 0)
    .map(([count, one, many]) => `${count} ${t(count === 1 ? one : many, locale)}`)
    .join(" · ");

  return label || String(party.partySize);
}

/** Names a catalogue slug for a guest in their locale. */
export type TitleOf = (slug: string, locale: Locale) => string;

/**
 * The title lookup over a catalogue. A retired route or add-on still has to be
 * nameable to the guest who bought it; the slug is a poor name but never a
 * blank line.
 */
export function titleFromCatalogue(
  catalogue: ReadonlyMap<string, { title: Localized }>,
): TitleOf {
  return (slug, locale) => {
    const entry = catalogue.get(slug);
    return entry ? t(entry.title, locale) : slug;
  };
}

/** The booking columns the logistics facts read. */
type LogisticsBooking = Pick<
  Booking,
  "experienceSlug" | "mode" | "slot" | "addOns" | "adults" | "children" | "infants" | "partySize"
>;

/** What every booking mail says about where, when and who: the facts it shares. */
export type BookingLogisticsFacts = Pick<
  BookingEmailFacts,
  | "experience"
  | "departure"
  | "departureTimeFollows"
  | "meetingPoint"
  | "addOns"
  | "partyLabel"
>;

/**
 * The logistics facts of a booking, formatted for reading — one place, so the
 * confirmation, the move notice and the reminder cannot disagree about where
 * and when to meet. The date is the caller's.
 */
export function bookingLogisticsFacts(
  booking: LogisticsBooking,
  titleOf: TitleOf,
  locale: Locale,
): BookingLogisticsFacts {
  return {
    experience: `${titleOf(booking.experienceSlug, locale)} — ${t(bookingEmails.guest.modeWords[booking.mode], locale)}`,
    departure: t(departureLabel(booking.experienceSlug, booking.slot), locale),
    departureTimeFollows: departureTimeFollowsByEmail(booking.experienceSlug, booking.slot),
    meetingPoint: meetingPoints[booking.experienceSlug] ?? null,
    addOns: booking.addOns.map((slug) => titleOf(slug, locale)),
    partyLabel: partyLabel(booking, locale),
  };
}

/**
 * The details rows every guest booking mail carries between the date and the
 * total: departure, the meeting point (when the tour has one), the party and
 * the add-ons (when there are any). Omitted rather than left blank — a mail
 * with an empty field reads like something went wrong.
 */
function logisticsRows(
  facts: Pick<BookingLogisticsFacts, "departure" | "meetingPoint" | "addOns" | "partyLabel">,
  locale: Locale,
): DetailRow[] {
  const g = bookingEmails.guest;
  return [
    { label: t(g.labels.departure, locale), value: facts.departure },
    ...(facts.meetingPoint
      ? [
          {
            label: t(g.labels.meetingPoint, locale),
            value: facts.meetingPoint.address,
            href: facts.meetingPoint.mapsUrl,
          },
        ]
      : []),
    { label: t(g.labels.party, locale), value: facts.partyLabel },
    ...(facts.addOns.length > 0
      ? [{ label: t(g.labels.addOns, locale), value: facts.addOns.join(", ") }]
      : []),
  ];
}

/** The text part's pin line: the bare maps URL, which a text client makes tappable. */
function pinLine(
  facts: Pick<BookingLogisticsFacts, "meetingPoint">,
  locale: Locale,
): string | null {
  return facts.meetingPoint
    ? `${t(bookingEmails.guest.labels.meetingPoint, locale)}: ${facts.meetingPoint.mapsUrl}`
    : null;
}

/**
 * The guest's confirmation, in the language they booked in.
 *
 * `replyTo` is the business inbox rather than the sending address: a guest
 * replying "can we make it four people?" must reach a person, and the `From:`
 * on a transactional send is usually a no-reply domain.
 */
export function guestConfirmationEmail(facts: BookingEmailFacts): EmailMessage {
  const c = bookingEmails.guest;
  const l = facts.locale;

  const values: Record<string, string> = {
    name: facts.guestName,
    ref: facts.ref,
    experience: facts.experience,
    date: facts.date,
    party: String(facts.partySize),
    total: facts.total,
    site: siteUrl(),
  };

  const subject = fillTemplate(t(c.subject, l), values);
  const greeting = fillTemplate(t(c.greeting, l), values);

  // "What happens next" ends by referring to the guest's departure time. When
  // the tour has one, the details above it said so; when it does not, this is
  // the sentence that keeps the paragraph from pointing at nothing.
  const nextBody = facts.departureTimeFollows
    ? `${t(c.next.body, l)} ${t(c.departureTimeNote, l)}`
    : t(c.next.body, l);

  // Omitted entirely rather than left as an empty "Extras:" line — a
  // confirmation with a blank field on it reads like something went wrong.
  const rows: DetailRow[] = [
    { label: t(c.labels.reference, l), value: facts.ref, mono: true },
    { label: t(c.labels.experience, l), value: facts.experience },
    { label: t(c.labels.date, l), value: facts.date },
    ...logisticsRows(facts, l),
    { label: t(c.labels.total, l), value: facts.total, emphasis: true },
  ];

  const text = textLines([
    greeting,
    "",
    t(c.lead, l),
    "",
    ...rows.map((row) => `${row.label}: ${row.value}`),
    pinLine(facts, l),
    "",
    // One paragraph in text, two blocks in HTML: on a phone a wall of text is
    // read as a wall, but in a plain text mail an isolated line looks truncated.
    `${nextBody} ${t(c.cancellationNote, l)} ${t(c.changeNote, l)}`,
    "",
    // The URL on its own line: a text client turns a bare link into a tappable
    // one, and a sentence wrapped around it is a link that breaks across lines.
    facts.cancelUrl
      ? fillTemplate(t(c.cancelLink.textLine, l), { url: facts.cancelUrl })
      : null,
    facts.cancelUrl ? "" : null,
    `${diogo.name} ${diogo.phoneDisplay}`,
    `${rita.name} ${rita.phoneDisplay}`,
    "",
    t(c.signoff, l),
    siteUrl(),
    "",
    // The small print, last. In text an anchor is impossible, so the sentence
    // names the terms and the URL that reaches them is the line under it.
    fillTemplate(t(c.withdrawalNote, l), { terms: t(termsContent.checkoutNotice.linkLabel, l) }),
    fillTemplate(t(c.termsTextLine, l), { url: termsUrl(l) }),
  ]);

  const html = emailDocument({
    lang: l,
    title: subject,
    preheader: fillTemplate(t(c.preheader, l), values),
    // No banner strip: Diogo asked for it off the guest's confirmation (27/11).
    // The subject and the greeting already say the booking is confirmed.
    content: [
      emailHeading(greeting),
      emailParagraph(t(c.lead, l), { spaceBelow: 24 }),
      emailEyebrow(t(c.detailsHeading, l)),
      emailDetails(rows),
      emailSpacer(24),
      emailNote({ title: t(c.next.title, l), body: nextBody }),
      emailSpacer(16),
      emailParagraph(t(c.cancellationNote, l), { muted: true, spaceBelow: 8 }),
      emailSpacer(8),
      emailParagraph(t(c.changeNote, l), { spaceBelow: 12 }),
      emailContacts(
        [diogo, rita].map((contact) => ({
          name: contact.name,
          display: contact.phoneDisplay,
          href: `tel:${contact.phone}`,
        })),
      ),
      // Below the phone numbers, not above them: the team would rather a guest
      // who is wavering rang them than pressed a button, and the ordering of a
      // confirmation email is the cheapest way to say so.
      ...(facts.cancelUrl
        ? [
            emailSpacer(24),
            emailDivider(),
            emailSpacer(20),
            emailParagraph(t(c.cancelLink.note, l), { muted: true, spaceBelow: 16 }),
            emailButton({ label: t(c.cancelLink.label, l), href: facts.cancelUrl }),
          ]
        : []),
      emailSpacer(24),
      emailDivider(),
      emailSpacer(20),
      emailParagraph(t(c.signoff, l), { muted: true, spaceBelow: 0 }),
    ].join(""),
    // The withdrawal statement sits in the footer rather than in the card: it
    // is said for the law, not for the guest, and the footer is the one part of
    // the shell that carries a link without the caller fighting the escaping.
    footer: [
      escapeHtml(t(taglines, l)),
      withdrawalWithTermsLink(l),
      footerWithSiteLink(t(c.footerNote, l)),
    ],
  });

  return {
    to: [facts.guestEmail],
    subject,
    text,
    html,
    replyTo: site.email,
  };
}

/**
 * Everything the move notice needs — the confirmation's facts, plus the
 * departure this booking has just left.
 */
export type BookingMoveFacts = BookingEmailFacts & {
  /** "Saturday, 15 August 2026" — the day it *was* on, in the guest's language. */
  previousDate: string;
  /** "Manhã · 10h00" — the departure it was on. */
  previousDeparture: string;
};

/**
 * The guest's notice that their tour has been moved, in the language they
 * booked in.
 *
 * **Shaped like the confirmation, not like a memo.** The guest is still coming
 * — they need the details block, the meeting point, the hour and the reference,
 * exactly as the confirmation gave them, because this mail replaces it as the
 * one they will open on the morning. What the confirmation cannot say is which
 * plan is being corrected, so the departure they had is a row of its own above
 * the new one: without it, a mail listing a date nobody remembers agreeing to
 * reads as a second booking rather than a change to the first.
 *
 * **It carries a cancel link of its own.** A guest whose tour was moved without
 * being asked is precisely the one who may want out, and the link in their
 * original confirmation names a departure that no longer exists. The caller
 * (`lib/booking-move.ts`) mints the token that goes in it and only writes the
 * new digest to the row once this message has actually left, so a booking never
 * loses its working link to a mail that failed to send.
 *
 * `replyTo` is the business inbox, as on every other guest mail: "that day does
 * not work for us" has to reach a person.
 */
export function guestMoveEmail(facts: BookingMoveFacts): EmailMessage {
  const c = bookingEmails.moved;
  // The details block, the labels and the party words are the confirmation's:
  // this mail is that mail with a new date on it, and a second vocabulary for
  // the same rows is how "Ponto de encontro" ends up worded two ways.
  const g = bookingEmails.guest;
  const l = facts.locale;

  const values: Record<string, string> = {
    name: facts.guestName,
    ref: facts.ref,
    experience: facts.experience,
    date: facts.date,
    previousDate: facts.previousDate,
    party: String(facts.partySize),
    total: facts.total,
    site: siteUrl(),
  };

  const subject = fillTemplate(t(c.subject, l), values);
  const greeting = fillTemplate(t(c.greeting, l), values);
  const lead = fillTemplate(t(c.lead, l), values);

  // Same sentence the confirmation appends when the tour owes an hour: the
  // guest is being sent to a departure whose time is still to follow, and this
  // mail is now the one they will read for it.
  const noteBody = facts.departureTimeFollows
    ? `${t(c.note.body, l)} ${t(g.departureTimeNote, l)}`
    : t(c.note.body, l);

  const rows: DetailRow[] = [
    { label: t(g.labels.reference, l), value: facts.ref, mono: true },
    { label: t(g.labels.experience, l), value: facts.experience },
    // The old departure first, so the new one below it is read as the answer to
    // it rather than as one more line of an unfamiliar list.
    {
      label: t(c.labels.previous, l),
      value: `${facts.previousDate} · ${facts.previousDeparture}`,
    },
    { label: t(g.labels.date, l), value: facts.date, emphasis: true },
    ...logisticsRows(facts, l),
    { label: t(g.labels.total, l), value: facts.total },
  ];

  const text = textLines([
    greeting,
    "",
    lead,
    "",
    ...rows.map((row) => `${row.label}: ${row.value}`),
    pinLine(facts, l),
    "",
    `${t(c.note.title, l)}: ${noteBody}`,
    "",
    `${diogo.name} ${diogo.phoneDisplay}`,
    `${rita.name} ${rita.phoneDisplay}`,
    "",
    facts.cancelUrl ? fillTemplate(t(g.cancelLink.textLine, l), { url: facts.cancelUrl }) : null,
    facts.cancelUrl ? "" : null,
    t(c.signoff, l),
    siteUrl(),
  ]);

  const html = emailDocument({
    lang: l,
    title: subject,
    preheader: fillTemplate(t(c.preheader, l), values),
    // The banner says it moved, in the banner's own words: a guest who reads
    // the first inch of this mail and stops must not come away believing the
    // original date still stands.
    banner: { text: t(c.banner, l) },
    content: [
      emailHeading(greeting),
      emailParagraph(lead, { spaceBelow: 24 }),
      emailEyebrow(t(c.detailsHeading, l)),
      emailDetails(rows),
      emailSpacer(24),
      emailNote({ title: t(c.note.title, l), body: noteBody }),
      emailSpacer(16),
      emailContacts(
        [diogo, rita].map((contact) => ({
          name: contact.name,
          display: contact.phoneDisplay,
          href: `tel:${contact.phone}`,
        })),
      ),
      ...(facts.cancelUrl
        ? [
            emailSpacer(24),
            emailDivider(),
            emailSpacer(20),
            emailParagraph(t(g.cancelLink.note, l), { muted: true, spaceBelow: 16 }),
            emailButton({ label: t(g.cancelLink.label, l), href: facts.cancelUrl }),
          ]
        : []),
      emailSpacer(24),
      emailDivider(),
      emailSpacer(20),
      emailParagraph(t(c.signoff, l), { muted: true, spaceBelow: 0 }),
    ].join(""),
    footer: [escapeHtml(t(taglines, l)), footerWithSiteLink(t(c.footerNote, l))],
  });

  return {
    to: [facts.guestEmail],
    subject,
    text,
    html,
    replyTo: site.email,
  };
}

/** Which morning a reminder is sent on, relative to the tour. */
export type ReminderWhen = "tomorrow" | "today";

/**
 * Everything the day-before reminder needs — the confirmation's facts minus
 * the money and the cancel link, which this mail never carries (see
 * `bookingEmails.reminder`), plus which morning it is.
 */
export type ReminderEmailFacts = Pick<
  BookingEmailFacts,
  | "ref"
  | "guestName"
  | "guestEmail"
  | "locale"
  | "date"
  | "experience"
  | "departure"
  | "departureTimeFollows"
  | "meetingPoint"
  | "addOns"
  | "partyLabel"
> & { when: ReminderWhen };

/**
 * The §2.6 reminder, in the language the guest booked in.
 *
 * **The meeting point is the point.** The client's own line ends on it, so it
 * sits right under the departure, linked to the pin in the HTML and printed as
 * a bare URL in the text part, where a client makes it tappable.
 *
 * `replyTo` is the business inbox, as on every guest mail: "we are running
 * late" has to reach a person.
 */
export function guestReminderEmail(facts: ReminderEmailFacts): EmailMessage {
  const c = bookingEmails.reminder;
  const w = c[facts.when];
  // The labels are the confirmation's — one word for "Ponto de encontro".
  const g = bookingEmails.guest;
  const l = facts.locale;

  const values: Record<string, string> = {
    name: facts.guestName,
    ref: facts.ref,
    experience: facts.experience,
    date: facts.date,
    site: siteUrl(),
    diogoPhone: diogo.phoneDisplay,
    ritaPhone: rita.phoneDisplay,
  };

  const subject = fillTemplate(t(w.subject, l), values);
  const greeting = fillTemplate(t(c.greeting, l), values);
  const departureTime = facts.departureTimeFollows
    ? fillTemplate(t(c.departureTime.body, l), values)
    : null;

  const rows: DetailRow[] = [
    { label: t(g.labels.reference, l), value: facts.ref, mono: true },
    { label: t(g.labels.experience, l), value: facts.experience },
    { label: t(g.labels.date, l), value: facts.date },
    ...logisticsRows(facts, l),
  ];

  const text = textLines([
    greeting,
    "",
    t(w.lead, l),
    "",
    ...rows.map((row) => `${row.label}: ${row.value}`),
    pinLine(facts, l),
    "",
    departureTime ? `${t(c.departureTime.title, l)}: ${departureTime}` : null,
    departureTime ? "" : null,
    t(c.changeNote, l),
    `${diogo.name} ${diogo.phoneDisplay}`,
    `${rita.name} ${rita.phoneDisplay}`,
    "",
    t(w.signoff, l),
    siteUrl(),
  ]);

  const html = emailDocument({
    lang: l,
    title: subject,
    preheader: fillTemplate(t(c.preheader, l), values),
    banner: { text: t(w.banner, l) },
    content: [
      emailHeading(greeting),
      emailParagraph(t(w.lead, l), { spaceBelow: 24 }),
      emailEyebrow(t(c.detailsHeading, l)),
      emailDetails(rows),
      ...(departureTime
        ? [emailSpacer(24), emailNote({ title: t(c.departureTime.title, l), body: departureTime })]
        : []),
      emailSpacer(24),
      emailParagraph(t(c.changeNote, l), { spaceBelow: 12 }),
      emailContacts(
        [diogo, rita].map((contact) => ({
          name: contact.name,
          display: contact.phoneDisplay,
          href: `tel:${contact.phone}`,
        })),
      ),
      emailSpacer(24),
      emailDivider(),
      emailSpacer(20),
      emailParagraph(t(w.signoff, l), { muted: true, spaceBelow: 0 }),
    ].join(""),
    footer: [escapeHtml(t(taglines, l)), footerWithSiteLink(t(c.footerNote, l))],
  });

  return {
    to: [facts.guestEmail],
    subject,
    text,
    html,
    replyTo: site.email,
  };
}

/**
 * Everything the post-tour thank-you needs. Deliberately little: the tour's
 * name for the preheader, who to write to, and the two opt-out addresses —
 * the confirm page for the footer link and the one-click endpoint for the
 * `List-Unsubscribe` header, both absolute and both carrying the address's
 * opt-out token (`lib/email-opt-out-token.ts`).
 */
export type ThankYouEmailFacts = {
  guestName: string;
  guestEmail: string;
  locale: Locale;
  /** "Rural Saloia" — the tour's name in the guest's language. */
  experience: string;
  /** `https://…/pt/reserva/deixar-de-receber/<token>` */
  optOutUrl: string;
  /** `https://…/api/email/opt-out/<token>` — the RFC 8058 one-click target. */
  oneClickUrl: string;
};

/**
 * The §2.6 thank-you, in the language the guest booked in.
 *
 * **The review link is the point**, so it is the one button in the mail and a
 * bare URL on its own line in the text part. It comes from `site.reviews`,
 * never from here.
 *
 * **It carries its own way out.** This is the one guest mail that is not about
 * a booking (soft opt-in, docs/decisions.md § Decisions): the footer's opt-out line links the confirm
 * page, and the `List-Unsubscribe` / `List-Unsubscribe-Post` headers let a mail
 * client offer its own one-click unsubscribe (RFC 8058) against the endpoint.
 */
export function guestThankYouEmail(facts: ThankYouEmailFacts): EmailMessage {
  const c = bookingEmails.thankYou;
  const l = facts.locale;
  const name = facts.guestName.trim();

  const values: Record<string, string> = {
    name,
    experience: facts.experience,
    url: facts.optOutUrl,
    site: siteUrl(),
  };

  const subject = name ? fillTemplate(t(c.subject, l), values) : t(c.subjectNoName, l);
  const greeting = name ? fillTemplate(t(c.greeting, l), values) : t(c.greetingNoName, l);
  const reviewUrl = site.reviews.google;
  const close = t(c.close, l);

  const text = textLines([
    greeting,
    "",
    t(c.lead, l),
    "",
    t(c.reviewAsk, l),
    reviewUrl,
    "",
    fillTemplate(close, { instagram: `${c.instagramHandle} (${site.social.instagram})` }),
    "",
    t(c.signoff, l),
    siteUrl(),
    "",
    fillTemplate(t(c.optOut.textLine, l), values),
  ]);

  const html = emailDocument({
    lang: l,
    title: subject,
    preheader: fillTemplate(t(c.preheader, l), values),
    banner: { text: t(c.banner, l) },
    content: [
      emailHeading(greeting),
      emailParagraph(t(c.lead, l), { spaceBelow: 20 }),
      emailParagraph(t(c.reviewAsk, l), { spaceBelow: 20 }),
      emailButton({ label: t(c.reviewButton, l), href: reviewUrl }),
      emailSpacer(28),
      emailParagraphWithLink(close.replace("{instagram}", "{link}"), {
        label: c.instagramHandle,
        href: site.social.instagram,
      }),
      emailSpacer(8),
      emailDivider(),
      emailSpacer(20),
      emailParagraph(t(c.signoff, l), { muted: true, spaceBelow: 0 }),
    ].join(""),
    footer: [
      escapeHtml(t(taglines, l)),
      footerWithSiteLink(t(c.footerNote, l)),
      t(c.optOut.line, l)
        .split("{link}")
        .map(escapeHtml)
        .join(
          `<a href="${escapeHtml(facts.optOutUrl)}" style="color:${emailPalette.textMuted};text-decoration:underline;">${escapeHtml(t(c.optOut.linkLabel, l))}</a>`,
        ),
    ],
  });

  return {
    to: [facts.guestEmail],
    subject,
    text,
    html,
    replyTo: site.email,
    headers: {
      "List-Unsubscribe": `<${facts.oneClickUrl}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    },
  };
}

/** Everything the cancellation notice needs, already formatted for reading. */
export type BookingCancellationFacts = {
  ref: string;
  guestName: string;
  guestEmail: string;
  /** The language the guest booked in — the language this goes out in. */
  locale: Locale;
  /** "Saturday, 15 August 2026" — already in the guest's language. */
  date: string;
  experience: string;
  /** "2 adultos · 1 criança (4–12)" — already in the guest's language. */
  partyLabel: string;
  /** "€340" — what they had paid, before any of it went back. */
  total: string;
  /** "€340" — what went back, or `null` when nothing did. */
  refund: string | null;
  /** True when the refund is smaller than {@link total}. */
  partialRefund: boolean;
};

/**
 * The guest's cancellation notice, in the language they booked in.
 *
 * One message for both paths that end a booking — the team cancelling from the
 * Sales board, and the guest's own cancel link — because what it has to say is
 * the same either way: the tour is off, and here is what
 * happened to the money. The two differ in who pressed the button, which is a
 * fact for the audit log, not for this email.
 *
 * `replyTo` is the business inbox, as on the confirmation: a cancelled tour is
 * the moment somebody is most likely to write back, and it must reach a person.
 */
export function guestCancellationEmail(facts: BookingCancellationFacts): EmailMessage {
  const c = bookingEmails.cancellation;
  const l = facts.locale;

  const values: Record<string, string> = {
    name: facts.guestName,
    ref: facts.ref,
    experience: facts.experience,
    date: facts.date,
    total: facts.total,
    refund: facts.refund ?? "",
    site: siteUrl(),
  };

  const subject = fillTemplate(t(c.subject, l), values);
  const greeting = fillTemplate(t(c.greeting, l), values);

  // The money, as one block: what went back and when to expect it, or a plain
  // statement that nothing did. Never both, and never neither.
  const moneyNote = facts.refund
    ? {
        title: t(c.refundLine.title, l),
        body: [
          fillTemplate(t(c.refundLine.body, l), values),
          facts.partialRefund ? fillTemplate(t(c.partialNote, l), values) : null,
        ]
          .filter((line) => line !== null)
          .join(" "),
      }
    : { title: t(c.noRefundLine.title, l), body: t(c.noRefundLine.body, l) };

  const rows: DetailRow[] = [
    { label: t(bookingEmails.guest.labels.reference, l), value: facts.ref, mono: true },
    { label: t(bookingEmails.guest.labels.experience, l), value: facts.experience },
    { label: t(bookingEmails.guest.labels.date, l), value: facts.date },
    { label: t(bookingEmails.guest.labels.party, l), value: facts.partyLabel },
    { label: t(c.labels.paid, l), value: facts.total },
    ...(facts.refund
      ? [{ label: t(c.labels.refund, l), value: facts.refund, emphasis: true }]
      : []),
  ];

  const text = textLines([
    greeting,
    "",
    fillTemplate(t(c.lead, l), values),
    "",
    ...rows.map((row) => `${row.label}: ${row.value}`),
    "",
    `${moneyNote.title}: ${moneyNote.body}`,
    "",
    t(c.changeNote, l),
    `${diogo.name} ${diogo.phoneDisplay}`,
    `${rita.name} ${rita.phoneDisplay}`,
    "",
    t(c.signoff, l),
    siteUrl(),
  ]);

  const html = emailDocument({
    lang: l,
    title: subject,
    preheader: fillTemplate(t(c.preheader, l), values),
    // The muted strip, not the green one: this is not a confirmation, and a
    // cancellation wearing the confirmation's banner is a guest who reads the
    // first inch of the mail and believes the opposite of what it says.
    banner: { text: t(c.banner, l), background: emailPalette.textMuted },
    content: [
      emailHeading(greeting),
      emailParagraph(fillTemplate(t(c.lead, l), values), { spaceBelow: 24 }),
      emailEyebrow(t(c.detailsHeading, l)),
      emailDetails(rows),
      emailSpacer(24),
      emailNote(moneyNote),
      emailSpacer(16),
      emailParagraph(t(c.changeNote, l), { spaceBelow: 12 }),
      emailContacts(
        [diogo, rita].map((contact) => ({
          name: contact.name,
          display: contact.phoneDisplay,
          href: `tel:${contact.phone}`,
        })),
      ),
      emailSpacer(24),
      emailDivider(),
      emailSpacer(20),
      emailParagraph(t(c.signoff, l), { muted: true, spaceBelow: 0 }),
    ].join(""),
    footer: [escapeHtml(t(taglines, l)), footerWithSiteLink(t(c.footerNote, l))],
  });

  return {
    to: [facts.guestEmail],
    subject,
    text,
    html,
    replyTo: site.email,
  };
}

/**
 * The team's copy. Portuguese, and carrying the contact details the guest's
 * copy does not need — this is the message that turns into a phone call.
 */
export function teamNotificationEmail(
  facts: BookingEmailFacts,
  recipients: string[],
): EmailMessage {
  const c = bookingEmails.team;

  const values: Record<string, string> = {
    ref: facts.ref,
    date: facts.date,
    experience: facts.experience,
    party: String(facts.partySize),
    total: facts.total,
    name: facts.guestName,
    adminUrl: facts.adminUrl,
  };

  const subject = fillTemplate(c.subject, values);
  const phone = facts.guestPhone ?? "—";

  const bookingRows: DetailRow[] = [
    { label: c.labels.reference, value: facts.ref, mono: true },
    { label: c.labels.date, value: facts.date },
    { label: c.labels.departure, value: facts.departure },
    { label: c.labels.experience, value: facts.experience },
    ...(facts.addOns.length > 0
      ? [{ label: c.labels.addOns, value: facts.addOns.join(", ") }]
      : []),
    { label: c.labels.party, value: facts.partyLabel },
    { label: c.labels.total, value: facts.total, emphasis: true },
  ];

  // Tappable: on the phone this notification is read on, the next action is
  // either dialling the guest or writing to them.
  const guestRows: DetailRow[] = [
    { label: c.guestLabels.name, value: facts.guestName },
    {
      label: c.guestLabels.email,
      value: facts.guestEmail,
      href: `mailto:${facts.guestEmail}`,
    },
    {
      label: c.guestLabels.phone,
      value: phone,
      ...(facts.guestPhone ? { href: `tel:${facts.guestPhone}` } : {}),
    },
    { label: c.guestLabels.locale, value: facts.locale.toUpperCase() },
  ];

  const text = textLines([
    c.heading,
    "",
    ...bookingRows.map((row) => `${row.label}: ${row.value}`),
    facts.departureTimeFollows
      ? `\n${c.departureTimeNote.title}: ${c.departureTimeNote.body}`
      : null,
    "",
    c.guestHeading,
    ...guestRows.map((row) => `${row.label}: ${row.value}`),
    "",
    fillTemplate(c.ctaLine, values),
  ]);

  const html = emailDocument({
    lang: "pt",
    title: subject,
    preheader: fillTemplate(c.preheader, values),
    banner: { text: c.banner, background: emailPalette.primaryDark },
    content: [
      emailHeading(facts.guestName),
      emailParagraph(c.heading, { muted: true, spaceBelow: 24 }),
      emailEyebrow(c.detailsHeading),
      emailDetails(bookingRows),
      emailSpacer(24),
      // Only when the tour owes one: the guest has been promised an hour in
      // writing, and this notification is where that job is picked up.
      ...(facts.departureTimeFollows
        ? [emailNote(c.departureTimeNote), emailSpacer(24)]
        : []),
      emailDivider(),
      emailSpacer(24),
      emailEyebrow(c.guestHeading),
      // Without the name: it is the heading of this email. The text part keeps
      // it, because there it has no heading to be.
      emailDetails(guestRows.slice(1)),
      emailSpacer(28),
      emailButton({ label: c.cta, href: facts.adminUrl }),
    ].join(""),
    footer: [escapeHtml(c.footerNote)],
  });

  return {
    to: recipients,
    subject,
    text,
    html,
    // So hitting reply on the notification writes to the guest. This is the
    // single most common thing either of them will want to do with it.
    replyTo: facts.guestEmail,
  };
}

/** Everything the team's cancellation notice needs, already formatted. */
export type TeamCancellationFacts = {
  ref: string;
  guestName: string;
  guestEmail: string;
  guestPhone: string | null;
  /** The language the guest booked in — reported here, not obeyed. */
  locale: Locale;
  /** "Saturday, 15 August 2026" — in the guest's language, as they saw it. */
  date: string;
  experience: string;
  departure: string;
  partyLabel: string;
  /** "€340" — what they had paid. */
  total: string;
  /** "€340" — what went back, or `null` when Stripe refused. */
  refund: string | null;
  /** True when the booking is cancelled and the money is still outstanding. */
  refundFailed: boolean;
  /** "15/08/2026, 23:04" — when the guest pressed the button, Lisbon time. */
  cancelledAt: string;
  /** Deep link to the lead on the Sales board. */
  adminUrl: string;
};

/**
 * The team's copy when a guest cancels themselves. Portuguese.
 *
 * The guest's own notice is `guestCancellationEmail` and goes out from
 * `lib/booking-refund.ts`, which is shared with the Sales board; this one has
 * no counterpart there on purpose. From the board the team *are* the ones who
 * pressed the button, and a notification would be the site telling them what
 * they had just done. The link is the only path that ends a booking with nobody
 * at the business awake, so it is the only path that owes them a message.
 *
 * `replyTo` is the guest, as on the new-booking notification: the likely next
 * action is writing to them, and a cancellation is when the team most wants to
 * ask whether another day would work.
 */
export function teamCancellationEmail(
  facts: TeamCancellationFacts,
  recipients: string[],
): EmailMessage {
  const c = bookingEmails.teamCancellation;

  const values: Record<string, string> = {
    ref: facts.ref,
    date: facts.date,
    experience: facts.experience,
    name: facts.guestName,
    total: facts.total,
    // The preheader states the money either way — "reembolso —" in an inbox
    // preview is what makes somebody open this one first.
    refund: facts.refund ?? "—",
    adminUrl: facts.adminUrl,
  };

  const subject = fillTemplate(c.subject, values);

  const bookingRows: DetailRow[] = [
    { label: bookingEmails.team.labels.reference, value: facts.ref, mono: true },
    { label: bookingEmails.team.labels.date, value: facts.date },
    { label: bookingEmails.team.labels.departure, value: facts.departure },
    { label: bookingEmails.team.labels.experience, value: facts.experience },
    { label: bookingEmails.team.labels.party, value: facts.partyLabel },
    { label: bookingEmails.team.labels.total, value: facts.total },
    { label: c.labels.refund, value: facts.refund ?? "—", emphasis: true },
    { label: c.labels.cancelledAt, value: facts.cancelledAt },
  ];

  const guestRows: DetailRow[] = [
    { label: bookingEmails.team.guestLabels.name, value: facts.guestName },
    {
      label: bookingEmails.team.guestLabels.email,
      value: facts.guestEmail,
      href: `mailto:${facts.guestEmail}`,
    },
    {
      label: bookingEmails.team.guestLabels.phone,
      value: facts.guestPhone ?? "—",
      ...(facts.guestPhone ? { href: `tel:${facts.guestPhone}` } : {}),
    },
    { label: bookingEmails.team.guestLabels.locale, value: facts.locale.toUpperCase() },
  ];

  const text = textLines([
    c.heading,
    "",
    ...bookingRows.map((row) => `${row.label}: ${row.value}`),
    facts.refundFailed ? `\n${c.refundFailed.title}: ${c.refundFailed.body}` : null,
    "",
    bookingEmails.team.guestHeading,
    ...guestRows.map((row) => `${row.label}: ${row.value}`),
    "",
    fillTemplate(c.ctaLine, values),
  ]);

  const html = emailDocument({
    lang: "pt",
    title: subject,
    preheader: fillTemplate(c.preheader, values),
    // Muted, like the guest's cancellation notice and for the same reason: this
    // is not a sale, and it must not read like one at a glance.
    banner: { text: c.banner, background: emailPalette.textMuted },
    content: [
      emailHeading(facts.guestName),
      emailParagraph(c.heading, { muted: true, spaceBelow: 24 }),
      emailEyebrow(c.detailsHeading),
      emailDetails(bookingRows),
      emailSpacer(24),
      // Only when there is a job outstanding. Everything else here is a record;
      // this is the one line that is a task.
      ...(facts.refundFailed ? [emailNote(c.refundFailed), emailSpacer(24)] : []),
      emailDivider(),
      emailSpacer(24),
      emailEyebrow(bookingEmails.team.guestHeading),
      // Without the name: it is the heading of this email.
      emailDetails(guestRows.slice(1)),
      emailSpacer(28),
      emailButton({ label: c.cta, href: facts.adminUrl }),
    ].join(""),
    footer: [escapeHtml(c.footerNote)],
  });

  return {
    to: recipients,
    subject,
    text,
    html,
    replyTo: facts.guestEmail,
  };
}

/** Everything the enquiry ack email needs, already formatted for reading. */
export type EnquiryEmailFacts = {
  /**
   * Which of the three doors it came through. `tour` is the `/reservar` form
   * and is answered with a date; `wedding` and `event` are the quote forms and
   * are answered with a price, which is the only thing these mails say
   * differently.
   */
  kind: EnquiryKind;
  guestName: string;
  guestEmail: string;
  guestPhone: string | null;
  locale: Locale;
  partySize: number | null;
  preferredDate: string | null;
  experience: string | null;
  /** Wedding and event enquiries only — null on a tour. */
  venue?: string | null;
  /** A {@link SERVICE_HOURS} key, resolved to a sentence here. Events only. */
  serviceHours?: string | null;
  /** `HH:MM`, when the ceremony starts. Weddings only. */
  ceremonyTime?: string | null;
  /** A `classicCars` id, resolved to the car's name here. */
  preferredCar?: string | null;
  adminUrl: string;
};

/** The car they asked for, by the name it answers to. */
function carLabel(id: string | null | undefined): string | null {
  if (!id) return null;
  const car = classicCars.find((entry) => entry.id === id);
  return car ? `${car.name} — ${car.model}` : id;
}

/**
 * The guest's acknowledgement, in the language they enquired in.
 *
 * Sent immediately on enquiry submission — no booking exists yet, so this is
 * a warm "we got it" rather than a details block. The meeting point and hour
 * are not known; the team fills those in when they reply.
 *
 * `replyTo` is the business inbox: the most likely next action from the guest
 * is a reply with more details or a question.
 */
export function guestEnquiryAckEmail(facts: EnquiryEmailFacts): EmailMessage {
  const c = bookingEmails.enquiryAck;
  const l = facts.locale;

  /*
   * A wedding or an event rewrites the four lines that make a promise, and
   * nothing else: same greeting, same two phone numbers, same sign-off. The
   * promise is the difference — "the team will be in touch to arrange the
   * details" is true of a tour and wrong of a wedding, which is answered with
   * a quote worked out by hand.
   */
  const voice = facts.kind === "tour" ? c : { ...c, ...c.quote };

  const values: Record<string, string> = {
    name: facts.guestName,
    site: siteUrl(),
  };

  const subject = fillTemplate(t(voice.subject, l), values);
  const greeting = fillTemplate(t(c.greeting, l), values);

  const text = textLines([
    greeting,
    "",
    t(voice.lead, l),
    "",
    `${diogo.name} ${diogo.phoneDisplay}`,
    `${rita.name} ${rita.phoneDisplay}`,
    "",
    t(c.signoff, l),
    siteUrl(),
  ]);

  const html = emailDocument({
    lang: l,
    title: subject,
    preheader: fillTemplate(t(voice.preheader, l), values),
    banner: { text: t(voice.banner, l) },
    content: [
      emailHeading(greeting),
      emailParagraph(t(voice.lead, l), { spaceBelow: 24 }),
      emailNote({
        title: t(c.note.title, l),
        body: t(c.note.body, l),
      }),
      emailSpacer(16),
      emailContacts(
        [diogo, rita].map((contact) => ({
          name: contact.name,
          display: contact.phoneDisplay,
          href: `tel:${contact.phone}`,
        })),
      ),
      emailSpacer(24),
      emailDivider(),
      emailSpacer(20),
      emailParagraph(t(c.signoff, l), { muted: true, spaceBelow: 0 }),
    ].join(""),
    footer: [escapeHtml(t(taglines, l)), footerWithSiteLink(t(c.footerNote, l))],
  });

  return {
    to: [facts.guestEmail],
    subject,
    text,
    html,
    replyTo: site.email,
  };
}

/**
 * The team's copy when a new enquiry arrives. Portuguese.
 *
 * Simpler than the booking notification: no reference, no payment, no
 * departure time. The team's next action is reading the message and replying.
 *
 * `replyTo` is the guest — same convention as the booking notification:
 * hitting reply writes to the person who filled the form.
 */
export function teamEnquiryEmail(
  facts: EnquiryEmailFacts,
  recipients: string[],
): EmailMessage {
  const c = bookingEmails.teamEnquiry;
  const isQuote = facts.kind !== "tour";

  // The date in words, in Portuguese like the rest of this mail. The stored
  // value of a quote form is a date key (`2027-06-12`), which nobody reads at
  // a glance (JAM-320). Free text from the tour form passes as it is.
  const date = facts.preferredDate ? formatDay(facts.preferredDate, "pt") : "—";

  const values: Record<string, string> = {
    name: facts.guestName,
    date,
    experience: facts.experience || "—",
    venue: facts.venue || "—",
    party: facts.partySize ? String(facts.partySize) : "—",
    adminUrl: facts.adminUrl,
  };

  const subject = fillTemplate(
    facts.kind === "tour" ? c.subject : c.quote.subject[facts.kind],
    values,
  );
  const phone = facts.guestPhone ?? "—";

  /*
   * What the team reads first. A quote enquiry drops the `Experiência` row —
   * it names none, by definition — for the three facts the price is worked out
   * from: where it is, when (a wedding) or how long for (an event), and which
   * car. The `Pessoas` row shows only when there is a head count: the wedding
   * form does not ask one.
   */
  const whenRow: DetailRow =
    facts.kind === "wedding"
      ? {
          label: c.quote.labels.ceremonyTime,
          value: facts.ceremonyTime ? ceremonyTimeLabel(facts.ceremonyTime) : "—",
        }
      : {
          label: c.quote.labels.hours,
          value: facts.serviceHours ? serviceHoursLabel(facts.serviceHours, "pt") : "—",
        };
  const partyRows: DetailRow[] = facts.partySize
    ? [{ label: c.labels.party, value: values.party }]
    : [];
  const enquiryRows: DetailRow[] = isQuote
    ? [
        { label: c.labels.date, value: date },
        { label: c.quote.labels.venue, value: facts.venue || "—" },
        whenRow,
        { label: c.quote.labels.car, value: carLabel(facts.preferredCar) ?? "—" },
        ...partyRows,
      ]
    : [
        { label: c.labels.date, value: date },
        { label: c.labels.experience, value: facts.experience || "—" },
        ...partyRows,
      ];

  const guestRows: DetailRow[] = [
    { label: c.guestLabels.name, value: facts.guestName },
    {
      label: c.guestLabels.email,
      value: facts.guestEmail,
      href: `mailto:${facts.guestEmail}`,
    },
    {
      label: c.guestLabels.phone,
      value: phone,
      ...(facts.guestPhone ? { href: `tel:${facts.guestPhone}` } : {}),
    },
    { label: c.guestLabels.locale, value: facts.locale.toUpperCase() },
  ];

  const text = textLines([
    isQuote ? c.quote.heading : c.heading,
    "",
    ...enquiryRows.map((row) => `${row.label}: ${row.value}`),
    "",
    c.guestHeading,
    ...guestRows.map((row) => `${row.label}: ${row.value}`),
    "",
    fillTemplate(c.ctaLine, values),
  ]);

  const html = emailDocument({
    lang: "pt",
    title: subject,
    preheader: fillTemplate(isQuote ? c.quote.preheader : c.preheader, values),
    banner: {
      text: isQuote ? c.quote.banner : c.banner,
      background: emailPalette.primaryDark,
    },
    content: [
      emailHeading(facts.guestName),
      emailParagraph(isQuote ? c.quote.heading : c.heading, {
        muted: true,
        spaceBelow: 24,
      }),
      emailEyebrow(isQuote ? c.quote.detailsHeading : c.detailsHeading),
      emailDetails(enquiryRows),
      emailSpacer(24),
      emailDivider(),
      emailSpacer(24),
      emailEyebrow(c.guestHeading),
      emailDetails(guestRows.slice(1)),
      emailSpacer(28),
      emailButton({ label: c.cta, href: facts.adminUrl }),
    ].join(""),
    footer: [escapeHtml(c.footerNote)],
  });

  return {
    to: recipients,
    subject,
    text,
    html,
    replyTo: facts.guestEmail,
  };
}

/**
 * Everything the quote-sent email needs, already formatted in the couple's
 * language by the caller (`lib/quote-send.ts`) — this builder stays pure.
 */
export type QuoteSentEmailFacts = {
  /** `QT-1A2B3C` — what the couple quote on the phone. */
  ref: string;
  guestName: string;
  guestEmail: string;
  /** The quote's own language, which is the enquiry's. */
  locale: Locale;
  /** "sábado, 15 de agosto de 2026" — the event day. */
  date: string;
  /** Their venue, as typed on the quote. Omitted when there is none. */
  venue: string | null;
  /** The priced lines, amounts already formatted. */
  lines: { label: string; quantity: number; amount: string }[];
  total: string;
  deposit: string;
  depositPercent: number;
  /** What is left after the deposit and when it falls due, or `null` at a 100% deposit. */
  balance: { amount: string; dueDate: string } | null;
  /** How many days before the event the balance request is sent. */
  balanceRequestDaysBefore: number;
  /** The non-refundable window the quote was written under (docs/decisions.md § Decisions). */
  termsWindowDays: number;
  /**
   * The quote page, absolute, carrying the plaintext token this mail is the
   * only place that will ever hold (`lib/quote-token.ts`).
   */
  quoteUrl: string;
  /**
   * A tour quote's departure in words ("Manhã (10:00)"), or `null` for a
   * wedding or event. A tour quote is one payment and the tour's terms
   * (`lib/tour-quote.ts`), and the mail says so in place of the deposit.
   */
  tourDeparture?: string | null;
};

/**
 * The quote, sent to the couple in the language they enquired in.
 *
 * Shaped like the booking confirmation — a greeting, the facts table, what
 * happens next, the phone numbers — because it is read the same way: on a
 * phone, forwarded, and kept. The link to the quote page is the one action,
 * below the money rather than above it; nobody should be asked to pay before
 * they have read what for.
 *
 * `replyTo` is the business inbox: the next thing a couple does with a quote is
 * ask about it.
 */
export function guestQuoteSentEmail(facts: QuoteSentEmailFacts): EmailMessage {
  const c = bookingEmails.quoteSent;
  const l = facts.locale;
  const tour = facts.tourDeparture ? { departure: facts.tourDeparture } : null;

  const values: Record<string, string> = {
    name: facts.guestName,
    date: facts.date,
    total: facts.total,
    deposit: facts.deposit,
    site: siteUrl(),
  };

  const subject = fillTemplate(t(c.subject, l), values);
  const greeting = fillTemplate(t(c.greeting, l), values);
  const nextTitle = tour ? t(c.tour.next.title, l) : t(c.next.title, l);
  const nextBody = tour
    ? t(c.tour.next.body, l)
    : facts.balance
      ? fillTemplate(t(c.next.body, l), { days: String(facts.balanceRequestDaysBefore) })
      : t(c.next.bodyFull, l);
  const termsNote = tour
    ? t(c.tour.termsNote, l)
    : fillTemplate(t(c.termsNote, l), { days: String(facts.termsWindowDays) });
  const lead = tour ? t(c.tour.lead, l) : t(c.lead, l);

  // A tour quote is one payment: the payment row, and no balance row.
  const moneyRows: DetailRow[] = tour
    ? [{ label: t(c.tour.payment, l), value: facts.deposit }]
    : [
        {
          label: fillTemplate(t(c.labels.deposit, l), { percent: String(facts.depositPercent) }),
          value: facts.deposit,
        },
        {
          label: t(c.labels.balance, l),
          value: facts.balance
            ? fillTemplate(t(c.balanceDue, l), {
                amount: facts.balance.amount,
                date: facts.balance.dueDate,
              })
            : t(c.noBalance, l),
        },
      ];

  const rows: DetailRow[] = [
    { label: t(c.labels.reference, l), value: facts.ref, mono: true },
    { label: tour ? t(c.tour.date, l) : t(c.labels.date, l), value: facts.date },
    ...(tour ? [{ label: t(c.tour.departure, l), value: tour.departure }] : []),
    ...(facts.venue
      ? [{ label: t(tour ? c.tour.venue : c.labels.venue, l), value: facts.venue }]
      : []),
    ...facts.lines.map((line) => ({
      label:
        line.quantity > 1
          ? fillTemplate(c.lineQuantity, { quantity: String(line.quantity), label: line.label })
          : line.label,
      value: line.amount,
    })),
    { label: t(c.labels.total, l), value: facts.total, emphasis: true },
    ...moneyRows,
  ];

  const text = textLines([
    greeting,
    "",
    lead,
    "",
    ...rows.map((row) => `${row.label}: ${row.value}`),
    "",
    nextBody,
    "",
    // The URL on its own line, as the cancel link is — a text client makes a
    // bare line tappable and breaks one wrapped in a sentence.
    fillTemplate(t(c.ctaTextLine, l), { url: facts.quoteUrl }),
    "",
    termsNote,
    "",
    t(c.questions, l),
    `${diogo.name} ${diogo.phoneDisplay}`,
    `${rita.name} ${rita.phoneDisplay}`,
    "",
    t(c.signoff, l),
    siteUrl(),
  ]);

  const html = emailDocument({
    lang: l,
    title: subject,
    preheader: fillTemplate(t(tour ? c.tour.preheader : c.preheader, l), values),
    banner: { text: t(c.banner, l) },
    content: [
      emailHeading(greeting),
      emailParagraph(lead, { spaceBelow: 24 }),
      emailEyebrow(t(c.detailsHeading, l)),
      emailDetails(rows),
      emailSpacer(24),
      emailNote({ title: nextTitle, body: nextBody }),
      emailSpacer(20),
      emailButton({ label: t(c.cta, l), href: facts.quoteUrl }),
      emailSpacer(20),
      emailParagraph(termsNote, { muted: true, spaceBelow: 16 }),
      emailParagraph(t(c.questions, l), { spaceBelow: 12 }),
      emailContacts(
        [diogo, rita].map((contact) => ({
          name: contact.name,
          display: contact.phoneDisplay,
          href: `tel:${contact.phone}`,
        })),
      ),
      emailSpacer(24),
      emailDivider(),
      emailSpacer(20),
      emailParagraph(t(c.signoff, l), { muted: true, spaceBelow: 0 }),
    ].join(""),
    footer: [escapeHtml(t(taglines, l)), footerWithSiteLink(t(c.footerNote, l))],
  });

  return {
    to: [facts.guestEmail],
    subject,
    text,
    html,
    replyTo: site.email,
  };
}

export type PaymentLinkEmailFacts = BookingLogisticsFacts & {
  /** `AG-1A2B3C` — the booking's reference. */
  ref: string;
  guestName: string;
  guestEmail: string;
  /** The booking's language, which is the enquiry's. */
  locale: Locale;
  /** "sábado, 15 de agosto de 2026" — the departure day. */
  date: string;
  total: string;
  /**
   * The payment page, absolute, carrying the plaintext token this mail is the
   * only place that will ever hold (`lib/payment-link.ts`).
   */
  payUrl: string;
};

/**
 * The payment link, sent to the customer in the language they enquired in.
 *
 * Shaped like the quote email — a greeting, the facts table, what happens
 * next, the one button, the phone numbers — because it is read the same way.
 * It says plainly that nothing is held until the payment lands: a customer who
 * waits a week and finds the departure gone must not be surprised by it.
 */
export function guestPaymentLinkEmail(facts: PaymentLinkEmailFacts): EmailMessage {
  return paymentLinkMessage(facts, bookingEmails.paymentLink);
}

/**
 * The reminder of an unpaid checkout ("Lembrar", JAM-292): the payment link's
 * mail with its own subject, banner, first paragraph and footer. The guest
 * started this booking on the site, so it does not thank them for a contact
 * they never made.
 */
export function guestPaymentReminderEmail(facts: PaymentLinkEmailFacts): EmailMessage {
  return paymentLinkMessage(facts, {
    ...bookingEmails.paymentLink,
    ...bookingEmails.paymentReminder,
  });
}

/** The one body of both mails that carry a payment link. */
function paymentLinkMessage(
  facts: PaymentLinkEmailFacts,
  c: typeof bookingEmails.paymentLink,
): EmailMessage {
  const g = bookingEmails.guest;
  const l = facts.locale;

  const values: Record<string, string> = {
    name: facts.guestName,
    experience: facts.experience,
    date: facts.date,
    total: facts.total,
    site: siteUrl(),
  };

  const subject = fillTemplate(t(c.subject, l), values);
  const greeting = fillTemplate(t(c.greeting, l), values);

  const rows: DetailRow[] = [
    { label: t(g.labels.reference, l), value: facts.ref, mono: true },
    { label: t(g.labels.experience, l), value: facts.experience },
    { label: t(g.labels.date, l), value: facts.date },
    ...logisticsRows(facts, l),
    { label: t(c.totalLabel, l), value: facts.total, emphasis: true },
  ];

  const text = textLines([
    greeting,
    "",
    t(c.lead, l),
    "",
    ...rows.map((row) => `${row.label}: ${row.value}`),
    pinLine(facts, l),
    "",
    t(c.next.body, l),
    "",
    // The URL on its own line, as the quote link is — a text client makes a
    // bare line tappable and breaks one wrapped in a sentence.
    fillTemplate(t(c.ctaTextLine, l), { url: facts.payUrl }),
    t(c.replacesNote, l),
    "",
    t(c.questions, l),
    `${diogo.name} ${diogo.phoneDisplay}`,
    `${rita.name} ${rita.phoneDisplay}`,
    "",
    t(c.signoff, l),
    siteUrl(),
  ]);

  const html = emailDocument({
    lang: l,
    title: subject,
    preheader: fillTemplate(t(c.preheader, l), values),
    banner: { text: t(c.banner, l) },
    content: [
      emailHeading(greeting),
      emailParagraph(t(c.lead, l), { spaceBelow: 24 }),
      emailEyebrow(t(c.detailsHeading, l)),
      emailDetails(rows),
      emailSpacer(24),
      emailNote({ title: t(c.next.title, l), body: t(c.next.body, l) }),
      emailSpacer(20),
      emailButton({ label: t(c.cta, l), href: facts.payUrl }),
      emailSpacer(20),
      emailParagraph(t(c.replacesNote, l), { muted: true, spaceBelow: 16 }),
      emailParagraph(t(c.questions, l), { spaceBelow: 12 }),
      emailContacts(
        [diogo, rita].map((contact) => ({
          name: contact.name,
          display: contact.phoneDisplay,
          href: `tel:${contact.phone}`,
        })),
      ),
      emailSpacer(24),
      emailDivider(),
      emailSpacer(20),
      emailParagraph(t(c.signoff, l), { muted: true, spaceBelow: 0 }),
    ].join(""),
    footer: [escapeHtml(t(taglines, l)), footerWithSiteLink(t(c.footerNote, l))],
  });

  return {
    to: [facts.guestEmail],
    subject,
    text,
    html,
    replyTo: site.email,
  };
}

/** Which of the two balance emails — the request (T−15 or sent by hand) or the T−7 reminder. */
export type BalanceEmailStage = "request" | "reminder";

/**
 * Everything a balance email needs, already formatted in the couple's language
 * by the caller (`lib/cron/balance-scheduler.ts`) — this builder stays pure.
 */
export type BalanceEmailFacts = {
  stage: BalanceEmailStage;
  /** `QT-1A2B3C`. */
  ref: string;
  guestName: string;
  guestEmail: string;
  /** The quote's own language. */
  locale: Locale;
  /** The event day, formatted. */
  date: string;
  venue: string | null;
  /** The balance, formatted. */
  amount: string;
  /**
   * The day it falls due, formatted — or `null` once that day is behind the
   * couple (the T−7 reminder, a request after a late deposit), when the row is
   * left out rather than printed as an overdue date.
   */
  dueDate: string | null;
  /**
   * The quote page, absolute, carrying the token the scheduler minted for this
   * very email — the only place that plaintext will ever be (`lib/quote-token.ts`).
   */
  quoteUrl: string;
};

/**
 * The balance, asked for: the request (T−15, or sent by hand), or the one T−7 reminder.
 *
 * Shaped like the quote email it follows — the facts table, one button, the
 * phone numbers — and short, because it is a request for money the couple
 * already agreed to, not a new offer. The link is the one action, and the note
 * under it says this link replaces the earlier ones: each balance email mints
 * its own, which retires the rest.
 */
export function guestBalanceEmail(facts: BalanceEmailFacts): EmailMessage {
  const c = bookingEmails.balanceRequest;
  const l = facts.locale;
  const stage = facts.stage;

  const values: Record<string, string> = {
    name: facts.guestName,
    date: facts.date,
    amount: facts.amount,
    due: facts.dueDate ?? "",
  };

  const subject = fillTemplate(t(c.subject[stage], l), values);
  const greeting = fillTemplate(t(c.greeting, l), values);

  const rows: DetailRow[] = [
    { label: t(c.labels.reference, l), value: facts.ref, mono: true },
    { label: t(c.labels.date, l), value: facts.date },
    ...(facts.venue ? [{ label: t(c.labels.venue, l), value: facts.venue }] : []),
    { label: t(c.labels.balance, l), value: facts.amount, emphasis: true },
    ...(facts.dueDate ? [{ label: t(c.labels.due, l), value: facts.dueDate }] : []),
  ];

  const text = textLines([
    greeting,
    "",
    t(c.lead[stage], l),
    "",
    ...rows.map((row) => `${row.label}: ${row.value}`),
    "",
    // The URL on its own line, as the quote email's is.
    fillTemplate(t(c.ctaTextLine, l), { url: facts.quoteUrl }),
    t(c.linkNote, l),
    "",
    t(c.alreadyPaid, l),
    "",
    t(c.questions, l),
    `${diogo.name} ${diogo.phoneDisplay}`,
    `${rita.name} ${rita.phoneDisplay}`,
    "",
    t(c.signoff, l),
    siteUrl(),
  ]);

  const html = emailDocument({
    lang: l,
    title: subject,
    preheader: facts.dueDate ? fillTemplate(t(c.preheader, l), values) : facts.amount,
    banner: { text: t(c.banner[stage], l) },
    content: [
      emailHeading(greeting),
      emailParagraph(t(c.lead[stage], l), { spaceBelow: 24 }),
      emailEyebrow(t(c.detailsHeading, l)),
      emailDetails(rows),
      emailSpacer(24),
      emailButton({ label: t(c.cta, l), href: facts.quoteUrl }),
      emailSpacer(12),
      emailParagraph(t(c.linkNote, l), { muted: true, spaceBelow: 16 }),
      emailParagraph(t(c.alreadyPaid, l), { muted: true, spaceBelow: 16 }),
      emailParagraph(t(c.questions, l), { spaceBelow: 12 }),
      emailContacts(
        [diogo, rita].map((contact) => ({
          name: contact.name,
          display: contact.phoneDisplay,
          href: `tel:${contact.phone}`,
        })),
      ),
      emailSpacer(24),
      emailDivider(),
      emailSpacer(20),
      emailParagraph(t(c.signoff, l), { muted: true, spaceBelow: 0 }),
    ].join(""),
    footer: [escapeHtml(t(taglines, l)), footerWithSiteLink(t(c.footerNote, l))],
  });

  return {
    to: [facts.guestEmail],
    subject,
    text,
    html,
    replyTo: site.email,
  };
}

/** Which instalment a quote receipt is for — the two kinds the log keys apart. */
export type QuoteReceiptInstalment = "deposit" | "balance";

/**
 * Everything the two quote receipts need, already formatted in the couple's
 * language by the caller (`lib/quote-checkout.ts`) — this builder stays pure.
 */
export type QuoteReceiptEmailFacts = {
  instalment: QuoteReceiptInstalment;
  /** `QT-1A2B3C`. */
  ref: string;
  guestName: string;
  guestEmail: string;
  guestPhone: string | null;
  /** The quote's own language, which is the enquiry's. */
  locale: Locale;
  /** The event day, formatted. */
  date: string;
  venue: string | null;
  /** What this payment was, formatted. */
  amount: string;
  /** The day it landed, formatted. */
  paidOn: string;
  total: string;
  /** What is still owed and by when, or `null` when nothing is. */
  remaining: { amount: string; dueDate: string } | null;
  /** How many days before the event the balance request is sent. */
  balanceRequestDaysBefore: number;
  /** The fee Stripe routed, formatted — `null` on a platform-only charge. Team copy only. */
  fee: string | null;
  /** Deep link to the lead on the Sales board, for the team's copy. */
  adminUrl: string;
  /**
   * A tour quote's one payment (`lib/tour-quote.ts`): the tour's wording, the
   * tour's terms and the tour fee in place of the deposit's. Absent is a
   * wedding or event.
   */
  tour?: boolean;
  /** The rate the terms state: the enquiry's kind, or the quote's own when it has none. */
  depositPercent?: number;
};

/**
 * The couple's receipt for one paid instalment — and their durable copy of
 * the event terms.
 *
 * The events section of the terms of sale is reproduced here verbatim, under
 * the version it carries, because a page we control is not a durable medium
 * (DL 24/2014 art. 4(1)) and this email is. It is read from `terms.ts`, the
 * same object the quote page renders above the pay button, so the two cannot
 * disagree about what was agreed.
 *
 * No link to the quote page: the plaintext token lives only in the quote-sent
 * email, and the webhook that usually sends this never has it.
 */
export function guestQuoteReceiptEmail(facts: QuoteReceiptEmailFacts): EmailMessage {
  const c = bookingEmails.quoteReceipt;
  const l = facts.locale;
  const which = facts.instalment;

  const values: Record<string, string> = {
    name: facts.guestName,
    date: facts.date,
    amount: facts.amount,
    due: facts.remaining?.dueDate ?? "",
    site: siteUrl(),
  };

  const tour = facts.tour === true;
  const subject = fillTemplate(t(tour ? c.tour.subject : c.subject[which], l), values);
  const greeting = fillTemplate(t(c.greeting, l), values);
  const lead = t(tour ? c.tour.lead : c.lead[which], l);
  // The terms the customer paid under: the events section for a wedding or
  // event, the tour's cancellation and weather sections for a tour.
  const sections = tour
    ? [termsSection("cancellation", l), termsSection("weather", l)]
    : [termsSection("events", l, facts.depositPercent)];
  const termsHeading = fillTemplate(t(tour ? c.tour.termsHeading : c.termsHeading, l), {
    version: t(termsContent.lastUpdated, l),
  });
  const nextBody = fillTemplate(t(c.next.body, l), {
    days: String(facts.balanceRequestDaysBefore),
    due: facts.remaining?.dueDate ?? "",
  });
  const fullTermsUrl = termsUrl(l);

  const rows: DetailRow[] = [
    { label: t(c.labels.reference, l), value: facts.ref, mono: true },
    { label: t(tour ? c.tour.date : c.labels.date, l), value: facts.date },
    ...(facts.venue
      ? [{ label: t(tour ? c.tour.venue : c.labels.venue, l), value: facts.venue }]
      : []),
    { label: t(c.labels.paidOn, l), value: facts.paidOn },
    { label: t(c.labels.total, l), value: facts.total },
    {
      label: t(c.labels.remaining, l),
      value: facts.remaining
        ? fillTemplate(t(c.remainingDue, l), {
            amount: facts.remaining.amount,
            date: facts.remaining.dueDate,
          })
        : t(c.fullyPaid, l),
    },
    {
      label: t(tour ? c.tour.paid : c.labels.paid[which], l),
      value: facts.amount,
      emphasis: true,
    },
  ];

  const text = textLines([
    greeting,
    "",
    lead,
    "",
    ...rows.map((row) => `${row.label}: ${row.value}`),
    "",
    facts.remaining ? nextBody : null,
    facts.remaining ? "" : null,
    termsHeading,
    ...sections.flatMap((section) => [section.heading, ...section.body]),
    "",
    fillTemplate(t(c.fullTerms, l), { url: fullTermsUrl }),
    "",
    t(c.questions, l),
    `${diogo.name} ${diogo.phoneDisplay}`,
    `${rita.name} ${rita.phoneDisplay}`,
    "",
    t(c.signoff, l),
    siteUrl(),
  ]);

  const html = emailDocument({
    lang: l,
    title: subject,
    preheader: fillTemplate(t(tour ? c.tour.preheader : c.preheader[which], l), values),
    banner: { text: t(tour ? c.tour.banner : c.banner[which], l) },
    content: [
      emailHeading(greeting),
      emailParagraph(lead, { spaceBelow: 24 }),
      emailEyebrow(t(c.detailsHeading, l)),
      emailDetails(rows),
      emailSpacer(24),
      ...(facts.remaining
        ? [emailNote({ title: t(c.next.title, l), body: nextBody }), emailSpacer(24)]
        : []),
      emailDivider(),
      emailSpacer(20),
      emailEyebrow(termsHeading),
      ...sections.flatMap((section) => [
        emailParagraph(section.heading, { spaceBelow: 8 }),
        ...section.body.map((paragraph) =>
          emailParagraph(paragraph, { muted: true, spaceBelow: 12 }),
        ),
      ]),
      // The link as markup, the words around it inert — as in the withdrawal line.
      `<p style="margin:4px 0 20px;"><a href="${escapeHtml(fullTermsUrl)}" style="color:${emailPalette.textMuted};text-decoration:underline;">${escapeHtml(t(c.fullTermsLink, l))}</a></p>`,
      emailParagraph(t(c.questions, l), { spaceBelow: 12 }),
      emailContacts(
        [diogo, rita].map((contact) => ({
          name: contact.name,
          display: contact.phoneDisplay,
          href: `tel:${contact.phone}`,
        })),
      ),
      emailSpacer(24),
      emailDivider(),
      emailSpacer(20),
      emailParagraph(t(c.signoff, l), { muted: true, spaceBelow: 0 }),
    ].join(""),
    footer: [escapeHtml(t(taglines, l)), footerWithSiteLink(t(c.footerNote, l))],
  });

  return {
    to: [facts.guestEmail],
    subject,
    text,
    html,
    replyTo: site.email,
  };
}

/**
 * The team's notice of the same payment. Portuguese, with the fee Stripe took
 * and the couple's contact details — the mail Rita reads on her phone.
 */
export function teamQuoteReceiptEmail(
  facts: QuoteReceiptEmailFacts,
  recipients: string[],
): EmailMessage {
  const c = bookingEmails.teamQuoteReceipt;
  const which = facts.instalment;

  const values: Record<string, string> = {
    ref: facts.ref,
    name: facts.guestName,
    date: facts.date,
    amount: facts.amount,
    adminUrl: facts.adminUrl,
  };

  const tour = facts.tour === true;
  const subject = fillTemplate(tour ? c.tour.subject : c.subject[which], values);
  const heading = fillTemplate(tour ? c.tour.heading : c.heading[which], values);

  const rows: DetailRow[] = [
    { label: c.labels.reference, value: facts.ref, mono: true },
    { label: tour ? c.tour.date : c.labels.date, value: facts.date },
    ...(facts.venue
      ? [{ label: tour ? c.tour.venue : c.labels.venue, value: facts.venue }]
      : []),
    { label: c.labels.total, value: facts.total },
    {
      label: c.labels.remaining,
      value: facts.remaining
        ? fillTemplate(c.remainingDue, { amount: facts.remaining.amount, date: facts.remaining.dueDate })
        : c.fullyPaid,
    },
    { label: tour ? c.tour.fee : c.labels.fee, value: facts.fee ?? c.noFee },
    { label: c.labels.amount, value: facts.amount, emphasis: true },
  ];

  const phone = facts.guestPhone ?? "—";
  const guestRows: DetailRow[] = [
    { label: c.guestLabels.name, value: facts.guestName },
    { label: c.guestLabels.email, value: facts.guestEmail, href: `mailto:${facts.guestEmail}` },
    {
      label: c.guestLabels.phone,
      value: phone,
      ...(facts.guestPhone ? { href: `tel:${facts.guestPhone}` } : {}),
    },
  ];

  const text = textLines([
    heading,
    "",
    ...rows.map((row) => `${row.label}: ${row.value}`),
    "",
    c.guestHeading,
    ...guestRows.map((row) => `${row.label}: ${row.value}`),
    "",
    fillTemplate(c.ctaLine, values),
  ]);

  const html = emailDocument({
    lang: "pt",
    title: subject,
    preheader: fillTemplate(c.preheader, values),
    banner: { text: tour ? c.tour.banner : c.banner[which], background: emailPalette.primaryDark },
    content: [
      emailHeading(facts.guestName),
      emailParagraph(heading, { muted: true, spaceBelow: 24 }),
      emailEyebrow(c.detailsHeading),
      emailDetails(rows),
      emailSpacer(24),
      emailDivider(),
      emailSpacer(24),
      emailEyebrow(c.guestHeading),
      emailDetails(guestRows.slice(1)),
      emailSpacer(28),
      emailButton({ label: c.cta, href: facts.adminUrl }),
    ].join(""),
    footer: [escapeHtml(c.footerNote)],
  });

  return {
    to: recipients,
    subject,
    text,
    html,
    // Reply writes to the couple, as on every team notification.
    replyTo: facts.guestEmail,
  };
}

/**
 * The text and HTML frame the couple's quote notices share — greeting, lead,
 * details, an optional note, then the contacts and sign-off, which are the
 * refund notice's wording whichever notice it frames. The muted banner strip
 * is the refund notice's: this is news about money or an event that is off,
 * not a confirmation, and must not wear the confirmation's green.
 */
function quoteNoticeFrame(parts: {
  locale: Locale;
  subject: string;
  greeting: string;
  lead: string;
  preheader: string;
  banner: string;
  detailsHeading: string;
  rows: DetailRow[];
  note?: { title: string; body: string };
}): { text: string; html: string } {
  const r = bookingEmails.quoteRefund;
  const l = parts.locale;

  const text = textLines([
    parts.greeting,
    "",
    parts.lead,
    "",
    ...parts.rows.map((row) => `${row.label}: ${row.value}`),
    "",
    ...(parts.note ? [`${parts.note.title}: ${parts.note.body}`, ""] : []),
    t(r.questions, l),
    `${diogo.name} ${diogo.phoneDisplay}`,
    `${rita.name} ${rita.phoneDisplay}`,
    "",
    t(r.signoff, l),
    siteUrl(),
  ]);

  const html = emailDocument({
    lang: l,
    title: parts.subject,
    preheader: parts.preheader,
    banner: { text: parts.banner, background: emailPalette.textMuted },
    content: [
      emailHeading(parts.greeting),
      emailParagraph(parts.lead, { spaceBelow: 24 }),
      emailEyebrow(parts.detailsHeading),
      emailDetails(parts.rows),
      emailSpacer(24),
      ...(parts.note ? [emailNote(parts.note), emailSpacer(16)] : []),
      emailParagraph(t(r.questions, l), { spaceBelow: 12 }),
      emailContacts(
        [diogo, rita].map((contact) => ({
          name: contact.name,
          display: contact.phoneDisplay,
          href: `tel:${contact.phone}`,
        })),
      ),
      emailSpacer(24),
      emailDivider(),
      emailSpacer(20),
      emailParagraph(t(r.signoff, l), { muted: true, spaceBelow: 0 }),
    ].join(""),
    footer: [escapeHtml(t(taglines, l)), footerWithSiteLink(t(r.footerNote, l))],
  });

  return { text, html };
}

/** Which instalment a refund went back on — the three kinds a quote carries. */
export type QuoteRefundInstalment = "deposit" | "balance" | "other";

/**
 * Everything the couple's refund notice needs, already formatted in their
 * language by the caller (`lib/quote-refund.ts`) — this builder stays pure.
 */
export type QuoteRefundEmailFacts = {
  instalment: QuoteRefundInstalment;
  /** `QT-1A2B3C`. */
  ref: string;
  guestName: string;
  guestEmail: string;
  /** The quote's own language, which is the enquiry's. */
  locale: Locale;
  /** The event day, formatted. */
  date: string;
  venue: string | null;
  /** What the instalment was, formatted. */
  paid: string;
  /** What went back this time, formatted. */
  amount: string;
  /** What has gone back on the whole quote so far, formatted. */
  totalRefunded: string;
  /** Whether the event was called off with it. */
  eventCancelled: boolean;
  /**
   * A tour quote (`lib/tour-quote.ts`): the tour's wording, passeio and
   * pagamento, in place of the event's and the sinal's. Absent is a wedding
   * or event.
   */
  tour?: boolean;
};

/**
 * The couple's notice that money went back on their quote — one per refund,
 * whoever issued it and wherever.
 *
 * It leads with whether the event is still on, because that is the question a
 * refund raises and the one thing the amount alone cannot answer.
 */
export function guestQuoteRefundEmail(facts: QuoteRefundEmailFacts): EmailMessage {
  const c = bookingEmails.quoteRefund;
  const l = facts.locale;
  const state = facts.eventCancelled ? "cancelled" : "held";

  const values: Record<string, string> = {
    name: facts.guestName,
    ref: facts.ref,
    date: facts.date,
    amount: facts.amount,
    site: siteUrl(),
  };

  const tour = facts.tour === true;
  const subject = fillTemplate(t(tour ? c.tour.subject[state] : c.subject[state], l), values);
  const greeting = fillTemplate(t(c.greeting, l), values);
  const lead = fillTemplate(t(tour ? c.tour.lead[state] : c.lead[state], l), values);
  const moneyNote = { title: t(c.moneyNote.title, l), body: t(c.moneyNote.body, l) };
  // A tour quote's one payment is its deposit row: name it as the payment it is.
  const instalment =
    tour && facts.instalment === "deposit" ? c.tour.instalment : c.instalment[facts.instalment];
  const banner = tour && state === "cancelled" ? c.tour.banner.cancelled : c.banner[state];

  const rows: DetailRow[] = [
    { label: t(c.labels.reference, l), value: facts.ref, mono: true },
    { label: t(tour ? c.tour.date : c.labels.date, l), value: facts.date },
    ...(facts.venue
      ? [{ label: t(tour ? c.tour.venue : c.labels.venue, l), value: facts.venue }]
      : []),
    { label: t(tour ? c.tour.status : c.labels.status, l), value: t(c.status[state], l) },
    { label: t(c.labels.instalment, l), value: t(instalment, l) },
    { label: t(c.labels.paid, l), value: facts.paid },
    { label: t(c.labels.totalRefunded, l), value: facts.totalRefunded },
    { label: t(c.labels.refund, l), value: facts.amount, emphasis: true },
  ];

  const { text, html } = quoteNoticeFrame({
    locale: l,
    subject,
    greeting,
    lead,
    preheader: fillTemplate(t(c.preheader, l), values),
    banner: t(banner, l),
    detailsHeading: t(c.detailsHeading, l),
    rows,
    note: moneyNote,
  });

  return {
    to: [facts.guestEmail],
    subject,
    text,
    html,
    replyTo: site.email,
  };
}

/**
 * Everything the couple's cancellation notice needs, already formatted in
 * their language by the caller (`lib/quote-refund.ts`).
 */
export type QuoteEventCancelledEmailFacts = {
  /** `QT-1A2B3C`. */
  ref: string;
  guestName: string;
  guestEmail: string;
  /** The quote's own language, which is the enquiry's. */
  locale: Locale;
  /** The event day, formatted. */
  date: string;
  venue: string | null;
  /** What has gone back on the whole quote, formatted. */
  totalRefunded: string;
  /**
   * Whether a `quote-refunded` email actually went out. False swaps the lead
   * for one that does not refer to an earlier email.
   */
  refundNoticeSent: boolean;
  /** A tour quote (`lib/tour-quote.ts`): the tour's wording. Absent is a wedding or event. */
  tour?: boolean;
};

/**
 * The couple's notice that their event is off, when the last word they had
 * was that it was still booked. It carries no refund row: the money went back
 * earlier and was told in its own email — this one only corrects the state.
 */
export function guestQuoteEventCancelledEmail(facts: QuoteEventCancelledEmailFacts): EmailMessage {
  const c = bookingEmails.quoteEventCancelled;
  const r = bookingEmails.quoteRefund;
  const l = facts.locale;

  const values: Record<string, string> = {
    name: facts.guestName,
    ref: facts.ref,
    date: facts.date,
    totalRefunded: facts.totalRefunded,
    site: siteUrl(),
  };

  const tour = facts.tour === true;
  // The tour's wording where it has its own, the event's otherwise.
  const w = tour ? { ...c, ...c.tour } : c;
  const subject = fillTemplate(t(w.subject, l), values);
  const greeting = fillTemplate(t(c.greeting, l), values);
  const lead = fillTemplate(t(facts.refundNoticeSent ? w.lead : w.leadNoEarlierEmail, l), values);

  const rows: DetailRow[] = [
    { label: t(r.labels.reference, l), value: facts.ref, mono: true },
    { label: t(tour ? r.tour.date : r.labels.date, l), value: facts.date },
    ...(facts.venue
      ? [{ label: t(tour ? r.tour.venue : r.labels.venue, l), value: facts.venue }]
      : []),
    {
      label: t(tour ? r.tour.status : r.labels.status, l),
      value: t(r.status.cancelled, l),
      emphasis: true,
    },
    { label: t(r.labels.totalRefunded, l), value: facts.totalRefunded },
  ];

  const { text, html } = quoteNoticeFrame({
    locale: l,
    subject,
    greeting,
    lead,
    preheader: fillTemplate(t(w.preheader, l), values),
    banner: t(w.banner, l),
    detailsHeading: t(w.detailsHeading, l),
    rows,
  });

  return {
    to: [facts.guestEmail],
    subject,
    text,
    html,
    replyTo: site.email,
  };
}

/** Why money arrived with no seat behind it — see `bookingEmails.teamLatePayment`. */
export type LatePaymentReason = "seats-gone" | "expired" | "cancelled";

/** Everything the two late-payment mails need, already formatted. */
export type LatePaymentFacts = {
  ref: string;
  reason: LatePaymentReason;
  /** `null` when the booking has no lead row — the team's mail still goes. */
  guestName: string | null;
  guestEmail: string | null;
  guestPhone: string | null;
  locale: Locale;
  /** "Saturday, 14 November 2026" — in the guest's language. */
  date: string;
  experience: string;
  departure: string;
  partyLabel: string;
  /** "€190" — what Stripe took. */
  total: string;
  /** The payment in the Stripe dashboard, or `null` with no payment id. */
  stripeUrl: string | null;
  /** The lead on the Sales board, or the Sales board itself with no lead. */
  adminUrl: string;
};

/**
 * The team's alert when a payment lands on a booking that cannot take its
 * seats (JAM-697). Portuguese, like every team mail.
 *
 * The one mail the site sends that is nothing but a task: the money is in, the
 * booking is not, and only a person can choose between a refund and another
 * departure. So it leads with which of the two ways this happened, then the
 * money and the departure, then the Stripe link to act from.
 */
export function teamLatePaymentEmail(
  facts: LatePaymentFacts,
  recipients: string[],
): EmailMessage {
  const c = bookingEmails.teamLatePayment;
  const team = bookingEmails.team;
  const name = facts.guestName ?? "—";

  const values: Record<string, string> = {
    ref: facts.ref,
    date: facts.date,
    experience: facts.experience,
    name,
    total: facts.total,
    adminUrl: facts.adminUrl,
    stripeUrl: facts.stripeUrl ?? "",
  };

  const subject = fillTemplate(c.subject, values);
  const heading = c.reasons[facts.reason];
  const stripeValue = facts.stripeUrl ?? fillTemplate(c.noStripeLink, values);

  const bookingRows: DetailRow[] = [
    { label: team.labels.reference, value: facts.ref, mono: true },
    { label: team.labels.date, value: facts.date },
    { label: team.labels.departure, value: facts.departure },
    { label: team.labels.experience, value: facts.experience },
    { label: team.labels.party, value: facts.partyLabel },
    { label: c.labels.paid, value: facts.total, emphasis: true },
  ];

  const guestRows: DetailRow[] = [
    { label: team.guestLabels.name, value: name },
    {
      label: team.guestLabels.email,
      value: facts.guestEmail ?? "—",
      ...(facts.guestEmail ? { href: `mailto:${facts.guestEmail}` } : {}),
    },
    {
      label: team.guestLabels.phone,
      value: facts.guestPhone ?? "—",
      ...(facts.guestPhone ? { href: `tel:${facts.guestPhone}` } : {}),
    },
    { label: team.guestLabels.locale, value: facts.locale.toUpperCase() },
  ];

  const text = textLines([
    heading,
    "",
    ...bookingRows.map((row) => `${row.label}: ${row.value}`),
    facts.stripeUrl ? fillTemplate(c.stripeLine, values) : `${c.labels.stripe}: ${stripeValue}`,
    "",
    `${c.todo.title}: ${c.todo.body}`,
    "",
    team.guestHeading,
    ...guestRows.map((row) => `${row.label}: ${row.value}`),
    "",
    fillTemplate(c.ctaLine, values),
  ]);

  const html = emailDocument({
    lang: "pt",
    title: subject,
    preheader: fillTemplate(c.preheader, values),
    // The dark strip of a team mail, not the muted one: this is not a record of
    // something finished, it is a job.
    banner: { text: c.banner, background: emailPalette.primaryDark },
    content: [
      emailHeading(name),
      emailParagraph(heading, { muted: true, spaceBelow: 24 }),
      emailEyebrow(c.detailsHeading),
      emailDetails(bookingRows),
      emailSpacer(24),
      emailNote(c.todo),
      emailSpacer(24),
      ...(facts.stripeUrl
        ? [emailButton({ label: c.stripeCta, href: facts.stripeUrl }), emailSpacer(24)]
        : [emailParagraph(`${c.labels.stripe}: ${stripeValue}`, { muted: true, spaceBelow: 24 })]),
      emailDivider(),
      emailSpacer(24),
      emailEyebrow(team.guestHeading),
      emailDetails(guestRows.slice(1)),
      emailSpacer(28),
      emailButton({ label: c.cta, href: facts.adminUrl }),
    ].join(""),
    footer: [escapeHtml(c.footerNote)],
  });

  return {
    to: recipients,
    subject,
    text,
    html,
    // As on every team mail: the next thing either of them does is write to
    // the guest.
    ...(facts.guestEmail ? { replyTo: facts.guestEmail } : {}),
  };
}

/**
 * The guest's notice that their payment arrived but their tour is not
 * confirmed yet (JAM-697), in the language they booked in. Promises a call,
 * not an outcome: the team chooses between another date and a refund.
 */
export function guestLatePaymentEmail(
  facts: LatePaymentFacts & { guestName: string; guestEmail: string },
): EmailMessage {
  const c = bookingEmails.latePayment;
  const l = facts.locale;

  const values: Record<string, string> = {
    name: facts.guestName,
    ref: facts.ref,
    experience: facts.experience,
    date: facts.date,
    total: facts.total,
    site: siteUrl(),
  };

  const subject = fillTemplate(t(c.subject, l), values);
  const greeting = fillTemplate(t(c.greeting, l), values);
  const lead = fillTemplate(t(c.lead, l), values);
  const next = { title: t(c.next.title, l), body: t(c.next.body, l) };

  const rows: DetailRow[] = [
    { label: t(bookingEmails.guest.labels.reference, l), value: facts.ref, mono: true },
    { label: t(bookingEmails.guest.labels.experience, l), value: facts.experience },
    { label: t(bookingEmails.guest.labels.date, l), value: facts.date },
    { label: t(bookingEmails.guest.labels.party, l), value: facts.partyLabel },
    { label: t(c.labels.paid, l), value: facts.total, emphasis: true },
  ];

  const text = textLines([
    greeting,
    "",
    lead,
    "",
    ...rows.map((row) => `${row.label}: ${row.value}`),
    "",
    `${next.title}: ${next.body}`,
    "",
    t(c.changeNote, l),
    `${diogo.name} ${diogo.phoneDisplay}`,
    `${rita.name} ${rita.phoneDisplay}`,
    "",
    t(c.signoff, l),
    siteUrl(),
  ]);

  const html = emailDocument({
    lang: l,
    title: subject,
    preheader: fillTemplate(t(c.preheader, l), values),
    // Muted, never the confirmation's green: a guest who reads only the banner
    // must not believe their tour is booked.
    banner: { text: t(c.banner, l), background: emailPalette.textMuted },
    content: [
      emailHeading(greeting),
      emailParagraph(lead, { spaceBelow: 24 }),
      emailEyebrow(t(c.detailsHeading, l)),
      emailDetails(rows),
      emailSpacer(24),
      emailNote(next),
      emailSpacer(16),
      emailParagraph(t(c.changeNote, l), { spaceBelow: 12 }),
      emailContacts(
        [diogo, rita].map((contact) => ({
          name: contact.name,
          display: contact.phoneDisplay,
          href: `tel:${contact.phone}`,
        })),
      ),
      emailSpacer(24),
      emailDivider(),
      emailSpacer(20),
      emailParagraph(t(c.signoff, l), { muted: true, spaceBelow: 0 }),
    ].join(""),
    footer: [escapeHtml(t(taglines, l)), footerWithSiteLink(t(c.footerNote, l))],
  });

  return {
    to: [facts.guestEmail],
    subject,
    text,
    html,
    replyTo: site.email,
  };
}
