// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Adoption, Skill } from "../../lib/skills";
import type { LearnOption, Turn } from "../../lib/turn";
import { SkillsScreen } from "./skills-screen";

const SERVER_NOW = "2026-12-09T20:00:00.000Z";

const skill = (id: string, name: string, era: number, overrides: Partial<Skill> = {}): Skill => ({
  id,
  name,
  era,
  role: "producer",
  cost: 5,
  upgrade_costs: [15, 40],
  output: { food: 1.5, labour: 1, discovery: 1, per_level: 0.15 },
  resilience: { base: 0.4, per_level: 0.3 },
  risk_tags: ["famine"],
  safe_band_min: 0,
  safe_band_max: 0.5,
  is_gateway: false,
  is_starting: false,
  ...overrides,
});

const SKILLS: Skill[] = [
  skill("hunting_gathering", "Hunting and gathering", 1, { cost: 0, is_starting: true }),
  skill("farming", "Farming", 2, { cost: 0, is_gateway: true }),
  skill("herding", "Herding", 2),
  skill("pottery_storage", "Pottery and storage", 2, { role: "builder" }),
  skill("metalworking", "Metalworking", 3, { role: "builder", is_gateway: true }),
  skill("warfare", "Warfare", 4, { role: "protector" }),
];

const option = (skillId: string, overrides: Partial<LearnOption> = {}): LearnOption => ({
  skill_id: skillId,
  mode: "learn",
  cost: 5,
  level: 1,
  enabled: true,
  code: null,
  reason: null,
  ...overrides,
});

function makeTurn(overrides: Partial<Turn> = {}): Turn {
  return {
    server_now: SERVER_NOW,
    world: { year: 30, era: 2 },
    deadline_at: "2026-12-10T00:00:00.000Z",
    resolving: false,
    lineage: { name: "Oakwood" },
    character: {
      id: 1,
      born_year: 9,
      age: 21,
      region: { id: 1, name: "Homeland" },
      gold: 5,
      missed_turns: 0,
      can_learn_from_year: 12,
      skill: null,
    },
    missed_turn_multiplier: 1,
    briefing_seen: true,
    goals: [],
    default_action: "work",
    default_action_label: "Work",
    action: null,
    situation: null,
    actions: [],
    learn_options: [
      option("farming", { cost: 0 }),
      option("herding"),
      option("pottery_storage"),
      option("metalworking"),
    ],
    migrate_targets: [],
    ...overrides,
  };
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

interface Server {
  turn: Turn;
  posts: unknown[];
  /** Set to make the next POST answer with this instead. */
  refuse: { code: string; message: string } | null;
}

function serve(turn: Turn, adoption: Adoption = { year: 29, era: 2, skills: [] }): Server {
  const server: Server = { turn, posts: [], refuse: null };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "/api/me/turn") return json(200, server.turn);
      if (url === "/api/skills") return json(200, { skills: SKILLS });
      if (url === "/api/world/adoption") return json(200, adoption);
      if (url === "/api/me/skill" && init?.method === "POST") {
        const body = JSON.parse(String(init.body)) as {
          skillId: string;
          mode: "learn" | "upgrade";
        };
        server.posts.push(body);
        if (server.refuse) {
          const refusal = server.refuse;
          server.refuse = null;
          return json(422, refusal);
        }
        // Like the API: the action for the year becomes Learn, aimed at the skill.
        server.turn = {
          ...server.turn,
          action: {
            action_type: "learn",
            label: "Learn",
            dilemma_answer: null,
            target_project_id: null,
            target_region_id: null,
            target_skill_id: body.skillId,
            learn_mode: body.mode,
            submitted_at: SERVER_NOW,
            updated_at: SERVER_NOW,
          },
        };
        return json(200, { year: 30, action: server.turn.action, missed_turns: 0 });
      }
      return json(404, {});
    }),
  );
  return server;
}

const row = (id: string) => document.querySelector(`[data-skill="${id}"]`) as HTMLElement;
const button = (id: string) => within(row(id)).getByRole("button");

async function open(server: Server, navigate = vi.fn()) {
  render(<SkillsScreen navigate={navigate} />);
  await waitFor(() => expect(row("farming")).toBeTruthy());
  void server;
  return navigate;
}

