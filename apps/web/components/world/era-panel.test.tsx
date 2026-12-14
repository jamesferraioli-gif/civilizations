// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { EraProgress } from "../../lib/world";
import { QueryProvider } from "../query-provider";
import { EraPanel, EraPanelView } from "./era-panel";

const progress = (overrides: Partial<EraProgress> = {}): EraProgress => ({
  year: 12,
  era: { number: 1, name: "Stone Age" },
  highest_era: 1,
  regressions: 0,
  summary: "Farming adoption at 22% of the 30% the next era needs",
  next: {
    number: 2,
    name: "Agricultural",
    held_before: false,
    knowledge: { have: 450, need: 900, percent: 50, met: false },
    gateway: { skill_id: "farming", skill: "Farming", share: 0.22, required: 0.3, met: false },
    years: { in_era: 12, minimum: 10, met: true },
  },
  transition: { state: "none" },
  prospect: null,
  upkeep: null,
  ...overrides,
});
const agricultural = (overrides: Partial<EraProgress> = {}) =>
  progress({
    era: { number: 2, name: "Agricultural" },
    highest_era: 2,
    summary: "Farming adoption at 68%, transition risk elevated",
    next: {
      number: 3,
      name: "Bronze Age",
      held_before: false,
      knowledge: { have: 5, need: 6, percent: 83, met: false },
      gateway: {
        skill_id: "metalworking",
        skill: "Metalworking",
        share: 0.04,
        required: 0.31,
        met: false,
      },
      years: { in_era: 3, minimum: 16, met: false },
    },
    upkeep: {
      status: "above",
      population: { have: 140, need: 20, margin: 120 },
      core_skills: { share: 0.14, required: 0.1, margin: 4 },
      years_below: 0,
      years_to_fall: 5,
      falls_to: "Stone Age",
    },
    ...overrides,
  });

