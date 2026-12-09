import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

// Proves the lint guards that keep the rules engine pure and free of hard-coded
// numbers. Each case lints a snippet as if it were a file at the given path.
const root = fileURLToPath(new URL("../../..", import.meta.url));
const eslint = new ESLint({ cwd: root });

async function ruleIds(code: string, file = "packages/rules/src/example.ts"): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath: join(root, file) });
  return (result?.messages ?? []).map((message) => message.ruleId ?? "parse-error");
}

describe("rules engine lint guards", { timeout: 60_000 }, () => {
  it.each(["pg", "fastify", "ioredis", "node:fs", "fs", "postgres", "drizzle-orm", "@civ/db"])(
    "rejects an import of %s",
    async (name) => {
      const ids = await ruleIds(`import * as banned from "${name}";\nexport const x = banned;\n`);
      expect(ids).toContain("no-restricted-imports");
    },
  );

  it("rejects the clock and global randomness", async () => {
    const ids = await ruleIds(
      "export const roll = () => Math.random();\nexport const now = () => Date.now();\n",
    );
    expect(ids.filter((id) => id === "no-restricted-properties")).toHaveLength(2);
  });

  it("rejects a hard-coded number in a function body", async () => {
    const ids = await ruleIds(
      "export function multiplier(missed: number) {\n  return 2 ** missed;\n}\n",
    );
    expect(ids).toEqual(["civ/no-numeric-literals"]);
  });

  it("rejects hard-coded decimals, negatives and module-level constants", async () => {
    const ids = await ruleIds(
      "export const CHANCE = 0.008;\nexport const floor = (x: number) => Math.max(x, -5);\n",
    );
    expect(ids).toEqual(["civ/no-numeric-literals", "civ/no-numeric-literals"]);
  });

  it("allows 0, 1 and -1", async () => {
    const ids = await ruleIds(
      "export const sign = (x: number) => (x > 0 ? 1 : x < 0 ? -1 : 0);\n" +
        "export const next = (i: number) => i + 1;\n",
    );
    expect(ids).toEqual([]);
  });

  it("allows numbers in the ruleset defaults, the random generator and tests", async () => {
    const code = "export const cataclysmChance = 0.008;\n";
    expect(await ruleIds(code, "packages/rules/src/ruleset-defaults.ts")).toEqual([]);
    expect(await ruleIds(code, "packages/rules/src/rng.ts")).toEqual([]);
    expect(await ruleIds(code, "packages/rules/src/example.test.ts")).toEqual([]);
  });

  it("rejects numbers in the ruleset schema, where only 0 and 1 bounds belong", async () => {
    const code = "export const cap = 0.9;\n";
    expect(await ruleIds(code, "packages/rules/src/ruleset/schema.ts")).toEqual([
      "civ/no-numeric-literals",
    ]);
  });

  it("leaves other packages free to use numbers and servers", async () => {
    const ids = await ruleIds(
      'import Fastify from "fastify";\nexport const app = Fastify();\nexport const port = 4000;\n',
      "apps/api/src/example.ts",
    );
    expect(ids).toEqual([]);
  });

  it("keeps the rules package free of workspace and impure dependencies", () => {
    const manifest = JSON.parse(
      readFileSync(join(root, "packages/rules/package.json"), "utf8"),
    ) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    // zod validates data and does no input or output, so it is the one runtime
    // dependency allowed. Anything else needs a deliberate change to this list.
    expect(Object.keys(manifest.dependencies ?? {})).toEqual(["zod"]);
    const workspaceDeps = Object.keys(manifest.devDependencies ?? {}).filter((name) =>
      name.startsWith("@civ/"),
    );
    expect(workspaceDeps).toEqual([]);
  });
});
