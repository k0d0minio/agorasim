import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement, ReactNode } from "react";

import { bookingContent } from "@/content/booking";
import { experiences } from "@/content/experiences";
import { tourRequestContent } from "@/content/tour-request";

/*
 * The launch plan's contingency — Diogo & Rita's Stripe account not verified
 * on the night — is to go live with no `STRIPE_SECRET_KEY` and take bookings
 * by hand from the enquiry form. This is the one path the sandbox never
 * exercised, so it is pinned here: the page's own decision (`canCheckout`),
 * the metadata that describes it, and the form it renders.
 *
 * The catalogue and the calendar are stubbed at their module boundary: a
 * priced signature tour and a month with an opening, so that the only thing
 * deciding the branch is the Stripe key. Async Server Components cannot be
 * rendered here (no DOM, no React server runtime), but the element tree the
 * page returns can be walked — which is enough to say which form is in it.
 */
vi.mock("@/lib/experience-catalogue", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/experience-catalogue")>()),
  listExperiences: vi.fn(async () => experiences),
}));

vi.mock("@/lib/bookings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/bookings")>()),
  countSlotOccupancy: vi.fn(async () => new Map()),
}));

vi.mock("@/lib/availability", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/availability")>();
  return {
    ...actual,
    readPublicCalendar: vi.fn(async () => [
      { month: "2026-10", label: "October 2026", grid: [], days: [], hasOpenings: true },
    ]),
  };
});

/** The component names present anywhere in a returned element tree. */
function componentNames(node: ReactNode, into = new Set<string>()): Set<string> {
  if (Array.isArray(node)) {
    for (const child of node) componentNames(child, into);
    return into;
  }
  if (!node || typeof node !== "object" || !("type" in node)) return into;
  const element = node as ReactElement<{ children?: ReactNode }>;
  const type = element.type;
  if (typeof type === "function") into.add(type.name);
  componentNames(element.props?.children, into);
  return into;
}

async function load() {
  vi.resetModules();
  return import("./page");
}

/*
 * JAM-293. A hold lapses by the clock and a guest's booking does not
 * revalidate the page, so a cached calendar offered departures that were
 * already full. The page must read the seats at each request, and give the
 * count it reads to the calendar.
 */
describe("/reservar reads the seats left at each request", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("is rendered at request time, not from a cache", async () => {
    const page = await load();
    expect(page.dynamic).toBe("force-dynamic");
    expect("revalidate" in page).toBe(false);
  }, 20_000);

  it("gives the calendar the seats it counts now, in both languages", async () => {
    // `load` resets the modules: read the mocks after it, from the same registry.
    const { default: BookingPage } = await load();
    const { countSlotOccupancy } = await import("@/lib/bookings");
    const { readPublicCalendar } = await import("@/lib/availability");
    const full = new Map([["2026-11-28|afternoon", { bookings: 2 }]]);
    vi.mocked(countSlotOccupancy).mockResolvedValue(full as never);

    for (const locale of ["pt", "en"] as const) {
      vi.mocked(readPublicCalendar).mockClear();
      await BookingPage({ params: Promise.resolve({ locale }) });
      expect(readPublicCalendar).toHaveBeenCalledWith(
        expect.objectContaining({ locale, occupancy: full }),
      );
    }
  });
});

