import type { Localized } from "@/i18n/config";

/**
 * Where each tour meets and when it leaves — Diogo & Rita's own answers
 * (agorasim-info PDF, Aug 2026, §2.6).
 *
 * Kept as content rather than catalogue columns on purpose: the meeting point
 * appears in FAQs, on the booking page and in the confirmation email, and it
 * is a fact about the *route*, which is not something the catalogue editor
 * needs to be able to change from a phone. A tour this map does not name gets
 * no meeting-point line anywhere — never a wrong one.
 */
export type MeetingPoint = {
  /** Street address as the team gives it out. */
  address: string;
  /** The pin they send guests — a maps.app.goo.gl link. */
  mapsUrl: string;
};

export const meetingPoints: Record<string, MeetingPoint> = {
  "rural-saloia": {
    address: "Av. Mário Firmino Miguel, Sintra (Portela de Sintra)",
    mapsUrl: "https://maps.app.goo.gl/zufzHo8QpmspvzqC9",
  },
  "obidos-medieval-villages": {
    address: "Alameda Cardeal Cerejeira, Lisboa",
    mapsUrl: "https://maps.app.goo.gl/ucMojM5V7eGhcvn4A",
  },
};

/**
 * What each departure is called for a given tour.
 *
 * Diogo gave the hours on 27/11: the countryside tour leaves at 10:00 or
 * 14:00, and Óbidos at 11:00. He named one hour for Óbidos, so only its
 * morning departure carries a clock time; its afternoon invents none and says
 * instead where the real one comes from (see
 * {@link departureTimeFollowsByEmail}). The label is the string every surface
 * renders a departure through: the booking chips, the guest's confirmation and
 * the team's notification. Saying it here says it everywhere, and nobody can
 * pay for a departure whose time was never stated.
 */
export const departureLabels: Record<
  string,
  Record<"morning" | "afternoon", Localized>
> = {
  "rural-saloia": {
    morning: { pt: "Manhã · 10h00", en: "Morning · 10:00" },
    afternoon: { pt: "Tarde · 14h00", en: "Afternoon · 14:00" },
  },
  "obidos-medieval-villages": {
    morning: { pt: "Manhã · 11h00", en: "Morning · 11:00" },
    afternoon: {
      pt: "Partida da tarde — hora exata confirmada por email",
      en: "Afternoon departure — exact time confirmed by email",
    },
  },
};

/**
 * The clock time of each departure that has one — the short form the
 * /reservar picker puts in its summary line ("Quarta, 14 de outubro · 10h00").
 * The same hours as `departureLabels`, written the way each language writes a
 * time. A departure missing here gets the part of the day instead
 * ({@link departureShortTime}), because a summary must never state an hour the
 * business has not given.
 */
export const departureClockTimes: Record<
  string,
  Partial<Record<"morning" | "afternoon", Localized>>
> = {
  "rural-saloia": {
    morning: { pt: "10h00", en: "10:00" },
    afternoon: { pt: "14h00", en: "14:00" },
  },
  "obidos-medieval-villages": {
    morning: { pt: "11h00", en: "11:00" },
  },
};

/**
 * Does this departure still owe the guest a clock time after they have paid?
 *
 * The one thing a guest cannot be sent away from a paid checkout without is
 * when to turn up. Where `departureClockTimes` names an hour, the confirmation
 * says it and is done; where it does not, the confirmation email promises the
 * time in writing instead of referring to one it never states.
 *
 * Only tours this file knows are asked: a tour with no entry at all gets the
 * generic "Manhã" / "Tarde" label and no promise, as before. Today that leaves
 * the Óbidos afternoon, for which Diogo has given no hour. The day he does,
 * add it to `departureLabels` and `departureClockTimes`; nothing else moves.
 */
export function departureTimeFollowsByEmail(experienceSlug: string, slot: string): boolean {
  const forTour = departureClockTimes[experienceSlug];
  if (!forTour) return false;
  const key: "morning" | "afternoon" = slot === "afternoon" ? "afternoon" : "morning";
  return forTour[key] === undefined;
}

/** The label for one departure, with a safe generic fallback per slot. */
export function departureLabel(experienceSlug: string, slot: string): Localized {
  const key: "morning" | "afternoon" | null =
    slot === "morning" ? "morning" : slot === "afternoon" ? "afternoon" : null;
  const forTour = departureLabels[experienceSlug];
  if (forTour && key) return forTour[key];
  return key === "afternoon"
    ? { pt: "Tarde", en: "Afternoon" }
    : { pt: "Manhã", en: "Morning" };
}

/**
 * One departure in a word or two, for the picker's summary line: the clock
 * time where the departure has one, otherwise the part of the day ("tarde",
 * "afternoon") — the Óbidos afternoon, whose time is confirmed by email.
 */
export function departureShortTime(experienceSlug: string, slot: string): Localized {
  const key: "morning" | "afternoon" = slot === "afternoon" ? "afternoon" : "morning";
  const clock = departureClockTimes[experienceSlug]?.[key];
  if (clock) return clock;
  return key === "afternoon"
    ? { pt: "tarde", en: "afternoon" }
    : { pt: "manhã", en: "morning" };
}
