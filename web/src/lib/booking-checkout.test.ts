import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Experience } from "@/content/experiences";
import type { SlotCheck } from "@/lib/availability";

/**
 * The booking's embedded checkout, at its Stripe boundary: the session it
 * opens (Stripe's form inside `/reservar`, with the same fee, expiry and
 * confirmation page as the hosted page it replaced), and the release a guest
 * triggers by going back from the payment step.
 *
 * Stripe is a stand-in whose calls are asserted; the database answers each
 * awaited query from a queue the test fills, in the order the code asks.
 */

// ---------------------------------------------------------------------------
// The database — every awaited chain takes the next queued answer.
// ---------------------------------------------------------------------------

let answers: unknown[][] = [];
const writes: { op: string; values?: unknown }[] = [];

function chain(op: string): unknown {
  const proxy: unknown = new Proxy(
    {},
    {
      get(_target, prop) {
        if (prop === "then") {
          return (onFulfilled?: (value: unknown) => unknown) =>
            Promise.resolve(answers.shift() ?? []).then(onFulfilled);
        }
        if (prop === "values" || prop === "set") {
          return (values: unknown) => {
            writes.push({ op, values });
            return proxy;
          };
        }
        return () => proxy;
      },
    },
  );
  return proxy;
}

vi.mock("@/db", async () => {
  const schema = await vi.importActual<typeof import("@/db/schema")>("@/db/schema");
  return {
    ...schema,
    db: {
      select: () => chain("select"),
      insert: () => chain("insert"),
      update: () => chain("update"),
    },
  };
});

// ---------------------------------------------------------------------------
// Stripe, whole.
// ---------------------------------------------------------------------------

const sessionsCreate = vi.fn();
const sessionsRetrieve = vi.fn();
const sessionsExpire = vi.fn();
let connectedAccount: string | null = null;
let stripeConfigured = true;
let testMode = false;

vi.mock("@/lib/stripe", () => ({
  isStripeConfigured: () => stripeConfigured,
  isTestMode: () => testMode,
  connectedAccountId: () => connectedAccount,
  onConnectedAccount: (options?: Record<string, unknown>) =>
    connectedAccount ? { ...options, stripeAccount: connectedAccount } : options,
  onOwningAccount: (run: (options?: unknown) => unknown) =>
    run(connectedAccount ? { stripeAccount: connectedAccount } : undefined),
  stripe: () => ({
    checkout: {
      sessions: {
        create: (...args: unknown[]) => sessionsCreate(...args),
        retrieve: (...args: unknown[]) => sessionsRetrieve(...args),
        expire: (...args: unknown[]) => sessionsExpire(...args),
      },
    },
  }),
}));

vi.mock("@/lib/site-origin", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/site-origin")>()),
  siteUrl: () => "https://agorasim.example",
}));
vi.mock("@/lib/audit", () => ({ recordAuditOrWarn: vi.fn() }));
vi.mock("@/lib/message-log", () => ({ sendLoggedEmail: vi.fn() }));
vi.mock("@/lib/email", () => ({
  isEmailConfigured: () => true,
  teamRecipients: () => ["equipa@agorasim.pt"],
  sendEmail: vi.fn(),
}));
vi.mock("@/lib/observability", () => ({ captureAlert: vi.fn(), captureError: vi.fn() }));

// The departure re-check of a late payment, as a stand-in: what it answers is
// the test's choice. `lib/availability.test.ts` proves the check itself.
const checkSlotAvailable = vi.fn();
vi.mock("@/lib/availability", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/availability")>()),
  checkSlotAvailable: (...args: unknown[]) => checkSlotAvailable(...args),
}));
vi.mock("@/lib/bookings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/bookings")>()),
  slotOccupancyOn: vi.fn(async () => ({
    drivers: 0,
    vehicles: { "classic-small": 0, "classic-van": 0, "modern-van": 0, touring: 0 },
  })),
}));

// ---------------------------------------------------------------------------
// The departure lock, as a recorder: which departure each call held, and the
// writes made while it was held. `lib/departure-lock.test.ts` proves the lock.
// ---------------------------------------------------------------------------

