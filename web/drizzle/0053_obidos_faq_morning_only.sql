-- ---------------------------------------------------------------------------
-- "A que horas parte a experiência Óbidos e Aldeias Medievais?" names only the
-- morning departure.
--
-- Óbidos is sold on its 11:00 morning departure only (JAM-702), so the answer
-- keeps its first sentence and drops the one about an afternoon departure. The
-- same copy ships in `src/content/experiences.ts`, which is what the site
-- renders when this table cannot be read; `src/content/experiences.test.ts`
-- holds the two equal.
--
-- Guarded, as `0049_obidos_faq_departure_time.sql` is: the answer is replaced
-- only where 0049's answer, in both languages, is still in place. An answer that Diogo & Rita have
-- since rewritten at /admin/experiences stays as they wrote it. The other
-- questions keep their order.
-- ---------------------------------------------------------------------------
UPDATE "experiences" SET
  "faqs" = (
    SELECT jsonb_agg(
      CASE
        WHEN "faq" -> 'question' ->> 'pt' = 'A que horas parte a experiência Óbidos e Aldeias Medievais?'
          AND "faq" -> 'answer' ->> 'pt' = 'A partida da manhã é às 11h00, do ponto de encontro na Alameda Cardeal Cerejeira. Se reservar uma partida de tarde, a hora exata segue por email ou WhatsApp depois da reserva.'
          AND "faq" -> 'answer' ->> 'en' = 'The morning departure leaves at 11:00, from the meeting point on Alameda Cardeal Cerejeira. If you book an afternoon departure, the exact time follows by email or WhatsApp after you book.'
        THEN jsonb_set("faq", '{answer}', '{"pt":"A partida da manhã é às 11h00, do ponto de encontro na Alameda Cardeal Cerejeira.","en":"The morning departure leaves at 11:00, from the meeting point on Alameda Cardeal Cerejeira."}'::jsonb)
        ELSE "faq"
      END
      ORDER BY "position"
    )
    FROM jsonb_array_elements("experiences"."faqs") WITH ORDINALITY AS "item"("faq", "position")
  ),
  "updated_at" = now()
WHERE "slug" = 'obidos-medieval-villages'
  AND "faqs"::text LIKE '%Se reservar uma partida de tarde, a hora exata segue por email ou WhatsApp depois da reserva.%';
