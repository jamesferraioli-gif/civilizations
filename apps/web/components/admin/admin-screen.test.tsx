// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PanelButtons } from "../worldview/ui/windows";
import { AdminScreen, type AdminStats, ago, share } from "./admin-screen";

const NOW = new Date("2026-12-18T12:00:00Z").getTime();

const stats = (changes: Partial<AdminStats> = {}): AdminStats => ({
  generatedAt: "2026-12-18T11:58:00Z",
  world: {
    number: 3,
    year: 61,
    era: 2,
    stability: 72,
    knowledge: 14,
    living: 1200,
    lastResolvedAt: "2026-12-18T00:00:05Z",
    lastYear: { year: 60, births: 12, deaths: 3 },
  },
  humans: {
    accounts: 14,
    named: 12,
    living: 9,
    waiting: 3,
    unnamed: 2,
    newLastDay: 1,
    newLastWeek: 5,
    deleted: 1,
    emailsOff: 2,
  },
  bots: { active: 1300, living: 1191, waiting: 109, retired: 4 },
  turns: {
    thisYear: { year: 61, eligible: 9, submitted: 4 },
    recent: [
      { year: 60, eligible: 9, submitted: 3, skipped: 6 },
      { year: 59, eligible: 8, submitted: 6, skipped: 2 },
    ],
    idle: { one: 6, three: 4, seven: 2 },
  },
  emails: { year: 61, sent: 10, failed: 1, pending: 0 },
  flaggedNames: [],
  ...changes,
});

function show(status: number, body: unknown = {}) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify(body), { status })),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <AdminScreen now={() => NOW} />
    </QueryClientProvider>,
  );
}
const group = async (name: string | RegExp) => within(await screen.findByRole("region", { name }));
/** The number shown under a label. */
const tile = (scope: ReturnType<typeof within>, label: string | RegExp) =>
  scope.getByText(label).parentElement!.querySelector("dd")!.textContent;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the admin window", () => {
  it("shows people and computer-run lineages apart", async () => {
    show(200, stats());
    const people = await group("People");
    expect(tile(people, "Players")).toBe("12");
    expect(tile(people, "Alive now")).toBe("9");
    expect(tile(people, "Waiting to be born")).toBe("3");
    expect(tile(people, "Signed in, never named")).toBe("2");
    const bots = await group("Computer-run lineages");
    expect(tile(bots, "In the game")).toBe("1,300");
    expect(tile(bots, "Alive now")).toBe("1,191");
    expect(tile(bots, "People among the living")).toBe("1%");
  });

  it("shows who has chosen this year and who skipped, year by year", async () => {
    show(200, stats());
    const turns = await group("Turns (people only)");
    expect(tile(turns, "Chosen so far, year 61")).toBe("4 of 9");
    expect(tile(turns, "Skipped last year (60)")).toBe("6 of 9");
    expect(tile(turns, "Missed 7 or more in a row")).toBe("2");
    const rows = turns.getAllByRole("row").map((row) => row.textContent);
    expect(rows[1]).toBe("609" + "3" + "6" + "67%");
    expect(rows[2]).toBe("598" + "6" + "2" + "25%");
  });

  it("says whether the daily run and the daily email happened", async () => {
    show(200, stats());
    const world = await group("The world and the daily run");
    expect(tile(world, "Last year resolved")).toBe("12 hours ago");
    expect(world.getByText("On schedule")).toBeTruthy();
    const emails = await group("Daily email, year 61");
    expect(tile(emails, "Sent")).toBe("10");
    expect(tile(emails, "Failed")).toBe("1");
  });

  it("warns when no year has resolved for more than a day", async () => {
    const world = stats().world!;
    show(200, stats({ world: { ...world, lastResolvedAt: "2026-12-16T00:00:05Z" } }));
    expect(await screen.findByText(/check the worker/)).toBeTruthy();
  });

  it("lists names the filter would refuse, or says there are none", async () => {
    show(200, stats({ flaggedNames: ["Big Ass"] }));
    expect((await group("Names to look at")).getByText("Big Ass")).toBeTruthy();
    cleanup();
    show(200, stats());
    expect((await group("Names to look at")).getByText(/No player/)).toBeTruthy();
  });

  it("lists open reports with their reasons, or says there are none", async () => {
    show(
      200,
      stats({
        reports: {
          open: 3,
          lineages: [{ name: "Rudename", reports: 2, reasons: ["Rude", "Very rude"] }],
        },
      }),
    );
    const reports = await group("Reports from players");
    expect(reports.getByText("3 open reports.")).toBeTruthy();
    expect(reports.getByRole("listitem").textContent).toBe("Rudename · 2 reports“Rude”“Very rude”");
    cleanup();
    show(200, stats());
    expect((await group("Reports from players")).getByText("No open reports.")).toBeTruthy();
  });

  it("shows nothing at all to anyone the server refuses", async () => {
    show(404, { code: "NOT_FOUND" });
    expect(await screen.findByText("Nothing here.")).toBeTruthy();
    expect(screen.queryByRole("region")).toBeNull();
  });

  it("says so when the numbers cannot be loaded", async () => {
    show(500);
    expect((await screen.findByRole("alert")).textContent).toMatch(/Could not load/);
  });

  it("copes with an empty game", async () => {
    show(
      200,
      stats({
        world: null,
        emails: null,
        turns: { thisYear: null, recent: [], idle: { one: 0, three: 0, seven: 0 } },
      }),
    );
    expect(await screen.findByText("There is no active world.")).toBeTruthy();
  });
});

describe("the admin button", () => {
  const buttons = (viewer: { signedIn: boolean; living: boolean; admin?: boolean }) => {
    render(
      <PanelButtons viewer={viewer} live state={{ panel: null, year: null }} open={() => {}} />,
    );
    return screen.getAllByRole("button").map((button) => button.textContent);
  };

  it("is offered to the owner and to nobody else", () => {
    expect(buttons({ signedIn: true, living: true, admin: true })).toContain("Admin");
    cleanup();
    expect(buttons({ signedIn: true, living: true })).not.toContain("Admin");
    cleanup();
    expect(buttons({ signedIn: false, living: false, admin: true })).not.toContain("Admin");
  });
});

describe("the admin window's words", () => {
  it("writes shares as whole percentages, and a dash for none of nothing", () => {
    expect(share(1, 3)).toBe("33%");
    expect(share(0, 5)).toBe("0%");
    expect(share(0, 0)).toBe("–");
  });

  it("says how long ago in plain words", () => {
    const at = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
    expect(ago(at(0), NOW)).toBe("just now");
    expect(ago(at(1), NOW)).toBe("1 minute ago");
    expect(ago(at(45), NOW)).toBe("45 minutes ago");
    expect(ago(at(60), NOW)).toBe("1 hour ago");
    expect(ago(at(60 * 30), NOW)).toBe("30 hours ago");
    expect(ago(at(60 * 72), NOW)).toBe("3 days ago");
  });
});
