// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Region, RegionList } from "../../lib/regions";
import type { Turn } from "../../lib/turn";
import { QueryProvider } from "../query-provider";
import { RegionsScreen, RegionsView } from "./regions-screen";

const region = (changes: Partial<Region> = {}): Region => ({
  id: 1,
  name: "Homeland",
  terrain: "river_valley",
  terrain_name: "River valley",
  population: 240,
  capacity: 1000,
  density_percent: 30,
  crowded: false,
  discovered_year: null,
  map_x: 0,
  map_y: 0,
  adjacent_region_ids: [2],
  projects: [],
  recent_disasters: [],
  ...changes,
});
const coast = (changes: Partial<Region> = {}) =>
  region({
    id: 2,
    name: "Eastern coast",
    terrain: "coast",
    terrain_name: "Coast",
    population: 12,
    capacity: 800,
    density_percent: 2,
    map_x: 1,
    adjacent_region_ids: [1],
    ...changes,
  });
const far = region({
  id: 3,
  name: "Southern steppe",
  terrain: "steppe",
  terrain_name: "Steppe",
  population: 0,
  density_percent: 0,
  map_y: 1,
  adjacent_region_ids: [2],
});
const list = (regions: Region[], hidden = 5): RegionList => ({
  world: { number: 3, year: 61, era: 3 },
  regions,
  hidden_count: hidden,
});
const turn = (changes: Partial<Turn> = {}): Turn =>
  ({
    server_now: "2026-12-19T12:00:00Z",
    world: { year: 61, era: 3 },
    resolving: false,
    character: { gold: 0, region: { id: 1, name: "Homeland" } },
    action: null,
    actions: [],
    migrate_targets: [{ id: 2, name: "Eastern coast" }],
    ...changes,
  }) as unknown as Turn;

interface Call {
  url: string;
  method: string;
  body: Record<string, unknown>;
}
function server(routes: Record<string, () => { status?: number; body: unknown }>) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : {} });
      const answer = routes[`${method} ${url}`]?.() ?? { status: 404, body: {} };
      return new Response(JSON.stringify(answer.body), {
        status: answer.status ?? 200,
        headers: { "content-type": "application/json" },
      });
    }),
  );
  return calls;
}
const show = (regions: RegionList, who: Turn | null) =>
  render(
    <QueryProvider>
      <RegionsView list={regions} turn={who} />
    </QueryProvider>,
  );
