import { describe, expect, it } from "vitest";

import { experiences } from "@/content/experiences";
import {
  departureClockTimes,
  departureLabel,
  departureShortTime,
  departureTimeFollowsByEmail,
  departureLabels,
  meetingPoints,
} from "@/content/logistics";
import { locales } from "@/i18n/config";

/**
 * Departures are the one fact a guest cannot be sold without.
 *
 * A slot label is read on the booking chips, in the confirmation email and in
 * the team's notification, so a wrong one is wrong in three places at once —
 * and the failure that matters is not a typo but an invented hour. Diogo gave
 * the hours on 27/11: 10:00 and 14:00 for the countryside, 11:00 for Óbidos.
 * He named no Óbidos afternoon hour, so that label still has to say where the
 * real one comes from rather than borrow another departure's.
 */
describe("departure labels", () => {
  it("names the countryside tour's confirmed hours", () => {
    expect(departureLabel("rural-saloia", "morning").pt).toContain("10h00");
    expect(departureLabel("rural-saloia", "afternoon").en).toContain("14:00");
    expect(departureTimeFollowsByEmail("rural-saloia", "morning")).toBe(false);
    expect(departureTimeFollowsByEmail("rural-saloia", "afternoon")).toBe(false);
  });

  it("gives the Óbidos morning its 11:00, with no promise of a time to come", () => {
    const label = departureLabel("obidos-medieval-villages", "morning");
    expect(label).toEqual({ pt: "Manhã · 11h00", en: "Morning · 11:00" });
    for (const locale of locales) {
      expect(label[locale]).not.toMatch(/email/i);
    }
    expect(departureTimeFollowsByEmail("obidos-medieval-villages", "morning")).toBe(false);
  });

  it("invents no hour for the Óbidos afternoon, and says where the real one comes from", () => {
    const label = departureLabel("obidos-medieval-villages", "afternoon");
    expect(label.pt).toContain("hora exata confirmada por email");
    expect(label.en).toContain("exact time confirmed by email");
    for (const locale of locales) {
      expect(label[locale]).not.toMatch(/\d{1,2}[h:]\d{2}/);
    }
    expect(departureTimeFollowsByEmail("obidos-medieval-villages", "afternoon")).toBe(true);
  });

  it("falls back to a generic label rather than another tour's time", () => {
    const label = departureLabel("a-tour-nobody-has-mapped", "morning");
    expect(label).toEqual({ pt: "Manhã", en: "Morning" });
    expect(departureTimeFollowsByEmail("a-tour-nobody-has-mapped", "morning")).toBe(false);
  });

  it("only describes tours that exist", () => {
    const slugs = experiences.map((entry) => entry.slug);
    for (const slug of [
      ...Object.keys(departureLabels),
      ...Object.keys(departureClockTimes),
      ...Object.keys(meetingPoints),
    ]) {
      expect(slugs).toContain(slug);
    }
  });
});

/**
 * The short form the /reservar picker's summary line ends with. Same rule as
 * the labels: an hour only where the business has given one.
 */
describe("departure short times", () => {
  it("gives the countryside tour's hours, written per language", () => {
    expect(departureShortTime("rural-saloia", "morning")).toEqual({ pt: "10h00", en: "10:00" });
    expect(departureShortTime("rural-saloia", "afternoon")).toEqual({ pt: "14h00", en: "14:00" });
  });

  it("gives the Óbidos morning's 11:00, and only the part of the day for its afternoon", () => {
    expect(departureShortTime("obidos-medieval-villages", "morning")).toEqual({
      pt: "11h00",
      en: "11:00",
    });
    expect(departureShortTime("obidos-medieval-villages", "afternoon")).toEqual({
      pt: "tarde",
      en: "afternoon",
    });
  });

  it("agrees with the full label wherever a clock time is given", () => {
    for (const [slug, times] of Object.entries(departureClockTimes)) {
      for (const slot of ["morning", "afternoon"] as const) {
        const time = times[slot];
        expect(departureTimeFollowsByEmail(slug, slot)).toBe(time === undefined);
        if (!time) continue;
        for (const locale of locales) {
          expect(departureLabel(slug, slot)[locale]).toContain(time[locale]);
        }
      }
    }
  });
});
