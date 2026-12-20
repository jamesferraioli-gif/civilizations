// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { subscribeToEvents } from "../lib/events";
import type { LineageCardData } from "../lib/worldview";
import type { QueueStanding } from "../lib/world";
import { MonumentCard } from "./chronicle/chronicle-screen";
import { FollowAndReport } from "./lineage/follow-and-report";
import { QueryProvider } from "./query-provider";
import { Predictions } from "./world/predictions";
import { FeedPanel } from "./worldview/ui/live-feed";

const card = (viewer: LineageCardData["viewer"]): LineageCardData => ({
  id: 7,
  name: "Ash",
  status: "living",
  life: null,
  queue_position: null,
  viewer,
  lives: 1,
  longest_life: 0,
  eras_witnessed: 0,
  die_offs_survived: 0,
  goals_completed: 0,
  discoveries: 0,
  projects_contributed: 0,
  past_lives: [],
});

interface Call {
  url: string;
  method: string;
  body: unknown;
}
/** A server that answers by address and method, and remembers each request. */
function server(answer: (call: Call) => { status?: number; body: unknown }) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const call = {
        url: String(input),
        method: init?.method ?? "GET",
        body: init?.body ? JSON.parse(String(init.body)) : null,
      };
      calls.push(call);
      const { status = 200, body } = answer(call);
      return new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      });
    }),
  );
  return calls;
}
const inQuery = (ui: React.ReactNode) => render(<QueryProvider>{ui}</QueryProvider>);

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("follow and report, under a lineage card", () => {
  it("asks a signed-out reader to sign in", () => {
    inQuery(<FollowAndReport card={card(null)} />);
    expect(screen.getByRole("link", { name: "Sign in" }).getAttribute("href")).toBe("/sign-in");
    expect(screen.queryByRole("button", { name: "Follow" })).toBeNull();
  });

  it("offers nothing on the reader's own lineage", () => {
    const { container } = inQuery(<FollowAndReport card={card({ own: true, following: false })} />);
    expect(container.textContent).toBe("");
  });

  it("follows and unfollows", async () => {
    const calls = server(() => ({ body: { following: true } }));
    inQuery(<FollowAndReport card={card({ own: false, following: false })} />);
    const button = screen.getByRole("button", { name: "Follow" });
    expect(button.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(button);
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toEqual({ url: "/api/lineages/7/follow", method: "POST", body: null });

    cleanup();
    inQuery(<FollowAndReport card={card({ own: false, following: true })} />);
    const following = screen.getByRole("button", { name: "Following" });
    expect(following.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(following);
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1]).toMatchObject({ url: "/api/lineages/7/follow", method: "DELETE" });
  });

  it("sends a report with its reason, and says so", async () => {
    const calls = server(() => ({ status: 201, body: { report: { id: 1 } } }));
    inQuery(<FollowAndReport card={card({ own: false, following: false })} />);
    fireEvent.click(screen.getByRole("button", { name: "Report this lineage" }));
    const send = screen.getByRole("button", { name: "Send report" }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("What is wrong with this lineage?"), {
      target: { value: "  A rude name " },
    });
    fireEvent.click(send);
    expect(await screen.findByText("Reported. Thank you.")).toBeTruthy();
    expect(calls[0]).toEqual({
      url: "/api/lineages/7/report",
      method: "POST",
      body: { reason: "A rude name" },
    });
  });

  it("shows why a report was refused", async () => {
    server(() => ({ status: 429, body: { message: "You have sent several reports." } }));
    inQuery(<FollowAndReport card={card({ own: false, following: false })} />);
    fireEvent.click(screen.getByRole("button", { name: "Report this lineage" }));
    fireEvent.change(screen.getByLabelText("What is wrong with this lineage?"), {
      target: { value: "x" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send report" }));
    expect((await screen.findByRole("alert")).textContent).toBe("You have sent several reports.");
  });
});

describe("guesses on the queue screen", () => {
  const standing = (
    changes: Partial<NonNullable<QueueStanding["predictions"]>> = {},
  ): NonNullable<QueueStanding["predictions"]> => ({
    foresight: 0.03,
    foresight_cap: 0.2,
    places_now: 12,
    worth: { die_off_this_year: 0.01, era_advance_within_10: 0.03 },
    window_years: 10,
    this_year: null,
    past: [],
    ...changes,
  });

  it("shows foresight as a share of the line, and what it is worth in places today", () => {
    inQuery(<Predictions predictions={standing()} year={12} />);
    const section = within(screen.getByRole("region", { name: "Predictions" }));
    expect(section.getByText("3% of the line")).toBeTruthy();
    expect(section.getByText(/12 places today/)).toBeTruthy();
    expect(
      section.getByText(/1% for this year’s,\s+3% for the longer one, up to\s+20% in one wait/),
    ).toBeTruthy();
    expect(section.getByText(/A guess changes nothing in the world/)).toBeTruthy();
  });

  it("leaves out the places when the share comes to none, and says when the cap is reached", () => {
    inQuery(<Predictions predictions={standing({ foresight: 0, places_now: 0 })} year={12} />);
    expect(screen.getByText("0% of the line")).toBeTruthy();
    expect(screen.queryByText(/places today/)).toBeNull();
    cleanup();
    inQuery(<Predictions predictions={standing({ foresight: 0.2 })} year={12} />);
    expect(screen.getByText(/You hold all the foresight one wait can earn/)).toBeTruthy();
  });

  it("sends the chosen question with yes or no", async () => {
    const calls = server(() => ({ status: 201, body: { prediction: {} } }));
    inQuery(<Predictions predictions={standing()} year={12} />);
    fireEvent.click(
      screen.getByRole("radio", { name: "Will the civilization reach a new era within 10 years?" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "No" }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toEqual({
      url: "/api/me/prediction",
      method: "POST",
      body: { kind: "era_advance_within_10", answer: false },
    });
  });

  it("shows this year's guess in place of the buttons once it is made", () => {
    inQuery(
      <Predictions
        predictions={standing({
          this_year: {
            id: 1,
            year: 12,
            kind: "die_off_this_year",
            answer: true,
            resolved: false,
            correct: null,
            resolves_by_year: 12,
          },
        })}
        year={12}
      />,
    );
    expect(screen.queryByRole("button", { name: "Yes" })).toBeNull();
    expect(screen.getByRole("status").textContent).toBe(
      "Your guess for year 12: Will there be a die-off this year? Yes. Settled when this year resolves.",
    );
  });

  it("lists earlier guesses with how they came out", () => {
    const past = (id: number, changes: object) => ({
      id,
      year: 12 - id,
      kind: "die_off_this_year" as const,
      answer: false,
      resolved: true,
      correct: true,
      resolves_by_year: 12 - id,
      ...changes,
    });
    inQuery(
      <Predictions
        predictions={standing({
          past: [
            past(1, {}),
            past(2, { correct: false }),
            past(3, {
              kind: "era_advance_within_10",
              answer: true,
              resolved: false,
              correct: null,
              resolves_by_year: 18,
            }),
          ],
        })}
        year={12}
      />,
    );
    const rows = within(screen.getByRole("list", { name: "Earlier guesses" })).getAllByRole(
      "listitem",
    );
    expect(rows.map((row) => row.textContent)).toEqual([
      "Year 11: Will there be a die-off this year? No. Right.",
      "Year 10: Will there be a die-off this year? No. Wrong.",
      "Year 9: Will the civilization reach a new era within 10 years? Yes. Settled by year 18.",
    ]);
  });

  it("says why a guess was not saved", async () => {
    server(() => ({ status: 403, body: { message: "Only those waiting can guess." } }));
    inQuery(<Predictions predictions={standing()} year={12} />);
    fireEvent.click(screen.getByRole("button", { name: "Yes" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Only those waiting can guess.");
  });
});

describe("the live feed", () => {
  /** A stand-in for the browser's event stream that the test can speak through. */
  function fakeStream() {
    const handlers = new Map<string, ((message: MessageEvent) => void)[]>();
    let opened = 0;
    class FakeEventSource {
      constructor(readonly url: string) {
        opened++;
      }
      addEventListener(type: string, handler: (message: MessageEvent) => void) {
        handlers.set(type, [...(handlers.get(type) ?? []), handler]);
      }
      close() {}
    }
    vi.stubGlobal("EventSource", FakeEventSource);
    const say = (type: string, data: unknown = {}) =>
      act(() => {
        for (const handler of handlers.get(type) ?? []) {
          handler({ data: JSON.stringify(data) } as MessageEvent);
        }
      });
    return { say, opened: () => opened };
  }
  const entry = (id: number, kind: string, text: string) => ({
    id,
    year: 40,
    kind,
    text,
    lineages: [],
    data: {},
    monument_id: null,
  });

  it("shows nothing until something is written", () => {
    const stream = fakeStream();
    const { container } = render(<FeedPanel />);
    stream.say("hello");
    expect(container.textContent).toBe("");
    expect(stream.opened()).toBe(1);
  });

  it("shows chronicle entries as they arrive, newest first, each once", () => {
    const stream = fakeStream();
    render(<FeedPanel />);
    stream.say(
      "chronicle",
      entry(1, "era_change", "Year 40: the civilization entered the Bronze Age era."),
    );
    stream.say("chronicle", entry(2, "die_off", "Year 40: a die-off took 75 of 400."));
    stream.say("chronicle", entry(2, "die_off", "Year 40: a die-off took 75 of 400."));
    const rows = within(
      screen.getByRole("list", { name: "Just written in the chronicle" }),
    ).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(rows[0]!.textContent).toContain("A die-off took 75 of 400.");
    expect(rows[1]!.textContent).toContain("entered the Bronze Age era.");
  });

  it("counts single deaths and discoveries without listing each", () => {
    const stream = fakeStream();
    render(<FeedPanel />);
    stream.say("chronicle", entry(1, "death", "Year 40: Ash died of sickness, aged 31."));
    stream.say("chronicle", entry(2, "death", "Year 40: Birch died of sickness, aged 20."));
    expect(screen.queryByText(/Ash died/)).toBeNull();
    expect(screen.getByText(/And 2 deaths and discoveries\./)).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "See them in the chronicle" }).getAttribute("href"),
    ).toBe("/world?panel=chronicle&kind=death");
  });

  it("tells a follower about their lineages, one line each, the latest news", () => {
    const stream = fakeStream();
    render(<FeedPanel />);
    const record = {
      type: "record",
      lineage_id: 7,
      name: "Ash",
      year: 40,
      years: 12,
      region_id: 1,
      region_name: "Homeland",
      skill: "Farming",
      skill_level: 2,
      lives: 1,
      longest_life: 12,
    };
    stream.say("followed", record);
    stream.say("followed", { ...record, lineage_id: 8, name: "Birch", skill: null });
    stream.say("followed", {
      type: "death",
      lineage_id: 7,
      name: "Ash",
      cause: "great_flood",
      age: 13,
      year: 41,
    });
    const rows = within(screen.getByRole("list", { name: "Lineages you follow" })).getAllByRole(
      "listitem",
    );
    expect(rows.map((row) => row.textContent)).toEqual([
      "Ash died in year 41, aged 13: great flood.",
      "Birch lives on in Homeland, 12 years into this life.",
    ]);
    expect(screen.getByRole("link", { name: "Ash" }).getAttribute("href")).toBe("/lineages/7");
  });

  it("shows a feed opened late what arrived while it was closed", () => {
    const stream = fakeStream();
    // Something else on the page keeps the connection open, as the world view does.
    const stop = subscribeToEvents(() => {});
    const first = render(<FeedPanel />);
    first.unmount();
    stream.say("chronicle", entry(1, "die_off", "Year 40: a die-off took 75 of 400."));
    render(<FeedPanel />);
    expect(screen.getByText(/A die-off took 75 of 400\./)).toBeTruthy();
    stop();
  });

  it("says when the connection is lost, and stops saying so when it is back", () => {
    const stream = fakeStream();
    render(<FeedPanel />);
    stream.say("error");
    expect(screen.getByRole("status").textContent).toBe("Connection lost. Reconnecting…");
    stream.say("hello");
    expect(screen.queryByRole("status")).toBeNull();
  });
});

describe("a monument", () => {
  it("shows what it remembers, its toll and the lineages lost", async () => {
    server(() => ({
      body: {
        id: 4,
        world_number: 3,
        year: 62,
        region_id: 1,
        region_name: "Homeland",
        toll_pct: 0.31,
        kind: "cataclysm",
        text: "Year 62: a plague struck Homeland.",
        lost: [
          { lineage_id: 7, name: "Ash" },
          { lineage_id: 8, name: "Birch" },
        ],
        lost_count: 3,
      },
    }));
    inQuery(<MonumentCard id={4} />);
    const section = within(await screen.findByRole("region", { name: "Monument of year 62" }));
    expect(section.getByText("Year 62: a plague struck Homeland.")).toBeTruthy();
    expect(
      section.getByText(/It took 31% of everyone alive\.\s+3 lineages were lost\./),
    ).toBeTruthy();
    expect(
      within(section.getByRole("list", { name: "Lineages lost" }))
        .getAllByRole("link")
        .map((link) => link.getAttribute("href")),
    ).toEqual(["/lineages/7", "/lineages/8"]);
    expect(section.getByText("And 1 more who can no longer be named.")).toBeTruthy();
  });

  it("says so when there is no such monument", async () => {
    server(() => ({ status: 404, body: { message: "Nothing here by that id." } }));
    inQuery(<MonumentCard id={99} />);
    expect((await screen.findByRole("alert")).textContent).toBe(
      "That monument could not be found.",
    );
  });
});
