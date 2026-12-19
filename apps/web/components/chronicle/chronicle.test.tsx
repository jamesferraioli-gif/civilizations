// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChronicleEntry, ChroniclePage, Hall } from "../../lib/chronicle";
import { QueryProvider } from "../query-provider";
import { ChronicleScreen, EntryCard, HallView, NotableLives } from "./chronicle-screen";

let nextId = 1;
const entry = (changes: Partial<ChronicleEntry>): ChronicleEntry => ({
  id: nextId++,
  year: 40,
  kind: "era_change",
  text: "Year 40: the civilization entered the Bronze Age era, leaving the Agricultural.",
  lineages: [],
  data: {},
  monument_id: null,
  ...changes,
});
const dieOff = entry({
  kind: "die_off",
  text: "Year 40: a die-off took 75 of 400, brought on by crowding and disease and unrest. Expected toll 17%; it took 19%.",
  data: {
    factors: [
      { trigger: "density", imbalance: 1.4, expectedToll: 0.12 },
      { trigger: "low_stability", imbalance: 0.6, expectedToll: 0.05 },
    ],
    expectedToll: 0.17,
    luck: 1.1,
    finalToll: 0.187,
    living: 400,
    deaths: 75,
  },
});
const death = entry({
  kind: "death",
  text: "Year 40: Ash died of sickness, aged 31.",
  lineages: [{ id: 7, linkable: true }],
  data: { lineageName: "Ash", cause: "sickness", age: 31 },
});
const credit = entry({
  kind: "project_credit",
  text: "Year 40: the Granary was finished in Homeland. Built by Birch, Ash and Cedar.",
  lineages: [
    { id: 8, linkable: true },
    { id: 7, linkable: true },
    { id: 9, linkable: false },
  ],
  data: {
    builders: [
      { lineageId: 8, name: "Birch", contribution: 12, rank: 1, linkable: true },
      { lineageId: 7, name: "Ash", contribution: 9, rank: 2, linkable: true },
      { lineageId: 9, name: "Cedar", contribution: 4, rank: 3, linkable: false },
    ],
  },
});
const page = (entries: ChronicleEntry[], changes: Partial<ChroniclePage> = {}): ChroniclePage => ({
  world: { id: 1, number: 3, year: 61 },
  entries,
  next_cursor: null,
  notable_lives: [],
  ...changes,
});

/** A server for the chronicle that answers by what was asked, and remembers each request. */
function server(answer: (params: URLSearchParams) => ChroniclePage) {
  const asked: URLSearchParams[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), "http://x");
      asked.push(url.searchParams);
      return new Response(JSON.stringify(answer(url.searchParams)), {
        headers: { "content-type": "application/json" },
      });
    }),
  );
  return asked;
}
const show = () =>
  render(
    <QueryProvider>
      <ChronicleScreen />
    </QueryProvider>,
  );
const list = (ui: React.ReactNode) => render(<ul>{ui}</ul>);

