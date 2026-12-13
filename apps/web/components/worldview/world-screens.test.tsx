// @vitest-environment jsdom
import { WORLD_VIEW } from "@civ/config";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openConnections, subscribeToEvents } from "../../lib/events";
import type { LineageCardData, WorldScene } from "../../lib/worldview";
import { useReplay, useView } from "./store";
import { LineageCard } from "./ui/panels";
import { DRAG_SETTLE_MS } from "./ui/scrubber";
import { modeHref } from "./ui/shell";
import { World2D } from "./ui/world-2d";

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const LIVE_YEAR = 150;

/** The world at a year. Region 2 is discovered in year 80; a monument goes up in year 120. */
function world(year: number, live = year === LIVE_YEAR): WorldScene {
  return {
    server_now: "2026-12-11T12:00:00.000Z",
    world: {
      id: 7,
      number: 3,
      status: "active",
      current_year: LIVE_YEAR,
      last_resolved_year: LIVE_YEAR - 1,
      era: 1,
    },
    year,
    live,
    regions: [
      {
        id: 1,
        discovered: true,
        name: "Homeland",
        terrain: "river_valley",
        kind: "land",
        population: year,
        cap: 200,
      },
      year >= 80
        ? {
            id: 2,
            discovered: true,
            name: "Far Shore",
            terrain: "coast",
            kind: "land",
            population: 5,
            cap: 100,
          }
        : {
            id: 2,
            discovered: false,
            name: null,
            terrain: null,
            kind: "land",
            population: 0,
            cap: 0,
          },
    ],
    cataclysms:
      year >= 119 && year <= 122
        ? [
            {
              id: 1,
              year: 119,
              tier: "major",
              type: "plague",
              region_ids: [1],
              effect_years: 3,
              ends_year: 122,
            },
          ]
        : [],
    windfalls: [],
    projects: [],
    planets: [],
    monuments:
      year >= 120
        ? [{ id: 120, year: 120, region_id: 1, cause: "plague", deaths: 60, toll: 0.4 }]
        : [],
    cataclysm_years: [119],
    mapping: WORLD_VIEW,
  };
}

const card = (extra: Partial<LineageCardData> = {}): LineageCardData => ({
  id: 5,
  name: "Oakwood",
  status: "living",
  life: {
    world_number: 3,
    born_year: 138,
    years: 12,
    region_id: 1,
    region_name: "Homeland",
    skill: null,
    skill_level: null,
  },
  queue_position: null,
  lives: 4,
  longest_life: 31,
  eras_witnessed: 1,
  die_offs_survived: 2,
  goals_completed: 0,
  discoveries: 3,
  projects_contributed: 0,
  past_lives: [
    { world_number: 3, born_year: 90, died_year: 121, cause: "plague", region_name: "Homeland" },
  ],
  ...extra,
});

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

let requested: string[] = [];

/** A stand-in API holding one world from year 1 to the live year. */
function serve(extra: Record<string, () => Response> = {}) {
  requested = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      requested.push(url);
      if (extra[url]) return extra[url]();
      const year = /^\/api\/world\/year\/(\d+)$/.exec(url);
      if (year) {
        const n = Number(year[1]);
        return n <= LIVE_YEAR
          ? json(200, world(n, false))
          : json(404, {
              message: "That year has not happened in this world.",
              last_year: LIVE_YEAR,
            });
      }
      if (url === "/api/regions") return json(200, world(LIVE_YEAR));
      if (url.startsWith("/api/regions/1/figures")) {
        return json(200, {
          figures: [
            { id: 5, lineage_name: "Oakwood", skill_id: null, seed: 11 },
            { id: 6, lineage_name: "Ashby", skill_id: null, seed: 12 },
          ],
        });
      }
      if (url.startsWith("/api/lineages/5")) return json(200, card());
      return json(404, { message: "Not found." });
    }),
  );
}

