import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono, Fraunces } from "next/font/google";
import "../globals.css";
import { getCurrentUser } from "@/lib/admin-auth";
import { AdminViewerProvider } from "@/components/admin/admin-user-context";
import { RequestButton } from "@/components/request-button/RequestButton";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });
const fraunces = Fraunces({
  variable: "--font-fraunces",
  subsets: ["latin"],
  display: "swap",
});

export const metadata: Metadata = {
  title: "Agorasim · Painel",
  // The admin area is private: keep it out of every crawler's index.
  robots: { index: false, follow: false },
  // Installable PWA. The manifest lives outside /admin so the auth proxy never
  // gates it (manifest fetches are credential-less); start_url/scope point back
  // at /admin.
  manifest: "/admin-manifest.webmanifest",
  // The iOS home-screen label. Kept to the manifest's `short_name` so the
  // installed icon reads the same on both platforms — iOS truncates anything
  // longer than about a dozen characters under the icon anyway.
  appleWebApp: { capable: true, title: "Agorasim", statusBarStyle: "default" },
  icons: { apple: "/icons/admin-apple-touch-icon.png" },
};

export const viewport: Viewport = {
  // Matches --background in globals.css so the installed app chrome blends in.
  // A single value is correct: there is deliberately no dark theme (see globals.css).
  themeColor: "#F3E9D5",
  // Let the bottom toolbar extend under the iOS home indicator (safe-area).
  viewportFit: "cover",
  // On Android, resize the layout viewport when the keyboard opens so sticky
  // form-action bars rise above it. Safari ignores this (WebKit #259770) — the
  // iOS answer is in-flow action bars, see the spec §5 V4.
  interactiveWidget: "resizes-content",
};

/**
 * Root shell for the admin area. Deliberately monolingual — Portuguese, per
 * `docs/decisions.md` § Decisions — and stripped of the public site chrome: it sits outside `[locale]` and is
 * gated by `proxy.ts`.
 * The per-page dashboard chrome (sidebar/topbar) lives in `AdminShell`, so the
 * login screen can opt out of it.
 *
 * The signed-in operator is resolved once, here, and published to the client
 * chrome — see `admin-user-context.tsx` for why that is presentation and not
 * authorization. On the login screen it resolves to `null`, which is correct
 * rather than an error.
 */
export default async function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await getCurrentUser();

  return (
    <html
      lang="pt"
      // The scroll padding keeps a focused or anchored element from being
      // scrolled underneath the sticky header or the bottom toolbar
      // (WCAG 2.4.11 Focus Not Obscured).
      className={`${geistSans.variable} ${geistMono.variable} ${fraunces.variable} scroll-pt-[calc(3.5rem+env(safe-area-inset-top))] scroll-pb-[calc(8.5rem+env(safe-area-inset-bottom))] md:scroll-pb-[calc(5rem+env(safe-area-inset-bottom))]`}
    >
      {/* dvh, not vh/screen: classic vh is the *largest* mobile viewport and
          overflows behind browser chrome when the URL bar is showing. */}
      <body className="min-h-dvh antialiased">
        <AdminViewerProvider
          viewer={
            user
              ? { id: user.id, name: user.name, email: user.email, role: user.role }
              : null
          }
        >
          {children}
        </AdminViewerProvider>
        {/* The BAXTER request button: UAT and local only. The user id leaves the server as a hash. */}
        <RequestButton
          user={user ? { signedIn: true, role: user.role, id: user.id } : { signedIn: false }}
        />
      </body>
    </html>
  );
}
