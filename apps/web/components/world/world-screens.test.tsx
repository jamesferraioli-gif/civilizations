// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Dashboard, QueueStanding, YearReview } from "../../lib/world";
import { DashboardScreen } from "./dashboard-screen";
import { LandingView } from "./landing-view";
import { QueueScreen } from "./queue-screen";
import { ResolvingScreen, safeNext } from "./resolving-screen";
import { ReviewView } from "./review-view";

const NOW = "2026-12-09T20:00:00.000Z";

const dashboard = (overrides: Partial<Dashboard> = {}): Dashboard => ({
  server_now: NOW,
  world: { number: 3, year: 12, era: 1 },
  deadline_at: "2026-12-10T00:00:00.000Z",
  resolving: false,
  population: { living: 1240, cap: 5000 },
  queue: { length: 87 },
  food: { reserve: 3100.5 },
  risks: { food_reserve_low: false },
  knowledge: 14,
  stability: { value: 72.4, max: 100 },
  previous_world: null,
  regions: [{ id: 1, name: "Homeland", terrain: "river_valley", capacity: 150, population: 1240 }],
  last_year: {
    year: 11,
    resolved_at: "2026-12-09T00:00:30.000Z",
    population_start: 1250,
    births: 20,
    deaths: 30,
    population_end: 1240,
    deaths_by_cause: { sickness: 10, famine: 20 },
    food: { produced: 2400, consumed: 1250, shortfall: 0, reserve: 3100.5 },
    food_reserve_low: false,
    cataclysm: null,
  },
  history: [
    { year: 10, population_end: 1250, births: 12, deaths: 4 },
    { year: 11, population_end: 1240, births: 20, deaths: 30 },
  ],
  ...overrides,
});

const queue = (overrides: Partial<QueueStanding["queue"]> = {}): QueueStanding => ({
  server_now: NOW,
  world: { number: 3, year: 12, era: 1 },
  deadline_at: "2026-12-10T00:00:00.000Z",
  resolving: false,
  lineage: { name: "Oakwood" },
  queue: {
    position: 14,
    length: 87,
    joined_at: "2026-12-08T10:00:00.000Z",
    projected_birth_year: 15,
    years_to_wait: 3,
    is_estimate: true,
    ...overrides,
  },
  population: { living: 1240, cap: 5000 },
  last_life: null,
});

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** Answers each URL with whatever is currently set for it. */
function serve(routes: Record<string, () => Response>) {
  const requested: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      requested.push(url);
      return routes[url]?.() ?? json(404, {});
    }),
  );
  return requested;
}

/** A stand-in event stream the test can fire. */
function fakeEvents() {
  const listeners: (() => void)[] = [];
  class FakeEventSource {
    addEventListener(_name: string, listener: () => void) {
      listeners.push(listener);
    }
    removeEventListener() {}
    close() {}
  }
  vi.stubGlobal("EventSource", FakeEventSource);
  return () => act(() => listeners.forEach((listener) => listener()));
}