beforeEach(() => window.history.replaceState(null, "", "/world?panel=chronicle"));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("a chronicle entry", () => {
  it("opens a die-off to show what set it off, the final toll, and one row for each factor with its weight", () => {
    list(<EntryCard entry={dieOff} />);
    const toggle = screen.getByRole("button", { name: "Show the calculation" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("table")).toBeNull();
    fireEvent.click(toggle);
    expect(screen.getByRole("button", { name: "Hide" }).getAttribute("aria-expanded")).toBe("true");
    const rows = within(screen.getByRole("table")).getAllByRole("row").slice(1);
    expect(rows.map((row) => row.textContent)).toEqual([
      "Crowding and disease1.412%",
      "Unrest0.65%",
    ]);
    expect(screen.getByText("Expected toll", { selector: "dt" }).nextSibling?.textContent).toBe(
      "17%",
    );
    expect(screen.getByText("Luck").nextSibling?.textContent).toBe("×1.1");
    expect(screen.getByText("Final toll").nextSibling?.textContent).toBe("18.7%");
    expect(screen.getByText(/It took 75 of 400\./)).toBeTruthy();
  });

  it("can be opened from the keyboard: the toggle is a button", () => {
    list(<EntryCard entry={dieOff} />);
    const toggle = screen.getByRole("button", { name: "Show the calculation" });
    toggle.focus();
    expect(document.activeElement).toBe(toggle);
    expect(toggle.tagName).toBe("BUTTON");
  });

  it("links the lineage named in a death to its card", () => {
    list(<EntryCard entry={death} />);
    const link = screen.getByRole("link", { name: "Ash" });
    expect(link.getAttribute("href")).toBe("/lineages/7");
    expect(link.parentElement!.textContent).toContain("Ash died of sickness, aged 31.");
  });

  it("shows a name as plain text once its lineage is gone", () => {
    list(<EntryCard entry={{ ...death, lineages: [{ id: 7, linkable: false }] }} />);
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.getByRole("listitem").textContent).toContain("Ash died of sickness, aged 31.");
  });

  it("lists a project's builders in the order sent, the largest first, each linked while it can be", () => {
    list(<EntryCard entry={credit} />);
    fireEvent.click(screen.getByRole("button", { name: "Show the roll of builders" }));
    const rows = within(screen.getByRole("list", { name: "Roll of builders" })).getAllByRole(
      "listitem",
    );
    expect(rows.map((row) => row.textContent)).toEqual(["1. Birch12", "2. Ash9", "3. Cedar4"]);
    expect(screen.getByRole("link", { name: "Birch" }).getAttribute("href")).toBe("/lineages/8");
    expect(screen.queryByRole("link", { name: "Cedar" })).toBeNull();
  });

  it("says when an event left a monument", () => {
    list(<EntryCard entry={{ ...dieOff, monument_id: 4 }} />);
    expect(screen.getByText("A monument stands")).toBeTruthy();
  });
});

