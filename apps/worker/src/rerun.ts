import { loadEnv } from "@civ/config";
import { createDb, listActiveWorlds } from "@civ/db";
import { buildRegistry } from "./registry";
import { rerunYear } from "./resolve-year";

// Reruns a year that failed, from the Render Shell of the API service:
//   node apps/worker/dist/rerun.js                  the active world's current year
//   node apps/worker/dist/rerun.js <year>           that year of the active world
//   node apps/worker/dist/rerun.js <world id> <year>
// A year that finished is never resolved twice: rerunning it only reports
// "already_finished". See docs/runbook.md.
export interface RerunTarget {
  worldId: number | null;
  year: number | null;
}

export function parseRerunArgs(args: string[]): RerunTarget | null {
  if (args.length > 2) return null;
  const numbers = args.map((arg) => (/^\d+$/.test(arg) ? Number(arg) : NaN));
  if (numbers.some((n) => !Number.isSafeInteger(n))) return null;
  if (numbers.length === 2) {
    const [worldId, year] = numbers as [number, number];
    return worldId >= 1 ? { worldId, year } : null;
  }
  return { worldId: null, year: numbers[0] ?? null };
}

async function main(): Promise<number> {
  const parsed = parseRerunArgs(process.argv.slice(2));
  if (!parsed) {
    console.error("Usage: node apps/worker/dist/rerun.js [[<world id>] <year>]");
    return 2;
  }
  const env = loadEnv();
  const { db, close } = createDb(env.databaseUrl, { max: 2 });
  const log = (entry: Record<string, unknown>) => console.log(JSON.stringify(entry));
  try {
    let { worldId, year } = parsed;
    if (worldId === null) {
      const [active] = await listActiveWorlds(db);
      if (!active) {
        console.error("There is no active world.");
        return 1;
      }
      worldId = active.id;
      year ??= active.year;
    }
    if (year === null) {
      console.error("Give the year to rerun.");
      return 2;
    }
    const result = await rerunYear(
      { db, registry: buildRegistry(), log, bots: true, situations: true },
      worldId,
      year,
    );
    console.log(JSON.stringify({ event: "worker.rerun", ...result, steps: undefined }));
    return result.status === "resolved" || result.status === "already_finished" ? 0 : 1;
  } finally {
    await close();
  }
}

if (process.argv[1]?.endsWith("rerun.js") || process.argv[1]?.endsWith("rerun.ts")) {
  main().then(
    (code) => process.exit(code),
    (error: unknown) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exit(1);
    },
  );
}
