import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { getExperience } from "@/content/experiences";
import { departureClockTimes } from "@/content/logistics";
import { faqJsonLd } from "@/lib/jsonld";
import { FLEET, MAX_PARTY_ONLINE } from "@/lib/fleet";

/**
 * "Quantas pessoas podem participar?" states each car's seats (feedback round
 * 1, Diogo, 2026-10-12). The figures are the booking engine's, so a car that
 * changes in `FLEET` and not here fails this file rather than the guest.
 *
 * The live row is written by `drizzle/0048_modern_van.sql` (after 0037), and
 * the fallback below is what renders when the table cannot be read. Both carry
 * one answer, so the migration is read here too.
 *
 * JAM-692: the answer also gives the modern van's 6 seats and the 14 guests
 * two drivers carry.
 */

// The fleet ids as the answer names them. "VW T3" in the admin legend is the
// Volkswagen T3 to a guest. The touring vehicle is Óbidos's and is out of it.
const NAMED = {
  "citroen-2cv": "Citroën 2CV",
  "renault-4l": "Renault 4L",
  "fiat-600": "Fiat 600",
  "vw-t3": "Volkswagen T3",
} as const;

const answer = getExperience("rural-saloia")?.faqs.find(
  (faq) => faq.question.pt === "Quantas pessoas podem participar?",
)?.answer;

describe("the seats FAQ", () => {
  it("exists on Rural Saloia, the tour the home page shows", () => {
    expect(answer).toBeDefined();
  });

  it("names every classic car with the seats FLEET gives it, in both languages", () => {
    const classics = FLEET.filter((car) => car.class.startsWith("classic-"));
    expect(classics.map((car) => car.id).sort()).toEqual(Object.keys(NAMED).sort());
    for (const car of classics) {
      const name = NAMED[car.id as keyof typeof NAMED];
      // The name, then the first number after it, is that car's seat count.
      expect(answer?.pt).toMatch(new RegExp(`${name}\\D*${car.seats}\\b`));
      expect(answer?.en).toMatch(new RegExp(`${name}\\D*${car.seats}\\b`));
    }
  });

  it("gives the modern van's seats and the 14 two drivers carry (JAM-692)", () => {
    const van = FLEET.find((car) => car.class === "modern-van")!;
    expect(answer?.pt).toMatch(new RegExp(`${van.seats}\\D*carrinha moderna`));
    expect(answer?.en).toMatch(new RegExp(`${van.seats}\\D*modern van`));
    expect(answer?.pt).toContain(`até ${MAX_PARTY_ONLINE} pessoas por partida`);
    expect(answer?.en).toContain(`up to ${MAX_PARTY_ONLINE} guests per departure`);
  });

  it("sends groups above the online maximum to the team", () => {
    expect(answer?.pt).toContain(`mais de ${MAX_PARTY_ONLINE} pessoas, fale connosco`);
    expect(answer?.en).toContain(`more than ${MAX_PARTY_ONLINE}, contact us`);
  });

  it("is the answer the FAQPage JSON-LD publishes", () => {
    const faqs = getExperience("rural-saloia")!.faqs;
    expect(JSON.stringify(faqJsonLd(faqs, "pt"))).toContain(answer!.pt);
    expect(JSON.stringify(faqJsonLd(faqs, "en"))).toContain(answer!.en);
  });

  it("is the answer the migration writes into the live row", () => {
    const sql = readFileSync(
      fileURLToPath(new URL("../../drizzle/0048_modern_van.sql", import.meta.url)),
      "utf8",
    );
    expect(sql).toContain(JSON.stringify({ pt: answer!.pt, en: answer!.en }));
  });
});

/**
 * "A que horas parte a experiência Óbidos e Aldeias Medievais?" gives the
 * hour Diogo named on 27/11 (JAM-694): 11:00 for the morning. The live row is
 * written by `drizzle/0049_obidos_faq_departure_time.sql`; the fallback is
 * what renders when the table cannot be read. Both carry one answer, and it
 * names the hour `content/logistics.ts` gives the departure.
 */
describe("the Óbidos departure-time FAQ", () => {
  const obidos = getExperience("obidos-medieval-villages")?.faqs.find(
    (faq) => faq.question.pt === "A que horas parte a experiência Óbidos e Aldeias Medievais?",
  )?.answer;

  it("names the morning's hour, in both languages", () => {
    const hour = departureClockTimes["obidos-medieval-villages"]?.morning;
    expect(hour).toBeDefined();
    expect(obidos?.pt).toContain(hour!.pt);
    expect(obidos?.en).toContain(hour!.en);
  });

  it("is the answer the migration writes into the live row", () => {
    const sql = readFileSync(
      fileURLToPath(new URL("../../drizzle/0049_obidos_faq_departure_time.sql", import.meta.url)),
      "utf8",
    );
    expect(sql).toContain(JSON.stringify({ pt: obidos!.pt, en: obidos!.en }));
  });
});