describe("the chronicle window", () => {
  it("shows entries under their years, newest first, without the single deaths by default", async () => {
    const asked = server(() =>
      page([entry({ year: 41, text: "Year 41: the Granary was finished." }), dieOff]),
    );
    show();
    const years = await screen.findAllByRole("region", { name: /^Year / });
    expect(years.map((year) => year.getAttribute("aria-label"))).toEqual(["Year 41", "Year 40"]);
    expect(asked[0]!.get("order")).toBe("newest");
    expect(asked[0]!.get("highlights")).toBe("1");
    expect(asked[0]!.get("kind")).toBeNull();
  });

  it("filters by kind, and keeps the filter in the address", async () => {
    const asked = server((params) =>
      page(
        params.get("kind") === "regression"
          ? [entry({ kind: "regression", text: "Year 30: the civilization fell back." })]
          : [dieOff],
      ),
    );
    show();
    await screen.findAllByRole("region", { name: /^Year / });
    fireEvent.click(screen.getByRole("button", { name: "Regressions" }));
    await screen.findByText(/The civilization fell back\./);
    expect(screen.getByRole("button", { name: "Regressions" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
    expect(asked.at(-1)!.get("kind")).toBe("regression");
    expect(asked.at(-1)!.get("highlights")).toBeNull();
    expect(new URLSearchParams(window.location.search).get("kind")).toBe("regression");
    expect(new URLSearchParams(window.location.search).get("panel")).toBe("chronicle");
  });

  it("opens on the filter in the address", async () => {
    window.history.replaceState(null, "", "/world?panel=chronicle&kind=die_off");
    const asked = server(() => page([dieOff]));
    show();
    await screen.findAllByRole("region", { name: /^Year / });
    expect(asked[0]!.get("kind")).toBe("die_off");
    expect(screen.getByRole("button", { name: "Die-offs" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
  });

  it("loads earlier entries a page at a time", async () => {
    const asked = server((params) =>
      params.get("cursor")
        ? page([entry({ year: 12, text: "Year 12: an older thing." })], {
            notable_lives: undefined,
          })
        : page([dieOff], { next_cursor: "40:9" }),
    );
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Earlier entries" }));
    await screen.findByText(/An older thing\./);
    expect(asked.at(-1)!.get("cursor")).toBe("40:9");
    expect(screen.queryByRole("button", { name: "Earlier entries" })).toBeNull();
    expect(screen.getAllByRole("region", { name: /^Year / })).toHaveLength(2);
  });

  it("jumps to a year, and back to the latest", async () => {
    const asked = server(() => page([dieOff]));
    show();
    await screen.findAllByRole("region", { name: /^Year / });
    fireEvent.change(screen.getByLabelText("Jump to year"), { target: { value: "25" } });
    fireEvent.click(screen.getByRole("button", { name: "Go" }));
    await waitFor(() => expect(asked.at(-1)!.get("to")).toBe("25"));
    fireEvent.click(await screen.findByRole("button", { name: "Back to the latest" }));
    await waitFor(() => expect(asked.at(-1)!.get("to")).toBeNull());
  });

  it("says so when nothing has been written, and when a filter finds nothing", async () => {
    server(() => page([]));
    show();
    expect(await screen.findByText(/Nothing has been written yet/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cataclysms" }));
    expect(await screen.findByText("No cataclysms have been recorded.")).toBeTruthy();
  });

  it("lists the notable lives, each name a link", async () => {
    render(
      <NotableLives
        lives={[
          { record: "oldest_living", lineage_id: 7, name: "Ash", years: 61, since_year: 40 },
          { record: "longest_life_ever", lineage_id: 8, name: "Birch", years: 88, since_year: 12 },
        ]}
      />,
    );
    const rows = within(screen.getByRole("region", { name: "Notable lives" })).getAllByRole(
      "listitem",
    );
    expect(rows.map((row) => row.textContent)).toEqual([
      "Oldest livingAsh, 61 years",
      "Longest life of any worldBirch, 88 years",
    ]);
    expect(screen.getByRole("link", { name: "Birch" }).getAttribute("href")).toBe("/lineages/8");
  });
});

describe("the hall of worlds", () => {
  const hall: Hall = {
    ended: [
      {
        world_id: 2,
        number: 2,
        furthest_era: 9,
        furthest_era_name: "Modern",
        years_lasted: 1000,
        cause: "great_flood",
        planets_settled: 3,
        planets_alive: 1,
        thousand_year: false,
        ended_at: null,
      },
      {
        world_id: 1,
        number: 1,
        furthest_era: 4,
        furthest_era_name: "Iron Age",
        years_lasted: 212,
        cause: "attrition",
        planets_settled: 0,
        planets_alive: 0,
        thousand_year: true,
        ended_at: null,
      },
    ],
    records: {
      longest_lived_lineage: { lineage_id: 8, name: "Birch", years: 88, linkable: true },
      longest_world: { number: 2, years: 1000 },
      furthest_era: { number: 2, era: 9, era_name: "Modern" },
    },
  };

  it("lists each ended world with what it reached, how long it lasted, what finished it and its planets", () => {
    render(<HallView hall={hall} />);
    const second = within(screen.getByRole("listitem", { name: "World 2" }));
    expect(
      second.getByText(/Lasted 1000 years\. Reached the Modern era\. Finished by: great flood\./),
    ).toBeTruthy();
    expect(second.getByText("Planets settled: 3. Alive at the end: 1.")).toBeTruthy();
    expect(second.queryByText("Thousand-year record")).toBeNull();
    expect(
      within(screen.getByRole("listitem", { name: "World 1" })).getByText("Thousand-year record"),
    ).toBeTruthy();
    expect(
      within(screen.getByRole("region", { name: "Ended worlds" }))
        .getAllByRole("listitem")
        .map((row) => row.getAttribute("aria-label")),
    ).toEqual(["World 2", "World 1"]);
  });

  it("shows the records across all worlds, the longest-lived lineage a link", () => {
    render(<HallView hall={hall} />);
    const records = within(screen.getByRole("region", { name: "Records across all worlds" }));
    expect(records.getByRole("link", { name: "Birch" }).getAttribute("href")).toBe("/lineages/8");
    expect(records.getByText(/88 years/)).toBeTruthy();
    expect(records.getByText("World 2, 1000 years")).toBeTruthy();
    expect(records.getByText("Modern, by world 2")).toBeTruthy();
  });

  it("says so when no world has ended", () => {
    render(
      <HallView
        hall={{
          ended: [],
          records: { longest_lived_lineage: null, longest_world: null, furthest_era: null },
        }}
      />,
    );
    expect(screen.getByText("No world has ended yet. This is the first.")).toBeTruthy();
    expect(screen.getAllByText("None yet")).toHaveLength(3);
  });
});