const condition = (id: string) => document.querySelector(`li[data-condition="${id}"]`)!;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("era progress on the dashboard", () => {
  it("reads 450 of 900 knowledge as 50%", () => {
    render(<EraPanelView era={progress()} />);
    const knowledge = condition("knowledge");
    expect(knowledge.textContent).toContain("450 of 900 (50%)");
    expect(knowledge.getAttribute("data-met")).toBe("no");
    expect(knowledge.querySelector("rect")!.getAttribute("width")).toBe("50");
  });

  it("shows the gateway skill's share beside the share required, and whether it is met", () => {
    render(<EraPanelView era={progress()} />);
    const gateway = condition("gateway");
    expect(gateway.textContent).toContain("Farming adoption");
    expect(gateway.textContent).toContain("22% of the living hold it. 30% are needed.");
    expect(gateway.textContent).toContain("Not met");
    cleanup();

    const met = progress();
    met.next!.gateway = { ...met.next!.gateway, share: 0.34, met: true };
    render(<EraPanelView era={met} />);
    expect(condition("gateway").getAttribute("data-met")).toBe("yes");
    expect(condition("gateway").textContent).toContain("Met");
    expect(condition("gateway").textContent).not.toContain("Not met");
  });

  it("shows years in the era against the minimum", () => {
    render(<EraPanelView era={progress()} />);
    const years = condition("years");
    expect(years.textContent).toContain("Years in the Stone Age");
    expect(years.textContent).toContain("12 of at least 10 years.");
    expect(years.getAttribute("data-met")).toBe("yes");
    // A bar never runs past its end.
    expect(years.querySelector("rect")!.getAttribute("width")).toBe("100");
  });

  it("shows the summary line, and says all three conditions must hold together", () => {
    render(<EraPanelView era={agricultural()} />);
    const section = screen.getByRole("region", { name: "Era progress" });
    expect(
      within(section).getByText("Farming adoption at 68%, transition risk elevated"),
    ).toBeTruthy();
    expect(section.textContent).toContain("Toward the Bronze Age");
    expect(section.textContent).toContain("All three must hold in the same year.");
  });

  it("shows a transition as a risk word, for each of the four levels, and never a date or countdown", () => {
    for (const risk of ["low", "elevated", "high", "severe"] as const) {
      render(
        <EraPanelView
          era={agricultural({
            transition: {
              state: "in_progress",
              at_risk: "Famine",
              risk,
              gateway: { skill: "Farming", share: 0.68 },
            },
          })}
        />,
      );
      const box = screen.getByRole("status");
      expect(box.getAttribute("data-risk")).toBe(risk);
      expect(box.textContent).toContain(`Transition under way · risk ${risk}`);
      expect(box.textContent).toContain("At risk: Famine.");
      expect(box.textContent).toContain("There is never a date.");
      // No number in it at all: nothing to count down from.
      expect(box.textContent).not.toMatch(/[0-9]/);
      expect(box.textContent).not.toMatch(/years? (left|to go|remaining)|in \w+ years|chance of/i);
      cleanup();
    }
  });

  it("says so when no transition is under way, with what the next era would put at risk", () => {
    render(<EraPanelView era={progress({ prospect: { at_risk: "Famine", risk: "high" } })} />);
    const line = document.querySelector('[data-transition="none"]')!;
    expect(line.textContent).toContain("No transition is under way.");
    expect(line.textContent).toContain("would put this at risk: Famine");
    expect(line.querySelector("[data-prospect]")!.textContent).toBe("high");
    expect(screen.queryByRole("status")).toBeNull();
    cleanup();

    render(<EraPanelView era={progress()} />);
    expect(document.querySelector('[data-transition="none"]')!.textContent).toBe(
      "No transition is under way.",
    );
  });

  it("shows the margin above the upkeep floor as people and points", () => {
    render(<EraPanelView era={agricultural()} />);
    const upkeep = document.querySelector("[data-upkeep]")!;
    expect(upkeep.getAttribute("data-upkeep")).toBe("above");
    expect(upkeep.querySelector("[data-upkeep-margins]")!.textContent).toBe(
      "+120 people, +4 points",
    );
    expect(upkeep.textContent).toContain("Holding the Agricultural era");
    expect(upkeep.textContent).toContain("140 living of 20 needed");
    expect(upkeep.textContent).toContain("falls back to the Stone Age");
  });

  it("counts the years below the floor out of the five it takes to fall", () => {
    render(
      <EraPanelView
        era={agricultural({
          upkeep: {
            status: "below",
            population: { have: 19, need: 20, margin: -1 },
            core_skills: { share: 0.04, required: 0.1, margin: -6 },
            years_below: 3,
            years_to_fall: 5,
            falls_to: "Stone Age",
          },
        })}
      />,
    );
    const upkeep = document.querySelector("[data-upkeep]")!;
    expect(upkeep.getAttribute("data-upkeep")).toBe("below");
    expect(upkeep.textContent).toContain("Below the floor for 3 of 5 years");
    expect(upkeep.querySelector("[data-upkeep-margins]")!.textContent).toBe("−1 person, −6 points");
  });

  it("says the Stone Age has no floor, and the last era has nothing beyond it", () => {
    render(<EraPanelView era={progress()} />);
    expect(document.querySelector('[data-upkeep="none"]')!.textContent).toContain("no floor");
    cleanup();

    render(
      <EraPanelView
        era={agricultural({
          era: { number: 15, name: "Interstellar" },
          next: null,
          highest_era: 15,
        })}
      />,
    );
    expect(screen.getByText(/The Interstellar era is the last era/)).toBeTruthy();
    expect(document.querySelector("li[data-condition]")).toBeNull();
  });

  it("shows the collapse line and how far above it the civilization stands", () => {
    render(
      <EraPanelView
        era={agricultural({ collapse: { line: 100, living: 140, recent_peak: 200, margin: 40 } })}
      />,
    );
    const box = document.querySelector("[data-collapse]")!;
    expect(box.getAttribute("data-collapse")).toBe("above");
    expect(box.textContent).toContain("Collapse line: 100 people");
    expect(box.querySelector("[data-collapse-margin]")!.textContent).toBe(
      "140 are alive, +40 against the line.",
    );
    expect(box.textContent).toContain("everyone begins again in the Stone Age");
    cleanup();
    // None in the Stone Age.
    render(<EraPanelView era={progress({ collapse: null })} />);
    expect(document.querySelector("[data-collapse]")).toBeNull();
  });

  it("says when the world has fallen back, and when an era was held before", () => {
    const fallen = agricultural({ regressions: 2, highest_era: 4 });
    fallen.next!.held_before = true;
    render(<EraPanelView era={fallen} />);
    expect(document.querySelector("[data-regressions]")!.textContent).toBe(
      "This world has fallen back 2 times. The furthest it has reached is the Iron Age.",
    );
    expect(screen.getByRole("region", { name: "Era progress" }).textContent).toContain(
      "held before, so it can be regained sooner",
    );
    cleanup();
    render(<EraPanelView era={agricultural()} />);
    expect(document.querySelector("[data-regressions]")).toBeNull();
  });

  it("loads from the public era endpoint, and shows nothing if it cannot", async () => {
    const requested: string[] = [];
    vi.stubGlobal("EventSource", undefined);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        requested.push(String(input));
        return new Response(JSON.stringify(progress()), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }),
    );
    render(
      <QueryProvider>
        <EraPanel />
      </QueryProvider>,
    );
    expect(await screen.findByRole("region", { name: "Era progress" })).toBeTruthy();
    expect(requested).toEqual(["/api/world/era"]);
    cleanup();

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 503 })),
    );
    const { container } = render(
      <QueryProvider>
        <EraPanel />
      </QueryProvider>,
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(container.textContent).toBe("");
  });
});
