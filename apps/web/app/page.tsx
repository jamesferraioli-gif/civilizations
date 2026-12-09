import { loadWebEnv, nextDeadline } from "@civ/config";
import Link from "next/link";
import { getMe } from "../lib/api";

// Rendered per request: the page reports live API status, which must never be cached.
export const dynamic = "force-dynamic";

interface ApiHealth {
  status: string;
  commit: string;
  database: { ok: boolean };
  ruleset?: { version: number | null };
}

async function getApiHealth(apiUrl: string): Promise<ApiHealth | null> {
  try {
    const response = await fetch(`${apiUrl}/health`, {
      cache: "no-store",
      signal: AbortSignal.timeout(3000),
    });
    return (await response.json()) as ApiHealth;
  } catch {
    return null;
  }
}

export default async function HomePage() {
  const env = loadWebEnv();
  const health = await getApiHealth(env.apiUrl);
  const deadline = nextDeadline(new Date());
  const me = await getMe();

  const rows: [string, string][] = [
    ["Environment", env.appEnv],
    ["Web commit", env.gitCommit],
    ["API", health ? health.status : "unreachable"],
    ["API commit", health?.commit ?? "unknown"],
    ["Database", health ? (health.database.ok ? "ok" : "unreachable") : "unknown"],
    ["Ruleset version", health?.ruleset?.version != null ? String(health.ruleset.version) : "none"],
    ["Next deadline (UTC)", deadline.toISOString()],
  ];

  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center gap-8 px-6 py-16">
      <header className="space-y-2">
        <h1 className="text-4xl font-semibold tracking-tight">Civilizations</h1>
        <p className="text-stone-400">One shared civilization. One action a day.</p>
        <p>
          {me ? (
            <Link href={me.hasLineage ? "/home" : "/lineage/new"} className="underline">
              Continue as {me.email}
            </Link>
          ) : (
            <Link href="/sign-in" className="underline">
              Sign in
            </Link>
          )}
        </p>
      </header>

      <section aria-labelledby="status-heading" className="rounded-lg border border-stone-800 p-5">
        <h2
          id="status-heading"
          className="mb-3 text-sm font-medium uppercase tracking-wide text-stone-400"
        >
          System status
        </h2>
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
          {rows.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-stone-400">{label}</dt>
              <dd className="font-mono">{value}</dd>
            </div>
          ))}
        </dl>
      </section>
    </main>
  );
}