const lock = { inside: false, calls: [] as { departure: string; writes: string[] }[] };
vi.mock("@/lib/departure-lock", () => ({
  withDepartureLock: async (date: string, slot: string, run: () => Promise<unknown>) => {
    const call = { departure: `${date}:${slot}`, writes: [] as string[] };
    lock.calls.push(call);
    const before = writes.length;
    lock.inside = true;
    try {
      return await run();
    } finally {
      lock.inside = false;
      call.writes = writes.slice(before).map((write) => write.op);
    }
  },
}));

const {
  closeUnpaidBooking,
  confirmPaidBooking,
  expireLapsedCheckoutsOn,
  releaseBookingCheckout,
  sessionIdFromClientSecret,
  startBookingCheckout,
} = await import("./booking-checkout");
const { BOOKING_HOLD_MINUTES, checkoutSessionExpiryFrom, holdExpiryFrom } = await import(
  "@/lib/bookings"
);
const { commissionOn } = await import("@/lib/commission");
const { sendLoggedEmail } = await import("@/lib/message-log");
const { formatDay } = await import("@/lib/availability");
const { formatPrice } = await import("@/lib/money");

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const BOOKING_ID = "aaaaaaaa-1111-4111-8111-111111111111";
const SESSION_ID = "cs_test_a1B2c3D4e5";
const CLIENT_SECRET = `${SESSION_ID}_secret_Zz9Yy8Xx7`;

const tour = {
  slug: "rural-saloia",
  kind: "signature",
  title: { pt: "Rural Saloia", en: "Rural Saloia" },
  tagline: { pt: "O campo saloio", en: "The Saloia countryside" },
} as unknown as Experience;

/** The departure re-check's answer: a free car, and a seat in a new open car. */
const fits: SlotCheck = {
  ok: true,
  slot: {} as Extract<SlotCheck, { ok: true }>["slot"],
  vehicleClass: "classic-small",
  sharedCarId: "eeeeeeee-0000-4000-8000-000000000001",
};

function start(
  assign: () => Promise<SlotCheck> = async () => fits,
  source?: { landingUtmSource: string | null; landingReferrerHost: string | null },
) {
  return startBookingCheckout({
    source,
    guest: {
      name: "Ana",
      email: "ana@example.com",
      phone: null,
      message: null,
      marketingConsent: false,
    },
    locale: "en",
    date: "2026-11-14",
    slot: "morning",
    mode: "public",
    party: { adults: 2, children: 0, infants: 0 },
    assign,
    experience: tour,
    addOns: [],
    lines: [{ slug: "rural-saloia", kind: "tour", unit: "adult", unitCents: 9_500, quantity: 2 }],
    totalCents: 19_000,
  });
}

beforeEach(() => {
  answers = [];
  writes.length = 0;
  connectedAccount = null;
  stripeConfigured = true;
  testMode = false;
  sessionsCreate.mockReset();
  sessionsRetrieve.mockReset();
  sessionsExpire.mockReset();
  checkSlotAvailable.mockReset();
  lock.calls.length = 0;
});

// ---------------------------------------------------------------------------
// Starting a checkout
// ---------------------------------------------------------------------------

