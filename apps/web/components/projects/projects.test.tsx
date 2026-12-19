// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Project, ProjectList } from "../../lib/projects";
import type { Turn } from "../../lib/turn";
import { QueryProvider } from "../query-provider";
import {
  BuilderRoll,
  ProjectProgress,
  type ProjectViewer,
  ProjectsScreen,
  ProjectsView,
} from "./projects-screen";

const project = (changes: Partial<Project> = {}): Project => ({
  id: 1,
  type: "granary",
  name: "Granary",
  benefit: "More food can be kept in store, and famine and drought take fewer.",
  region: { id: 1, name: "Homeland" },
  era_available: 2,
  labour_required: 40,
  progress: 10,
  progress_percent: 25,
  state: "open",
  completed_year: null,
  strength: 1,
  upkeep: null,
  roll: [],
  ...changes,
});
const finished = (changes: Partial<Project> = {}) =>
  project({
    id: 2,
    type: "walls",
    name: "Walls",
    state: "complete",
    progress: 30,
    labour_required: 30,
    progress_percent: 100,
    completed_year: 40,
    upkeep: { status: "healthy", required_builder_share: 0.03, builder_share: 0.12 },
    ...changes,
  });
const list = (...projects: Project[]): ProjectList => ({
  world: { number: 3, year: 61, era: 3 },
  projects,
});
const turn = (changes: Partial<Turn> = {}): Turn =>
  ({
    server_now: "2026-12-19T12:00:00Z",
    world: { year: 61, era: 3 },
    resolving: false,
    character: { gold: 10 },
    action: null,
    actions: [{ action_type: "build", label: "Build", enabled: true, reason: null }],
    build_targets: [{ id: 1, type: "granary", name: "Granary" }],
    contributions: [],
    ...changes,
  }) as unknown as Turn;
const player = (changes: Partial<Turn> = {}): ProjectViewer => ({
  turn: turn(changes),
  blocked: null,
});
const SPECTATOR: ProjectViewer = { turn: null, blocked: "Sign in to build or give." };

interface Call {
  url: string;
  method: string;
  body: Record<string, unknown>;
}
/** A server that answers by address, and remembers what it was sent. */
function server(routes: Record<string, () => { status?: number; body: unknown }>) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : {} });
      const route = routes[`${method} ${url}`];
      const answer = route ? route() : { status: 404, body: {} };
      return new Response(JSON.stringify(answer.body), {
        status: answer.status ?? 200,
        headers: { "content-type": "application/json" },
      });
    }),
  );
  return calls;
}
const show = (projects: ProjectList, viewer: ProjectViewer) =>
  render(
    <QueryProvider>
      <ProjectsView list={projects} viewer={viewer} />
    </QueryProvider>,
  );