beforeEach(() => {
  vi.stubGlobal("EventSource", undefined);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the skills window", () => {
  it("lists every skill with its cost: Free for Farming, 5 gold otherwise, upgrades 15 then 40", async () => {
    await open(serve(makeTurn()));
    for (const entry of SKILLS) expect(row(entry.id)).toBeTruthy();
    expect(button("farming").textContent).toBe("Learn · Free");
    expect(row("farming").textContent).toContain("Free to learn · upgrades 15 then 40 gold");
    expect(button("herding").textContent).toBe("Learn · 5 gold");
    expect(row("herding").textContent).toContain("5 gold to learn · upgrades 15 then 40 gold");
    expect(row("farming").textContent).toContain("Gateway skill");
    // The starting skill is shown, and is not something to learn.
    expect(within(row("hunting_gathering")).queryByRole("button")).toBeNull();
    // A later era's skill is shown locked, and says when it arrives.
    expect(button("warfare").getAttribute("aria-disabled")).toBe("true");
    expect(row("warfare").textContent).toContain("Locked: arrives with the Iron Age.");
  });

  it("disables everything for a child, with the years left in words", async () => {
    const child = (id: string, cost: number) =>
      option(id, {
        cost,
        level: null,
        enabled: false,
        code: "CHILDHOOD",
        reason: "Too young to learn: 2 years left",
      });
    const server = serve(
      makeTurn({
        learn_options: [child("farming", 0), child("herding", 5)],
      }),
    );
    await open(server);
    expect(button("farming").getAttribute("aria-disabled")).toBe("true");
    expect(button("herding").getAttribute("aria-disabled")).toBe("true");
    expect(row("farming").textContent).toContain("Too young to learn: 2 years left.");
    expect(screen.getByRole("note").textContent).toContain("Too young to learn: 2 years left.");
    fireEvent.click(button("farming"));
    expect(server.posts).toEqual([]);
  });

  it("disables a skill the player cannot afford, and says how much is missing", async () => {
    const server = serve(
      makeTurn({
        character: { ...makeTurn().character, gold: 4 },
        learn_options: [
          option("farming", { cost: 0 }),
          option("herding", {
            level: null,
            enabled: false,
            code: "INSUFFICIENT_GOLD",
            reason: "You need 1 more gold",
          }),
        ],
      }),
    );
    await open(server);
    expect(button("herding").getAttribute("aria-disabled")).toBe("true");
    // The reason is in words beside the button, not only greyed out.
    expect(row("herding").textContent).toContain("You need 1 more gold.");
    expect(button("farming").getAttribute("aria-disabled")).toBe("false");
    fireEvent.click(button("herding"));
    expect(server.posts).toEqual([]);
  });

  it("sends the choice, then shows it as this year's and says nothing is taken yet", async () => {
    const server = serve(makeTurn());
    const navigate = await open(server);
    fireEvent.click(button("herding"));
    await waitFor(() => expect(server.posts).toEqual([{ skillId: "herding", mode: "learn" }]));
    expect(await screen.findByText(/This year you are learning Herding\./)).toBeTruthy();
    expect(screen.getByText(/Nothing has been taken yet\./)).toBeTruthy();
    await waitFor(() => expect(button("herding").textContent).toBe("✓ Chosen"));
    fireEvent.click(screen.getByRole("button", { name: "Back to your turn" }));
    expect(navigate).toHaveBeenCalledWith("/home");
  });

  it("asks before replacing a skill already held, and keeps it if the player says so", async () => {
    const server = serve(
      makeTurn({
        character: {
          ...makeTurn().character,
          gold: 50,
          skill: { id: "farming", name: "Farming", role: "producer", level: 3 },
        },
        learn_options: [
          option("farming", {
            mode: "upgrade",
            cost: null,
            level: null,
            enabled: false,
            code: "MAX_LEVEL",
            reason: "Already at the highest level",
          }),
          option("herding"),
        ],
      }),
    );
    await open(server);
    expect(row("farming").textContent).toContain("Your skill · level 3");
    expect(button("farming").textContent).toBe("Highest level");

    fireEvent.click(button("herding"));
    const dialog = screen.getByRole("alertdialog", { name: "Replace Farming?" });
    expect(dialog.textContent).toContain("replaces Farming (level 3)");
    expect(server.posts).toEqual([]);
    fireEvent.click(within(dialog).getByRole("button", { name: "Keep Farming" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(server.posts).toEqual([]);

    fireEvent.click(button("herding"));
    fireEvent.click(screen.getByRole("button", { name: "Replace it with Herding" }));
    await waitFor(() => expect(server.posts).toEqual([{ skillId: "herding", mode: "learn" }]));
  });

  it("offers the held skill as an upgrade at its price", async () => {
    const server = serve(
      makeTurn({
        character: {
          ...makeTurn().character,
          gold: 20,
          skill: { id: "farming", name: "Farming", role: "producer", level: 1 },
        },
        learn_options: [option("farming", { mode: "upgrade", cost: 15, level: 2 })],
      }),
    );
    await open(server);
    expect(button("farming").textContent).toBe("Upgrade to level 2 · 15 gold");
    fireEvent.click(button("farming"));
    await waitFor(() => expect(server.posts).toEqual([{ skillId: "farming", mode: "upgrade" }]));
  });

  it("shows the server's own words when a choice is refused", async () => {
    const server = serve(makeTurn());
    server.refuse = { code: "INSUFFICIENT_GOLD", message: "You need 3 more gold" };
    await open(server);
    fireEvent.click(button("herding"));
    expect((await screen.findByRole("alert")).textContent).toBe("You need 3 more gold");
  });

  it("shows each skill's adoption against its band, flagged when outside", async () => {
    const entry = (id: string, name: string, status: "inside" | "above", indicator: string) => ({
      skill_id: id,
      name,
      role: "producer" as const,
      era: 2,
      share: 0.68,
      band_min: 0.2,
      band_max: 0.6,
      status,
      judged: true,
      indicator,
    });
    await open(
      serve(makeTurn(), {
        year: 29,
        era: 2,
        skills: [
          entry("farming", "Farming", "above", "Farming adoption at 68%, transition risk elevated"),
          entry("herding", "Herding", "inside", "Herding adoption at 10%, within its safe range"),
        ],
      }),
    );
    await waitFor(() =>
      expect(row("farming").textContent).toContain(
        "⚠ Farming adoption at 68%, transition risk elevated",
      ),
    );
    expect(row("herding").textContent).toContain("Herding adoption at 10%, within its safe range");
    expect(row("herding").textContent).not.toContain("⚠");
  });
});