describe("/reservar with no STRIPE_SECRET_KEY — the launch fallback", () => {
  beforeEach(() => {
    vi.stubEnv("STRIPE_SECRET_KEY", "");
    vi.stubEnv("VERCEL_ENV", "production");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("describes an enquiry, not a checkout, in its metadata", async () => {
    const { generateMetadata } = await load();
    for (const locale of ["pt", "en"] as const) {
      const metadata = await generateMetadata({ params: Promise.resolve({ locale }) });
      expect(metadata.title).toBe(tourRequestContent.title[locale]);
      expect(metadata.description).toBe(tourRequestContent.lead[locale]);
    }
  });

  it("renders the enquiry form, and never the checkout", async () => {
    const { default: BookingPage } = await load();
    const tree = await BookingPage({ params: Promise.resolve({ locale: "en" }) });
    const names = componentNames(tree);
    expect(names.has("TourRequestForm")).toBe(true);
    expect(names.has("BookingCheckoutForm")).toBe(false);
  });

  it("says payment is off, in the words checkout uses for it", async () => {
    const { default: BookingPage } = await load();
    const tree = await BookingPage({ params: Promise.resolve({ locale: "pt" }) });
    expect(JSON.stringify(tree)).toContain(bookingContent.errors.paymentsOff.pt);
  });
});

describe("/reservar with a key that fits the deployment — the checkout", () => {
  beforeEach(() => {
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_123");
    vi.stubEnv("STRIPE_PUBLISHABLE_KEY", "pk_test_123");
    vi.stubEnv("VERCEL_ENV", "preview");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  // Proves the stubs above would let the page sell: the key alone flips it.
  it("describes the checkout and renders it", async () => {
    const { default: BookingPage, generateMetadata } = await load();
    const metadata = await generateMetadata({ params: Promise.resolve({ locale: "en" }) });
    expect(metadata.title).toBe(bookingContent.title.en);

    const tree = await BookingPage({ params: Promise.resolve({ locale: "en" }) });
    const names = componentNames(tree);
    expect(names.has("BookingCheckoutForm")).toBe(true);
    expect(names.has("TourRequestForm")).toBe(false);
  });
});

describe("/reservar with a key that contradicts the deployment", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  // The env guard's user-facing half: a mismatch is the payments-off page,
  // never a half-sale on the wrong account.
  it("falls back to the enquiry form", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_123");
    vi.stubEnv("VERCEL_ENV", "production");
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { default: BookingPage } = await load();
    const tree = await BookingPage({ params: Promise.resolve({ locale: "en" }) });
    expect(componentNames(tree).has("TourRequestForm")).toBe(true);
    vi.restoreAllMocks();
  });
});

describe("/reservar with no publishable key — the form cannot load in the page", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  // Stripe's form is mounted with the publishable key, so without one the page
  // takes the same payments-off path as no Stripe at all — never a checkout
  // whose payment step could not appear.
  it("falls back to the enquiry form", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_123");
    vi.stubEnv("STRIPE_PUBLISHABLE_KEY", "");
    vi.stubEnv("VERCEL_ENV", "preview");
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { default: BookingPage } = await load();
    const tree = await BookingPage({ params: Promise.resolve({ locale: "en" }) });
    expect(componentNames(tree).has("TourRequestForm")).toBe(true);
    expect(componentNames(tree).has("BookingCheckoutForm")).toBe(false);
  });

  it("never renders the publishable key into the prerendered page", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_123");
    vi.stubEnv("STRIPE_PUBLISHABLE_KEY", "pk_test_in_the_html");
    vi.stubEnv("VERCEL_ENV", "preview");
    const { default: BookingPage } = await load();
    const tree = await BookingPage({ params: Promise.resolve({ locale: "en" }) });
    expect(componentNames(tree).has("BookingCheckoutForm")).toBe(true);
    expect(JSON.stringify(tree)).not.toContain("pk_test_in_the_html");
  });
});

/*
 * JAM-503. A connected account set before Stripe has cleared it must not break
 * the booking flow: the page asks Stripe, and an account that cannot take
 * charges gets the enquiry form, as with no Stripe at all.
 */
describe("/reservar with a connected account Stripe has not cleared", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  const render = async (chargesEnabled: boolean) => {
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_123");
    vi.stubEnv("STRIPE_PUBLISHABLE_KEY", "pk_test_123");
    vi.stubEnv("VERCEL_ENV", "preview");
    vi.stubEnv("STRIPE_CONNECTED_ACCOUNT_ID", "acct_test_agorasim");
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { default: BookingPage } = await load();
    const { stripe } = await import("@/lib/stripe");
    vi.spyOn(stripe().accounts, "retrieve").mockResolvedValue({
      charges_enabled: chargesEnabled,
    } as never);
    return componentNames(await BookingPage({ params: Promise.resolve({ locale: "en" }) }));
  };

  it("falls back to the enquiry form while the account cannot take charges", async () => {
    const names = await render(false);
    expect(names.has("TourRequestForm")).toBe(true);
    expect(names.has("BookingCheckoutForm")).toBe(false);
  });

  it("offers the checkout once the account can take charges", async () => {
    const names = await render(true);
    expect(names.has("BookingCheckoutForm")).toBe(true);
  });
});