describe("startBookingCheckout — the embedded session", () => {
  function queueInserts() {
    // No lapsed checkout on the departure, then the lead, the booking, then
    // the session id written back.
    answers.push([], [{ id: "lead-1" }], [{ id: BOOKING_ID }], []);
  }

  it("opens Stripe's form in our page and hands back its client secret, not a URL", async () => {
    queueInserts();
    sessionsCreate.mockResolvedValue({ id: SESSION_ID, client_secret: CLIENT_SECRET, url: null });

    const started = await start();

    expect(started).toEqual({ ok: true, clientSecret: CLIENT_SECRET, bookingId: BOOKING_ID });
    const [params] = sessionsCreate.mock.calls[0];
    expect(params.ui_mode).toBe("embedded_page");
    expect(params.payment_method_types).toEqual(["card", "mb_way"]);
    // Paying ends on our own confirmation page, never a stripe.com address…
    expect(params.redirect_on_completion).toBe("always");
    expect(params.return_url).toBe(
      "https://agorasim.example/en/reservar/confirmacao?session_id={CHECKOUT_SESSION_ID}",
    );
    // …and there is no hosted page to come back from.
    expect(params).not.toHaveProperty("success_url");
    expect(params).not.toHaveProperty("cancel_url");
  });

  it("holds the car for 5 minutes, and gives the session Stripe's shortest expiry", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-02T10:00:00Z"));
    try {
      queueInserts();
      sessionsCreate.mockResolvedValue({ id: SESSION_ID, client_secret: CLIENT_SECRET });

      await start();

      // Jamie, 2026-12-07 (JAM-693): five minutes, no longer.
      expect(BOOKING_HOLD_MINUTES).toBe(5);
      const [params] = sessionsCreate.mock.calls[0];
      const hold = holdExpiryFrom(new Date("2026-10-02T10:00:00Z"));
      expect(hold).toEqual(new Date("2026-10-02T10:05:00Z"));
      // Stripe refuses a Checkout Session that expires sooner than 30 minutes.
      expect(params.expires_at).toBe(
        Math.floor(new Date("2026-10-02T10:30:00Z").getTime() / 1000),
      );
      expect(checkoutSessionExpiryFrom(new Date("2026-10-02T10:00:00Z"))).toEqual(
        new Date("2026-10-02T10:30:00Z"),
      );
      const booking = writes.find(
        (write) => write.op === "insert" && "holdExpiresAt" in (write.values as object),
      );
      expect((booking?.values as { holdExpiresAt: Date }).holdExpiresAt).toEqual(hold);
    } finally {
      vi.useRealTimers();
    }
  });

  it("takes the Connect fee on the client's account, and none without one", async () => {
    connectedAccount = "acct_test_agorasim";
    queueInserts();
    sessionsCreate.mockResolvedValue({ id: SESSION_ID, client_secret: CLIENT_SECRET });
    await start();
    let [params, options] = sessionsCreate.mock.calls[0];
    expect(params.payment_intent_data.application_fee_amount).toBe(
      commissionOn("tour", 19_000).feeCents,
    );
    expect(options).toEqual({ stripeAccount: "acct_test_agorasim" });

    connectedAccount = null;
    queueInserts();
    await start();
    [params, options] = sessionsCreate.mock.calls[1];
    expect(params.payment_intent_data).not.toHaveProperty("application_fee_amount");
    expect(options).toBeUndefined();
  });

  it("re-checks and holds the car under the departure's lock, and calls Stripe after it", async () => {
    queueInserts();
    let checkedInside = false;
    let stripeInside = true;
    sessionsCreate.mockImplementation(async () => {
      stripeInside = lock.inside;
      return { id: SESSION_ID, client_secret: CLIENT_SECRET };
    });

    await start(async () => {
      checkedInside = lock.inside;
      return fits;
    });

    expect(lock.calls).toEqual([
      { departure: "2026-11-14:morning", writes: ["insert", "insert"] },
    ]);
    expect(checkedInside).toBe(true);
    // The hold is written; a slow Stripe must not keep the next guest waiting.
    expect(stripeInside).toBe(false);
    const booking = writes.find(
      (write) => write.op === "insert" && "vehicleClass" in (write.values as object),
    );
    expect(booking?.values).toMatchObject({
      vehicleClass: "classic-small",
      sharedCarId: "eeeeeeee-0000-4000-8000-000000000001",
    });
  });

  it("writes where the visit started on the lead and on the booking (JAM-506)", async () => {
    queueInserts();
    sessionsCreate.mockResolvedValue({ id: SESSION_ID, client_secret: CLIENT_SECRET, url: null });

    await start(undefined, { landingUtmSource: null, landingReferrerHost: "www.google.com" });

    const inserted = writes.filter((write) => write.op === "insert");
    expect(inserted).toHaveLength(2);
    for (const write of inserted) {
      expect(write.values).toMatchObject({
        landingUtmSource: null,
        landingReferrerHost: "www.google.com",
      });
    }
  });

  it("files the lead under Pendente, not Novo: nothing is paid yet (JAM-693)", async () => {
    queueInserts();
    sessionsCreate.mockResolvedValue({ id: SESSION_ID, client_secret: CLIENT_SECRET, url: null });

    await start();

    const lead = writes.find(
      (write) => write.op === "insert" && "source" in (write.values as object),
    );
    expect(lead?.values).toMatchObject({ source: "booking", status: "awaiting_payment" });
  });

  it("says not recorded when the checkout is given no source", async () => {
    queueInserts();
    sessionsCreate.mockResolvedValue({ id: SESSION_ID, client_secret: CLIENT_SECRET, url: null });

    await start();

    for (const write of writes.filter((entry) => entry.op === "insert")) {
      expect(write.values).toMatchObject({ landingUtmSource: null, landingReferrerHost: null });
    }
  });

  it("returns the re-check's refusal, and writes nothing and opens no session", async () => {
    const started = await start(async () => ({ ok: false, reason: "no-vehicle" }));

    expect(started).toEqual({ ok: false, reason: "no-vehicle" });
    expect(writes).toEqual([]);
    expect(sessionsCreate).not.toHaveBeenCalled();
  });

  it("refuses Óbidos on the afternoon for a guest, and writes nothing (JAM-702)", async () => {
    // The real re-check, as `startCheckout` hands it over, against an open day.
    const actual = await vi.importActual<typeof import("@/lib/availability")>(
      "@/lib/availability",
    );
    const started = await startBookingCheckout({
      guest: {
        name: "Ana",
        email: "ana@example.com",
        phone: null,
        message: null,
        marketingConsent: false,
      },
      locale: "en",
      date: "2026-11-14",
      slot: "afternoon",
      mode: "public",
      party: { adults: 2, children: 0, infants: 0 },
      assign: () =>
        actual.checkSlotAvailable({
          experienceSlug: "obidos-medieval-villages",
          date: "2026-11-14",
          slot: "afternoon",
          partySize: 2,
          mode: "public",
          today: "2026-10-01",
          audience: "online",
        }),
      experience: { ...tour, slug: "obidos-medieval-villages" } as Experience,
      addOns: [],
      lines: [],
      totalCents: 19_000,
    });

    expect(started).toEqual({ ok: false, reason: "unavailable" });
    expect(writes).toEqual([]);
    expect(sessionsCreate).not.toHaveBeenCalled();
  });

  it("refuses a session that came back without a client secret, and frees the car", async () => {
    queueInserts();
    sessionsCreate.mockResolvedValue({ id: SESSION_ID, client_secret: null });

    await expect(start()).rejects.toThrow(/client secret/);
    expect(writes).toContainEqual(
      expect.objectContaining({
        op: "update",
        values: expect.objectContaining({ status: "cancelled" }),
      }),
    );
  });
});

