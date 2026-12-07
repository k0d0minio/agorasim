-- ---------------------------------------------------------------------------
-- Thirteen and fourteen adults can book Rural Saloia and Óbidos (JAM-701).
--
-- `0012_real_prices_two_tours.sql` seeded both price lists to end at twelve
-- adults; the fleet seats fourteen (`MAX_PARTY_ONLINE`). Private Rural Saloia
-- keeps €700 for exactly twelve and gains €750 for thirteen and €800 for
-- fourteen; the per-adult bands run to fourteen at the same rates. The same
-- price list ships in `src/content/experiences.ts`, which the site renders
-- when this table cannot be read.
--
-- Every statement is guarded. Diogo & Rita edit the catalogue in
-- /admin/experiences: a row whose figures are no longer the seeded ones keeps
-- what they chose.
-- ---------------------------------------------------------------------------
UPDATE "experiences" SET
  "pricing" = jsonb_set("pricing", '{public,tiers,1,maxAdults}', '14'::jsonb),
  "updated_at" = now()
WHERE "slug" = 'rural-saloia'
  AND "pricing"->'public'->'tiers'->1->>'maxAdults' = '12'
  AND "pricing"->'public'->'tiers'->1->>'perAdultCents' = '5800';--> statement-breakpoint
UPDATE "experiences" SET
  "pricing" = jsonb_set(
    "pricing",
    '{private,tiers}',
    ("pricing"->'private'->'tiers') || '[{"minAdults":13,"maxAdults":13,"groupCents":75000},{"minAdults":14,"maxAdults":14,"groupCents":80000}]'::jsonb
  ),
  "updated_at" = now()
WHERE "slug" = 'rural-saloia'
  AND "pricing"->'private'->'tiers'->-1->>'maxAdults' = '12'
  AND "pricing"->'private'->'tiers'->-1->>'groupCents' = '70000';--> statement-breakpoint
UPDATE "experiences" SET
  "pricing" = jsonb_set("pricing", '{public,tiers,0,maxAdults}', '14'::jsonb),
  "updated_at" = now()
WHERE "slug" = 'obidos-medieval-villages'
  AND "pricing"->'public'->'tiers'->0->>'maxAdults' = '12'
  AND "pricing"->'public'->'tiers'->0->>'perAdultCents' = '10000';--> statement-breakpoint
UPDATE "experiences" SET
  "pricing" = jsonb_set("pricing", '{private,tiers,1,maxAdults}', '14'::jsonb),
  "updated_at" = now()
WHERE "slug" = 'obidos-medieval-villages'
  AND "pricing"->'private'->'tiers'->1->>'maxAdults' = '12'
  AND "pricing"->'private'->'tiers'->1->>'perAdultCents' = '11000';
