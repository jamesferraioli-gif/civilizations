import { describe, expect, it } from "vitest";
import {
  CHRONICLE_KINDS,
  type ChronicleInput,
  RULESET_DEFAULTS,
  type Ruleset,
  buildEntries,
  causeWords,
  isThousandYearRecord,
  rulesetSchema,
} from "./index";

const ruleset: Ruleset = RULESET_DEFAULTS;
const NAMES = new Map([
  [1, "Ash"],
  [2, "Birch"],
  [3, "Cedar"],
  [4, "Dune"],
]);
const input = (changes: Partial<ChronicleInput> = {}): ChronicleInput => ({
  year: 40,
  era: {
    before: 2,
    after: 2,
    names: new Map([
      [1, "Stone Age"],
      [2, "Agricultural"],
      [3, "Bronze Age"],
    ]),
  },
  attrition: null,
  cataclysm: null,
  cataclysmCount: null,
  deaths: [],
  discoveries: [],
  completedProjects: [],
  notable: [],
  lineageNames: NAMES,
  regionNames: new Map([
    [1, "Homeland"],
    [2, "Far Shore"],
  ]),
  homelandId: 1,
  ...changes,
});
const dieOff = (living: number, deaths: number) => ({
  triggers: [],
  expectedToll: 0.2,
  luck: 1.1,
  finalToll: 0.22,
  factors: {
    triggers: [{ trigger: "density" as const, imbalance: 1.4, expectedToll: 0.2 }],
    living,
    deaths,
    selections: [{ characterId: 9, risk: 0.3, roll: 0.1, died: true }],
  },
});
const death = (lineageId: number, cause: string) => ({
  characterId: lineageId * 10,
  lineageId,
  cause,
  regionId: 1,
  age: 20 + lineageId,
});
const kinds = (entries: { kind: string }[]) => entries.map((entry) => entry.kind);

