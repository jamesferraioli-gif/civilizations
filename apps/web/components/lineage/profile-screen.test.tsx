// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LineageProfile } from "../../lib/skills";
import { QueryProvider } from "../query-provider";
import { ProfileScreen } from "./profile-screen";
import { PublicLineageCard } from "./public-lineage-card";

const profile = (overrides: Partial<LineageProfile["card"]> = {}): LineageProfile => ({
  card: {
    name: "Oakwood",
    record: {
      lives: 4,
      longest_life: 37,
      eras_witnessed: 1,
      die_offs_survived: 3,
      goals_completed: 2,
      discoveries: 1,
      projects_contributed: 0,
    },
    titles: [
      { title: "Elder", earned_year: 9 },
      { title: "Survivor", earned_year: 14 },
    ],
    character: {
      region: "Homeland",
      skill: { name: "Farming", role: "producer" },
      skill_level: 2,
      born_year: 13,
      years_lived: 7,
    },
    ...overrides,
  },
  private: { gold: 12 },
  records: { longest_life_ever: { name: "Birch", years: 80 } },
});

const serve = (status: number, body: unknown) =>
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify(body), { status })),
  );

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the player's own lineage", () => {
  it("shows the record, the titles with the year earned, and the current life", async () => {
    serve(200, profile());
    render(
      <QueryProvider>
        <ProfileScreen />
      </QueryProvider>,
    );
    const card = await screen.findByRole("region", { name: "The Oakwood lineage" });
    const stat = (label: string) => within(card).getByText(label).parentElement!.textContent;
    expect(stat("Lives lived")).toContain("4");
    expect(stat("Longest life")).toContain("37 years");
    expect(stat("Eras witnessed")).toContain("1");
    expect(stat("Die-offs survived")).toContain("3");
    expect(stat("Goals completed")).toContain("2");
    expect(stat("Discoveries")).toContain("1");
    expect(stat("Projects contributed to")).toContain("0");
    expect(stat("This life")).toContain("Year 8 of this life");
    expect(stat("Region")).toContain("Homeland");
    expect(stat("Skill")).toContain("Farming, level 2");

    const titles = screen.getByRole("region", { name: "Titles" });
    expect(
      within(titles)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual(["Elderearned in year 9", "Survivorearned in year 14"]);
    // Gold is shown to its owner, outside the public card.
    expect(screen.getByRole("region", { name: "Only you can see this" }).textContent).toContain(
      "Gold: 12",
    );
    expect(card.textContent).not.toMatch(/gold/i);
    expect(screen.getByText(/Longest life ever recorded/).textContent).toContain(
      "80 years, by the Birch lineage.",
    );
  });

  it("has words for a new lineage with no titles and nobody living", async () => {
    serve(200, { ...profile({ titles: [], character: null }), private: { gold: null } });
    render(
      <QueryProvider>
        <ProfileScreen />
      </QueryProvider>,
    );
    expect(await screen.findByText("Not living at the moment.")).toBeTruthy();
    expect(screen.getByText(/None yet\. Titles come from/)).toBeTruthy();
    expect(screen.getByText(/none \(not living\)/)).toBeTruthy();
  });

  it("asks a signed-out visitor to sign in", async () => {
    serve(401, { code: "NOT_SIGNED_IN" });
    render(
      <QueryProvider>
        <ProfileScreen />
      </QueryProvider>,
    );
    expect((await screen.findByRole("link", { name: "Sign in" })).getAttribute("href")).toBe(
      "/sign-in",
    );
  });
});

describe("the public lineage card", () => {
  it("shows only public fields, whatever else it is handed", () => {
    // A careless caller spreads a whole row in: the card still shows none of it.
    const leaky = { ...profile().card, gold: 4242, action: "rest", dilemma_answer: "b" };
    render(<PublicLineageCard lineage={leaky} />);
    const text = document.body.textContent!;
    expect(text).not.toContain("4242");
    expect(text).not.toMatch(/gold|rest|dilemma/i);
    expect(text).toContain("Year 8 of this life");
  });
});
