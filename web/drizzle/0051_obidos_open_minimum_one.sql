-- ---------------------------------------------------------------------------
-- One adult can book an Óbidos open departure (JAM-699).
--
-- `0012_real_prices_two_tours.sql` seeded the Óbidos open group with a minimum
-- of two adults, twice: the departure's own `minAdults`, and a first price tier
-- that starts at two. Diogo said on 13/11 that "the minimum can be 1 person".
-- The same price list ships in `src/content/experiences.ts`, which the site
-- renders when this table cannot be read.
--
-- Both statements are guarded. Diogo & Rita edit the catalogue in
-- /admin/experiences: a row whose figures are no longer the seeded two keeps
-- what they chose.
-- ---------------------------------------------------------------------------
UPDATE "experiences" SET
  "pricing" = "pricing" #- '{public,minAdults}',
  "updated_at" = now()
WHERE "slug" = 'obidos-medieval-villages'
  AND "pricing"->'public'->>'minAdults' = '2';--> statement-breakpoint
UPDATE "experiences" SET
  "pricing" = jsonb_set("pricing", '{public,tiers,0,minAdults}', '1'::jsonb),
  "updated_at" = now()
WHERE "slug" = 'obidos-medieval-villages'
  AND "pricing"->'public'->'tiers'->0->>'minAdults' = '2';