const card = (name: string) => within(screen.getByRole("article", { name }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the regions window", () => {
  it("shows a card for each region found, and only a count of the places still unexplored", () => {
    server({});
    show(list([region(), coast(), far]), null);
    expect(screen.getAllByRole("article")).toHaveLength(3);
    expect(screen.getByText(/3 regions found\. 5 places are still unexplored/)).toBeTruthy();
    cleanup();
    show(list([region()], 0), null);
    expect(screen.getByText(/1 region found\. The whole map is known\./)).toBeTruthy();
  });

  it("shows each region's terrain by name, its people against what it holds, and its density", () => {
    server({});
    show(list([region(), coast()]), null);
    const home = card("Homeland");
    expect(home.getByText("River valley")).toBeTruthy();
    expect(home.getByText("240 of 1,000")).toBeTruthy();
    expect(home.getByText(/30% of its limit/)).toBeTruthy();
    expect(home.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("30");
    expect(home.queryByText("Crowded")).toBeNull();
    expect(card("Eastern coast").getByText("Coast")).toBeTruthy();
  });

  it("flags a region at or over its limit as Crowded, in words", () => {
    server({});
    show(list([region({ population: 1300, density_percent: 108, crowded: true })]), null);
    expect(card("Homeland").getByText("Crowded")).toBeTruthy();
    expect(card("Homeland").getByRole("progressbar").getAttribute("aria-valuenow")).toBe("100");
  });

  it("lists the projects standing in a region with their state and progress, or says there are none", () => {
    server({});
    show(
      list([
        region({
          projects: [
            { id: 1, name: "Granary", state: "building", progress_percent: 40 },
            { id: 2, name: "Walls", state: "complete", progress_percent: 100 },
            { id: 3, name: "Library", state: "decaying", progress_percent: 100 },
          ],
        }),
        coast(),
      ]),
      null,
    );
    const chips = within(card("Homeland").getByRole("list", { name: "Projects in Homeland" }))
      .getAllByRole("listitem")
      .map((chip) => chip.textContent);
    expect(chips).toEqual(["Granary: building, 40%", "Walls: complete", "Library: decaying"]);
    expect(card("Eastern coast").getByText("No projects")).toBeTruthy();
  });

  it("notes a recent disaster with its kind, year and toll, and shows none where there was none", () => {
    server({});
    show(
      list([
        region({
          recent_disasters: [
            { type: "great_flood", name: "Great flood", year: 58, tier: "major", toll_percent: 18 },
          ],
        }),
        coast(),
      ]),
      null,
    );
    expect(
      card("Homeland").getByText("Great flood, year 58: took about 18% of the living."),
    ).toBeTruthy();
    expect(card("Eastern coast").queryByRole("list", { name: /Recent disasters/ })).toBeNull();
  });
});

describe("migrating from the window", () => {
  it("offers Migrate only on a bordering region, and marks the player's own", () => {
    server({});
    show(list([region(), coast(), far]), turn());
    expect(card("Homeland").getByText("You are here")).toBeTruthy();
    expect(card("Homeland").queryByRole("button", { name: "Migrate here" })).toBeNull();
    expect(card("Eastern coast").getByRole("button", { name: "Migrate here" })).toBeTruthy();
    expect(card("Southern steppe").queryByRole("button", { name: "Migrate here" })).toBeNull();
  });

  it("shows no migrate button to a spectator, or to someone waiting to be born", () => {
    server({});
    show(list([region(), coast()]), null);
    expect(screen.queryByRole("button", { name: "Migrate here" })).toBeNull();
    expect(screen.queryByText("You are here")).toBeNull();
  });

  it("asks first, saying the move costs the year, then saves it and shows where the player is going", async () => {
    let action: Turn["action"] = null;
    const calls = server({
      "GET /api/world/regions": () => ({ body: list([region(), coast()]) }),
      "GET /api/me/turn": () => ({ body: turn({ action }) }),
      "POST /api/me/migrate": () => {
        action = { action_type: "migrate", target_region_id: 2 } as Turn["action"];
        return { body: { year: 61, action } };
      },
    });
    render(
      <QueryProvider>
        <RegionsScreen />
      </QueryProvider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Migrate here" }));
    const ask = within(screen.getByRole("group", { name: "Move to Eastern coast?" }));
    expect(ask.getByText(/you gather nothing/)).toBeTruthy();
    // Nothing is sent until they confirm.
    expect(calls.filter((call) => call.method === "POST")).toHaveLength(0);
    fireEvent.click(ask.getByRole("button", { name: "Move to Eastern coast" }));
    expect((await card("Eastern coast").findByRole("status")).textContent).toMatch(
      /You move here when the year ends/,
    );
    expect(calls.find((call) => call.method === "POST")).toEqual({
      url: "/api/me/migrate",
      method: "POST",
      body: { region_id: 2 },
    });
  });

  it("lets them back out, and shows the server's message when it refuses", async () => {
    server({
      "POST /api/me/migrate": () => ({
        status: 409,
        body: { code: "YEAR_RESOLVING", message: "Year is resolving" },
      }),
    });
    show(list([region(), coast()]), turn());
    fireEvent.click(card("Eastern coast").getByRole("button", { name: "Migrate here" }));
    fireEvent.click(card("Eastern coast").getByRole("button", { name: "Stay" }));
    expect(card("Eastern coast").getByRole("button", { name: "Migrate here" })).toBeTruthy();
    fireEvent.click(card("Eastern coast").getByRole("button", { name: "Migrate here" }));
    fireEvent.click(card("Eastern coast").getByRole("button", { name: "Move to Eastern coast" }));
    expect((await card("Eastern coast").findByRole("alert")).textContent).toBe("Year is resolving");
  });

  it("offers no move while the year is being resolved", async () => {
    server({});
    show(list([region(), coast()]), turn({ resolving: true }));
    expect(card("Eastern coast").queryByRole("button", { name: "Migrate here" })).toBeNull();
    expect(card("Eastern coast").getByText("The year is being resolved.")).toBeTruthy();
    await waitFor(() => expect(true).toBe(true));
  });
});
