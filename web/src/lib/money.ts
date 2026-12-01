/**
 * Money: cents in, strings out.
 *
 * Split out of `lib/bookings.ts` — which is `server-only`, because it holds the
 * seat queries — so the checkout form can format a running total in the browser
 * as the guest adds a tasting or a person. Without this file the alternative
 * was passing a formatter function across the server/client boundary, which
 * does not serialize, or shipping a second, subtly different copy of the
 * rounding rules inside the component. Both are worse than one small module
 * that either side may import.
 *
 * **Integer cents, always.** Money in a float is a rounding error waiting for a
 * customer to find it, and cents are the unit Stripe charges in, so the only
 * conversion is here at the display edge.
 */

/** The currency the business sells in. Stripe wants it lowercase. */
export const BOOKING_CURRENCY = "eur";

/**
 * An amount as an operator types it → cents, where **zero is a real answer**.
 *
 * Accepts a comma or a dot for the decimal separator, because the people
 * filling this in write "145,50" and their phone keyboard offers whichever it
 * feels like. Rounds to the nearest cent rather than truncating, so a stray
 * third digit costs the guest nothing. `""` and anything unreadable are `null`.
 *
 * Split from {@link parsePriceInput} for the refund field: "cancel this booking
 * and return nothing" is a decision the team makes (a no-show, a late
 * cancellation met without goodwill), and it has to be expressible as `0`
 * rather than indistinguishable from an empty box.
 */
export function parseAmountInput(value: string): number | null {
  const cleaned = value.trim().replace(/\s/g, "").replace(",", ".");
  if (!cleaned) return null;
  if (!/^\d+(\.\d{1,3})?$/.test(cleaned)) return null;

  const cents = Math.round(Number(cleaned) * 100);
  return Number.isFinite(cents) && cents >= 0 ? cents : null;
}

/**
 * A price as an operator types it → cents. `""` (and anything unreadable)
 * means "no price", which is not the same as zero — and neither is a typed
 * zero, which is why it is rejected here and accepted by
 * {@link parseAmountInput}.
 */
export function parsePriceInput(value: string): number | null {
  const cents = parseAmountInput(value);
  return cents !== null && cents > 0 ? cents : null;
}

/** Cents → the string the price field is pre-filled with ("145" / "145.50"). */
export function priceInputValue(cents: number | null | undefined): string {
  if (typeof cents !== "number" || cents <= 0) return "";
  return cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2);
}

/**
 * `14500` → "145 €" / "145,50 €" in pt, "€145" / "€145.50" in en — trailing
 * cents only when there are any.
 */
export function formatPrice(
  cents: number,
  locale: "pt" | "en",
  currency: string = BOOKING_CURRENCY,
): string {
  return new Intl.NumberFormat(locale === "pt" ? "pt-PT" : "en-GB", {
    style: "currency",
    currency: currency.toUpperCase(),
    // A tour priced in whole euros should read "€145", not "€145.00"; one
    // priced at €145.50 must not silently round to €146.
    minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(cents / 100);
}

/**
 * An amount on the admin console: always pt-PT ("124 €", "124,50 €").
 *
 * The console is Portuguese only, so its callers do not choose a locale. A
 * locale argument at each call site let one Sales board card show "€124"
 * (JAM-579).
 */
export function formatAdminPrice(cents: number, currency: string = BOOKING_CURRENCY): string {
  return formatPrice(cents, "pt", currency);
}
