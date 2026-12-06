-- ---------------------------------------------------------------------------
-- JAM-692: the modern van, and two drivers for 14 guests.
--
-- Diogo (13/11 and 27/11): the VW T3 takes 8 guests with one driver; when it
-- is full or booked privately, the second driver takes the 6-seat modern van.
-- Two drivers carry 14. `FLEET` in `src/lib/fleet.ts` holds the van, and a
-- booking's `vehicle_class` can now name it.
-- ---------------------------------------------------------------------------
ALTER TYPE "public"."vehicle_class" ADD VALUE 'modern-van' BEFORE 'touring';--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- "Quantas pessoas podem participar?" gives the van's 6 seats and the 14 in
-- all. The same copy ships in `src/content/experiences.ts`;
-- `src/content/experiences.test.ts` holds the two equal.
--
-- Guarded, as `0037_faq_seats_per_car.sql` is: the answer is replaced only
-- where 0037's answer is still in place. An answer Diogo & Rita have since
-- rewritten at /admin/experiences stays as they wrote it.
-- ---------------------------------------------------------------------------
UPDATE "experiences" SET
  "faqs" = (
    SELECT jsonb_agg(
      CASE
        WHEN "faq" -> 'question' ->> 'pt' = 'Quantas pessoas podem participar?'
          AND "faq" -> 'answer' ->> 'pt' = 'Depende do carro. O Citroën 2CV leva até 3 pessoas, o Renault 4L até 3, o Fiat 600 até 3 e a carrinha Volkswagen T3 até 8. Todos contam para os lugares, incluindo bebés. Para grupos com mais de 8 pessoas, fale connosco.'
        THEN jsonb_set("faq", '{answer}', '{"pt":"Depende do carro. O Citroën 2CV leva até 3 pessoas, o Renault 4L até 3, o Fiat 600 até 3 e a carrinha Volkswagen T3 até 8. Com a T3 cheia, o segundo condutor leva até mais 6 numa carrinha moderna: até 14 pessoas por partida, com os dois condutores. Todos contam para os lugares, incluindo bebés. Para grupos com mais de 14 pessoas, fale connosco.","en":"It depends on the car. The Citroën 2CV seats up to 3 guests, the Renault 4L up to 3, the Fiat 600 up to 3 and the Volkswagen T3 van up to 8. When the T3 is full, our second driver takes up to 6 more in a modern van: up to 14 guests per departure, with both drivers. Everyone counts towards the seats, infants included. For groups of more than 14, contact us."}'::jsonb)
        ELSE "faq"
      END
      ORDER BY "position"
    )
    FROM jsonb_array_elements("experiences"."faqs") WITH ORDINALITY AS "item"("faq", "position")
  ),
  "updated_at" = now()
WHERE "slug" = 'rural-saloia'
  AND "faqs"::text LIKE '%Para grupos com mais de 8 pessoas, fale connosco.%';
