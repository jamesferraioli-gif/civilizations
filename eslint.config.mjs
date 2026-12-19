import { builtinModules } from "node:module";
import js from "@eslint/js";
import nextPlugin from "@next/eslint-plugin-next";
import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

const webFiles = ["apps/web/**/*.{ts,tsx,js,jsx,mjs}"];

// ---------------------------------------------------------------------------
// Guards for the rules engine (packages/rules).
//
// The rules engine must stay a pure library: no database, network, filesystem,
// clock or global randomness. That is what lets the balance simulator and the
// replay tests run it anywhere, and what makes a resolved year reproducible.
// ---------------------------------------------------------------------------
const rulesSource = ["packages/rules/src/**/*.ts"];
const rulesTests = ["packages/rules/src/**/*.test.ts"];
// The only rules engine files where numbers may be written: the ruleset's starting
// values, and the fixed constants of the hash and random generator algorithms.
const numbersAllowed = [
  "packages/rules/src/ruleset-defaults.ts",
  "packages/rules/src/rng.ts",
  // Catalogues: data seeded into the database, not formulas.
  "packages/rules/src/skills/catalogue.ts",
  "packages/rules/src/goals/catalogue.ts",
  "packages/rules/src/politics/catalogue.ts",
  "packages/rules/src/eras/catalogue.ts",
  "packages/rules/src/situations/catalogue.ts",
  "packages/rules/src/situations/limits.ts",
  "packages/rules/src/year/cataclysm-events.ts",
  // Sentences for the chronicle: wording, not formulas.
  "packages/rules/src/chronicle/build.ts",
];

const pureMessage =
  "The rules engine must stay pure: no database, network, filesystem or other packages. " +
  "Pass what it needs in as arguments.";

const simulatorMessage =
  "The balance simulator plays worlds in memory: it must not import a database or HTTP module.";

const bannedPackages = [
  // Databases and queues
  "pg",
  "postgres",
  "drizzle-orm",
  "ioredis",
  "redis",
  "bullmq",
  // HTTP servers and clients
  "fastify",
  "express",
  "next",
  "undici",
  "axios",
  "node-fetch",
  // Node built-ins, bare form (the node: form is banned by pattern below)
  ...builtinModules.filter((name) => !name.startsWith("_")),
];

/** Local plugin: numbers in the rules engine must come from the ruleset. */
const civPlugin = {
  rules: {
    "no-numeric-literals": {
      meta: {
        type: "problem",
        docs: {
          description:
            "Disallow numeric literals other than 0, 1 and -1 in the rules engine, so every tunable number comes from the active ruleset.",
        },
        schema: [],
        messages: {
          literal:
            "Numeric literal {{raw}} in the rules engine. Tunable numbers must come from the " +
            "active ruleset: read it from the ruleset argument, and put its starting value in " +
            "ruleset-defaults.ts. Only 0, 1 and -1 may be written here.",
        },
      },
      create(context) {
        return {
          Literal(node) {
            if (typeof node.value !== "number") return;
            const parent = node.parent;
            // A literal type such as `type Tier = 1 | 2 | 3` is a shape, not a tunable.
            if (parent?.type === "TSLiteralType") return;
            const negative = parent?.type === "UnaryExpression" && parent.operator === "-";
            const value = negative ? -node.value : node.value;
            if (value === 0 || value === 1 || value === -1) return;
            context.report({
              node,
              messageId: "literal",
              data: { raw: negative ? `-${node.raw}` : node.raw },
            });
          },
        };
      },
    },
  },
};

export default tseslint.config(
  {
    ignores: [
      "**/node_modules/**",
      "**/dist/**",
      "**/.next/**",
      "**/next-env.d.ts",
      "packages/db/migrations/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  // Next.js and React rules apply to the web app only.
  {
    ...nextPlugin.configs["core-web-vitals"],
    files: webFiles,
    settings: { next: { rootDir: "apps/web" } },
  },
  { ...reactHooks.configs.flat.recommended, files: webFiles },
  {
    // The 3D scene is drawn by three.js, which works by changing its objects in
    // place once a frame: a material's colour, a mesh's position. That is how the
    // render loop is meant to be used, and it is all this one rule objects to.
    files: ["apps/web/components/worldview/scene/**/*.{ts,tsx}"],
    rules: { "react-hooks/immutability": "off" },
  },
  {
    rules: {
      "@typescript-eslint/consistent-type-imports": "error",
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
    },
  },
  // Rules engine: no impure imports, clock or global randomness.
  {
    files: rulesSource,
    ignores: rulesTests,
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: bannedPackages.map((name) => ({ name, message: pureMessage })),
          patterns: [
            {
              group: [
                "node:*",
                "@civ/*",
                "@upstash/*",
                "drizzle-orm/*",
                "pg-*",
                "fs/*",
                "dns/*",
                "stream/*",
                "timers/*",
                "next/*",
              ],
              message: pureMessage,
            },
          ],
        },
      ],
      "no-restricted-properties": [
        "error",
        {
          object: "Math",
          property: "random",
          message: "Use the seeded random generator passed in, so a year can be replayed.",
        },
        {
          object: "Date",
          property: "now",
          message: "Pass the time in as an argument, so a year can be replayed.",
        },
      ],
      "no-restricted-globals": [
        "error",
        { name: "process", message: pureMessage },
        { name: "fetch", message: pureMessage },
      ],
    },
  },
  // Balance simulator: it plays worlds in memory. No database, no network, no dice of its own.
  {
    files: ["packages/simulator/src/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            ...["pg", "postgres", "drizzle-orm", "ioredis", "redis", "bullmq", "@civ/db"].map(
              (name) => ({ name, message: simulatorMessage }),
            ),
            ...["fastify", "express", "next", "undici", "axios", "node-fetch"].map((name) => ({
              name,
              message: simulatorMessage,
            })),
            ...["http", "https", "http2", "net", "tls", "dgram", "dns"].flatMap((name) => [
              { name, message: simulatorMessage },
              { name: `node:${name}`, message: simulatorMessage },
            ]),
          ],
          patterns: [
            {
              group: ["drizzle-orm/*", "@civ/db/*", "pg-*", "@upstash/*", "next/*"],
              message: simulatorMessage,
            },
          ],
        },
      ],
      "no-restricted-properties": [
        "error",
        {
          object: "Math",
          property: "random",
          message: "Use the seeded generator, or two runs of the same seed will differ.",
        },
        {
          object: "Date",
          property: "now",
          message: "A report must not depend on when it was made.",
        },
      ],
      "no-restricted-globals": ["error", { name: "fetch", message: simulatorMessage }],
    },
  },
  // Rules engine: no hard-coded numbers outside the two files listed above.
  {
    files: rulesSource,
    ignores: [...rulesTests, ...numbersAllowed],
    plugins: { civ: civPlugin },
    rules: { "civ/no-numeric-literals": "error" },
  },
);