function renderWithCache(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

const view = () => renderWithCache(<World2D worldId={null} basePath="/world" allowDebug={false} />);
const slider = () => screen.getByRole("slider", { name: "Year" });
const timeline = () => within(screen.getByRole("region", { name: "Timeline" }));

/** Drags the handle to a year and waits for it to settle there. */
async function dragTo(year: number) {
  fireEvent.change(slider(), { target: { value: String(year) } });
  await act(() => new Promise((resolve) => setTimeout(resolve, DRAG_SETTLE_MS + 30)));
}

beforeEach(() => {
  vi.stubGlobal("EventSource", undefined);
  window.history.replaceState(null, "", "/world/2d");
  useReplay.setState({ mode: "live", year: null, playing: false, speed: 1 });
  useView.setState({ selection: null, filter: null });
  serve();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("the timeline", () => {
  it("starts live, at the current year", async () => {
    view();
    await screen.findByRole("region", { name: "Timeline" });
    expect(timeline().getByText(`Live: year ${LIVE_YEAR}`)).toBeTruthy();
    expect((slider() as HTMLInputElement).value).toBe(String(LIVE_YEAR));
    expect(timeline().queryByRole("button", { name: "Return to live" })).toBeNull();
  });

  it("shows year 50 as it was when the handle is dragged there", async () => {
    view();
    await screen.findByText(`World 3, year ${LIVE_YEAR}`);
    await dragTo(50);

    expect(await screen.findByText("World 3, year 50")).toBeTruthy();
    expect(timeline().getByText("Viewing year 50")).toBeTruthy();
    // Year 50's own numbers, not today's.
    const homeland = screen.getByRole("row", { name: /Homeland/ });
    expect(within(homeland).getByText("50")).toBeTruthy();
    expect(requested).toContain("/api/world/year/50");
  });

  it("keeps a region hidden until the year it was discovered", async () => {
    view();
    await screen.findByText(`World 3, year ${LIVE_YEAR}`);
    await dragTo(50);
    await screen.findByText("World 3, year 50");
    expect(screen.queryByRole("row", { name: /Far Shore/ })).toBeNull();
    expect(screen.getByText(/1 still unknown/)).toBeTruthy();

    await dragTo(81);
    await screen.findByText("World 3, year 81");
    expect(screen.getByRole("row", { name: /Far Shore/ })).toBeTruthy();
  });

  it("has no monument at year 100 for a die-off in year 120, and has it at year 121", async () => {
    view();
    await screen.findByText(`World 3, year ${LIVE_YEAR}`);
    await dragTo(100);
    await screen.findByText("World 3, year 100");
    const monuments = () => within(screen.getByRole("region", { name: "Monuments" }));
    expect(monuments().queryByRole("button", { name: "Year 120" })).toBeNull();

    await dragTo(121);
    await screen.findByText("World 3, year 121");
    expect(monuments().getByRole("button", { name: "Year 120" })).toBeTruthy();
    // The plague of year 119 is still running in 121.
    expect(
      within(screen.getByRole("region", { name: "Happening now" })).getByText(/Plague: Homeland/),
    ).toBeTruthy();
  });

  it("asks only for the year the handle rests on, not every year passed on the way", async () => {
    view();
    await screen.findByText(`World 3, year ${LIVE_YEAR}`);
    for (const year of [140, 120, 90, 70]) {
      fireEvent.change(slider(), { target: { value: String(year) } });
    }
    await dragTo(60);
    await screen.findByText("World 3, year 60");
    for (const passed of [140, 120, 90, 70]) {
      expect(requested).not.toContain(`/api/world/year/${passed}`);
    }
  });

  it("fetches the five years either side ahead of time", async () => {
    view();
    await screen.findByText(`World 3, year ${LIVE_YEAR}`);
    await dragTo(50);
    await waitFor(() => {
      for (const near of [45, 46, 49, 51, 55])
        expect(requested).toContain(`/api/world/year/${near}`);
    });
    expect(requested).not.toContain("/api/world/year/44");
    expect(requested).not.toContain("/api/world/year/56");
  });

  it("steps a year at a time with the buttons and the arrow keys", async () => {
    view();
    await screen.findByText(`World 3, year ${LIVE_YEAR}`);
    await dragTo(50);
    fireEvent.click(timeline().getByRole("button", { name: "Forward one year" }));
    expect(await screen.findByText("World 3, year 51")).toBeTruthy();
    fireEvent.click(timeline().getByRole("button", { name: "Back one year" }));
    fireEvent.click(timeline().getByRole("button", { name: "Back one year" }));
    expect(await screen.findByText("World 3, year 49")).toBeTruthy();
    // A range input moves by one on an arrow key: the browser reports it as a change.
    expect(slider().getAttribute("step")).toBe("1");
    await dragTo(48);
    expect(await screen.findByText("World 3, year 48")).toBeTruthy();
  });

  it("returns to live, with today's data and the live feed", async () => {
    view();
    await screen.findByText(`World 3, year ${LIVE_YEAR}`);
    await dragTo(50);
    await screen.findByText("World 3, year 50");
    expect(screen.getByText(/live feed is paused/)).toBeTruthy();

    fireEvent.click(timeline().getByRole("button", { name: "Return to live" }));
    expect(await screen.findByText(`World 3, year ${LIVE_YEAR}`)).toBeTruthy();
    expect(timeline().getByText(`Live: year ${LIVE_YEAR}`)).toBeTruthy();
    expect(screen.queryByText(/live feed is paused/)).toBeNull();
    expect(useReplay.getState()).toMatchObject({ mode: "live", year: null });
  });

  it("goes live, not into a replay, when dragged to the far end", async () => {
    view();
    await screen.findByText(`World 3, year ${LIVE_YEAR}`);
    await dragTo(50);
    await dragTo(LIVE_YEAR);
    expect(useReplay.getState().mode).toBe("live");
  });

  it("plays forward a year at a time and stops at the present", async () => {
    view();
    await screen.findByText(`World 3, year ${LIVE_YEAR}`);
    await dragTo(LIVE_YEAR - 3);
    vi.useFakeTimers();
    fireEvent.click(timeline().getByRole("button", { name: "Play" }));
    expect(useReplay.getState().playing).toBe(true);
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(useReplay.getState().year).toBe(LIVE_YEAR - 2);
    await act(() => vi.advanceTimersByTimeAsync(3000));
    expect(useReplay.getState()).toMatchObject({ mode: "live", playing: false });
  });

  it("ignores live announcements while replaying, so a replay never shows another year", async () => {
    const listeners: (() => void)[] = [];
    class FakeEventSource {
      addEventListener(name: string, listener: () => void) {
        if (name === "year-resolved") listeners.push(listener);
      }
      close() {}
    }
    vi.stubGlobal("EventSource", FakeEventSource);
    view();
    await screen.findByText(`World 3, year ${LIVE_YEAR}`);
    await dragTo(50);
    await screen.findByText("World 3, year 50");

    await act(async () => listeners.forEach((listener) => listener()));
    await act(() => new Promise((resolve) => setTimeout(resolve, 30)));
    expect(screen.getByText("World 3, year 50")).toBeTruthy();
    expect(timeline().getByText("Viewing year 50")).toBeTruthy();
  });

  it("marks the years a cataclysm struck", async () => {
    view();
    await screen.findByText(`World 3, year ${LIVE_YEAR}`);
    expect(screen.getAllByTestId("cataclysm-mark")).toHaveLength(1);
  });

  it("opens straight to a year and a lineage named in the address", async () => {
    window.history.replaceState(null, "", "/world/2d?year=50&lineage=5");
    view();
    expect(await screen.findByText("World 3, year 50")).toBeTruthy();
    expect(await screen.findByRole("region", { name: "The Oakwood lineage" })).toBeTruthy();
    // In a replay the card is asked for as of that year.
    expect(requested).toContain("/api/lineages/5?world=7&year=50");
  });

  it("carries the year and the lineage across to the other view", async () => {
    view();
    await screen.findByText(`World 3, year ${LIVE_YEAR}`);
    await dragTo(50);
    await screen.findByText("World 3, year 50");
    fireEvent.click(await screen.findByRole("button", { name: "Oakwood" }));
    expect(modeHref("/world", "3d")).toBe("/world?year=50&lineage=5&view=3d");
    expect(modeHref("/worlds/7", "2d")).toBe("/worlds/7/2d?year=50&lineage=5");
    expect(window.location.search).toBe("?year=50&lineage=5");
  });
});

describe("an ended world", () => {
  it("replays from year 1 to its final year, with no way back to live", async () => {
    const ended = (year: number): WorldScene => ({
      ...world(year, false),
      world: {
        id: 4,
        number: 2,
        status: "ended",
        current_year: 91,
        last_resolved_year: 90,
        era: 2,
      },
    });
    serve({
      "/api/regions?world=4": () => json(200, ended(90)),
      "/api/world/year/1?world=4": () => json(200, ended(1)),
    });
    renderWithCache(<World2D worldId={4} basePath="/worlds/4" allowDebug={false} />);

    await screen.findByRole("region", { name: "Timeline" });
    expect(timeline().getByText("World 2 ended in year 90")).toBeTruthy();
    expect(slider().getAttribute("max")).toBe("90");
    await dragTo(1);
    expect(await screen.findByText("World 2, year 1")).toBeTruthy();
    expect(timeline().queryByRole("button", { name: "Return to live" })).toBeNull();
    expect(
      timeline().getByRole("link", { name: "Go to the living world" }).getAttribute("href"),
    ).toBe("/world");
    expect(screen.getByText(/This world has ended/)).toBeTruthy();
  });
});

describe("the 2D view", () => {
  it("lists every discovered region with the numbers the server gave", async () => {
    view();
    const homeland = await screen.findByRole("row", { name: /Homeland/ });
    expect(within(homeland).getByText("River valley")).toBeTruthy();
    expect(within(homeland).getByText(String(LIVE_YEAR))).toBeTruthy();
    expect(within(homeland).getByText("200")).toBeTruthy();
    expect(within(homeland).getByText("Mid-sized campfire")).toBeTruthy();
  });

  it("opens a region, and a lineage's card from its name", async () => {
    view();
    fireEvent.click(await screen.findByRole("button", { name: "Homeland" }));
    const region = within(screen.getByRole("region", { name: "Homeland" }));
    expect(region.getByText("River valley")).toBeTruthy();

    fireEvent.click(await screen.findByRole("button", { name: "Oakwood" }));
    expect(await screen.findByRole("region", { name: "The Oakwood lineage" })).toBeTruthy();
    expect(requested).toContain("/api/lineages/5");
  });

  it("says so when there is no world, and offers to try again", async () => {
    serve({ "/api/regions": () => json(404, { message: "There is no world yet." }) });
    view();
    expect(await screen.findByText("There is no world to show yet.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("opens and closes the dashboard in place, and remembers it in the address", async () => {
    view();
    const open = await screen.findByRole("button", { name: "Dashboard" });
    expect(screen.queryByRole("region", { name: "Dashboard" })).toBeNull();

    fireEvent.click(open);
    expect(screen.getByRole("region", { name: "Dashboard" })).toBeTruthy();
    expect(window.location.search).toBe("?panel=dashboard");
    await waitFor(() => expect(requested).toContain("/api/world/dashboard"));

    // Its button again closes it.
    fireEvent.click(screen.getByRole("button", { name: "Dashboard" }));
    expect(screen.queryByRole("region", { name: "Dashboard" })).toBeNull();
    expect(window.location.search).toBe("");
  });

  describe("windows instead of tabs", () => {
    const as = (viewer: { signedIn: boolean; living: boolean }) =>
      renderWithCache(
        <World2D worldId={null} basePath="/world" allowDebug={false} viewer={viewer} />,
      );
    const buttons = async () => {
      await screen.findByRole("button", { name: "Dashboard" });
      return screen
        .getAllByRole("button")
        .filter((button) => button.getAttribute("aria-controls") === "panel-window")
        .map((button) => button.textContent);
    };

    it("offers a spectator the dashboard and a way to play", async () => {
      as({ signedIn: false, living: false });
      expect(await buttons()).toEqual(["Dashboard"]);
      expect(screen.getByRole("link", { name: "Play" }).getAttribute("href")).toBe("/sign-in");
    });

    it("offers the living their turn, skills, last year, the dashboard and their lineage", async () => {
      as({ signedIn: true, living: true });
      expect(await buttons()).toEqual(["Your turn", "Skills", "Last year", "Dashboard", "You"]);
    });

    it("offers someone waiting to be born their place in line", async () => {
      as({ signedIn: true, living: false });
      // No skills window while waiting: there is nobody to learn anything.
      expect(await buttons()).toEqual(["Waiting", "Last year", "Dashboard", "You"]);
    });

    it("opens last year in place, and moves between years without leaving the world", async () => {
      const review = (year: number) => ({
        year,
        world: { number: 1, current_year: 13 },
        you: { outcome: "not_playing" },
        world_year: {
          population_start: 3,
          births: 0,
          deaths: 0,
          population_end: 3,
          deaths_by_cause: {},
          cataclysm: null,
          food: null,
        },
        previous_year: year > 1 ? year - 1 : null,
        next_year: year < 12 ? year + 1 : null,
      });
      serve({
        "/api/me/review": () => json(200, review(12)),
        "/api/me/review?year=11": () => json(200, review(11)),
      });
      as({ signedIn: true, living: true });
      fireEvent.click(await screen.findByRole("button", { name: "Last year" }));
      expect(await screen.findByRole("heading", { name: "Year 12 in review" })).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: /Year 11/ }));
      expect(await screen.findByRole("heading", { name: "Year 11 in review" })).toBeTruthy();
      expect(window.location.search).toBe("?panel=review&year=11");
    });
  });

  it("starts with the dashboard open when the address asks, as old /dashboard links do", async () => {
    window.history.replaceState(null, "", "/world/2d?panel=dashboard");
    view();
    expect(await screen.findByRole("region", { name: "Dashboard" })).toBeTruthy();
  });

  it("has no dashboard for an ended world, which has no live totals", async () => {
    serve({ "/api/regions?world=4": () => json(200, world(LIVE_YEAR, false)) });
    renderWithCache(<World2D worldId={4} basePath="/worlds/4" allowDebug={false} />);
    await screen.findByRole("link", { name: "3D view" });
    expect(screen.queryByRole("button", { name: "Dashboard" })).toBeNull();
  });

  it("offers the 3D view, carrying a mark that 3D was asked for", async () => {
    view();
    await screen.findByText(`World 3, year ${LIVE_YEAR}`);
    expect(screen.getByRole("link", { name: "3D view" }).getAttribute("href")).toBe(
      "/world?view=3d",
    );
  });
});

describe("the lineage card", () => {
  const show = (data: LineageCardData) => {
    serve({ "/api/lineages/5": () => json(200, data) });
    renderWithCache(<LineageCard lineageId={5} at={null} onClose={() => undefined} />);
  };

  it("shows everything the public card holds", async () => {
    show(card({ life: { ...card().life!, skill: "farmer", skill_level: 3 } }));
    const panel = within(await screen.findByRole("region", { name: "The Oakwood lineage" }));
    expect(panel.getByText(/Living in Homeland, 12 years into this life/)).toBeTruthy();
    for (const [name, value] of [
      ["Region", "Homeland"],
      ["Years this life", "12"],
      ["Skill", "Farmer, level 3"],
      ["Lives lived", "4"],
      ["Longest life", "31 years"],
      ["Eras witnessed", "1"],
      ["Die-offs survived", "2"],
      ["Goals completed", "0"],
      ["Discoveries", "3"],
      ["Projects contributed to", "0"],
    ]) {
      expect(panel.getByText(name!).nextElementSibling?.textContent).toBe(value);
    }
    expect(panel.getByText(/years 90 to 121: plague, in Homeland/)).toBeTruthy();
  });

  it("shows a queued lineage's place in the queue", async () => {
    show(card({ status: "queued", life: null, queue_position: 14 }));
    expect(await screen.findByText(/Waiting to be born, number 14 in the queue/)).toBeTruthy();
  });

  it("shows nothing private even if the server were to send it", async () => {
    show({ ...card(), gold: 99, action: "explore", dilemma_answer: "a" } as LineageCardData);
    const panel = await screen.findByRole("region", { name: "The Oakwood lineage" });
    expect(panel.textContent).not.toMatch(/gold|99|explore|dilemma|action/i);
  });
});

describe("the event stream", () => {
  it("opens one connection however many parts of the page listen, and closes it after the last", () => {
    let opened = 0;
    let closed = 0;
    class FakeEventSource {
      constructor() {
        opened += 1;
      }
      addEventListener() {}
      close() {
        closed += 1;
      }
    }
    vi.stubGlobal("EventSource", FakeEventSource);
    const stops = [1, 2, 3].map(() => subscribeToEvents(() => undefined));
    expect(opened).toBe(1);
    expect(openConnections()).toBe(1);
    stops.slice(0, 2).forEach((stop) => stop());
    expect(closed).toBe(0);
    stops[2]!();
    expect(closed).toBe(1);
    expect(openConnections()).toBe(0);
  });
});
