import Link from "next/link";
import { locales, t, type Locale } from "@/i18n/config";
import { systemContent } from "@/content/system";
import { href } from "@/lib/routes";
import { Button } from "@/components/ui/button";
import { Spot } from "@/components/brand/spot";

/**
 * Hides a locale's copy unless the page is in that locale. The wrapper carries
 * no `lang` of its own, so `:lang()` reads the `<html lang>` the locale layout
 * set. Whole class names, so Tailwind finds them in the source.
 */
const hiddenUnlessPageIs: Record<Locale, string> = {
  pt: "[&:not(:lang(pt))]:hidden",
  en: "[&:not(:lang(en))]:hidden",
};

/**
 * 404 for the public site — served when a page in this segment calls
 * `notFound()` (an unknown experience or blog slug). Renders inside the locale
 * layout, so the header and footer stay put.
 *
 * `not-found.tsx` receives no route params, and Next only renders the Server
 * Component half of a not-found boundary into the HTML — a Client Component
 * reading the locale off `usePathname` would leave a visitor without
 * JavaScript looking at the loading skeleton. So both languages are rendered,
 * and CSS shows only the one matching `<html lang>`: no JavaScript needed.
 */
export default function LocaleNotFound() {
  const c = systemContent.notFound;

  return (
    <section className="mx-auto flex max-w-xl flex-col items-center gap-6 px-4 py-16 text-center sm:py-24">
      <Spot className="w-48 sm:w-60" />
      {locales.map((locale) => (
        <div key={locale} className={`flex flex-col items-center gap-6 ${hiddenUnlessPageIs[locale]}`}>
          <div lang={locale} className="space-y-2">
            <h1 className="font-heading text-2xl font-medium">{t(c.title, locale)}</h1>
            <p className="text-muted-foreground">{t(c.body, locale)}</p>
          </div>
          <Button asChild>
            <Link href={href(locale, "home")} lang={locale} hrefLang={locale}>
              {t(c.home, locale)}
            </Link>
          </Button>
        </div>
      ))}
    </section>
  );
}
