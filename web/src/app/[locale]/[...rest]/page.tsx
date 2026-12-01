import { notFound } from "next/navigation";

/**
 * Catch-all for an address under a locale that matches no route
 * (`/pt/nao-existe`, `/en/nada/mais`). Without it, Next answers such an
 * address with its built-in English 404, because the app has no root
 * `not-found.tsx`: `[locale]/layout.tsx` is the root layout. Calling
 * `notFound()` here hands the request to `[locale]/not-found.tsx`, inside the
 * locale layout, so the guest gets the brand 404 with the header and footer.
 *
 * The empty `generateStaticParams` makes each address render statically the
 * first time it is visited, as the slug pages do. A dynamic render streams
 * under `loading.tsx` and can no longer set the status, so the brand 404 went
 * out as a 200 (a soft 404). A static render answers 404.
 */
export function generateStaticParams() {
  return [];
}

export default function UnknownPage(): never {
  notFound();
}