const card = (name: string) => within(screen.getByRole("article", { name }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the projects window", () => {
  it("shows one card for each project: its name, its one region, and labour as progress of what is needed", () => {
    server({});
    show(list(project(), finished()), player());
    expect(screen.getAllByRole("article")).toHaveLength(2);
    const granary = card("Granary");
    expect(granary.getByText("In Homeland")).toBeTruthy();
    expect(granary.getByText("10 / 40")).toBeTruthy();
    const bar = granary.getByRole("progressbar");
    expect(bar.getAttribute("aria-valuenow")).toBe("25");
    expect((bar.firstElementChild as HTMLElement).style.width).toBe("25%");
    expect(granary.getByText(/famine and drought take fewer/)).toBeTruthy();
  });

  it("groups them: in progress, finished, ruined or lost", () => {
    server({});
    show(
      list(
        project(),
        finished(),
        finished({ id: 3, name: "Library", state: "destroyed", upkeep: null }),
      ),
      player(),
    );
    expect(
      within(screen.getByRole("region", { name: "In progress" })).getAllByRole("article"),
    ).toHaveLength(1);
    expect(
      within(screen.getByRole("region", { name: "Finished" })).getByRole("article", {
        name: "Walls",
      }),
    ).toBeTruthy();
    expect(
      within(screen.getByRole("region", { name: "Ruined or lost" })).getByRole("article", {
        name: "Library",
      }),
    ).toBeTruthy();
  });

  it("shows an upkeep badge and both builder shares on a finished project, and none on one being built", () => {
    server({});
    show(
      list(
        project(),
        finished(),
        finished({
          id: 3,
          name: "Library",
          state: "decaying",
          strength: 0.6,
          upkeep: { status: "decaying", required_builder_share: 0.03, builder_share: 0.01 },
        }),
        finished({
          id: 4,
          name: "Hospital",
          state: "ruined",
          strength: 0,
          upkeep: { status: "ruin", required_builder_share: 0.03, builder_share: 0 },
        }),
      ),
      player(),
    );
    expect(card("Granary").queryByText(/Upkeep:/)).toBeNull();
    expect(card("Walls").getByText("Upkeep: Healthy")).toBeTruthy();
    expect(card("Walls").getByText(/Needs 3% of the living.*Now: 12%\./)).toBeTruthy();
    expect(card("Library").getByText("Upkeep: Decaying")).toBeTruthy();
    expect(card("Library").getByText(/It gives 60% of its benefit/)).toBeTruthy();
    expect(card("Hospital").getByText("Upkeep: Ruin")).toBeTruthy();
  });

  it("says so when nothing is being built yet", () => {
    server({});
    show(list(), player());
    expect(screen.getByText(/Nothing is being built yet/)).toBeTruthy();
  });
});

