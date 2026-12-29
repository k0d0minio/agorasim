import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { beforeAll, describe, expect, it, vi } from "vitest";

import * as schema from "@/db/schema";

// The booked-record tests below run the real query against a stand-in Postgres
// built from the migrations; `@/db` hands it out as `db`.
const stand = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/db", async () => {
  const real = await vi.importActual<typeof import("@/db/schema")>("@/db/schema");
  return {
    ...real,
    db: new Proxy({}, { get: (_t, prop) => (stand.db as Record<string | symbol, unknown>)[prop] }),
  };
});

import {
  ANONYMISED,
  ANONYMISED_LINE_ITEM_LABEL,
  BOOKED_TRIMMED,
  DEFAULT_BOOKED_RETENTION_DAYS,
  bookedRetentionDays,
  DEFAULT_AUDIT_IP_RETENTION_DAYS,
  DEFAULT_MESSAGE_PROVIDER_ID_RETENTION_DAYS,
  DEFAULT_RETENTION_DAYS,
  anonymisedLineItems,
  auditIpRetentionDays,
  messageProviderIdRetentionDays,
  retentionCutoff,
  retentionDays,
  runRetention,
} from "./retention";
import { lineItemsTotal } from "./quotes";
import type { QuoteLineItem } from "@/db";

describe("retentionDays", () => {
  it("reads the configured period", () => {
    expect(retentionDays({ ENQUIRY_RETENTION_DAYS: "365" })).toBe(365);
  });

  it("falls back to the proposed default when unset", () => {
    expect(retentionDays({})).toBe(DEFAULT_RETENTION_DAYS);
  });

  it("falls back rather than disabling retention on a bad value", () => {
    // A typo in an environment variable must not silently switch the job off.
    vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const raw of ["", "soon", "0", "-30", "12.5.6", "30 days"]) {
      expect(retentionDays({ ENQUIRY_RETENTION_DAYS: raw })).toBe(
        DEFAULT_RETENTION_DAYS,
      );
    }
  });
});

describe("auditIpRetentionDays", () => {
  it("reads its own variable, not the enquiry one", () => {
    expect(auditIpRetentionDays({ AUDIT_IP_RETENTION_DAYS: "30" })).toBe(30);
    // The two periods are deliberately independent: an unconverted lead is kept
    // for two years, the address it was submitted from for ninety days.
    expect(auditIpRetentionDays({ ENQUIRY_RETENTION_DAYS: "365" })).toBe(
      DEFAULT_AUDIT_IP_RETENTION_DAYS,
    );
  });

  it("defaults to a security-log window, far short of the enquiry period", () => {
    expect(auditIpRetentionDays({})).toBe(DEFAULT_AUDIT_IP_RETENTION_DAYS);
    expect(DEFAULT_AUDIT_IP_RETENTION_DAYS).toBeLessThan(DEFAULT_RETENTION_DAYS);
  });

  it("falls back rather than keeping addresses forever on a bad value", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const raw of ["", "ninety", "0", "-1", "90.5", "90 days"]) {
      expect(auditIpRetentionDays({ AUDIT_IP_RETENTION_DAYS: raw })).toBe(
        DEFAULT_AUDIT_IP_RETENTION_DAYS,
      );
    }
  });
});

describe("messageProviderIdRetentionDays", () => {
  it("reads its own variable", () => {
    expect(
      messageProviderIdRetentionDays({ MESSAGE_PROVIDER_ID_RETENTION_DAYS: "30" }),
    ).toBe(30);
    expect(messageProviderIdRetentionDays({ AUDIT_IP_RETENTION_DAYS: "7" })).toBe(
      DEFAULT_MESSAGE_PROVIDER_ID_RETENTION_DAYS,
    );
  });

  it("defaults to the debugging window, far short of the enquiry period", () => {
    // The id is a key to the whole message in Resend's dashboard, so it is kept
    // only while "did this arrive?" is still a live question.
    expect(messageProviderIdRetentionDays({})).toBe(
      DEFAULT_MESSAGE_PROVIDER_ID_RETENTION_DAYS,
    );
    expect(DEFAULT_MESSAGE_PROVIDER_ID_RETENTION_DAYS).toBeLessThan(
      DEFAULT_RETENTION_DAYS,
    );
  });

  it("falls back rather than keeping the id forever on a bad value", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const raw of ["", "ninety", "0", "-1", "90.5"]) {
      expect(
        messageProviderIdRetentionDays({ MESSAGE_PROVIDER_ID_RETENTION_DAYS: raw }),
      ).toBe(DEFAULT_MESSAGE_PROVIDER_ID_RETENTION_DAYS);
    }
  });
});

describe("retentionCutoff", () => {
  it("is the given number of days before now", () => {
    const now = new Date("2026-07-31T00:00:00Z");
    expect(retentionCutoff(now, 30).toISOString()).toBe("2026-07-01T00:00:00.000Z");
  });

  it("counts elapsed days, not calendar years", () => {
    // 730 days back from 1 March 2026 lands on 1 March 2024, because the leap
    // day in February 2024 is behind the cutoff rather than inside the window.
    const now = new Date("2026-03-01T12:00:00Z");
    expect(retentionCutoff(now, 730).toISOString()).toBe("2024-03-01T12:00:00.000Z");
  });
});

