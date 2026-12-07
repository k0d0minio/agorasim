import { describe, expect, it } from "vitest";

import { experiences, type Experience } from "@/content/experiences";
import { leadFor } from "./experience-pricing";

const ruralSaloia = experiences.find((e) => e.slug === "rural-saloia") as Experience;

describe("leadFor", () => {
  it("quotes the open-group children's price when the private one differs", () => {
    const pricing = ruralSaloia.pricing;
    expect(pricing?.type === "tour" && pricing.public?.childCents).toBe(3500);
    expect(pricing?.type === "tour" && pricing.private?.childCents).toBe(3000);
    expect(leadFor(ruralSaloia, "pt")).toMatch(/Crianças dos 4 aos 12 anos desde 35\s€/);
    expect(leadFor(ruralSaloia, "en")).toMatch(/Children aged 4–12 from €35;/);
  });

  it("quotes the private children's price when there is no open group", () => {
    const pricing = ruralSaloia.pricing;
    if (pricing?.type !== "tour") throw new Error("Rural Saloia is a tour");
    const privateOnly: Experience = {
      ...ruralSaloia,
      pricing: { type: "tour", private: pricing.private },
    };
    expect(leadFor(privateOnly, "pt")).toMatch(/Crianças dos 4 aos 12 anos desde 30\s€/);
  });
});
