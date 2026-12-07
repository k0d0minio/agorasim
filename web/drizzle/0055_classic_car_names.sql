-- ---------------------------------------------------------------------------
-- JAM-707: the Rural Saloia highlight names each car as the rest of the site
-- does — Citroën 2CV, Renault 4L, Fiat 600, Volkswagen T3 (`FLEET` in
-- `src/lib/fleet.ts`, `classicCars` in `src/content/site.ts`). The same copy
-- ships in `src/content/experiences.ts`.
--
-- Guarded, as `0048_modern_van.sql` is: each language's highlight is replaced
-- only where the old "(2CV, R4, Fiat 600 ou T3)" text is still in place. A
-- highlight Diogo & Rita have since rewritten at /admin/experiences stays as
-- they wrote it. The other highlights keep their order.
-- ---------------------------------------------------------------------------
UPDATE "experiences" SET
  "highlights" = jsonb_set("highlights", '{pt}', (
    SELECT jsonb_agg(
      CASE
        WHEN "h" #>> '{}' = 'Passeio em carro clássico (2CV, R4, Fiat 600 ou T3)'
        THEN to_jsonb('Passeio em carro clássico (Citroën 2CV, Renault 4L, Fiat 600 ou Volkswagen T3)'::text)
        ELSE "h"
      END
      ORDER BY "position"
    )
    FROM jsonb_array_elements("experiences"."highlights" -> 'pt') WITH ORDINALITY AS "item"("h", "position")
  )),
  "updated_at" = now()
WHERE "slug" = 'rural-saloia'
  AND "highlights" -> 'pt' @> '["Passeio em carro clássico (2CV, R4, Fiat 600 ou T3)"]'::jsonb;--> statement-breakpoint
UPDATE "experiences" SET
  "highlights" = jsonb_set("highlights", '{en}', (
    SELECT jsonb_agg(
      CASE
        WHEN "h" #>> '{}' = 'Ride in a classic car (2CV, R4, Fiat 600 or T3)'
        THEN to_jsonb('Ride in a classic car (Citroën 2CV, Renault 4L, Fiat 600 or Volkswagen T3)'::text)
        ELSE "h"
      END
      ORDER BY "position"
    )
    FROM jsonb_array_elements("experiences"."highlights" -> 'en') WITH ORDINALITY AS "item"("h", "position")
  )),
  "updated_at" = now()
WHERE "slug" = 'rural-saloia'
  AND "highlights" -> 'en' @> '["Ride in a classic car (2CV, R4, Fiat 600 or T3)"]'::jsonb;
