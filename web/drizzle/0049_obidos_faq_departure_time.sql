-- ---------------------------------------------------------------------------
-- "A que horas parte a experiência Óbidos e Aldeias Medievais?" names 11:00.
--
-- Diogo, 2026-11-27: Óbidos departs at 11:00. The answer said the exact time
-- came by email or WhatsApp after booking. It now gives the morning's 11:00;
-- the afternoon, for which no hour has been given, still says the time
-- follows (JAM-694). The same copy ships in `src/content/experiences.ts`,
-- which is what the site renders when this table cannot be read, and the hours
-- are those of `src/content/logistics.ts`. `src/content/experiences.test.ts`
-- holds the three equal.
--
-- Guarded, as `0037_faq_seats_per_car.sql` is: the answer is replaced only
-- where the seeded "confirmada por email" answer is still in place. An answer
-- that Diogo & Rita have since rewritten at /admin/experiences stays as they
-- wrote it. The other questions keep their order.
-- ---------------------------------------------------------------------------
UPDATE "experiences" SET
  "faqs" = (
    SELECT jsonb_agg(
      CASE
        WHEN "faq" -> 'question' ->> 'pt' = 'A que horas parte a experiência Óbidos e Aldeias Medievais?'
          AND "faq" -> 'answer' ->> 'pt' LIKE '%a hora exata desta rota é confirmada por email ou WhatsApp depois da reserva%'
        THEN jsonb_set("faq", '{answer}', '{"pt":"A partida da manhã é às 11h00, do ponto de encontro na Alameda Cardeal Cerejeira. Se reservar uma partida de tarde, a hora exata segue por email ou WhatsApp depois da reserva.","en":"The morning departure leaves at 11:00, from the meeting point on Alameda Cardeal Cerejeira. If you book an afternoon departure, the exact time follows by email or WhatsApp after you book."}'::jsonb)
        ELSE "faq"
      END
      ORDER BY "position"
    )
    FROM jsonb_array_elements("experiences"."faqs") WITH ORDINALITY AS "item"("faq", "position")
  ),
  "updated_at" = now()
WHERE "slug" = 'obidos-medieval-villages'
  AND "faqs"::text LIKE '%a hora exata desta rota é confirmada por email ou WhatsApp depois da reserva%';
