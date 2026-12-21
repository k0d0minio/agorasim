-- ---------------------------------------------------------------------------
-- Diogo's new photographs for Rural Saloia (the picnic at the stone table) and
-- Óbidos & Medieval Villages (Rita on the cobbled lane). The same files and
-- alt text ship in `src/content/experiences.ts`, which is what the site renders
-- when this table cannot be read.
--
-- Both statements are guarded, as `0014_obidos_truth.sql` is: the photograph is
-- repointed only where the old seed path is still in place. The catalogue is
-- edited from /admin/experiences, and a photograph Diogo & Rita have since
-- chosen for themselves stays as they chose it.
-- ---------------------------------------------------------------------------
UPDATE "experiences" SET
  "image" = '/images/rural-saloia/picnic-stone-table-village.webp',
  "image_alt" = '{"pt":"Quatro pessoas à volta de uma mesa de pedra a pôr um cesto de piquenique, sumo e queijo, numa aldeia caiada","en":"Four people at a stone table laying out a hamper, juice and cheese in a whitewashed village"}'::jsonb,
  "updated_at" = now()
WHERE "slug" = 'rural-saloia'
  AND "image" = '/images/fleet/citroen-2cv-agorasim-door-detail.jpg';--> statement-breakpoint
UPDATE "experiences" SET
  "image" = '/images/obidos-medieval-villages/rita-cobbled-lane-walking.webp',
  "image_alt" = '{"pt":"Uma mulher de costas a caminhar por uma rua de calçada em Óbidos, com o vale ao fundo","en":"A woman from behind walking down a cobbled lane in Óbidos with the valley beyond"}'::jsonb,
  "updated_at" = now()
WHERE "slug" = 'obidos-medieval-villages'
  AND "image" = '/images/obidos-medieval-villages/obidos-street-flowers.jpg';
