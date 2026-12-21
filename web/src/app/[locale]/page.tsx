import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { isLocale, t, type Locale } from "@/i18n/config";
import { getDictionary } from "@/i18n/dictionaries";
import { home } from "@/content/pages";
import { classicCars } from "@/content/site";
import { complementsOf, listExperiences } from "@/lib/experience-catalogue";
import { getGooglePlaceReviews } from "@/lib/google-reviews";
import { Hero } from "@/components/hero";
import { Section, SectionHeading } from "@/components/section";
import { ExperienceCard } from "@/components/experience-card";
import { Testimonials } from "@/components/testimonials";
import { Scene } from "@/components/brand/scene";
import { FaqList } from "@/components/faq";
import { BookingButton } from "@/components/booking-button";
import { GoogleRatingLink } from "@/components/google-reviews";
import { JsonLd } from "@/components/json-ld";
import { organizationJsonLd, faqJsonLd } from "@/lib/jsonld";
import { alternates } from "@/lib/seo";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  return { alternates: alternates(locale, "home") };
}

/**
 * The catalogue is edited from the admin, so a build-time copy of it goes stale
 * the moment Rita adds an add-on. Re-rendering hourly keeps this page static and
 * fast while bounding how long the site can disagree with the catalogue; a
 * catalogue edit also revalidates every page explicitly (see the actions behind
 * `/admin/experiences`), so in practice the change is live immediately.
 */
export const revalidate = 3600;

export default async function HomePage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const l: Locale = locale;
  const dict = getDictionary(l);
  const experiences = await listExperiences();
  // Tours and add-ons sit in separate sections, so a guest can tell one from the other.
  const tours = experiences.filter((exp) => exp.kind === "signature");
  const faqTours = tours.filter((exp) => exp.faqs.length > 0);
  const addOns = complementsOf(experiences);
  // The rating shows only when Google gives one (see `lib/google-reviews.ts`).
  const google = await getGooglePlaceReviews();

  return (
    <>
      {/* The questions of every tour, as the FAQ below shows them; `faqJsonLd`
          returns null when no tour has a question on it. */}
      <JsonLd
        data={[
          organizationJsonLd(l),
          faqJsonLd(faqTours.flatMap((exp) => exp.faqs), l),
        ].filter((entry) => entry !== null)}
      />

      <Hero
        eyebrow={t(home.heroEyebrow, l)}
        title={t(home.heroTitle, l)}
        subtitle={t(home.heroSubtitle, l)}
        videoSrc="/images/video.mp4"
        poster="/images/fleet/vw-t3-van-field-sunset-hero.webp"
        posterAlt={l === "pt" ? "Cinco pessoas e um cão junto a uma carrinha VW T3 verde e branca, num campo ao pôr do sol" : "Five people and a dog around a green and white VW T3 van in a field at sunset"}
        edge="hills"
        cta={
          <>
            <div className="flex flex-col gap-2">
              <BookingButton locale={l} label={dict.cta.book} />
              {google.rating !== null && (
                <GoogleRatingLink locale={l} summary={google} onTerracotta />
              )}
            </div>
            <a
              href={`#experiencias`}
              className="inline-flex h-11 items-center justify-center rounded-md border border-white/40 px-6 text-sm font-medium text-white transition-colors hover:bg-white/10"
            >
              {dict.cta.viewExperiences}
            </a>
          </>
        }
      />

      {/* Classic cars strip. It has the page background, so the front hill of
          the hero edge becomes this strip. */}
      <div className="border-b border-border">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-center gap-x-8 gap-y-2 px-4 py-4 text-sm font-medium text-muted-foreground sm:px-6">
          {classicCars.map((car) => (
            <span key={car.id}>
              {car.model} · {car.year}
            </span>
          ))}
        </div>
      </div>

      {/* Intro: the story text, and the sunset scene next to it. The one scene of this page. */}
      <Section>
        <div className="grid items-center gap-10 md:grid-cols-2">
          <div>
            <SectionHeading title={t(home.introTitle, l)} />
            <div className="mt-6 space-y-6 text-lg text-muted-foreground">
              {t(home.intro, l).map((p, i) => (
                <p key={i}>{p}</p>
              ))}
            </div>
          </div>
          <Scene name="sunset" locale={l} />
        </div>
      </Section>

      {/* Experiences */}
      <Section muted edge="hills-both" className="scroll-mt-16">
        <div id="experiencias" className="scroll-mt-24" />
        <SectionHeading
          eyebrow={t(home.experiencesEyebrow, l)}
          title={t(home.experiencesTitle, l)}
          intro={t(home.experiencesIntro, l)}
        />
        <div className="mt-10 grid gap-6 sm:grid-cols-2">
          {tours.map((exp) => (
            <ExperienceCard key={exp.slug} experience={exp} locale={l} learnMore={dict.cta.learnMore} />
          ))}
        </div>
      </Section>

      {/* Add-ons — the same heading as `/experiencias`, under the tours. */}
      {addOns.length > 0 ? (
        <Section>
          <SectionHeading
            eyebrow={dict.labels.complement}
            title={t(home.addOnsTitle, l)}
            intro={t(home.addOnsIntro, l)}
          />
          <div className="mt-10 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {addOns.map((exp) => (
              <ExperienceCard key={exp.slug} experience={exp} locale={l} learnMore={dict.cta.learnMore} />
            ))}
          </div>
        </Section>
      ) : null}

      {/* Testimonials — real guests, their own words and their own photos.
          Copy only: no review/rating structured data (see the component). */}
      <Testimonials locale={l} />

      {/* FAQ: each tour's questions under its title, in catalogue order. */}
      {faqTours.length > 0 ? (
        <Section>
          <div className="max-w-3xl">
            <h2 className="text-2xl font-semibold sm:text-3xl">{dict.labels.faq}</h2>
            {faqTours.map((exp) => (
              <div key={exp.slug} className="mt-8">
                <h3 className="text-xl font-semibold">{t(exp.title, l)}</h3>
                <FaqList faqs={exp.faqs} locale={l} />
              </div>
            ))}
          </div>
        </Section>
      ) : null}

      {/* Closing CTA: one column per tour, each booking its own tour. */}
      {tours.length > 0 ? (
        <Section muted>
          <div className="mx-auto grid max-w-5xl gap-12 sm:grid-cols-2">
            {tours.map((exp) => (
              <div key={exp.slug} className="flex flex-col text-center">
                <h2 className="text-3xl font-semibold sm:text-4xl">{t(exp.title, l)}</h2>
                <p className="mt-4 text-lg text-muted-foreground">{t(exp.tagline, l)}</p>
                <div className="mt-auto flex justify-center gap-3 pt-8">
                  <BookingButton locale={l} label={dict.cta.book} tour={exp.slug} />
                </div>
              </div>
            ))}
          </div>
        </Section>
      ) : null}
    </>
  );
}
