// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Turn } from "../../lib/turn";
import { TurnScreen } from "./turn-screen";

const SERVER_NOW = "2026-12-09T20:00:00.000Z";
const DEADLINE = "2026-12-10T00:00:00.000Z";

const LABELS = ["Work", "Explore", "Build", "Rest", "Learn", "Migrate"] as const;

function makeTurn(overrides: Partial<Turn> = {}): Turn {
  return {
    server_now: SERVER_NOW,
    world: { year: 12, era: 1 },
    deadline_at: DEADLINE,
    resolving: false,
    lineage: { name: "Oakwood" },
    character: {
      id: 1,
      born_year: 9,
      age: 3,
      region: { id: 1, name: "Homeland" },
      gold: 4,
      missed_turns: 0,
      can_learn_from_year: 12,
    },
    missed_turn_multiplier: 1,
    briefing_seen: true,
    goals: [],
    default_action: "work",
    default_action_label: "Work",
    action: null,
    situation: null,
    actions: LABELS.map((label) => ({
      action_type: label.toLowerCase() as Turn["actions"][number]["action_type"],
      label,
      effect: `${label} effect.`,
      risk_note: `${label} risk.`,
      food_note: label === "Work" ? "Food: gathers enough for 2 people." : "Food: gathers none.",
      enabled: label !== "Migrate",
      reason: label === "Migrate" ? "There is nowhere to migrate to yet" : null,
    })),
    migrate_targets: [],
    ...overrides,
  };
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

interface FakeServer {
  turn: Turn;
  /** Every request the page made, in order. */
  requests: { method: string; url: string; body: unknown }[];
  /** Set to make the next PUT /api/me/action answer with this instead. */
  failNextPut: Response | null;
  turnStatus: number;
  /** What GET /api/world/dashboard answers. Null: it fails. */
  dashboard: unknown;
}

/** A stand-in for the API that behaves like it: a PUT replaces the stored action. */
function fakeServer(turn: Turn): FakeServer {
  const server: FakeServer = {
    turn,
    requests: [],
    failNextPut: null,
    turnStatus: 200,
    dashboard: null,
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      server.requests.push({ method, url, body });

      if (url === "/api/me/turn") {
        if (server.turnStatus === 401)
          return json(401, { code: "NOT_SIGNED_IN", message: "Sign in" });
        if (server.turnStatus === 404)
          return json(404, { code: "NO_LIVING_CHARACTER", message: "No" });
        if (server.turnStatus !== 200) return json(server.turnStatus, {});
        return json(200, server.turn);
      }
      if (url === "/api/me/action" && method === "PUT") {
        if (server.failNextPut) {
          const response = server.failNextPut;
          server.failNextPut = null;
          return response;
        }
        const option = server.turn.actions.find((entry) => entry.action_type === body.action_type)!;
        const action = {
          action_type: body.action_type,
          label: option.label,
          dilemma_answer: body.dilemma_answer ?? null,
          target_project_id: null,
          target_region_id: body.target_region_id ?? null,
          submitted_at: SERVER_NOW,
          updated_at: SERVER_NOW,
        };
        server.turn = {
          ...server.turn,
          action,
          character: { ...server.turn.character, missed_turns: 0 },
          missed_turn_multiplier: 1,
        };
        return json(200, { year: server.turn.world.year, action, missed_turns: 0 });
      }
      if (url === "/api/world/dashboard" && server.dashboard) return json(200, server.dashboard);
      if (url === "/api/me/briefing-seen" && method === "PUT") {
        server.turn = { ...server.turn, briefing_seen: true };
        return json(200, { briefing_seen: true });
      }
      return json(404, {});
    }),
  );
  return server;
}

const card = (label: string) =>
  document.querySelector(`button[data-action="${label.toLowerCase()}"]`) as HTMLButtonElement;
const cards = () => Array.from(document.querySelectorAll<HTMLButtonElement>("button[data-action]"));
const puts = (server: FakeServer) =>
  server.requests.filter((request) => request.url === "/api/me/action");

async function renderLoaded(server: FakeServer, navigate = vi.fn()) {
  render(<TurnScreen navigate={navigate} />);
  if (server.turn.briefing_seen) await waitFor(() => expect(cards()).toHaveLength(6));
  return navigate;
}