// ---------------------------------------------------------------------------
// Going back from the payment step
// ---------------------------------------------------------------------------

describe("sessionIdFromClientSecret", () => {
  it("reads the session a client secret belongs to", () => {
    expect(sessionIdFromClientSecret(CLIENT_SECRET)).toBe(SESSION_ID);
    expect(sessionIdFromClientSecret("cs_live_Q1w2_secret_E3r4")).toBe("cs_live_Q1w2");
  });

  it("refuses anything not shaped like one", () => {
    expect(sessionIdFromClientSecret(SESSION_ID)).toBeNull();
    expect(sessionIdFromClientSecret("pi_123_secret_abc")).toBeNull();
    expect(sessionIdFromClientSecret(`${CLIENT_SECRET}; drop`)).toBeNull();
    expect(sessionIdFromClientSecret("")).toBeNull();
  });
});

describe("closeUnpaidBooking — a payment link outlives its checkout", () => {
  it("gives the car back and keeps the link booking pending", async () => {
    // The payment-link release finds the row: it is a link booking.
    answers.push([{ id: BOOKING_ID }]);

    await closeUnpaidBooking({ sessionId: SESSION_ID, status: "expired" });

    expect(writes).toEqual([
      { op: "update", values: expect.objectContaining({ stripeSessionId: null }) },
    ]);
    expect(writes[0].values).not.toHaveProperty("status");
  });

  it("closes an ordinary checkout as before", async () => {
    answers.push([], [{ id: BOOKING_ID, date: "2026-11-14" }]);

    await closeUnpaidBooking({ sessionId: SESSION_ID, status: "expired" });

    expect(writes[1]).toEqual({
      op: "update",
      values: expect.objectContaining({ status: "expired" }),
    });
  });

  it("moves the lead of a closed checkout out of Pendente (JAM-693)", async () => {
    answers.push(
      [],
      [{ id: BOOKING_ID, date: "2026-11-14", tourRequestId: "lead-1" }],
      [{ id: "lead-1" }],
    );

    await closeUnpaidBooking({ sessionId: SESSION_ID, status: "expired" });

    expect(writes[2]).toEqual({
      op: "update",
      values: expect.objectContaining({ status: "archived" }),
    });
  });

  it("leaves the lead of a link booking in Pendente: the link still works", async () => {
    answers.push([{ id: BOOKING_ID }]);

    await closeUnpaidBooking({ sessionId: SESSION_ID, status: "expired" });

    expect(writes.some((write) => (write.values as { status?: string }).status === "archived")).toBe(
      false,
    );
  });
});

