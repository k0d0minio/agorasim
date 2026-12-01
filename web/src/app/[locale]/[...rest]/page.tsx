import { notFound } from "next/navigation";

/**
 * Catch-all for an address under a locale that matches no route
 * (`/pt/nao-existe`, `/en/nada/mais`). Without it, Next answers such an
 * address with its built-in English 404, because the app has no root
 * `not-found.tsx`: `[locale]/layout.tsx` is the root layout. Calling
 * `notFound()` here hands the request to `[locale]/not-found.tsx`, inside the
 * locale layout, so the guest gets the brand 404 with the header and footer.
 *
 * The call comes first, before any `await`, so the 404 status is set before
 * `loading.tsx` can start a stream (see its Status Codes note).
 */
export default function UnknownPage(): never {
  notFound();
}
