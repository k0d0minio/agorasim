import { t, type Locale } from "@/i18n/config";
import { controller, privacyContent } from "@/content/privacy";
import { Section } from "@/components/section";

/**
 * The privacy policy body, shared by the two route folders that render it
 * (`privacidade` for PT, `privacy` for EN — see `lib/routes.ts`).
 *
 * The draft banner came off on Diogo's approval (30 December 2026); the copy
 * was published without a lawyer's review. The `legalOpenItems` in
 * `content/privacy.ts` are never rendered: a guest reads the policy, not the
 * engineer's notes on it.
 */
export function PrivacyPolicy({ locale }: { locale: Locale }) {
  const c = privacyContent;

  return (
    <Section>
      <div className="max-w-2xl">
        <h1 className="text-4xl font-semibold sm:text-5xl">{t(c.title, locale)}</h1>
        <p className="mt-6 text-lg text-muted-foreground">{t(c.lead, locale)}</p>
        <p className="mt-4 text-sm text-muted-foreground">
          {t(c.lastUpdatedLabel, locale)}: {t(c.lastUpdated, locale)}
        </p>
      </div>

      <div className="mt-12 max-w-2xl space-y-10">
        {t(c.sections, locale).map((section) => (
          <section key={section.heading}>
            <h2 className="text-2xl font-semibold">{section.heading}</h2>
            <div className="mt-4 space-y-4 text-muted-foreground">
              {section.body.map((paragraph, i) => (
                <p key={i}>{paragraph}</p>
              ))}
            </div>
          </section>
        ))}

        <section>
          <h2 className="text-2xl font-semibold">
            {locale === "pt" ? "Contactos" : "Contact"}
          </h2>
          <ul className="mt-4 space-y-2 text-muted-foreground">
            <li>
              {controller.tradingName} —{" "}
              <a href={`mailto:${controller.email}`} className="hover:text-primary">
                {controller.email}
              </a>
            </li>
            <li>
              <a
                href={controller.supervisoryAuthority.url}
                className="hover:text-primary"
                rel="noopener noreferrer"
                target="_blank"
              >
                {controller.supervisoryAuthority.name}
              </a>
            </li>
          </ul>
        </section>
      </div>
    </Section>
  );
}