beforeEach(() => {
  vi.stubGlobal("EventSource", undefined);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("dashboard", () => {
  it("shows era, year, world number, living population and queue length", async () => {
    const requested = serve({ "/api/world/dashboard": () => json(200, dashboard()) });
    render(<DashboardScreen />);

    expect(await screen.findByRole("heading", { name: "Year 12 of the Stone Age" })).toBeTruthy();
    expect(screen.getByText("World 3")).toBeTruthy();
    const stat = (label: string) => screen.getByText(label).parentElement!.textContent;
    expect(stat("Living")).toContain("1,240");
    expect(stat("Living")).toContain("5,000");
    expect(stat("Waiting to be born")).toContain("87");
    expect(stat("Era")).toContain("Stone Age");

    // Last year's totals, largest cause first.
    expect(screen.getByText("Year 11: 20 births, 30 deaths")).toBeTruthy();
    expect(screen.getByText(/Deaths: 20 of famine, 10 of sickness\./)).toBeTruthy();
    expect(screen.getByText("1,240 people living here")).toBeTruthy();
    // It asks for nothing but public totals: the world's, and each skill's share.
    expect(new Set(requested)).toEqual(
      new Set(["/api/world/dashboard", "/api/world/adoption", "/api/world/era", "/api/projects"]),
    );
  });

  it("shows food in store, knowledge and stability", async () => {
    serve({ "/api/world/dashboard": () => json(200, dashboard()) });
    render(<DashboardScreen />);
    await screen.findByRole("heading", { name: "Year 12 of the Stone Age" });
    // Plenty in store: no warning.
    expect(screen.queryByRole("alert")).toBeNull();
    const stat = (label: string) => screen.getByText(label).parentElement!.textContent;
    // Whole numbers only: a fraction of a meal tells nobody anything.
    expect(stat("Food in store")).toContain("3,101");
    expect(stat("Food in store")).not.toContain("3,100.5");
    expect(stat("Food in store")).toContain("Last year: 2,400 gathered, 1,250 eaten");
    expect(stat("Knowledge")).toContain("14");
    expect(stat("Stability")).toContain("72");
    expect(stat("Stability")).toContain("Out of 100");
  });

  it("reports a hungry year, a cataclysm, and the world that came before", async () => {
    const hungry = dashboard({
      food: { reserve: 0 },
      risks: { food_reserve_low: true },
      previous_world: { number: 2, years_lasted: 61, furthest_era: 1, cause: "meteor_impact" },
    });
    hungry.last_year = {
      ...hungry.last_year!,
      food: { produced: 900, consumed: 1250, shortfall: 350, reserve: 0 },
      food_reserve_low: true,
      cataclysm: { type: "ice_age", name: "Ice age", tier: "extinction" },
    };
    serve({ "/api/world/dashboard": () => json(200, hungry) });
    render(<DashboardScreen />);
    expect(await screen.findByText("An ice age struck (extinction-level).")).toBeTruthy();
    expect(screen.getByText("Last year fell 350 short")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain("Food is running low.");
    expect(
      screen.getByText(/World 2 ended after 61 years\. What finished it: meteor impact\./),
    ).toBeTruthy();
  });

  it("counts down to the deadline, and says so while the year is resolving", async () => {
    serve({ "/api/world/dashboard": () => json(200, dashboard()) });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-12-09T22:30:00.000Z")); // device clock 2.5 hours fast
    render(<DashboardScreen />);
    await waitFor(() => expect(screen.getByRole("timer").textContent).toBe("04:00:00"));
    cleanup();
    vi.useRealTimers();

    serve({ "/api/world/dashboard": () => json(200, dashboard({ resolving: true })) });
    render(<DashboardScreen />);
    expect(await screen.findByText("The year is resolving")).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Wait on the resolving screen" }).getAttribute("href"),
    ).toBe("/resolving?next=%2Fworld%3Fpanel%3Ddashboard");
  });

  it("handles a world with no resolved year, and no world at all", async () => {
    serve({
      "/api/world/dashboard": () => json(200, dashboard({ last_year: null, history: [] })),
    });
    render(<DashboardScreen />);
    expect(await screen.findByText(/No year has been resolved yet/)).toBeTruthy();
    expect(screen.queryByText("Recent years")).toBeNull();
    cleanup();

    serve({ "/api/world/dashboard": () => json(503, { code: "NO_ACTIVE_WORLD" }) });
    render(<DashboardScreen />);
    expect((await screen.findByRole("alert", {}, { timeout: 5000 })).textContent).toContain(
      "There is no world right now.",
    );
  });

  it("reloads when a year resolves", async () => {
    let current = dashboard();
    serve({ "/api/world/dashboard": () => json(200, current) });
    const fire = fakeEvents();
    render(<DashboardScreen />);
    await screen.findByRole("heading", { name: "Year 12 of the Stone Age" });

    current = dashboard({ world: { number: 3, year: 13, era: 1 } });
    fire();
    expect(await screen.findByRole("heading", { name: "Year 13 of the Stone Age" })).toBeTruthy();
  });
});

describe("queue waiting screen", () => {
  const stat = (label: string) => screen.getByText(label).parentElement!.textContent;

  it("shows the position and the projected birth year against the current year", async () => {
    serve({ "/api/me/queue": () => json(200, queue()) });
    render(<QueueScreen navigate={vi.fn()} />);

    expect(await screen.findByRole("heading", { level: 1 })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "The Oakwood lineage is waiting to be born",
    );
    expect(stat("Your place in line")).toContain("14 of 87");
    expect(stat("Projected birth year")).toContain("Year 15");
    expect(stat("Current year")).toContain("Year 12");
    expect(screen.getByText(/In about 3 years: roughly 3 real days/)).toBeTruthy();
    // Labelled as an estimate, never a promise.
    expect(screen.getByText(/This is an estimate, worked out again every year/)).toBeTruthy();
    expect(screen.getByText("This will be your first life in this world.")).toBeTruthy();
  });

  it("lets a dead player start again at once while the world is small, after seeing how they died", async () => {
    const navigate = vi.fn();
    const requested = serve({
      "/api/me/queue": () =>
        json(200, {
          ...queue(),
          can_be_born_now: true,
          last_life: { born_year: 4, died_year: 11, cause_of_death: "sickness", years_lived: 7 },
        }),
      "/api/me/born": () => json(201, { status: "born", year: 12 }),
    });
    render(<QueueScreen navigate={navigate} />);

    expect((await screen.findByRole("heading", { level: 1 })).textContent).toBe(
      "The Oakwood lineage lives on",
    );
    // The death is still told before the new life starts.
    expect(screen.getByText("Lived 7 years")).toBeTruthy();
    // No place in line: there is no line.
    expect(screen.queryByText("Your place in line")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Start your new life now" }));
    await waitFor(() => expect(navigate).toHaveBeenCalledWith("/home"));
    expect(requested).toContain("/api/me/born");
  });

  it("says so if a new life could not start, for instance when the world just filled up", async () => {
    serve({
      "/api/me/queue": () => json(200, { ...queue(), can_be_born_now: true }),
      "/api/me/born": () =>
        json(409, {
          code: "QUEUE_CLOSED",
          message: "The world is busy enough that new lives begin with the yearly births.",
        }),
    });
    render(<QueueScreen navigate={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Start your new life now" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/yearly births/);
  });

  it("words the wait for the front of the line, for next year, and for a full world", async () => {
    const cases: [Partial<QueueStanding["queue"]>, RegExp][] = [
      [{ position: 1, projected_birth_year: 12, years_to_wait: 0 }, /When this year resolves/],
      [{ projected_birth_year: 13, years_to_wait: 1 }, /Next year: about 1 real day/],
      [{ projected_birth_year: null, years_to_wait: null }, /The world is full/],
    ];
    for (const [overrides, text] of cases) {
      serve({ "/api/me/queue": () => json(200, queue(overrides)) });
      render(<QueueScreen navigate={vi.fn()} />);
      expect(await screen.findByText(text)).toBeTruthy();
      cleanup();
    }
    serve({
      "/api/me/queue": () => json(200, queue({ projected_birth_year: null, years_to_wait: null })),
    });
    render(<QueueScreen navigate={vi.fn()} />);
    await screen.findByText(/The world is full/);
    expect(stat("Projected birth year")).toContain("Unknown");
  });

  it("shows a dead player their last life", async () => {
    const standing = queue();
    standing.last_life = { born_year: 4, died_year: 11, cause_of_death: "famine", years_lived: 7 };
    serve({ "/api/me/queue": () => json(200, standing) });
    render(<QueueScreen navigate={vi.fn()} />);
    expect(await screen.findByText("Lived 7 years")).toBeTruthy();
    expect(
      screen.getByText(
        /Born in year 4, died in year 11\. Cause: Famine\. Gold does not carry over\./,
      ),
    ).toBeTruthy();
  });

  it("moves the player to their turn once they are born", async () => {
    let born = false;
    serve({
      "/api/me/queue": () =>
        born ? json(404, { code: "NOT_IN_QUEUE", state: "living" }) : json(200, queue()),
    });
    const fire = fakeEvents();
    const navigate = vi.fn();
    render(<QueueScreen navigate={navigate} />);
    await screen.findByText(/In about 3 years/);

    born = true;
    fire();
    await waitFor(() => expect(navigate).toHaveBeenCalledWith("/home"));
  });

  it("sends a signed-out visitor to sign-in and an unnamed player to the naming page", async () => {
    const cases: [Response, string][] = [
      [json(401, { code: "NOT_SIGNED_IN" }), "/sign-in?error=session"],
      [json(404, { code: "NOT_IN_QUEUE", state: "no_lineage" }), "/lineage/new"],
    ];
    for (const [response, destination] of cases) {
      serve({ "/api/me/queue": () => response.clone() });
      const navigate = vi.fn();
      render(<QueueScreen navigate={navigate} />);
      await waitFor(() => expect(navigate).toHaveBeenCalledWith(destination));
      cleanup();
    }
  });
});

describe("resolving screen", () => {
  it("waits while the year resolves, then offers the way on", async () => {
    let current = dashboard({ resolving: true });
    serve({ "/api/world/dashboard": () => json(200, current) });
    const fire = fakeEvents();
    const navigate = vi.fn();
    render(<ResolvingScreen navigate={navigate} />);

    expect(await screen.findByRole("heading", { name: "Year 12 is resolving" })).toBeTruthy();
    expect(screen.getByText(/choices are closed/)).toBeTruthy();

    current = dashboard({ resolving: false, world: { number: 3, year: 13, era: 1 } });
    fire();
    expect(await screen.findByRole("heading", { name: "Year 13 has begun" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Go to your turn" }).getAttribute("href")).toBe(
      "/home",
    );
    expect(screen.getByRole("link", { name: "See the world" }).getAttribute("href")).toBe("/world");
    // With nowhere to return to, it does not move by itself.
    expect(navigate).not.toHaveBeenCalled();
  });

  it("returns to where the visitor came from when the year has resolved", async () => {
    let current = dashboard({ resolving: true });
    serve({ "/api/world/dashboard": () => json(200, current) });
    const fire = fakeEvents();
    const navigate = vi.fn();
    render(<ResolvingScreen next="/home" navigate={navigate} />);
    await screen.findByRole("heading", { name: "Year 12 is resolving" });
    expect(navigate).not.toHaveBeenCalled();

    current = dashboard({ resolving: false });
    fire();
    await waitFor(() => expect(navigate).toHaveBeenCalledWith("/home"));
  });

  it("only ever returns to a page on this site", () => {
    expect(safeNext("/home")).toBe("/home");
    expect(safeNext("/review?year=3")).toBe("/review?year=3");
    for (const bad of [
      "https://evil.example",
      "//evil.example",
      "/\\evil.example",
      "home",
      "",
      null,
    ]) {
      expect(safeNext(bad)).toBeNull();
    }
  });
});

describe("landing page", () => {
  it("explains the game, shows the live world, and offers sign-in or watching to a visitor", () => {
    render(<LandingView world={dashboard()} player={null} />);
    expect(screen.getByRole("heading", { level: 1, name: "Civilizations" })).toBeTruthy();
    expect(screen.getByText("One action a day")).toBeTruthy();

    const now = screen.getByRole("region", { name: "The world right now" });
    expect(now.textContent).toContain("Stone Age");
    expect(within(now).getByText("12")).toBeTruthy();
    expect(within(now).getByText("1,240")).toBeTruthy();
    expect(within(now).getByText("87")).toBeTruthy();

    expect(screen.getByRole("link", { name: "Sign in to play" }).getAttribute("href")).toBe(
      "/sign-in",
    );
    expect(screen.getByRole("link", { name: "Watch the world" }).getAttribute("href")).toBe(
      "/world",
    );
    expect(screen.getByText(/You do not need an account to watch/)).toBeTruthy();
  });

  it("sends a signed-in player on to their turn, or to name their lineage", () => {
    render(
      <LandingView world={dashboard()} player={{ email: "a@example.com", hasLineage: true }} />,
    );
    expect(screen.getByRole("link", { name: "Go to your turn" }).getAttribute("href")).toBe(
      "/home",
    );
    expect(screen.queryByRole("link", { name: "Sign in to play" })).toBeNull();
    cleanup();

    render(
      <LandingView world={dashboard()} player={{ email: "a@example.com", hasLineage: false }} />,
    );
    expect(screen.getByRole("link", { name: "Name your lineage" }).getAttribute("href")).toBe(
      "/lineage/new",
    );
  });

  it("still works when the world cannot be read", () => {
    render(<LandingView world={null} player={null} />);
    expect(screen.getByText("The world cannot be reached at the moment.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Sign in to play" })).toBeTruthy();
  });
});

describe("adoption on the dashboard", () => {
  const entry = (id: string, name: string, share: number, status: "inside" | "above") => ({
    skill_id: id,
    name,
    role: "producer",
    era: 2,
    share,
    band_min: 0.2,
    band_max: 0.6,
    status,
    judged: true,
    indicator:
      status === "inside"
        ? `${name} adoption at ${Math.round(share * 100)}%, within its safe range`
        : `${name} adoption at ${Math.round(share * 100)}%, transition risk elevated`,
  });

  it("draws one bar per skill with its band behind it, and flags and lists a skill outside it", async () => {
    serve({
      "/api/world/dashboard": () => json(200, dashboard()),
      "/api/world/adoption": () =>
        json(200, {
          year: 11,
          era: 2,
          skills: [
            entry("farming", "Farming", 0.68, "above"),
            entry("herding", "Herding", 0.3, "inside"),
          ],
        }),
    });
    render(<DashboardScreen />);
    const section = await screen.findByRole("region", { name: "Skills against their safe bands" });
    const bars = section.querySelectorAll("li[data-skill]");
    expect(bars).toHaveLength(2);
    for (const bar of bars) expect(bar.querySelectorAll("svg rect")).toHaveLength(2);
    const farming = section.querySelector('li[data-skill="farming"]')!;
    expect(farming.getAttribute("data-status")).toBe("above");
    expect(farming.textContent).toContain("⚠ Farming");
    expect(farming.textContent).toContain("68% · safe 20% to 60%");
    expect(section.querySelector('li[data-skill="herding"]')!.textContent).not.toContain("⚠");
    // In words, for everyone: the skill outside its band is listed.
    expect(
      within(section).getByText("Farming adoption at 68%, transition risk elevated"),
    ).toBeTruthy();
    expect(
      within(section).getByText("Herding adoption at 30%, within its safe range"),
    ).toBeTruthy();
    expect(section.textContent).toContain("As of year 11.");
  });
});

describe("year in review", () => {
  const review = (you: YearReview["you"]): YearReview => ({
    year: 11,
    world: { number: 3, current_year: 12 },
    you,
    world_year: dashboard().last_year!,
    previous_year: 10,
    next_year: null,
  });
  const lived = {
    outcome: "lived" as const,
    action: { action_type: "explore", label: "Explore" },
    submitted: true,
    missed_turn: false,
    gold_earned: 1,
    cause_of_death: null,
    age: 6,
  };

  it("shows a survivor their own action and gold, and the world's totals", () => {
    render(<ReviewView review={review(lived)} />);
    expect(screen.getByRole("heading", { name: "Year 11 in review" })).toBeTruthy();
    const yours = screen.getByRole("region", { name: "Your year" });
    expect(yours.textContent).toContain("You survived.");
    expect(yours.textContent).toContain("Explore");
    expect(yours.textContent).toContain("6 years");
    expect(within(yours).queryByRole("note")).toBeNull();

    const world = screen.getByRole("region", { name: "The world that year" });
    expect(world.textContent).toContain("1,250");
    expect(world.textContent).toContain("Deaths: 20 of famine, 10 of sickness.");
    expect(world.textContent).toContain("Food: 2,400 gathered, 1,250 eaten.");
    expect(screen.getByRole("link", { name: "← Year 10" }).getAttribute("href")).toBe(
      "/review?year=10",
    );
  });

  it("explains why the year went as it did, when the server says", () => {
    const base = review(lived);
    render(
      <ReviewView
        review={{
          ...base,
          world_year: {
            ...base.world_year,
            reasons: [
              "Food ran out. 25 was grown and 100 was needed, and the store was emptied: 75% of what was needed was missing.",
              "25 people starved because the food ran out.",
            ],
          },
        }}
      />,
    );
    const world = screen.getByRole("region", { name: "The world that year" });
    expect(within(world).getByRole("heading", { name: "Why" })).toBeTruthy();
    expect(
      within(world)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual([
      "•Food ran out. 25 was grown and 100 was needed, and the store was emptied: 75% of what was needed was missing.",
      "•25 people starved because the food ran out.",
    ]);
    // The reasons replace the bare food line.
    expect(world.textContent).not.toContain("gathered");
  });

  it("shows the player's own gold for the year by reason, and their goals with progress", () => {
    render(
      <ReviewView
        review={review({
          ...lived,
          gold_earned: 16,
          gold: [
            { reason: "learn_spend", amount: -5 },
            { reason: "daily", amount: 1 },
            { reason: "discovery", amount: 10 },
            { reason: "goal", amount: 5 },
          ],
          goals: [
            {
              id: "survive_ten_years",
              description: "Survive ten years",
              type: "survive_years",
              progress: 10,
              target: 10,
              completed: true,
              completed_year: 11,
              completed_this_year: true,
            },
            {
              id: "make_discovery",
              description: "Make a discovery",
              type: "make_discovery",
              progress: 0,
              target: 1,
              completed: false,
              completed_year: null,
            },
          ],
        })}
      />,
    );
    const yours = screen.getByRole("region", { name: "Your year" });
    expect(
      within(within(yours).getByRole("list", { name: "Your gold that year" }))
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual([
      "−5 spent on learning",
      "+1 for the year survived",
      "+10 for a discovery",
      "+5 for a goal completed",
    ]);
    expect(yours.textContent).toContain("✓ Survive ten years · completed in year 11, +5 gold");
    expect(yours.textContent).toContain("10 / 10 years");
    expect(yours.textContent).toContain("0 / 1");
  });

  it("says when the default action was played for a missed turn", () => {
    render(
      <ReviewView
        review={review({
          ...lived,
          action: { action_type: "work", label: "Work" },
          submitted: false,
          missed_turn: true,
        })}
      />,
    );
    expect(screen.getByRole("note").textContent).toMatch(
      /Work was played for you and it\s+counted as a missed turn/,
    );
  });

  it("shows a death with its cause, and the other outcomes", () => {
    render(
      <ReviewView
        review={review({ ...lived, outcome: "died", cause_of_death: "famine", gold_earned: 0 })}
      />,
    );
    expect(screen.getByText("You died. Cause: Famine.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "See your place in line" })).toBeTruthy();
    cleanup();

    const others: [YearReview["you"], string][] = [
      [{ outcome: "born" }, "You were born."],
      [{ outcome: "waiting" }, "You were waiting to be born."],
      [{ outcome: "not_playing" }, "You had not joined the world yet."],
    ];
    for (const [you, text] of others) {
      render(<ReviewView review={review(you)} />);
      expect(screen.getByText(text)).toBeTruthy();
      cleanup();
    }
  });
});

describe("political structure on the dashboard", () => {
  const politics = (overrides: Partial<NonNullable<Dashboard["politics"]>> = {}) => ({
    structure: {
      id: "monarchy",
      name: "Monarchy",
      since_year: 30,
      strengths: ["Stability holds better under pressure"],
      costs: ["The crown takes a share of gold"],
    },
    scales: [
      { id: "power" as const, value: 0.9, low: "Dispersed", high: "Concentrated" },
      { id: "economy" as const, value: 0.05, low: "Individual", high: "Collective" },
      { id: "rule" as const, value: -0.3, low: "Free", high: "Ordered" },
    ],
    turnout: 0.62,
    strain: { level: "none" as const, reason: null },
    can_break: true,
    readings: ["The richest 10% hold 62% of the gold."],
    ...overrides,
  });

  it("shows the structure, what it does and costs, and that nobody chose it", async () => {
    serve({ "/api/world/dashboard": () => json(200, dashboard({ politics: politics() })) });
    render(<DashboardScreen />);
    expect(await screen.findByText("Monarchy")).toBeTruthy();
    expect(screen.getByText(/Nobody\s+chooses it/)).toBeTruthy();
    expect(screen.getByText("Stability holds better under pressure")).toBeTruthy();
    expect(screen.getByText("The crown takes a share of gold")).toBeTruthy();
    expect(screen.getByText("The richest 10% hold 62% of the gold.")).toBeTruthy();
    expect(screen.getByText(/62% of the living submitted a turn/)).toBeTruthy();
  });

  it("shows each scale in words, with both ends named and neither marked as right", async () => {
    serve({ "/api/world/dashboard": () => json(200, dashboard({ politics: politics() })) });
    const { container } = render(<DashboardScreen />);
    await screen.findByText("Monarchy");
    const scale = (id: string) => container.querySelector(`[data-scale="${id}"]`)!;
    expect(scale("power").textContent).toContain("very concentrated");
    expect(scale("economy").textContent).toContain("balanced");
    expect(scale("rule").textContent).toContain("leaning free");
    for (const id of ["power", "economy", "rule"]) {
      // The same neutral marker whichever end the society is nearer.
      expect(scale(id).innerHTML).not.toMatch(/emerald|red-|amber/);
    }
    expect(screen.getByText(/Neither end of a scale is the right one/)).toBeTruthy();
  });

  it("says there is no strain when the structure fits", async () => {
    serve({ "/api/world/dashboard": () => json(200, dashboard({ politics: politics() })) });
    render(<DashboardScreen />);
    expect(await screen.findByText(/No strain\. This structure fits/)).toBeTruthy();
  });

  it("shows strain as a level and a cause, and never a date or a number", async () => {
    const strained = politics({
      strain: { level: "high", reason: "Power is gathering in very few hands." },
    });
    serve({ "/api/world/dashboard": () => json(200, dashboard({ politics: strained })) });
    const { container } = render(<DashboardScreen />);
    await screen.findByText("Monarchy");
    const warning = container.querySelector('[data-strain="high"]')!;
    expect(warning.textContent).toContain("High strain");
    expect(warning.textContent).toContain("Power is gathering in very few hands.");
    expect(warning.textContent).toContain("There is never a date");
    expect(warning.textContent).not.toMatch(/\d/);
  });

  it("explains that nothing can break in the Stone Age", async () => {
    const early = politics({ can_break: false, turnout: null, readings: [] });
    serve({ "/api/world/dashboard": () => json(200, dashboard({ politics: early })) });
    render(<DashboardScreen />);
    expect(await screen.findByText(/No structure can break in the Stone Age/)).toBeTruthy();
    expect(screen.queryByText(/submitted a turn/)).toBeNull();
  });

  it("is simply absent when the server sends none", async () => {
    serve({ "/api/world/dashboard": () => json(200, dashboard()) });
    render(<DashboardScreen />);
    await screen.findByText("Risk of a die-off");
    expect(screen.queryByText("Political structure")).toBeNull();
  });
});
