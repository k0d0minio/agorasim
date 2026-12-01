import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono, Fraunces } from "next/font/google";
import "../globals.css";
import { defaultLocale, locales, isLocale, type Locale } from "@/i18n/config";
import { getDictionary } from "@/i18n/dictionaries";
import { site, taglines } from "@/content/site";
import { SiteHeader } from "@/components/site-header";
import { SiteFooter } from "@/components/site-footer";
import { BookingBar } from "@/components/booking-bar";
import { BookingSourceCapture } from "@/components/booking-source";
import { alternates } from "@/lib/seo";
import { RequestButton } from "../../../../.icm/_system/request-button/RequestButton";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });
const fraunces = Fraunces({ variable: "--font-fraunces", subsets: ["latin"], display: "swap" });

export function generateStaticParams() {
  return locales.map((locale) => ({ locale }));
}

/**
 * Mirrors the admin's viewport (`app/admin/layout.tsx`) — guests browse from
 * phones just as the team does, so the public site gets the same treatment.
 *
 * Note what is *not* here: no `maximumScale` or `userScalable`. Capping zoom
 * would be the quick way to stop iOS zooming into a focused field, and it
 * breaks WCAG 1.4.4 — the fields carry 16px text instead (see `ui/input.tsx`).
 */
export const viewport: Viewport = {
  // --background in globals.css, so the browser chrome blends into the page.
  themeColor: "#F3E9D5",
  // Draw into the notch/home-indicator area; the header and the booking bar
  // pad themselves back out with env(safe-area-inset-*).
  viewportFit: "cover",
  // Android: shrink the layout viewport when the keyboard opens, so the sticky
  // booking bar rises above it instead of being covered. Safari ignores this
  // (WebKit #259770) — hence the form's own submit button stays in flow.
  interactiveWidget: "resizes-content",
};

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const description =
    locale === "pt"
      ? "Experiências rurais Saloias em carros clássicos, entre Sintra e a Ericeira, e o passeio a Óbidos com partida de Lisboa. Vinhas, gastronomia, aldeias e história."
      : "Rural Saloia experiences in classic cars, between Sintra and Ericeira, and the Óbidos tour from Lisbon. Vineyards, food, villages and history.";

  return {
    metadataBase: new URL(site.domain),
    title: {
      default: `${site.name} — ${taglines[locale]}`,
      template: `%s · ${site.name}`,
    },
    description,
    alternates: alternates(locale, "home"),
    openGraph: {
      type: "website",
      siteName: site.name,
      locale: locale === "pt" ? "pt_PT" : "en_GB",
      title: `${site.name} — ${taglines[locale]}`,
      description,
      url: `/${locale}`,
    },
  };
}

export default async function LocaleLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  /*
   * An address with no locale (`/nao-existe`) lands here with that segment as
   * the "locale". This is the root layout, so a `notFound()` here has no brand
   * boundary above it and Next shows its built-in English 404. Render the
   * chrome in the default locale instead: every page and the `[...rest]`
   * catch-all check the locale themselves and call `notFound()`, which
   * `not-found.tsx` of this segment catches with the brand 404 and a 404 status.
   */
  const typedLocale: Locale = isLocale(locale) ? locale : defaultLocale;
  const dict = getDictionary(typedLocale);

  return (
    <html
      lang={typedLocale}
      // Scroll padding equal to the sticky header (4rem) and the booking bar
      // (4.5rem), so a focused or anchored element is never scrolled underneath
      // either one (WCAG 2.4.11).
      className={`${geistSans.variable} ${geistMono.variable} ${fraunces.variable} scroll-pt-[calc(4rem+env(safe-area-inset-top))] scroll-pb-[calc(4.5rem+env(safe-area-inset-bottom))]`}
    >
      {/* dvh, not screen/100vh: classic vh is the *largest* mobile viewport, so
          a full-height page overflows behind the browser's own chrome. */}
      <body className="flex min-h-dvh flex-col antialiased">
        <BookingSourceCapture />
        <SiteHeader locale={typedLocale} />
        <main className="flex-1">{children}</main>
        <SiteFooter locale={typedLocale} />
        <BookingBar
          locale={typedLocale}
          label={dict.cta.bookExperience}
          quoteLabel={dict.cta.requestQuote}
        />
        {/* The BAXTER request button: UAT and local only. The form has the page's language. */}
        <RequestButton lang={typedLocale} />
      </body>
    </html>
  );
}