beforeEach(() => {
  vi.stubGlobal("EventSource", undefined);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("home turn screen", () => {
  describe("action cards", () => {
    it("shows exactly six cards, with Work marked as the default when nothing is submitted", async () => {
      const server = fakeServer(makeTurn());
      await renderLoaded(server);

      expect(
        cards().map(
          (entry) =>
            within(entry).getByText(/^(Work|Explore|Build|Rest|Learn|Migrate)$/).textContent,
        ),
      ).toEqual([...LABELS]);
      expect(within(card("Work")).getByText("Default")).toBeTruthy();
      expect(within(card("Work")).getByText("Played for you if you choose nothing.")).toBeTruthy();
      for (const label of LABELS.slice(1)) {
        expect(within(card(label)).queryByText("Default")).toBeNull();
      }
      // Nothing is shown as chosen.
      expect(cards().every((entry) => entry.getAttribute("aria-pressed") === "false")).toBe(true);
      expect(screen.getByText(/Nothing chosen yet/)).toBeTruthy();
    });

    it("shows each card's effect and risk note from the response", async () => {
      await renderLoaded(fakeServer(makeTurn()));
      expect(within(card("Explore")).getByText("Explore effect.")).toBeTruthy();
      expect(within(card("Explore")).getByText("Risk: Explore risk.")).toBeTruthy();
    });

    it("saves a chosen card with PUT /api/me/action and shows it as the choice", async () => {
      const server = fakeServer(makeTurn());
      await renderLoaded(server);

      fireEvent.click(card("Explore"));
      await waitFor(() => expect(within(card("Explore")).getByText("✓ Your choice")).toBeTruthy());

      expect(puts(server)).toEqual([
        { method: "PUT", url: "/api/me/action", body: { action_type: "explore" } },
      ]);
      expect(card("Explore").getAttribute("aria-pressed")).toBe("true");
      expect(screen.getByText(/Saved: Explore/)).toBeTruthy();
      // Once something is chosen, nothing is marked as the default.
      expect(screen.queryByText("Default")).toBeNull();
    });

    it("replaces the choice when another card is selected before the deadline", async () => {
      const server = fakeServer(makeTurn());
      await renderLoaded(server);

      fireEvent.click(card("Explore"));
      await waitFor(() => expect(screen.getByText(/Saved: Explore/)).toBeTruthy());
      fireEvent.click(card("Rest"));
      await waitFor(() => expect(screen.getByText(/Saved: Rest/)).toBeTruthy());

      expect(puts(server).map((request) => request.body)).toEqual([
        { action_type: "explore" },
        { action_type: "rest" },
      ]);
      expect(card("Rest").getAttribute("aria-pressed")).toBe("true");
      expect(card("Explore").getAttribute("aria-pressed")).toBe("false");
      expect(screen.getAllByText("✓ Your choice")).toHaveLength(1);
    });

    it("shows an already saved choice when the page loads", async () => {
      const turn = makeTurn();
      turn.action = {
        action_type: "build",
        label: "Build",
        dilemma_answer: null,
        target_project_id: null,
        target_region_id: null,
        submitted_at: SERVER_NOW,
        updated_at: SERVER_NOW,
      };
      await renderLoaded(fakeServer(turn));
      expect(card("Build").getAttribute("aria-pressed")).toBe("true");
      expect(screen.queryByText("Default")).toBeNull();
    });

    it("does not choose a card that is unavailable, and says why", async () => {
      const turn = makeTurn();
      turn.actions[4] = {
        ...turn.actions[4]!,
        enabled: false,
        reason: "Newborns cannot learn for 3 years",
      };
      const server = fakeServer(turn);
      await renderLoaded(server);

      const learn = card("Learn");
      expect(learn.getAttribute("aria-disabled")).toBe("true");
      expect(
        within(learn).getByText("Not available: Newborns cannot learn for 3 years."),
      ).toBeTruthy();
      fireEvent.click(learn);
      expect(puts(server)).toHaveLength(0);
    });

    it("says on every card what the action does to the food store, beside its risk", async () => {
      await renderLoaded(fakeServer(makeTurn()));
      expect(within(card("Work")).getByText("Food: gathers enough for 2 people.")).toBeTruthy();
      expect(within(card("Explore")).getByText("Food: gathers none.")).toBeTruthy();
      expect(within(card("Work")).getByText("Risk: Work risk.")).toBeTruthy();
      expect(document.querySelectorAll("[data-food-note]")).toHaveLength(6);
    });

    it("does not let Build be chosen in the Stone Age, and says why", async () => {
      const turn = makeTurn();
      turn.actions[2] = {
        ...turn.actions[2]!,
        enabled: false,
        reason: "Nothing can be built in the Stone Age",
      };
      const server = fakeServer(turn);
      await renderLoaded(server);

      const build = card("Build");
      expect(build.getAttribute("aria-disabled")).toBe("true");
      expect(
        within(build).getByText("Not available: Nothing can be built in the Stone Age."),
      ).toBeTruthy();
      fireEvent.click(build);
      expect(puts(server)).toHaveLength(0);
    });

    it("sends the chosen region with Migrate", async () => {
      const turn = makeTurn({
        migrate_targets: [
          { id: 7, name: "Hills" },
          { id: 9, name: "Coast" },
        ],
      });
      turn.actions[5] = { ...turn.actions[5]!, enabled: true, reason: null };
      const server = fakeServer(turn);
      await renderLoaded(server);

      fireEvent.change(screen.getByLabelText("Move to"), { target: { value: "9" } });
      fireEvent.click(card("Migrate"));
      await waitFor(() => expect(puts(server)).toHaveLength(1));
      expect(puts(server)[0]!.body).toEqual({ action_type: "migrate", target_region_id: 9 });
    });

    it("puts the old choice back and says so when the save is refused", async () => {
      const server = fakeServer(makeTurn());
      await renderLoaded(server);
      fireEvent.click(card("Work"));
      await waitFor(() => expect(screen.getByText(/Saved: Work/)).toBeTruthy());

      server.failNextPut = json(500, {});
      fireEvent.click(card("Rest"));
      await waitFor(() =>
        expect(screen.getByRole("alert").textContent).toMatch(
          /could not be saved\. Your previous choice still stands/,
        ),
      );
      expect(card("Work").getAttribute("aria-pressed")).toBe("true");
      expect(card("Rest").getAttribute("aria-pressed")).toBe("false");
    });

    it("works from the keyboard: every card can be focused, and the choice is not shown by colour alone", async () => {
      const server = fakeServer(makeTurn());
      await renderLoaded(server);

      for (const entry of cards()) {
        expect(entry.tagName).toBe("BUTTON");
        expect(entry.tabIndex).toBe(0);
        // Not the disabled attribute: an unavailable card must stay reachable so its reason can be read.
        expect(entry.disabled).toBe(false);
        entry.focus();
        expect(document.activeElement).toBe(entry);
      }
      // Migrate is unavailable, and its reason is tied to the button for screen readers.
      const reasonId = card("Migrate").getAttribute("aria-describedby")!;
      expect(document.getElementById(reasonId)!.textContent).toMatch(/nowhere to migrate/);

      // A native button turns Enter and Space into a click.
      card("Rest").focus();
      fireEvent.click(document.activeElement!);
      await waitFor(() => expect(card("Rest").getAttribute("aria-pressed")).toBe("true"));
      expect(within(card("Rest")).getByText("✓ Your choice")).toBeTruthy();
    });
  });

  describe("countdown", () => {
    it("counts hours, minutes and seconds to the deadline from server time", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      vi.setSystemTime(new Date(SERVER_NOW));
      await renderLoaded(fakeServer(makeTurn()));

      expect(screen.getByRole("timer").textContent).toBe("04:00:00");
      await act(async () => {
        await vi.advanceTimersByTimeAsync(61_000);
      });
      expect(screen.getByRole("timer").textContent).toBe("03:58:59");
      expect(screen.getByRole("timer").getAttribute("aria-label")).toBe(
        "3 hours, 58 minutes and 59 seconds until the deadline",
      );
    });

    it("is correct when the device clock is an hour wrong, either way", async () => {
      for (const deviceTime of ["2026-12-09T21:00:00.000Z", "2026-12-09T19:00:00.000Z"]) {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        vi.setSystemTime(new Date(deviceTime));
        await renderLoaded(fakeServer(makeTurn()));

        // Four hours by the server, whatever the device believes.
        expect(screen.getByRole("timer").textContent).toBe("04:00:00");
        await act(async () => {
          await vi.advanceTimersByTimeAsync(2000);
        });
        expect(screen.getByRole("timer").textContent).toBe("03:59:58");
        cleanup();
        vi.useRealTimers();
      }
    });

    it("switches to a resolving message at zero, and closes the cards", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      vi.setSystemTime(new Date("2026-12-09T23:59:58.000Z"));
      const server = fakeServer(makeTurn({ server_now: "2026-12-09T23:59:58.000Z" }));
      await renderLoaded(server);
      expect(screen.getByRole("timer").textContent).toBe("00:00:02");

      await act(async () => {
        await vi.advanceTimersByTimeAsync(3000);
      });
      expect(screen.queryByRole("timer")).toBeNull();
      expect(screen.getByText("The year is resolving")).toBeTruthy();
      expect(cards().every((entry) => entry.getAttribute("aria-disabled") === "true")).toBe(true);
      fireEvent.click(card("Work"));
      expect(puts(server)).toHaveLength(0);
    });

    it("shows the resolving message when the server says the year is resolving", async () => {
      await renderLoaded(fakeServer(makeTurn({ resolving: true })));
      expect(screen.getByText("The year is resolving")).toBeTruthy();
    });
  });

  describe("missed-turn warning", () => {
    it("states the count and the multiplier for a character with missed turns", async () => {
      const turn = makeTurn({ missed_turn_multiplier: 8 });
      turn.character.missed_turns = 3;
      await renderLoaded(fakeServer(turn));
      const warning = screen.getByRole("alert");
      expect(warning.textContent).toContain("You have missed 3 turns in a row.");
      expect(warning.textContent).toContain("×8");
    });

    it("uses the singular for one missed turn", async () => {
      const turn = makeTurn({ missed_turn_multiplier: 2 });
      turn.character.missed_turns = 1;
      await renderLoaded(fakeServer(turn));
      expect(screen.getByRole("alert").textContent).toContain("You have missed 1 turn in a row.");
      expect(screen.getByRole("alert").textContent).toContain("×2");
    });

    it("shows no warning to a character with no missed turns", async () => {
      await renderLoaded(fakeServer(makeTurn()));
      expect(screen.queryByRole("alert")).toBeNull();
      expect(screen.queryByText(/missed/)).toBeNull();
    });

    it("clears the warning once an action is chosen", async () => {
      const turn = makeTurn({ missed_turn_multiplier: 4 });
      turn.character.missed_turns = 2;
      await renderLoaded(fakeServer(turn));
      fireEvent.click(card("Work"));
      await waitFor(() => expect(screen.queryByText(/You have missed/)).toBeNull());
    });
  });

  describe("newborn briefing", () => {
    it("is shown before the cards are usable, and not again after it is dismissed", async () => {
      const server = fakeServer(makeTurn({ briefing_seen: false }));
      render(<TurnScreen navigate={vi.fn()} />);

      const briefing = await screen.findByRole("dialog");
      expect(within(briefing).getByText(/is born/).textContent).toBe("Oakwood is born");
      expect(briefing.textContent).toContain("Year 12 of the Stone Age");
      expect(briefing.textContent).toContain("Choices are blind");
      expect(briefing.textContent).toContain("If you choose nothing, you Work");
      expect(briefing.textContent).toContain("Death is part of it");
      // No cards yet.
      expect(cards()).toHaveLength(0);

      fireEvent.click(screen.getByRole("button", { name: "Begin" }));
      await waitFor(() => expect(cards()).toHaveLength(6));
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(server.requests.some((request) => request.url === "/api/me/briefing-seen")).toBe(true);

      // Reloading the page: the server remembers.
      cleanup();
      render(<TurnScreen navigate={vi.fn()} />);
      await waitFor(() => expect(cards()).toHaveLength(6));
      expect(screen.queryByRole("dialog")).toBeNull();
    });
  });

  describe("situation and goals", () => {
    it("says a year has no special conditions, and says so when a life has no goals", async () => {
      await renderLoaded(fakeServer(makeTurn()));
      expect(screen.getByText("No special conditions")).toBeTruthy();
      // It never calls the year quiet: the world may be in trouble all the same.
      expect(screen.queryByText(/quiet year|Nothing unusual/)).toBeNull();
      expect(screen.getByText("This life has no goals.")).toBeTruthy();
    });

    it("shows a condition", async () => {
      await renderLoaded(
        fakeServer(
          makeTurn({
            situation: {
              id: 4,
              kind: "condition",
              title: "A hard winter",
              description: "Food is scarce.",
            },
          }),
        ),
      );
      expect(screen.getByText("A hard winter")).toBeTruthy();
      expect(screen.getByText("Food is scarce.")).toBeTruthy();
    });

    it("sends a dilemma answer in the same request as the action", async () => {
      const server = fakeServer(
        makeTurn({
          situation: {
            id: 5,
            kind: "dilemma",
            title: "Strangers at the border",
            options: { a: "Take them in", b: "Turn them away" },
          },
        }),
      );
      await renderLoaded(server);

      // Answer first: nothing is sent until an action is chosen.
      fireEvent.click(screen.getByRole("button", { name: "Take them in" }));
      expect(puts(server)).toHaveLength(0);
      fireEvent.click(card("Work"));
      await waitFor(() => expect(puts(server)).toHaveLength(1));
      expect(puts(server)[0]!.body).toEqual({ action_type: "work", dilemma_answer: "a" });

      // Changing the answer afterwards re-sends the same action with the new answer.
      fireEvent.click(screen.getByRole("button", { name: /Turn them away/ }));
      await waitFor(() => expect(puts(server)).toHaveLength(2));
      expect(puts(server)[1]!.body).toMatchObject({ action_type: "work", dilemma_answer: "b" });
    });

    it("shows exactly the three goals of this life, each with its progress", async () => {
      const goal = (
        id: string,
        description: string,
        type: string,
        progress: number,
        target: number,
      ) => ({
        id,
        description,
        type,
        progress,
        target,
        completed: progress >= target,
        completed_year: progress >= target ? 11 : null,
      });
      await renderLoaded(
        fakeServer(
          makeTurn({
            goals: [
              goal("survive_ten_years", "Survive ten years", "survive_years", 4, 10),
              goal("make_discovery", "Make a discovery", "make_discovery", 0, 1),
              goal("live_through_die_off", "Live through a die-off", "survive_die_off", 1, 1),
            ],
          }),
        ),
      );
      const goals = screen.getByRole("region", { name: "Your goals this life" });
      const rows = within(goals).getAllByRole("listitem");
      expect(rows).toHaveLength(3);
      expect(rows[0]!.textContent).toContain("Survive ten years");
      expect(rows[0]!.textContent).toContain("4 / 10 years");
      expect(rows[1]!.textContent).toContain("0 / 1");
      // Completed: a tick and words, not colour alone.
      expect(rows[2]!.textContent).toContain("✓ Live through a die-off");
      expect(rows[2]!.textContent).toContain("completed in year 11");
    });

    it("opens the skills window from the Learn card, and saves nothing by itself", async () => {
      const server = fakeServer(makeTurn());
      const navigate = await renderLoaded(server);
      expect(card("Learn").textContent).toContain("Tap to choose a skill.");
      fireEvent.click(card("Learn"));
      expect(navigate).toHaveBeenCalledWith("/skills");
      expect(puts(server)).toHaveLength(0);
    });

    it("shows which skill a Learn action is aimed at", async () => {
      await renderLoaded(
        fakeServer(
          makeTurn({
            action: {
              action_type: "learn",
              label: "Learn",
              dilemma_answer: null,
              target_project_id: null,
              target_region_id: null,
              target_skill_id: "pottery_storage",
              learn_mode: "learn",
              submitted_at: SERVER_NOW,
              updated_at: SERVER_NOW,
            },
          }),
        ),
      );
      expect(card("Learn").textContent).toContain("Learning pottery storage. Tap to change.");
      expect(card("Learn").getAttribute("aria-pressed")).toBe("true");
    });
  });

  describe("character status", () => {
    it("shows the lineage name, age, region, skill and gold from the private response", async () => {
      await renderLoaded(fakeServer(makeTurn()));
      const status = screen.getByRole("region", { name: "Your character" });
      expect(status.textContent).toContain("Oakwood");
      expect(status.textContent).toContain("3 years");
      expect(status.textContent).toContain("Homeland");
      expect(status.textContent).toContain("None yet");
      expect(within(status).getByText("4")).toBeTruthy();
    });
  });

  describe("loading, errors and redirects", () => {
    it("sends a player with no living character to the queue", async () => {
      const server = fakeServer(makeTurn());
      server.turnStatus = 404;
      const navigate = vi.fn();
      render(<TurnScreen navigate={navigate} />);
      await waitFor(() => expect(navigate).toHaveBeenCalledWith("/queue"));
      expect(cards()).toHaveLength(0);
    });

    it("sends a visitor whose session has ended to sign-in, with the reason", async () => {
      const server = fakeServer(makeTurn());
      server.turnStatus = 401;
      const navigate = vi.fn();
      render(<TurnScreen navigate={navigate} />);
      await waitFor(() => expect(navigate).toHaveBeenCalledWith("/sign-in?error=session"));
    });

    it("goes to sign-in when the session ends while choosing", async () => {
      const server = fakeServer(makeTurn());
      const navigate = await renderLoaded(server);
      server.failNextPut = json(401, { code: "NOT_SIGNED_IN", message: "Sign in to continue." });
      fireEvent.click(card("Work"));
      await waitFor(() => expect(navigate).toHaveBeenCalledWith("/sign-in?error=session"));
    });

    it("shows a loading state, then an error with a retry, and never a chosen action", async () => {
      const server = fakeServer(makeTurn());
      server.turnStatus = 400;
      render(<TurnScreen navigate={vi.fn()} />);
      expect(screen.getByText("Loading your turn…")).toBeTruthy();

      const error = await screen.findByRole("alert");
      expect(error.textContent).toContain("Your turn could not be loaded.");
      expect(error.textContent).toContain("Nothing has been chosen for you.");
      expect(cards()).toHaveLength(0);
      expect(screen.queryByText(/Your choice|Default|Saved/)).toBeNull();

      server.turnStatus = 200;
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
      await waitFor(() => expect(cards()).toHaveLength(6));
    });

    it("loads the new year when the server announces that the year has resolved", async () => {
      const listeners: Record<string, () => void> = {};
      let closed = false;
      class FakeEventSource {
        constructor(readonly url: string) {}
        addEventListener(name: string, listener: () => void) {
          listeners[name] = listener;
        }
        removeEventListener() {}
        close() {
          closed = true;
        }
      }
      vi.stubGlobal("EventSource", FakeEventSource);

      const server = fakeServer(makeTurn());
      await renderLoaded(server);
      expect(screen.getByText(/Year 12 of the Stone Age/)).toBeTruthy();

      server.turn = makeTurn({ world: { year: 13, era: 1 } });
      act(() => listeners["year-resolved"]!());
      await waitFor(() => expect(screen.getByText(/Year 13 of the Stone Age/)).toBeTruthy());

      cleanup();
      expect(closed).toBe(true);
    });

    it("asks the server only for the player's own turn and the world's public totals", async () => {
      const server = fakeServer(makeTurn());
      await renderLoaded(server);
      fireEvent.click(card("Work"));
      await waitFor(() => expect(puts(server)).toHaveLength(1));
      const urls = new Set(server.requests.map((request) => request.url));
      expect([...urls].sort()).toEqual(["/api/me/action", "/api/me/turn", "/api/world/dashboard"]);
    });
  });

  describe("state of the world", () => {
    const dashboard = (overrides: Record<string, unknown> = {}) => ({
      server_now: SERVER_NOW,
      world: { number: 1, year: 12, era: 1 },
      deadline_at: DEADLINE,
      resolving: false,
      population: { living: 100, cap: 1000 },
      queue: { length: 0 },
      food: { reserve: 310 },
      risks: { food_reserve_low: false },
      warnings: [],
      knowledge: 0,
      stability: { value: 85, max: 100 },
      previous_world: null,
      regions: [],
      last_year: {
        year: 11,
        food: { produced: 240, consumed: 100, shortfall: 0, reserve: 310 },
      },
      history: [],
      ...overrides,
    });
    const shown = async (overrides: Record<string, unknown> = {}, navigate = vi.fn()) => {
      const server = fakeServer(makeTurn());
      server.dashboard = dashboard(overrides);
      await renderLoaded(server, navigate);
      const heading = await screen.findByRole("heading", { name: "State of the world" });
      return heading.closest("section")!;
    };

    it("is one calm line when nothing is wrong", async () => {
      const section = await shown();
      expect(section.textContent).toContain("Food in store: 310.");
      expect(section.textContent).toContain("Last year 240 was gathered and 100 eaten.");
      expect(section.textContent).toContain("Stability 85 of 100.");
      expect(section.textContent).toContain("No warning signs.");
      expect(within(section).queryByRole("alert")).toBeNull();
    });

    it("warns that food is running low, and says what last year fell short by", async () => {
      const section = await shown({
        food: { reserve: 12 },
        risks: { food_reserve_low: true },
        last_year: { year: 11, food: { produced: 60, consumed: 100, shortfall: 28, reserve: 12 } },
      });
      expect(within(section).getByRole("alert").textContent).toContain("Food is running low.");
      expect(section.textContent).toContain("Last year fell 28 short.");
      expect(section.textContent).not.toContain("No warning signs.");
    });

    it("flags low stability and lists each warning sign with its level and cause", async () => {
      const section = await shown({
        stability: { value: 41.6, max: 100 },
        warnings: [
          { trigger: "low_stability", level: "high", reason: "Stability at 42, unrest risk high" },
        ],
      });
      expect(section.textContent).toContain(
        "Stability 42 of 100: below 50, fewer children are born.",
      );
      const warning = within(section).getByRole("list", { name: "Warning signs" });
      expect(warning.textContent).toContain("high");
      expect(warning.textContent).toContain("Stability at 42, unrest risk high");
    });

    it("shows political strain only when there is some", async () => {
      const politics = (level: string, reason: string | null) => ({
        structure: { id: "monarchy", name: "Monarchy", since_year: 3, strengths: [], costs: [] },
        scales: [],
        turnout: 1,
        strain: { level, reason },
        can_break: true,
        readings: [],
      });
      const calm = await shown({ politics: politics("none", null) });
      expect(calm.querySelector("[data-strain]")).toBeNull();
      expect(calm.textContent).toContain("No warning signs.");
      cleanup();
      const strained = await shown({
        politics: politics("high", "Power is gathering in very few hands."),
      });
      const strain = strained.querySelector('[data-strain="high"]')!;
      expect(strain.textContent).toContain("High strain on the Monarchy");
      expect(strain.textContent).toContain("Power is gathering in very few hands.");
      expect(strained.textContent).not.toContain("No warning signs.");
    });

    it("opens the Dashboard for everything else", async () => {
      const navigate = vi.fn();
      const section = await shown({}, navigate);
      fireEvent.click(within(section).getByRole("button", { name: "See the whole Dashboard" }));
      expect(navigate).toHaveBeenCalledWith("/dashboard");
    });

    it("is left out when the totals cannot be loaded, and the turn still works", async () => {
      const server = fakeServer(makeTurn());
      await renderLoaded(server);
      await waitFor(() =>
        expect(server.requests.some((request) => request.url === "/api/world/dashboard")).toBe(
          true,
        ),
      );
      expect(screen.queryByText("State of the world")).toBeNull();
      fireEvent.click(card("Work"));
      await waitFor(() => expect(puts(server)).toHaveLength(1));
    });

    it("shows nothing anyone chose: only totals from the last resolved year", async () => {
      const section = await shown();
      expect(section.textContent).not.toMatch(/chose|resting|exploring|submitted/i);
    });
  });
});
