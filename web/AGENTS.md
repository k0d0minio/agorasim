<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Committed images stay under the upload bar

The upload field in `/admin/experiences` rejects anything over `EXPERIENCE_IMAGE_MAX_BYTES`
(~5 MB, `web/src/lib/experience-images.ts`). A file committed straight to
`web/public/images/` skips that check, so keep every committed image under the same bar —
every CI checkout and Vercel build pulls the whole tree.