describe("the chronicle's entries", () => {
  it("knows eight kinds of entry", () => {
    expect([...CHRONICLE_KINDS]).toEqual([
      "era_change",
      "regression",
      "die_off",
      "cataclysm",
      "death",
      "discovery",
      "project_credit",
      "notable_life",
    ]);
  });

  it("writes nothing for a year in which nothing happened", () => {
    expect(buildEntries(input(), ruleset)).toEqual({ entries: [], monuments: [] });
  });

  it("records an era change and a regression with the year and both era names", () => {
    const up = buildEntries(input({ era: { ...input().era, after: 3 } }), ruleset).entries;
    expect(up).toHaveLength(1);
    expect(up[0]).toMatchObject({
      kind: "era_change",
      data: { fromEra: 2, fromName: "Agricultural", toEra: 3, toName: "Bronze Age" },
    });
    expect(up[0]!.text).toBe(
      "Year 40: the civilization entered the Bronze Age era, leaving the Agricultural.",
    );
    const down = buildEntries(input({ era: { ...input().era, after: 1 } }), ruleset).entries;
    expect(down[0]).toMatchObject({
      kind: "regression",
      data: { fromName: "Agricultural", toName: "Stone Age" },
    });
    expect(down[0]!.text).toContain("fell back from the Agricultural era to the Stone Age");
  });

  it("records a die-off with its calculation, and none of who was weighed how", () => {
    const { entries } = buildEntries(
      input({ attrition: dieOff(100, 22), deaths: [death(1, "attrition")] }),
      ruleset,
    );
    const entry = entries.find((candidate) => candidate.kind === "die_off")!;
    expect(entry.data).toEqual({
      factors: [{ trigger: "density", imbalance: 1.4, expectedToll: 0.2 }],
      expectedToll: 0.2,
      luck: 1.1,
      finalToll: 0.22,
      living: 100,
      deaths: 22,
    });
    expect(entry.text).toBe(
      "Year 40: a die-off took 22 of 100, brought on by crowding and disease. Expected toll 20%; it took 22%.",
    );
    expect(JSON.stringify(entry)).not.toMatch(/selections|roll|risk|characterId/);
  });

  it("records a cataclysm with where it struck and what it took", () => {
    const { entries } = buildEntries(
      input({
        cataclysm: {
          tier: "major",
          type: "great_flood",
          tollPct: 0.18,
          regionIds: [1, 2],
          effectYears: 3,
        },
        cataclysmCount: { living: 200, deaths: 36 },
      }),
      ruleset,
    );
    expect(entries[0]).toMatchObject({
      kind: "cataclysm",
      eventRef: "great_flood",
      data: {
        type: "great_flood",
        name: "Great flood",
        tier: "major",
        regionIds: [1, 2],
        living: 200,
        deaths: 36,
      },
    });
    expect(entries[0]!.text).toBe(
      "Year 40: great flood struck Homeland and Far Shore, and took 36 of 200.",
    );
  });

  it("names the lineage in every death and every discovery", () => {
    const { entries } = buildEntries(
      input({
        deaths: [death(1, "sickness"), death(2, "great_flood"), death(9, "attrition")],
        discoveries: [
          { characterId: 30, lineageId: 3, kind: "knowledge" },
          { characterId: 40, lineageId: 4, kind: "region" },
        ],
      }),
      ruleset,
    );
    expect(kinds(entries)).toEqual(["death", "death", "death", "discovery", "discovery"]);
    expect(entries.map((entry) => entry.text)).toEqual([
      "Year 40: Ash died of sickness, aged 21.",
      "Year 40: Birch died of great flood, aged 22.",
      "Year 40: A forgotten lineage died of a die-off, aged 29.",
      "Year 40: Cedar made a discovery.",
      "Year 40: Dune found new land.",
    ]);
    for (const entry of entries) {
      expect(entry.lineageIds).toHaveLength(1);
      expect((entry.data as { lineageName: string }).lineageName).toBeTruthy();
    }
    // Each has its own place, so a year written twice writes each once.
    expect(new Set(entries.map((entry) => `${entry.kind}:${entry.eventRef}`)).size).toBe(5);
    expect(causeWords("volcanic_winter")).toBe("volcanic winter");
  });

  it("credits a finished project to its builders, largest contribution first", () => {
    const { entries } = buildEntries(
      input({
        completedProjects: [
          {
            id: 7,
            type: "granary",
            name: "Granary",
            regionId: 1,
            roll: [
              { lineageId: 3, total: 4 },
              { lineageId: 1, total: 12 },
              { lineageId: 4, total: 4 },
              { lineageId: 2, total: 9 },
            ],
          },
        ],
      }),
      ruleset,
    );
    expect(entries).toHaveLength(1);
    const credit = entries[0]!;
    expect(credit).toMatchObject({
      kind: "project_credit",
      eventRef: "p7",
      lineageIds: [1, 2, 3, 4],
    });
    expect((credit.data as { builders: unknown[] }).builders).toEqual([
      { lineageId: 1, name: "Ash", contribution: 12, rank: 1 },
      { lineageId: 2, name: "Birch", contribution: 9, rank: 2 },
      { lineageId: 3, name: "Cedar", contribution: 4, rank: 3 },
      { lineageId: 4, name: "Dune", contribution: 4, rank: 4 },
    ]);
    expect(credit.text).toBe(
      "Year 40: the Granary was finished in Homeland. Built by Ash, Birch and Cedar and 1 more.",
    );
  });

  it("records a notable life with the holder's name and the years", () => {
    const { entries } = buildEntries(
      input({ notable: [{ record: "oldest_living", lineageId: 2, years: 61 }] }),
      ruleset,
    );
    expect(entries[0]).toMatchObject({
      kind: "notable_life",
      eventRef: "oldest_living",
      lineageIds: [2],
      data: { record: "oldest_living", lineageName: "Birch", years: 61 },
    });
    expect(entries[0]!.text).toBe("Year 40: Birch is now the oldest living, at 61 years.");
  });

  it("never holds an action, a dilemma answer or gold, whatever the year held", () => {
    const { entries, monuments } = buildEntries(
      input({
        era: { ...input().era, after: 3 },
        attrition: dieOff(100, 30),
        cataclysm: { tier: "major", type: "plague", tollPct: 0.3, regionIds: [1], effectYears: 2 },
        cataclysmCount: { living: 70, deaths: 30 },
        deaths: [death(1, "attrition"), death(2, "plague")],
        discoveries: [{ characterId: 30, lineageId: 3, kind: "knowledge" }],
        completedProjects: [
          { id: 1, type: "walls", name: "Walls", regionId: 1, roll: [{ lineageId: 1, total: 3 }] },
        ],
        notable: [{ record: "longest_life_ever", lineageId: 1, years: 21 }],
      }),
      ruleset,
    );
    expect(new Set(kinds(entries))).toEqual(
      new Set([
        "era_change",
        "die_off",
        "cataclysm",
        "death",
        "discovery",
        "project_credit",
        "notable_life",
      ]),
    );
    const text = JSON.stringify({ entries, monuments });
    expect(text).not.toMatch(/action|dilemma|gold|amount|answer/i);
  });
});

