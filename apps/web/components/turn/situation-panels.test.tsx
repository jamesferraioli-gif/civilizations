// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DilemmaSplit, Turn } from "../../lib/turn";
import type { AttritionCalculation, RiskReading, YearReview } from "../../lib/world";
import { AttritionView } from "../attrition/attrition-view";
import { RiskIndicators, SinceCataclysm } from "../world/dashboard-screen";
import { ReviewView } from "../world/review-view";
import { DilemmaResult, ForewarningPanel, LastDilemmaPanel, SituationPanel } from "./panels";

afterEach(cleanup);

const turn = (changes: Partial<Turn> = {}): Turn =>
  ({
    world: { year: 61, era: 3 },
    situation: null,
    action: null,
    ...changes,
  }) as Turn;
const SPLIT: DilemmaSplit = {
  counts: { a: 7, b: 3 },
  shares: { a: 0.7, b: 0.3 },
  carried: "a",
  common_good: "a",
  common_good_carried: true,
  gold_paid: true,
};
const strangers = {
  id: 3,
  kind: "dilemma" as const,
  title: "Strangers at the border",
  description: "A people driven from their own land ask to settle among us.",
  effects: [],
  options: { a: "Welcome them", b: "Turn them away" },
};

describe("the situation card", () => {
  const show = (situation: Turn["situation"], answer: "a" | "b" | null = null, closed = false) => {
    const onAnswer = vi.fn();
    render(
      <SituationPanel
        turn={turn({ situation })}
        answer={answer}
        closed={closed}
        onAnswer={onAnswer}
      />,
    );
    return onAnswer;
  };

  it("shows a dilemma's title, body and two answers, and passes on the one picked", () => {
    const onAnswer = show(strangers);
    expect(screen.getByText("Strangers at the border")).toBeTruthy();
    expect(screen.getByText(/driven from their own land/)).toBeTruthy();
    const buttons = screen.getAllByRole("button");
    expect(buttons.map((button) => button.textContent)).toEqual(["Welcome them", "Turn them away"]);
    fireEvent.click(buttons[1]!);
    expect(onAnswer).toHaveBeenCalledWith("b");
    // It says the answer is blind, and nothing about which side is which.
    expect(screen.getByText(/Nobody sees how you answered/)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/common good/i);
  });

  it("marks the answer already chosen, so a reload shows it still selected", () => {
    show(strangers, "a");
    const [welcome, turnAway] = screen.getAllByRole("button");
    expect(welcome!.getAttribute("aria-pressed")).toBe("true");
    expect(turnAway!.getAttribute("aria-pressed")).toBe("false");
  });

  it("takes no answer once the deadline has passed", () => {
    const onAnswer = show(strangers, null, true);
    fireEvent.click(screen.getAllByRole("button")[0]!);
    expect(onAnswer).not.toHaveBeenCalled();
  });

  it("shows a condition's effect text, and no answer controls", () => {
    show({
      id: 4,
      kind: "condition",
      title: "Harsh winter",
      description: "The passes close early.",
      effects: [
        "All food grown is down 20%.",
        "Resting protects more than usual in a die-off: risk down 30%.",
      ],
      options: null,
    });
    expect(screen.getByText("Harsh winter")).toBeTruthy();
    const effects = within(screen.getByRole("list", { name: "What this changes" }));
    expect(effects.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "All food grown is down 20%.",
      "Resting protects more than usual in a die-off: risk down 30%.",
    ]);
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });

  it("shows a quiet year's card with no effects and no answer controls, and never calls the world calm", () => {
    show({
      id: 5,
      kind: "quiet",
      title: "Market day",
      description: "Traders haggle.",
      effects: [],
      options: null,
    });
    expect(screen.getByText("Market day")).toBeTruthy();
    expect(screen.getByText("No special conditions")).toBeTruthy();
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("says there are no special conditions when no card was drawn", () => {
    show({ id: null, kind: "quiet", title: null, description: null, effects: [], options: null });
    expect(screen.getByText("No special conditions")).toBeTruthy();
    cleanup();
    show(null);
    expect(screen.getByText("No special conditions")).toBeTruthy();
  });
});

describe("a dilemma's published result", () => {
  it("heads the new year with last year's split, in shares, and which answer carried", () => {
    render(
      <LastDilemmaPanel
        turn={turn({
          last_dilemma: {
            year: 60,
            title: "Strangers at the border",
            options: { a: "Welcome them", b: "Turn them away" },
            split: SPLIT,
          },
        })}
      />,
    );
    const panel = within(screen.getByRole("region", { name: /How last year.s dilemma came out/ }));
    const rows = panel.getAllByRole("listitem").map((row) => row.textContent);
    expect(rows[0]).toMatch(/Welcome them.*Carried.*70%/);
    expect(rows[1]).toMatch(/Turn them away.*30%/);
    expect(panel.getByText(/"Welcome them" carried/).textContent).toMatch(/earned 1 extra gold/);
  });

  it("says nothing of gold when none was paid, as in an era before gold", () => {
    render(
      <DilemmaResult options={{ a: "Yes", b: "No" }} split={{ ...SPLIT, gold_paid: false }} />,
    );
    expect(screen.getByText(/"Yes" carried/).textContent).not.toMatch(/gold/);
  });

  it("is not there when last year had no dilemma", () => {
    const { container } = render(<LastDilemmaPanel turn={turn({ last_dilemma: null })} />);
    expect(container.textContent).toBe("");
  });

  it("says a tie carried nothing, and that nobody answering came to nothing", () => {
    const options = { a: "Yes", b: "No" };
    render(
      <DilemmaResult
        options={options}
        split={{
          ...SPLIT,
          counts: { a: 4, b: 4 },
          shares: { a: 0.5, b: 0.5 },
          carried: null,
          common_good_carried: false,
        }}
      />,
    );
    expect(screen.getByText(/It was a tie, so neither carried/)).toBeTruthy();
    expect(screen.queryByText("Carried")).toBeNull();
    cleanup();
    render(
      <DilemmaResult
        options={options}
        split={{
          ...SPLIT,
          counts: { a: 0, b: 0 },
          shares: { a: 0, b: 0 },
          carried: null,
          common_good_carried: false,
        }}
      />,
    );
    expect(screen.getByText("Nobody answered, so nothing came of it.")).toBeTruthy();
  });

  it("marks the reader's own answer when it is theirs to see", () => {
    render(<DilemmaResult options={{ a: "Yes", b: "No" }} split={SPLIT} yourAnswer="b" />);
    const rows = screen.getAllByRole("listitem").map((row) => row.textContent);
    expect(rows[1]).toMatch(/Your answer/);
    expect(rows[0]).not.toMatch(/Your answer/);
  });
});

describe("forewarning", () => {
  it("tells a holder of the skill what is coming and when, and says only they can see it", () => {
    render(
      <ForewarningPanel
        turn={turn({
          warnings: [
            { type: "meteor_impact", name: "Meteor impact", in_years: 3 },
            { type: "plague", name: "Plague", in_years: 1 },
          ],
        })}
      />,
    );
    const panel = screen.getByRole("status");
    expect(panel.textContent).toMatch(/Meteor impact: in 3 years\./);
    expect(panel.textContent).toMatch(/Plague: in 1 year\./);
    expect(panel.textContent).toMatch(/Only those with a skill like yours/);
  });

  it("shows nothing at all to anyone else", () => {
    const { container } = render(<ForewarningPanel turn={turn({ warnings: [] })} />);
    expect(container.textContent).toBe("");
    cleanup();
    expect(render(<ForewarningPanel turn={turn()} />).container.textContent).toBe("");
  });
});

describe("the dashboard's risk panel", () => {
  const level = (
    trigger: string,
    name: string,
    lvl: RiskReading["level"],
    label: string,
    reason: string | null = null,
  ): RiskReading => ({ trigger, name, level: lvl, label, reason });
  const levels = [
    level("era_transition", "Era transition", "low", "Low"),
    level(
      "skill_out_of_band",
      "Skill outside its band",
      "elevated",
      "Raised",
      "Farming at 62% of the living, above its band",
    ),
    level(
      "food_shortage_or_surplus",
      "Food",
      "high",
      "High",
      "Food stores below a year's eating, famine risk high",
    ),
    level(
      "density",
      "Crowding and disease",
      "severe",
      "Severe",
      "Homeland at 310% of what its land can hold",
    ),
    level("low_stability", "Low stability", "low", "Low"),
  ];
  const scale = [
    { level: "low" as const, label: "Low", from: 0 },
    { level: "elevated" as const, label: "Raised", from: 0.25 },
    { level: "high" as const, label: "High", from: 1 },
    { level: "severe" as const, label: "Severe", from: 2 },
  ];

  it("shows one level for each of the five triggers, as a word", () => {
    render(<RiskIndicators levels={levels} scale={scale} />);
    const rows = screen.getAllByRole("listitem");
    expect(rows).toHaveLength(5);
    expect(rows.map((row) => row.textContent!.replace(/[○◔◑●]\s/, ""))).toEqual([
      "Era transitionLow",
      "Skill outside its bandRaisedFarming at 62% of the living, above its band",
      "FoodHighFood stores below a year's eating, famine risk high",
      "Crowding and diseaseSevereHomeland at 310% of what its land can hold",
      "Low stabilityLow",
    ]);
  });

  it("uses a mark as well as a colour, so the level does not rest on colour alone", () => {
    render(<RiskIndicators levels={levels} scale={scale} />);
    const marks = screen
      .getAllByRole("listitem")
      .map((row) => row.textContent!.match(/[○◔◑●]/)?.[0]);
    expect(marks).toEqual(["○", "◔", "◑", "●", "○"]);
  });

  it("has no date, countdown, probability or cataclysm in it", () => {
    render(
      <RiskIndicators levels={levels.map((risk) => ({ ...risk, reason: null }))} scale={scale} />,
    );
    const panel = screen.getByRole("region", { name: "Risk of a die-off" }).textContent!;
    expect(panel).not.toMatch(/\d/);
    expect(panel).not.toMatch(
      /countdown|chance of \d|probab|cataclysm|next die-off in|years? until/i,
    );
    expect(panel).toMatch(/There is never a date/);
  });

  it("takes its labels from the server, not from the level", () => {
    render(<RiskIndicators levels={[level("density", "Crowding", "elevated", "Heightened")]} />);
    expect(screen.getByRole("listitem").textContent).toContain("Heightened");
    expect(screen.getByRole("listitem").textContent).not.toContain("Raised");
  });

  it("says how long since the last cataclysm, as information only, with no gauge or forecast", () => {
    render(<SinceCataclysm years={12} />);
    const line = screen.getByText(/Years since last cataclysm: 12/);
    expect(line.textContent).toMatch(/Information only\. It does not predict anything\./);
    expect(line.getAttribute("title")).toMatch(/does not predict anything/);
    expect(
      document.querySelector("meter, progress, [role='meter'], [role='progressbar']"),
    ).toBeNull();
    cleanup();
    render(<SinceCataclysm years={null} />);
    expect(screen.getByText(/No cataclysm has struck this world\./)).toBeTruthy();
    cleanup();
    expect(render(<SinceCataclysm years={undefined} />).container.textContent).toBe("");
  });
});

describe("the published calculation of a die-off", () => {
  const calculation: AttritionCalculation = {
    id: 4,
    world: { number: 3 },
    year: 57,
    triggers: [
      {
        trigger: "era_transition",
        name: "Era transition",
        active: false,
        fired: false,
        level: "low",
        level_label: "Low",
        reason: null,
        expected_toll: null,
        note: null,
      },
      {
        trigger: "skill_out_of_band",
        name: "Skill outside its band",
        active: false,
        fired: false,
        level: "low",
        level_label: "Low",
        reason: null,
        expected_toll: null,
        note: null,
      },
      {
        trigger: "food_shortage_or_surplus",
        name: "Food",
        active: true,
        fired: false,
        level: "elevated",
        level_label: "Raised",
        reason: "Stores low",
        expected_toll: null,
        note: null,
      },
      {
        trigger: "density",
        name: "Crowding and disease",
        active: true,
        fired: true,
        level: "high",
        level_label: "High",
        reason: "Homeland at 130% of what its land can hold",
        expected_toll: 0.13,
        note: null,
      },
      {
        trigger: "low_stability",
        name: "Low stability",
        active: false,
        fired: false,
        level: "low",
        level_label: "Low",
        reason: null,
        expected_toll: null,
        note: null,
      },
    ],
    expected_toll: 0.13,
    luck: 1.1,
    relief: 1,
    final_toll: 0.143,
    living: 400,
    deaths: 61,
    weights: [
      { factor: "rest", label: "Resting that year", value: 0.6, unit: "times" },
      { factor: "missed_turn", label: "Each missed turn in a row", value: 2, unit: "times" },
      { factor: "resilience", label: "A skill's resilience, at most", value: 0.3, unit: "share" },
      { factor: "cap", label: "The highest chance anyone can have", value: 0.9, unit: "share" },
    ],
    chances: { average: 0.143, highest: 0.9, lowest: 0.02, at_cap: 3 },
  };

  it("shows what set it off, the expected toll, luck and the final toll", () => {
    render(<AttritionView calculation={calculation} />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("The die-off of year 57");
    expect(screen.getByText(/61 of 400 died/)).toBeTruthy();
    const triggers = within(screen.getByRole("region", { name: "What set it off" }));
    expect(triggers.getAllByRole("listitem")).toHaveLength(1);
    expect(triggers.getByRole("listitem").textContent).toMatch(
      /Crowding and disease.*High.*130%.*13%/,
    );
    expect(triggers.getByText(/The other risks that year/).textContent).toMatch(/Food \(Raised\)/);
    const size = within(screen.getByRole("region", { name: "How big it was" }));
    expect(size.getByText("Expected toll").parentElement!.textContent).toContain("13%");
    expect(size.getByText("Luck").parentElement!.textContent).toContain("×1.1");
    expect(size.getByText("Final toll").parentElement!.textContent).toContain("14.3%");
    expect(size.queryByText("A mild decade")).toBeNull();
  });

  it("lists how each factor weighed, in plain labels", () => {
    render(<AttritionView calculation={calculation} />);
    const rows = within(screen.getByRole("table"))
      .getAllByRole("row")
      .slice(1)
      .map((row) => row.textContent);
    expect(rows).toEqual([
      "Resting that yearrisk ×0.6",
      "Each missed turn in a rowrisk ×2",
      "A skill's resilience, at mostup to 30% of risk removed",
      "The highest chance anyone can have90%",
    ]);
  });

  it("shows a mild decade's relief when there was one", () => {
    render(<AttritionView calculation={{ ...calculation, relief: 0.85 }} />);
    expect(screen.getByText("A mild decade").parentElement!.textContent).toContain("×0.85");
  });

  it("names nobody: no player, lineage or individual roll appears", () => {
    render(<AttritionView calculation={calculation} />);
    expect(document.body.textContent).not.toMatch(/lineage|your roll|character/i);
    expect(screen.getByText(/Nobody.s own chance or roll is published/)).toBeTruthy();
  });
});

describe("the year in review", () => {
  const base: YearReview = {
    year: 60,
    world: { number: 3, current_year: 61 },
    you: {
      outcome: "lived",
      action: { action_type: "work", label: "Work" },
      submitted: true,
      missed_turn: false,
      gold_earned: 2,
      gold: [
        { reason: "daily", amount: 1 },
        { reason: "common_good", amount: 1 },
      ],
      goals: [],
      cause_of_death: null,
      age: 12,
    },
    world_year: {
      year: 60,
      resolved_at: "2026-12-18T00:00:05Z",
      population_start: 400,
      births: 12,
      deaths: 61,
      population_end: 351,
      deaths_by_cause: { attrition: 61 },
      food: null,
      food_reserve_low: false,
      cataclysm: null,
      reasons: [],
    } as unknown as YearReview["world_year"],
    previous_year: 59,
    next_year: null,
  };

  it("after a die-off shows the player's survival score and the cut-off, and links to the calculation", () => {
    render(
      <ReviewView
        review={{
          ...base,
          die_off: { id: 4, you: { survival_score: 43, cut_off: 12, survived: true } },
        }}
      />,
    );
    const mine = within(screen.getByRole("group", { name: "Your survival in the die-off" }));
    expect(mine.getByText("Your survival score").parentElement!.textContent).toContain("43");
    expect(mine.getByText("The cut-off for you").parentElement!.textContent).toContain("12");
    expect(mine.getByText("You came through the die-off.")).toBeTruthy();
    expect(
      screen
        .getByRole("link", { name: /how that year.s die-off was worked out/ })
        .getAttribute("href"),
    ).toBe("/attrition/4");
  });

  it("says so when the die-off took them", () => {
    render(
      <ReviewView
        review={{
          ...base,
          you: {
            ...(base.you as object),
            outcome: "died",
            cause_of_death: "attrition",
          } as YearReview["you"],
          die_off: { id: 4, you: { survival_score: 31, cut_off: 90, survived: false } },
        }}
      />,
    );
    expect(screen.getByText("The die-off took you.")).toBeTruthy();
  });

  it("shows no survival score in a year without a die-off", () => {
    render(<ReviewView review={{ ...base, die_off: null }} />);
    expect(screen.queryByRole("group", { name: "Your survival in the die-off" })).toBeNull();
    expect(screen.queryByRole("link", { name: /die-off was worked out/ })).toBeNull();
  });

  it("after a dilemma shows the player's answer, the published split in percent and which side carried", () => {
    render(
      <ReviewView
        review={{
          ...base,
          situation: {
            kind: "dilemma",
            title: "Strangers at the border",
            body: "…",
            effects: [],
            dilemma: {
              options: { a: "Welcome them", b: "Turn them away" },
              your_answer: "a",
              split: SPLIT,
            },
          },
        }}
      />,
    );
    const section = within(screen.getByRole("region", { name: "That year's dilemma" }));
    const rows = section.getAllByRole("listitem").map((row) => row.textContent);
    expect(rows[0]).toMatch(/Welcome them.*Carried.*Your answer.*70%/);
    expect(rows[1]).toMatch(/Turn them away.*30%/);
    expect(screen.getByText("+1 for choosing the common good")).toBeTruthy();
  });

  it("says the player did not answer, when they did not", () => {
    render(
      <ReviewView
        review={{
          ...base,
          situation: {
            kind: "dilemma",
            title: "Strangers at the border",
            body: "…",
            effects: [],
            dilemma: {
              options: { a: "Welcome them", b: "Turn them away" },
              your_answer: null,
              split: SPLIT,
            },
          },
        }}
      />,
    );
    expect(screen.getByText("You did not answer.")).toBeTruthy();
  });

  it("shows a condition year's card and what it changed", () => {
    render(
      <ReviewView
        review={{
          ...base,
          situation: {
            kind: "condition",
            title: "Harsh winter",
            body: "…",
            effects: ["All food grown is down 20%."],
            dilemma: null,
          },
        }}
      />,
    );
    const section = within(screen.getByRole("region", { name: "That year's condition" }));
    expect(section.getByText("Harsh winter")).toBeTruthy();
    expect(section.getByText("All food grown is down 20%.")).toBeTruthy();
  });
});
