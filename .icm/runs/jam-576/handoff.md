# Handoff jam-576

## Cause

The root layout `web/src/app/[locale]/layout.tsx` called `notFound()` for a first segment that is not a locale, and no route caught an unknown address under a locale. The app has no root `not-found.tsx`, so both cases got the built-in English 404 of Next.js.

## Correction

- `web/src/app/[locale]/[...rest]/page.tsx`: a catch-all that calls `notFound()`. An unknown address under `/pt/` or `/en/` gets `[locale]/not-found.tsx`, the brand 404.
- `web/src/app/[locale]/layout.tsx`: a first segment that is not a locale no longer stops the layout. The layout renders the chrome in `pt`. Each page and the catch-all check the locale and call `notFound()`, so the brand 404 shows.
- `global-not-found.js` was not used: it does not catch a `notFound()` of the root layout.

## Next action

The operator tests the preview, then ticks Ready to merge.

## How to test

On the preview, open `/pt/nao-existe`, `/en/nada` and `/nao-existe`. Each page shows the header, the footer and the brand 404 with the van and the dog and the bilingual text of JAM-484, not the white English page. The header and the footer are in the language of the address. `/pt/privacy` still goes to `/pt/privacidade`.

## Blockers

- none

## Do not touch

- none
