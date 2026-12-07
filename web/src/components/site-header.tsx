import Link from "next/link";
import Image from "next/image";
import type { Locale } from "@/i18n/config";
import { getDictionary } from "@/i18n/dictionaries";
import { href, navOrder } from "@/lib/routes";
import { blogIsLive } from "@/lib/blog-posts";
import { site } from "@/content/site";
import { LangToggle } from "@/components/lang-toggle";
import { MobileNav } from "@/components/mobile-nav";
import { BookingButton } from "@/components/booking-button";

export async function SiteHeader({ locale }: { locale: Locale }) {
  const dict = getDictionary(locale);
  // Blog stays out of the header until an article is published; the footer keeps it.
  const blogLive = await blogIsLive();
  const items = navOrder
    .filter((key) => key !== "blog" || blogLive)
    .map((key) => ({
    label: dict.nav[key],
    href: href(locale, key),
    // The booking page must be loaded as a document of its own to show
    // Stripe's form — see `BookingButton`.
    fullLoad: key === "reservar",
  }));

  return (
    /*
     * `viewport-fit=cover` lets the page paint into the status bar and, in
     * landscape, under the notch — so the bar pads itself back out by the
     * insets. The blurred background still runs edge to edge behind them.
     */
    <header className="sticky top-0 z-40 w-full border-b border-border/70 bg-background/85 pt-[env(safe-area-inset-top)] pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)] backdrop-blur supports-backdrop-filter:bg-background/70">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
        <Link href={href(locale, "home")} className="flex items-center gap-2" aria-label={site.name}>
          <Image src="/images/logo.png" alt={site.name} width={44} height={44} priority className="h-11 w-11" />
          <span className="font-heading text-2xl font-semibold tracking-tight text-primary">
            {site.name}
          </span>
        </Link>

        {/* Six or seven items (Blog only once an article is published) need the wider breakpoint — below lg the sheet menu takes over. */}
        <nav className="hidden items-center gap-5 lg:flex xl:gap-7" aria-label="Primary">
          {items.map((item) => {
            const className =
              "text-sm font-medium text-foreground/80 transition-colors hover:text-primary";
            return item.fullLoad ? (
              <a key={item.href} href={item.href} className={className}>
                {item.label}
              </a>
            ) : (
              <Link key={item.href} href={item.href} className={className}>
                {item.label}
              </Link>
            );
          })}
        </nav>

        <div className="flex items-center gap-3">
          <LangToggle current={locale} label={dict.labels.switchLanguage} />
          <div className="hidden lg:block">
            <BookingButton locale={locale} label={dict.cta.book} size="sm" />
          </div>
          <MobileNav items={items} brand={site.name} openLabel={dict.labels.openMenu}>
            <BookingButton locale={locale} label={dict.cta.book} size="default" className="w-full" />
          </MobileNav>
        </div>
      </div>
    </header>
  );
}