describe("releaseBookingCheckout — back from the payment step", () => {
  it("expires the guest's own open session and closes the booking at once", async () => {
    // The pending booking, the payment-link release (not a link booking, so
    // nothing), then the close's guarded update.
    answers.push([{ id: BOOKING_ID }], [], [{ id: BOOKING_ID, date: "2026-11-14" }]);
    sessionsRetrieve.mockResolvedValue({
      id: SESSION_ID,
      client_secret: CLIENT_SECRET,
      status: "open",
    });
    sessionsExpire.mockResolvedValue({ id: SESSION_ID, status: "expired" });

    expect(await releaseBookingCheckout(CLIENT_SECRET)).toBe("released");
    expect(sessionsExpire).toHaveBeenCalledWith(SESSION_ID, {}, undefined);
    expect(writes).toContainEqual(
      expect.objectContaining({
        op: "update",
        values: expect.objectContaining({ status: "expired" }),
      }),
    );
  });

  it("asks the connected account, where a direct charge's session lives", async () => {
    connectedAccount = "acct_test_agorasim";
    answers.push([{ id: BOOKING_ID }], [], [{ id: BOOKING_ID }]);
    sessionsRetrieve.mockResolvedValue({ client_secret: CLIENT_SECRET, status: "open" });

    await releaseBookingCheckout(CLIENT_SECRET);

    expect(sessionsExpire).toHaveBeenCalledWith(SESSION_ID, {}, {
      stripeAccount: "acct_test_agorasim",
    });
  });

  it("releases nothing when the booking is no longer pending", async () => {
    answers.push([]);

    expect(await releaseBookingCheckout(CLIENT_SECRET)).toBe("ignored");
    expect(sessionsRetrieve).not.toHaveBeenCalled();
    expect(sessionsExpire).not.toHaveBeenCalled();
  });

  it("releases nothing for a secret that is not the session's own", async () => {
    answers.push([{ id: BOOKING_ID }]);
    sessionsRetrieve.mockResolvedValue({
      client_secret: `${SESSION_ID}_secret_TheRealOne`,
      status: "open",
    });

    expect(await releaseBookingCheckout(CLIENT_SECRET)).toBe("ignored");
    expect(sessionsExpire).not.toHaveBeenCalled();
  });

  it("never expires a session Stripe has already completed", async () => {
    answers.push([{ id: BOOKING_ID }]);
    sessionsRetrieve.mockResolvedValue({ client_secret: CLIENT_SECRET, status: "complete" });

    expect(await releaseBookingCheckout(CLIENT_SECRET)).toBe("ignored");
    expect(sessionsExpire).not.toHaveBeenCalled();
  });

  it("does nothing with a value that is not a client secret, or with Stripe off", async () => {
    expect(await releaseBookingCheckout(SESSION_ID)).toBe("ignored");
    stripeConfigured = false;
    expect(await releaseBookingCheckout(CLIENT_SECRET)).toBe("ignored");
    expect(sessionsRetrieve).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// The gap between the hold and its session (JAM-291)
// ---------------------------------------------------------------------------

describe("expireLapsedCheckoutsOn — a lapsed hold's session closes before its seats are resold", () => {
  it("expires the open session of a lapsed hold at Stripe, then closes its booking", async () => {
    // The lapsed holds, the payment-link release (not a link), the close.
    answers.push([{ sessionId: "cs_test_lapsed" }], [], [{ id: BOOKING_ID, date: "2026-11-14" }]);
    sessionsExpire.mockResolvedValue({ id: "cs_test_lapsed", status: "expired" });

    expect(await expireLapsedCheckoutsOn("2026-11-14", "morning")).toBe(1);
    expect(sessionsExpire).toHaveBeenCalledWith("cs_test_lapsed", {}, undefined);
    expect(writes).toContainEqual(
      expect.objectContaining({
        op: "update",
        values: expect.objectContaining({ status: "expired" }),
      }),
    );
  });

  it("leaves a session that Stripe will not expire to its webhook", async () => {
    answers.push([{ sessionId: "cs_test_paid" }]);
    sessionsExpire.mockRejectedValue(new Error("This Checkout Session is complete"));

    expect(await expireLapsedCheckoutsOn("2026-11-14", "morning")).toBe(0);
    expect(writes).toEqual([]);
  });

  it("runs before the new checkout takes the seats, and never costs the sale", async () => {
    answers.push([{ sessionId: "cs_test_lapsed" }], [{ id: "lead-1" }], [{ id: BOOKING_ID }], []);
    sessionsExpire.mockRejectedValue(new Error("Stripe is down"));
    sessionsCreate.mockResolvedValue({ id: SESSION_ID, client_secret: CLIENT_SECRET });

    const started = await start();

    expect(started).toMatchObject({ ok: true, bookingId: BOOKING_ID });
    expect(sessionsExpire.mock.invocationCallOrder[0]).toBeLessThan(
      sessionsCreate.mock.invocationCallOrder[0],
    );
  });
});

describe("confirmPaidBooking — a payment that lands after its hold lapsed", () => {
  const lapsedRow = () => ({
    id: BOOKING_ID,
    status: "pending",
    tourRequestId: null,
    stripeSessionId: SESSION_ID,
    stripePaymentIntentId: null,
    holdExpiresAt: new Date(Date.now() - 60_000),
    date: "2026-11-14",
    slot: "morning",
    mode: "public",
    experienceSlug: "rural-saloia",
    partySize: 2,
    vehicleClass: "classic-small",
    sharedCarId: null,
    locale: "en",
    amountCents: 19_000,
    currency: "eur",
  });

  it("does not confirm a booking whose seats another guest took", async () => {
    answers.push([lapsedRow()]);
    checkSlotAvailable.mockResolvedValue({ ok: false, reason: "no-vehicle" });

    const outcome = await confirmPaidBooking({ sessionId: SESSION_ID, catalogue: new Map() });

    expect(outcome.status).toBe("not-payable");
    expect(lock.calls).toEqual([{ departure: "2026-11-14:morning", writes: [] }]);
    expect(writes).not.toContainEqual(
      expect.objectContaining({ values: expect.objectContaining({ status: "confirmed" }) }),
    );
  });

  it("takes the seats back under the lock and confirms when they are still free", async () => {
    const row = lapsedRow();
    // The booking, the reclaimed hold, then the confirm guard.
    answers.push([row], [{ id: BOOKING_ID }], [{ ...row, status: "confirmed" }]);
    checkSlotAvailable.mockResolvedValue(fits);

    const outcome = await confirmPaidBooking({ sessionId: SESSION_ID, catalogue: new Map() });

    expect(outcome).toMatchObject({ status: "confirmed", alreadyConfirmed: false });
    expect(checkSlotAvailable).toHaveBeenCalledWith(
      expect.objectContaining({ date: "2026-11-14", slot: "morning", audience: "team" }),
    );
    expect(lock.calls).toEqual([{ departure: "2026-11-14:morning", writes: ["update"] }]);
    expect(writes).toContainEqual(
      expect.objectContaining({ values: expect.objectContaining({ status: "confirmed" }) }),
    );
  });

  it("re-checks nothing for a payment inside its hold", async () => {
    const row = { ...lapsedRow(), holdExpiresAt: new Date(Date.now() + 60_000) };
    answers.push([row], [{ ...row, status: "confirmed" }]);

    const outcome = await confirmPaidBooking({ sessionId: SESSION_ID, catalogue: new Map() });

    expect(outcome.status).toBe("confirmed");
    expect(checkSlotAvailable).not.toHaveBeenCalled();
    expect(lock.calls).toEqual([]);
  });
});

describe("confirmPaidBooking — money with no seat behind it alerts the team and the guest (JAM-697)", () => {
  const LEAD_ID = "bbbbbbbb-2222-4222-8222-222222222222";
  const PAYMENT_INTENT = "pi_test_LatePay123";

  const lead = {
    id: LEAD_ID,
    name: "Ana",
    email: "ana@example.com",
    phone: "+351912345678",
    locale: "en",
  };

  const row = (overrides: Record<string, unknown> = {}) => ({
    id: BOOKING_ID,
    status: "pending",
    tourRequestId: LEAD_ID,
    stripeSessionId: SESSION_ID,
    stripePaymentIntentId: null,
    holdExpiresAt: new Date(Date.now() - 60_000),
    confirmedAt: null,
    date: "2026-11-14",
    slot: "morning",
    mode: "public",
    experienceSlug: "rural-saloia",
    addOns: [],
    partySize: 2,
    adults: 2,
    children: 0,
    infants: 0,
    vehicleClass: "classic-small",
    sharedCarId: null,
    locale: "en",
    amountCents: 19_000,
    currency: "eur",
    ...overrides,
  });

  const catalogue = new Map([["rural-saloia", tour]]);

  beforeEach(() => {
    vi.mocked(sendLoggedEmail).mockReset();
    vi.mocked(sendLoggedEmail).mockResolvedValue({ status: "sent" } as never);
  });

  function sent() {
    return vi.mocked(sendLoggedEmail).mock.calls.map(([subject, message]) => ({
      subject,
      message: message as { to: string[]; subject: string; text: string; html: string },
    }));
  }

  const flagged = (overrides: Record<string, unknown> = {}) =>
    row({ latePaymentAt: new Date(), stripePaymentIntentId: PAYMENT_INTENT, ...overrides });

  it("paid after the hold lapsed and the seats are gone: the team and the guest each get one mail", async () => {
    // The booking, the flag, the lead.
    answers.push([row()], [flagged()], [lead]);
    checkSlotAvailable.mockResolvedValue({ ok: false, reason: "no-vehicle" });

    const outcome = await confirmPaidBooking({
      sessionId: SESSION_ID,
      paymentIntentId: PAYMENT_INTENT,
      catalogue,
    });

    expect(outcome.status).toBe("not-payable");
    // Flagged, so nothing confirms it later on its own.
    expect(writes).toContainEqual(
      expect.objectContaining({
        op: "update",
        values: expect.objectContaining({
          latePaymentAt: expect.any(Date),
          stripePaymentIntentId: PAYMENT_INTENT,
        }),
      }),
    );
    expect(outcome.status === "not-payable" && outcome.booking.latePaymentAt).toBeTruthy();
    const mails = sent();
    expect(mails.map((mail) => mail.subject)).toEqual([
      { kind: "booking-late-payment", recipient: "team", bookingId: BOOKING_ID, tourRequestId: LEAD_ID },
      { kind: "booking-late-payment", recipient: "guest", bookingId: BOOKING_ID, tourRequestId: LEAD_ID },
    ]);

    const team = mails[0].message;
    expect(team.to).toEqual(["equipa@agorasim.pt"]);
    // The guest, the amount, the departure and the payment at Stripe.
    expect(team.text).toContain("Ana");
    expect(team.text).toContain("ana@example.com");
    // Always Portuguese, in Portuguese formats — even for a guest who booked in English.
    expect(team.text).toContain(formatDay("2026-11-14", "pt"));
    expect(team.text).toContain(formatPrice(19_000, "pt", "eur"));
    expect(team.text).not.toContain("Saturday");
    expect(team.text).toContain("Rural Saloia");
    expect(team.text).toContain(`https://dashboard.stripe.com/payments/${PAYMENT_INTENT}`);
    expect(team.html).toContain(`https://dashboard.stripe.com/payments/${PAYMENT_INTENT}`);
    // No refund is made automatically: the mail says the team decides.
    expect(team.text).toContain("nada foi devolvido automaticamente");
    expect(team.text).toMatch(/reembolsar/i);

    const guest = mails[1].message;
    expect(guest.to).toEqual(["ana@example.com"]);
    expect(guest.subject).not.toMatch(/confirmed/i);
    expect(guest.subject).toMatch(/we will contact you/i);
    expect(guest.text).toMatch(/our team will contact you/i);
    expect(guest.text).toContain(formatPrice(19_000, "en", "eur"));
    expect(guest.text).toContain("Saturday, 14 November 2026");
  });

  it("paid at minute 6 of a 5-minute hold, inside Stripe's 30, seats gone: flagged, both told, not confirmed (JAM-693)", async () => {
    // The gap Jamie's 5-minute hold opens (2026-12-07): Stripe keeps the form
    // payable for 30 minutes, so a guest can still pay after the car is free.
    const started = new Date("2026-12-07T10:00:00Z");
    const paidAt = new Date(started.getTime() + 6 * 60_000);
    expect(holdExpiryFrom(started).getTime()).toBeLessThan(paidAt.getTime());
    expect(checkoutSessionExpiryFrom(started).getTime()).toBeGreaterThan(paidAt.getTime());

    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(paidAt);
    try {
      const late = row({ holdExpiresAt: holdExpiryFrom(started) });
      answers.push([late], [flagged({ holdExpiresAt: late.holdExpiresAt })], [lead]);
      checkSlotAvailable.mockResolvedValue({ ok: false, reason: "no-vehicle" });

      const outcome = await confirmPaidBooking({
        sessionId: SESSION_ID,
        paymentIntentId: PAYMENT_INTENT,
        catalogue,
      });

      expect(outcome.status).toBe("not-payable");
      // The seats were re-checked, for the team, under the departure's lock.
      expect(checkSlotAvailable).toHaveBeenCalledWith(
        expect.objectContaining({ date: "2026-11-14", slot: "morning", audience: "team" }),
      );
      expect(writes).not.toContainEqual(
        expect.objectContaining({ values: expect.objectContaining({ status: "confirmed" }) }),
      );
      expect(writes).toContainEqual(
        expect.objectContaining({
          op: "update",
          values: expect.objectContaining({ latePaymentAt: expect.any(Date) }),
        }),
      );
      expect(sent().map((mail) => [mail.subject.kind, mail.subject.recipient])).toEqual([
        ["booking-late-payment", "team"],
        ["booking-late-payment", "guest"],
      ]);
      expect(sent()[0].message.text).toContain("reserva de 5 minutos");
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(["expired", "cancelled"] as const)(
    "paid on a booking already %s: the team and the guest each get one mail",
    async (status) => {
      answers.push([row({ status })], [flagged({ status })], [lead]);

      const outcome = await confirmPaidBooking({
        sessionId: SESSION_ID,
        paymentIntentId: PAYMENT_INTENT,
        catalogue,
      });

      expect(outcome.status).toBe("not-payable");
      expect(checkSlotAvailable).not.toHaveBeenCalled();
      expect(sent().map((mail) => [mail.subject.kind, mail.subject.recipient])).toEqual([
        ["booking-late-payment", "team"],
        ["booking-late-payment", "guest"],
      ]);
      expect(sent()[0].message.text).toContain(PAYMENT_INTENT);
    },
  );

  it("links the payment on the client's own account, in test mode, when Connect is on", async () => {
    connectedAccount = "acct_1TestClient";
    testMode = true;
    answers.push([row({ status: "expired" })], [flagged({ status: "expired" })], [lead]);

    await confirmPaidBooking({ sessionId: SESSION_ID, paymentIntentId: PAYMENT_INTENT, catalogue });

    expect(sent()[0].message.text).toContain(
      `https://dashboard.stripe.com/acct_1TestClient/test/payments/${PAYMENT_INTENT}`,
    );
  });

  it("sends nothing for a booking that was confirmed before it was cancelled — that money is not new", async () => {
    answers.push([row({ status: "cancelled", confirmedAt: new Date("2026-11-01") })]);

    const outcome = await confirmPaidBooking({ sessionId: SESSION_ID, catalogue });

    expect(outcome.status).toBe("not-payable");
    expect(sendLoggedEmail).not.toHaveBeenCalled();
  });

  it("still alerts the team when the booking has no lead to write to", async () => {
    answers.push(
      [row({ status: "expired", tourRequestId: null })],
      [flagged({ status: "expired", tourRequestId: null })],
    );

    await confirmPaidBooking({ sessionId: SESSION_ID, paymentIntentId: PAYMENT_INTENT, catalogue });

    expect(sent().map((mail) => mail.subject.recipient)).toEqual(["team"]);
  });

  it("never confirms a flagged booking, even once its seats are free again — the team may have refunded", async () => {
    answers.push([flagged()]);
    checkSlotAvailable.mockResolvedValue(fits);

    const outcome = await confirmPaidBooking({
      sessionId: SESSION_ID,
      paymentIntentId: PAYMENT_INTENT,
      catalogue,
    });

    expect(outcome.status).toBe("not-payable");
    expect(checkSlotAvailable).not.toHaveBeenCalled();
    expect(lock.calls).toEqual([]);
    expect(writes).toEqual([]);
    // Already alerted once; a reload of the return page sends nothing more.
    expect(sendLoggedEmail).not.toHaveBeenCalled();
  });
});
