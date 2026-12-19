import type { Metadata } from "next";
import type { ReactNode } from "react";
import { loadWebEnv } from "@civ/config";
import { ErrorTracking } from "../components/error-tracking";
import { KeepSignedIn } from "../components/keep-signed-in";
import { LegalLinks } from "../components/legal/legal-page";
import "./globals.css";

export const metadata: Metadata = {
  title: "Civilizations",
  description: "One shared civilization. One action a day.",
};

/** What the browser needs to report errors; nothing when the environment is incomplete. */
function errorTrackingSettings() {
  try {
    const env = loadWebEnv();
    return { dsn: env.sentryDsn, release: env.gitCommit, environment: env.appEnv };
  } catch {
    return { dsn: null, release: "unknown", environment: "unknown" };
  }
}

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-stone-950 text-stone-100 antialiased">
        <ErrorTracking {...errorTrackingSettings()} />
        <KeepSignedIn />
        {children}
        <LegalLinks />
      </body>
    </html>
  );
}