describe("Build", () => {
  it("sets today's action to Build on that project, and says so on the card", async () => {
    let saved: Turn["action"] = null;
    const calls = server({
      "GET /api/me/turn": () => ({ body: turn({ action: saved }) }),
      "PUT /api/me/action": () => {
        saved = { action_type: "build", label: "Build", target_project_id: 1 } as Turn["action"];
        return { body: { year: 61, action: saved } };
      },
    });
    const view = show(list(project()), player());
    fireEvent.click(card("Granary").getByRole("button", { name: "Build" }));
    await waitFor(() => expect(calls.some((call) => call.method === "PUT")).toBe(true));
    expect(calls.find((call) => call.method === "PUT")).toEqual({
      url: "/api/me/action",
      method: "PUT",
      body: { action_type: "build", target_project_id: 1, dilemma_answer: null },
    });
    // The card is drawn from the turn: once it says Build on this project, so does the card.
    view.rerender(
      <QueryProvider>
        <ProjectsView list={list(project())} viewer={player({ action: saved })} />
      </QueryProvider>,
    );
    expect(card("Granary").getByRole("status").textContent).toBe("Your action today: Build");
  });

  it("keeps an answer already given to this year's dilemma", async () => {
    const calls = server({
      "PUT /api/me/action": () => ({ body: { year: 61, action: {} } }),
      "GET /api/me/turn": () => ({ body: turn() }),
    });
    show(
      list(project()),
      player({ action: { action_type: "work", dilemma_answer: "b" } as Turn["action"] }),
    );
    fireEvent.click(card("Granary").getByRole("button", { name: "Build" }));
    await waitFor(() => expect(calls.some((call) => call.method === "PUT")).toBe(true));
    expect(calls.find((call) => call.method === "PUT")!.body).toMatchObject({
      dilemma_answer: "b",
    });
  });

  it("is off, with the reason beside it, for a spectator, for a project elsewhere, and when Build is not open", () => {
    server({});
    show(list(project()), SPECTATOR);
    const build = card("Granary").getByRole("button", { name: "Build" }) as HTMLButtonElement;
    expect(build.disabled).toBe(true);
    expect(card("Granary").getAllByText("Sign in to build or give.").length).toBeGreaterThan(0);
    expect(
      (card("Granary").getByRole("button", { name: "Donate" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    cleanup();

    show(list(project()), player({ build_targets: [] }));
    expect(card("Granary").getByText("You can only build in your own region.")).toBeTruthy();
    cleanup();

    show(
      list(project()),
      player({
        actions: [
          { action_type: "build", label: "Build", enabled: false, reason: "Newborns cannot build" },
        ] as Turn["actions"],
      }),
    );
    expect(card("Granary").getByText("Newborns cannot build.")).toBeTruthy();
    cleanup();

    show(list(project()), {
      turn: null,
      blocked: "Only a living character can build or give. You are waiting to be born.",
    });
    expect(card("Granary").getAllByText(/waiting to be born/).length).toBeGreaterThan(0);
  });

  it("offers neither Build nor Donate on a finished or lost project, and says why", () => {
    server({});
    show(
      list(finished(), finished({ id: 3, name: "Library", state: "destroyed", upkeep: null })),
      player(),
    );
    expect(card("Walls").queryByRole("button", { name: "Build" })).toBeNull();
    expect(card("Walls").queryByRole("button", { name: "Donate" })).toBeNull();
    expect(card("Walls").getByText("Finished. Nothing more can be put into it.")).toBeTruthy();
    expect(card("Library").getByText(/Lost to a cataclysm/)).toBeTruthy();
  });
});

describe("Donate", () => {
  it("gives the gold, and the balance and progress change without a reload", async () => {
    const state = { gold: 10, progress: 10 };
    const calls = server({
      "GET /api/projects": () => ({
        body: list(
          project({ progress: state.progress, progress_percent: (state.progress / 40) * 100 }),
        ),
      }),
      "GET /api/me/turn": () => ({ body: turn({ character: { gold: state.gold } } as never) }),
      "POST /api/projects/1/donate": () => {
        state.gold -= 4;
        state.progress += 4;
        return {
          body: {
            balance: state.gold,
            project: { id: 1, progress: 14, labour_required: 40, progress_percent: 35 },
            given_this_year: 4,
          },
        };
      },
    });
    render(
      <QueryProvider>
        <ProjectsScreen />
      </QueryProvider>,
    );
    const granary = () => card("Granary");
    await waitFor(() => expect(granary().getByText("You have 10 gold")).toBeTruthy());
    fireEvent.change(granary().getByLabelText("Gold to give to the Granary"), {
      target: { value: "4" },
    });
    fireEvent.click(granary().getByRole("button", { name: "Donate" }));
    await waitFor(() => expect(granary().getByText("You have 6 gold")).toBeTruthy());
    await waitFor(() => expect(granary().getByText("14 / 40")).toBeTruthy());
    expect(calls.find((call) => call.method === "POST")).toEqual({
      url: "/api/projects/1/donate",
      method: "POST",
      body: { amount: 4 },
    });
    expect(granary().getByText(/Gold given is spent/)).toBeTruthy();
  });

  it("shows the server's message when it refuses, and leaves the balance as it was", async () => {
    server({
      "GET /api/projects": () => ({ body: list(project()) }),
      "GET /api/me/turn": () => ({ body: turn() }),
      "POST /api/projects/1/donate": () => ({
        status: 400,
        body: { code: "PROJECT_NOT_OPEN", message: "That project is already finished." },
      }),
    });
    render(
      <QueryProvider>
        <ProjectsScreen />
      </QueryProvider>,
    );
    await waitFor(() => expect(card("Granary").getByText("You have 10 gold")).toBeTruthy());
    fireEvent.change(card("Granary").getByLabelText("Gold to give to the Granary"), {
      target: { value: "4" },
    });
    fireEvent.click(card("Granary").getByRole("button", { name: "Donate" }));
    expect((await card("Granary").findByRole("alert")).textContent).toBe(
      "That project is already finished.",
    );
    expect(card("Granary").getByText("You have 10 gold")).toBeTruthy();
    expect(card("Granary").getByText("10 / 40")).toBeTruthy();
  });

  it("will not send more than the player has, a part of a coin, or nothing", () => {
    const calls = server({});
    show(list(project()), player());
    const input = card("Granary").getByLabelText("Gold to give to the Granary");
    const button = card("Granary").getByRole("button", { name: "Donate" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.change(input, { target: { value: "11" } });
    expect(card("Granary").getByText("You have 10 gold.")).toBeTruthy();
    expect(button.disabled).toBe(true);
    fireEvent.change(input, { target: { value: "2.5" } });
    expect(card("Granary").getByText("Enter a whole number of gold.")).toBeTruthy();
    expect(button.disabled).toBe(true);
    fireEvent.change(input, { target: { value: "0" } });
    expect(button.disabled).toBe(true);
    expect(calls.filter((call) => call.method === "POST")).toHaveLength(0);
  });
});

describe("the roll of builders", () => {
  const roll = Array.from({ length: 12 }, (_, index) => ({
    rank: index + 1,
    lineage_id: 100 + index,
    lineage: `Line ${index + 1}`,
    labour: 12 - index,
    gold: index === 0 ? 9 : 0,
  }));

  it("lists contributors in the order the server sent, each with labour and gold, each a link to the lineage", () => {
    // Sent in an order no client sort would give: by gold plus labour, not labour alone.
    const sent = [
      { rank: 1, lineage_id: 7, lineage: "Birch", labour: 0, gold: 9 },
      { rank: 2, lineage_id: 3, lineage: "Ash", labour: 5, gold: 1 },
      { rank: 3, lineage_id: 9, lineage: "Cedar", labour: 6, gold: 0 },
    ];
    render(<BuilderRoll roll={sent} />);
    const rows = within(screen.getByRole("list", { name: "Roll of builders" })).getAllByRole(
      "listitem",
    );
    expect(rows.map((row) => row.textContent)).toEqual([
      "1. Birch0 labour · 9 gold",
      "2. Ash5 labour · 1 gold",
      "3. Cedar6 labour · 0 gold",
    ]);
    expect(screen.getByRole("link", { name: "Birch" }).getAttribute("href")).toBe(
      "/world?lineage=7",
    );
  });

  it("shows ten, then all of them", () => {
    render(<BuilderRoll roll={roll} />);
    expect(screen.getAllByRole("listitem")).toHaveLength(10);
    fireEvent.click(screen.getByRole("button", { name: "Show all 12" }));
    expect(screen.getAllByRole("listitem")).toHaveLength(12);
    expect(screen.queryByRole("button", { name: /Show all/ })).toBeNull();
  });

  it("says so when nobody has built yet", () => {
    render(<BuilderRoll roll={[]} />);
    expect(screen.getByText("Nobody is on the roll of builders yet.")).toBeTruthy();
  });

  it("shows a player what they have put in themselves", () => {
    server({});
    show(list(project()), player({ contributions: [{ project_id: 1, labour: 3, gold: 4 }] }));
    expect(card("Granary").getByText("You have put in 3 labour and 4 gold.")).toBeTruthy();
  });
});

describe("the dashboard's project block", () => {
  it("shows each standing project and how far along it is, the same figures as the window", async () => {
    server({
      "GET /api/projects": () => ({
        body: list(
          project(),
          finished(),
          finished({ id: 3, name: "Library", state: "destroyed", upkeep: null }),
        ),
      }),
    });
    render(
      <QueryProvider>
        <ProjectProgress />
      </QueryProvider>,
    );
    const block = within(await screen.findByRole("region", { name: "Shared projects" }));
    expect(block.getAllByRole("listitem").map((row) => row.textContent)).toEqual([
      "Granary25%",
      "WallsFinished",
    ]);
  });

  it("is not there when nothing is being built", async () => {
    const calls = server({ "GET /api/projects": () => ({ body: list() }) });
    const { container } = render(
      <QueryProvider>
        <ProjectProgress />
      </QueryProvider>,
    );
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(container.textContent).toBe("");
  });
});