describe("anonymisedLineItems", () => {
  const lines: QuoteLineItem[] = [
    { label: "4 carros clássicos — Igreja de São Pedro", unitCents: 45_000, quantity: 4 },
    { label: "Flores da Rita", unitCents: 12_000, quantity: 1 },
  ];

  it("takes the words an operator typed about somebody's day", () => {
    expect(anonymisedLineItems(lines).map((line) => line.label)).toEqual([
      ANONYMISED_LINE_ITEM_LABEL,
      ANONYMISED_LINE_ITEM_LABEL,
    ]);
    // The same marker the enquiry columns use, so an anonymised row reads the
    // same way wherever it is rendered.
    expect(ANONYMISED_LINE_ITEM_LABEL).toBe(ANONYMISED.name);
  });

  it("leaves the money and the count alone, so the lines still add up", () => {
    const anonymised = anonymisedLineItems(lines);
    expect(lineItemsTotal(anonymised)).toBe(lineItemsTotal(lines));
    expect(anonymised.map((line) => [line.unitCents, line.quantity])).toEqual([
      [45_000, 4],
      [12_000, 1],
    ]);
    // Order is part of the record: the lines are read back in the order they
    // were quoted in.
    expect(anonymised).toHaveLength(lines.length);
  });

  it("is idempotent, and a no-op on a quote that is a single agreed figure", () => {
    expect(anonymisedLineItems(anonymisedLineItems(lines))).toEqual(
      anonymisedLineItems(lines),
    );
    expect(anonymisedLineItems([])).toEqual([]);
  });

  it("does not mutate the rows it was handed", () => {
    const original = structuredClone(lines);
    anonymisedLineItems(lines);
    expect(lines).toEqual(original);
  });
});

describe("the venue the guest named", () => {
  it("is cleared alongside the free text on the enquiry itself", () => {
    // A church and a Saturday in June is somebody's wedding, on the same
    // reading as `message` — the hours and the car they asked for stay.
    expect(ANONYMISED.venue).toBeNull();
    expect(ANONYMISED.message).toBeNull();
    expect(ANONYMISED.internalNotes).toBeNull();
  });
});

describe("bookedRetentionDays", () => {
  it("reads its own variable", () => {
    expect(bookedRetentionDays({ BOOKED_RETENTION_DAYS: "30" })).toBe(30);
  });

  it("defaults to 90 days", () => {
    expect(DEFAULT_BOOKED_RETENTION_DAYS).toBe(90);
    expect(bookedRetentionDays({})).toBe(90);
  });

  it("falls back on a bad value", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const raw of ["", "soon", "0", "-30", "12.5.6", "30 days"]) {
      expect(bookedRetentionDays({ BOOKED_RETENTION_DAYS: raw })).toBe(90);
    }
  });
});

describe("BOOKED_TRIMMED", () => {
  it("clears contact and free text and keeps name and tax number", () => {
    expect(BOOKED_TRIMMED.email).toBe("[anonymised]");
    expect(BOOKED_TRIMMED.phone).toBeNull();
    expect(BOOKED_TRIMMED.message).toBeNull();
    expect(BOOKED_TRIMMED.internalNotes).toBeNull();
    expect(BOOKED_TRIMMED.preferredDate).toBeNull();
    expect(BOOKED_TRIMMED).not.toHaveProperty("name");
    expect(BOOKED_TRIMMED).not.toHaveProperty("taxId");
  });
});