describe("monuments", () => {
  const lostTo = (count: number, cause: string) =>
    Array.from({ length: count }, (_, index) => death(index + 1, cause));

  it("leaves one for a die-off that takes more than a quarter of the living, listing every lineage lost", () => {
    const { monuments } = buildEntries(
      input({
        attrition: dieOff(100, 26),
        deaths: [...lostTo(26, "attrition"), death(90, "sickness")],
      }),
      ruleset,
    );
    expect(monuments).toHaveLength(1);
    expect(monuments[0]).toMatchObject({ eventRef: "attrition", regionId: 1, tollPct: 0.26 });
    expect(monuments[0]!.lineageIds).toEqual(Array.from({ length: 26 }, (_, index) => index + 1));
  });

  it("leaves none at exactly a quarter", () => {
    expect(
      buildEntries(input({ attrition: dieOff(100, 25), deaths: lostTo(25, "attrition") }), ruleset)
        .monuments,
    ).toEqual([]);
  });

  it("measures a cataclysm against the living before it struck, and stands where it struck", () => {
    const struck = (living: number, deaths: number) =>
      buildEntries(
        input({
          cataclysm: {
            tier: "major",
            type: "plague",
            tollPct: 0.3,
            regionIds: [2],
            effectYears: 2,
          },
          cataclysmCount: { living, deaths },
          deaths: lostTo(deaths, "plague"),
        }),
        ruleset,
      ).monuments;
    expect(struck(100, 26)).toEqual([
      {
        eventRef: "plague",
        regionId: 2,
        tollPct: 0.26,
        lineageIds: Array.from({ length: 26 }, (_, index) => index + 1),
      },
    ]);
    expect(struck(100, 25)).toEqual([]);
    // Against those alive before it, not those left after: 26 of 104 is a quarter.
    expect(struck(104, 26)).toEqual([]);
  });

  it("takes its threshold from the ruleset", () => {
    const strict: Ruleset = { ...ruleset, chronicle: { monumentThreshold: 0.5 } };
    const year = input({ attrition: dieOff(100, 40), deaths: lostTo(40, "attrition") });
    expect(buildEntries(year, ruleset).monuments).toHaveLength(1);
    expect(buildEntries(year, strict).monuments).toHaveLength(0);
    expect(
      rulesetSchema.safeParse({ ...ruleset, chronicle: { monumentThreshold: 2 } }).success,
    ).toBe(false);
  });

  it("can leave two in one year: a die-off and a cataclysm, each with its own dead", () => {
    const { monuments } = buildEntries(
      input({
        attrition: dieOff(100, 30),
        cataclysm: { tier: "major", type: "plague", tollPct: 0.4, regionIds: [1], effectYears: 2 },
        cataclysmCount: { living: 70, deaths: 28 },
        deaths: [death(1, "attrition"), death(2, "plague")],
      }),
      ruleset,
    );
    expect(monuments.map((monument) => [monument.eventRef, monument.lineageIds])).toEqual([
      ["attrition", [1]],
      ["plague", [2]],
    ]);
  });
});

describe("the thousand-year record", () => {
  it("needs year 1000 and at least three planets alive", () => {
    expect(isThousandYearRecord({ yearsLasted: 1000, planetsAlive: 3 }, ruleset)).toBe(true);
    expect(isThousandYearRecord({ yearsLasted: 1000, planetsAlive: 2 }, ruleset)).toBe(false);
    expect(isThousandYearRecord({ yearsLasted: 999, planetsAlive: 5 }, ruleset)).toBe(false);
    const easier: Ruleset = { ...ruleset, hall: { thousandYear: { year: 500, planetsAlive: 1 } } };
    expect(isThousandYearRecord({ yearsLasted: 500, planetsAlive: 1 }, easier)).toBe(true);
  });
});