describe("booked records, trimmed 90 days after the event (real query)", () => {
  let pg: PGlite;
  const NOW = new Date("2026-12-29T00:00:00Z");
  const day = (offset: number) =>
    new Date(NOW.getTime() + offset * 86_400_000).toISOString().slice(0, 10);
  let n = 0;

  beforeAll(async () => {
    pg = new PGlite();
    const dir = join(process.cwd(), "drizzle");
    for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
      for (const statement of readFileSync(join(dir, file), "utf8").split("--> statement-breakpoint")) {
        if (statement.trim()) await pg.exec(statement);
      }
    }
    stand.db = drizzle(pg, { schema });
  }, 60_000);

  /** A booked lead with an old `updated_at`, and a quote and a booking per given date. */
  async function lead(opts: { quoteDates?: string[]; bookingDates?: string[] }) {
    const id = crypto.randomUUID();
    n += 1;
    await pg.query(
      `insert into tour_requests (id, name, email, phone, message, internal_notes, preferred_date, tax_id,
         marketing_consent, marketing_consent_at, marketing_consent_version, status, party_size, updated_at, created_at)
       values ($1, 'Rita', $2, '+351 900', 'hello', 'note', 'June', '123456789',
         true, '2020-01-01', 'v1', 'booked', 4, '2020-01-01', '2020-01-01')`,
      [id, `guest${n}@example.com`],
    );
    for (const d of opts.quoteDates ?? []) {
      await pg.query(
        `insert into quotes (tour_request_id, event_date, total_cents, status) values ($1, $2, 1000, 'paid')`,
        [id, d],
      );
    }
    for (const d of opts.bookingDates ?? []) {
      await pg.query(
        `insert into bookings (tour_request_id, date, experience_slug, party_size, amount_cents, price_breakdown, hold_expires_at)
         values ($1, $2, 'tour', 2, 1000, '{}'::jsonb, now())`,
        [id, d],
      );
    }
    return id;
  }

  async function row(id: string) {
    const r = await pg.query<{ email: string; phone: string | null; message: string | null; name: string; party_size: number; status: string }>(
      `select email, phone, message, name, party_size, status from tour_requests where id = $1`,
      [id],
    );
    return r.rows[0];
  }

  const untouched = (r: { email: string; phone: string | null; message: string | null }) =>
    r.email !== BOOKED_TRIMMED.email && r.phone === "+351 900" && r.message === "hello";

  it("keeps a record whose event is in the future, however old updated_at is", async () => {
    const id = await lead({ quoteDates: [day(30)] });
    await runRetention(NOW);
    expect(untouched((await row(id))!)).toBe(true);
  });

  it("keeps a record whose latest event is less than 90 days ago", async () => {
    const a = await lead({ quoteDates: [day(-89)] });
    const b = await lead({ bookingDates: [day(-90)] });
    await runRetention(NOW);
    expect(untouched((await row(a))!)).toBe(true);
    expect(untouched((await row(b))!)).toBe(true);
  });

  async function full(id: string) {
    const r = await pg.query<Record<string, unknown>>(`select * from tour_requests where id = $1`, [id]);
    const q = await pg.query<Record<string, unknown>>(
      `select event_date, total_cents from quotes where tour_request_id = $1 order by event_date`,
      [id],
    );
    const b = await pg.query<Record<string, unknown>>(
      `select date, amount_cents from bookings where tour_request_id = $1 order by date`,
      [id],
    );
    return { lead: r.rows[0]!, quotes: q.rows, bookings: b.rows };
  }

  it("trims a record whose latest event is more than 90 days ago, keeps name, tax number, size, status, dates and amounts, and leaves another lead with a booking that day alone", async () => {
    const id = await lead({ quoteDates: [day(-120)], bookingDates: [day(-120)] });
    // Another lead with a booking on the same date, but a later quote.
    const other = await lead({ quoteDates: [day(-10)], bookingDates: [day(-120)] });
    const before = await full(id);
    const otherBefore = await full(other);
    const run = await runRetention(NOW);
    const after = await full(id);
    const r = after.lead;
    expect(r.email).toBe(BOOKED_TRIMMED.email);
    expect(r.phone).toBe(BOOKED_TRIMMED.phone);
    expect(r.message).toBe(BOOKED_TRIMMED.message);
    expect(r.internal_notes).toBe(BOOKED_TRIMMED.internalNotes);
    expect(r.preferred_date).toBe(BOOKED_TRIMMED.preferredDate);
    expect(r.marketing_consent).toBe(BOOKED_TRIMMED.marketingConsent);
    expect(r.marketing_consent_at).toBe(BOOKED_TRIMMED.marketingConsentAt);
    expect(r.marketing_consent_version).toBe(BOOKED_TRIMMED.marketingConsentVersion);
    expect(r.name).toBe("Rita");
    expect(r.tax_id).toBe("123456789");
    expect(r.party_size).toBe(4);
    expect(r.status).toBe("booked");
    expect(after.quotes).toEqual(before.quotes);
    expect(after.bookings).toEqual(before.bookings);
    expect(after.quotes).toHaveLength(1);
    expect(after.bookings).toHaveLength(1);
    expect(await full(other)).toEqual(otherBefore);
    expect(run.bookedTrimmed).toBeGreaterThanOrEqual(1);
  });

  it("counts the latest date across quotes and bookings", async () => {
    const quoteLate = await lead({ quoteDates: [day(-200), day(20)], bookingDates: [day(-150)] });
    const bookingLate = await lead({ quoteDates: [day(-200)], bookingDates: [day(-150), day(-5)] });
    const onlyBookings = await lead({ bookingDates: [day(-300), day(-100)] });
    await runRetention(NOW);
    expect(untouched((await row(quoteLate))!)).toBe(true);
    expect(untouched((await row(bookingLate))!)).toBe(true);
    expect((await row(onlyBookings))!.email).toBe(BOOKED_TRIMMED.email);
  });

  it("keeps a record with no date in quotes or bookings", async () => {
    const id = await lead({});
    await runRetention(NOW);
    expect(untouched((await row(id))!)).toBe(true);
  });

  it("a second run clears nothing more", async () => {
    await lead({ quoteDates: [day(-400)] });
    await runRetention(NOW);
    const again = await runRetention(NOW);
    expect(again.bookedTrimmed).toBe(0);
  });
});
