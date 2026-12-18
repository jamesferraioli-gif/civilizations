// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { QueryProvider } from "../query-provider";
import { EmailTurn } from "./email-turn";
import { EmailUnsubscribe } from "./email-unsubscribe";
import { ReminderToggle } from "./reminder-toggle";

const choices = [
  {
    action_type: "work",
    label: "Work",
    enabled: true,
    reason: null,
    food_note: "Food: gathers enough for 2 people.",
  },
  {
    action_type: "explore",
    label: "Explore",
    enabled: true,
    reason: null,
    food_note: "Food: gathers none.",
  },
  {
    action_type: "build",
    label: "Build",
    enabled: false,
    reason: "Nothing can be built in the Stone Age",
    food_note: "Food: gathers none.",
  },
  {
    action_type: "rest",
    label: "Rest",
    enabled: true,
    reason: null,
    food_note: "Food: gathers very little.",
  },
];

interface Call {
  url: string;
  method: string;
  body: Record<string, unknown>;
}

/** A server that answers each request from a list, and remembers what it was sent. */
function server(...answers: { status?: number; body: unknown }[]) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({
        url: String(input),
        method: init?.method ?? "GET",
        body: init?.body ? JSON.parse(String(init.body)) : {},
      });
      const answer = answers[Math.min(calls.length - 1, answers.length - 1)]!;
      return new Response(JSON.stringify(answer.body), {
        status: answer.status ?? 200,
        headers: { "content-type": "application/json" },
      });
    }),
  );
  return calls;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("making a move from the email", () => {
  const turn = { year: 61, lineage: "Ash", action: null, choices };

  it("opens with the tapped move picked, and chooses nothing until the button is pressed", async () => {
    const calls = server({ body: turn });
    render(<EmailTurn token="tok" wanted="explore" />);
    expect(await screen.findByRole("heading", { name: "Your move for year 61" })).toBeTruthy();
    expect(screen.getByText("Ash")).toBeTruthy();
    // Only asked where the turn stands: no move was sent.
    expect(calls).toEqual([{ url: "/api/email/turn", method: "POST", body: { token: "tok" } }]);
    expect((screen.getByRole("radio", { name: "Explore" }) as HTMLInputElement).checked).toBe(true);
    expect(screen.getByRole("button", { name: "Submit Explore" })).toBeTruthy();
    expect(
      screen.getByText("Pick a move and submit it. Nothing is chosen until you do."),
    ).toBeTruthy();
  });

  it("submits the picked move on one press, and says so", async () => {
    const calls = server(
      { body: turn },
      { body: { year: 61, action: { action_type: "explore", label: "Explore" }, choices } },
    );
    render(<EmailTurn token="tok" wanted="explore" />);
    fireEvent.click(await screen.findByRole("button", { name: "Submit Explore" }));
    expect((await screen.findByRole("status")).textContent).toBe(
      "Explore is your move for year 61. You can change it until the year closes.",
    );
    expect(calls[1]).toEqual({
      url: "/api/email/turn",
      method: "POST",
      body: { token: "tok", action_type: "explore" },
    });
    // The same move cannot be sent twice; another can be picked.
    expect(
      (screen.getByRole("button", { name: "Submit Explore" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    fireEvent.click(screen.getByRole("radio", { name: "Rest" }));
    expect(
      (screen.getByRole("button", { name: "Submit Rest" }) as HTMLButtonElement).disabled,
    ).toBe(false);
  });

  it("shows what each move does to the food store, and why one is not available", async () => {
    server({ body: turn });
    render(<EmailTurn token="tok" wanted="work" />);
    expect(await screen.findByText("Food: gathers enough for 2 people.")).toBeTruthy();
    expect(screen.getByText("Not available: Nothing can be built in the Stone Age.")).toBeTruthy();
    expect((screen.getByRole("radio", { name: "Build" }) as HTMLInputElement).disabled).toBe(true);
  });

  it("picks nothing when the tapped move is not open or not one it knows", async () => {
    server({ body: turn });
    render(<EmailTurn token="tok" wanted="build" />);
    const button = (await screen.findByRole("button", {
      name: "Pick a move",
    })) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    cleanup();
    server({ body: turn });
    render(<EmailTurn token="tok" wanted="learn" />);
    expect(await screen.findByRole("button", { name: "Pick a move" })).toBeTruthy();
  });

  it("says so when a move was already chosen", async () => {
    server({ body: { ...turn, action: { action_type: "rest", label: "Rest" } } });
    render(<EmailTurn token="tok" wanted={null} />);
    expect(
      await screen.findByText(
        "You have already chosen Rest. You can change it until the year closes.",
      ),
    ).toBeTruthy();
    expect((screen.getByRole("radio", { name: "Rest" }) as HTMLInputElement).checked).toBe(true);
  });

  it("explains an old link, a link that is not valid, a closed year and a player with no character", async () => {
    const cases: [number, object, string, string][] = [
      [
        409,
        {
          code: "YEAR_CLOSED",
          message: "Year 60 has ended. Use your newest email, or open the game.",
        },
        "That year has ended",
        "Year 60 has ended. Use your newest email, or open the game.",
      ],
      [
        404,
        { code: "UNKNOWN_LINK" },
        "This link does not work",
        "Use the buttons in your newest email, or open the game.",
      ],
      [
        409,
        { code: "YEAR_RESOLVING" },
        "The year is closing",
        "Moves for this year have closed. The next year opens shortly.",
      ],
      [
        404,
        { code: "NO_LIVING_CHARACTER" },
        "No move to make",
        "You have no living character this year. Open the game to see where you stand.",
      ],
    ];
    for (const [status, body, title, message] of cases) {
      server({ status, body });
      render(<EmailTurn token="tok" wanted="work" />);
      expect(await screen.findByRole("heading", { name: title })).toBeTruthy();
      expect(screen.getByText(message)).toBeTruthy();
      expect(screen.getByRole("link", { name: "Open the game" }).getAttribute("href")).toBe(
        "/world",
      );
      expect(screen.queryByRole("radio")).toBeNull();
      cleanup();
    }
  });

  it("says so if the move is refused when submitted", async () => {
    server({ body: turn }, { status: 409, body: { code: "YEAR_RESOLVING" } });
    render(<EmailTurn token="tok" wanted="work" />);
    fireEvent.click(await screen.findByRole("button", { name: "Submit Work" }));
    expect(await screen.findByRole("heading", { name: "The year is closing" })).toBeTruthy();
  });
});

describe("stopping the daily email", () => {
  it("asks first, and turns it off only when the button is pressed", async () => {
    const calls = server({ body: { subscribed: false } }, { body: { subscribed: true } });
    render(<EmailUnsubscribe token="tok" />);
    expect(screen.getByRole("heading", { name: "Stop the daily email?" })).toBeTruthy();
    expect(calls).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Stop these emails" }));
    expect(await screen.findByRole("heading", { name: "Daily emails are off" })).toBeTruthy();
    expect(calls[0]).toEqual({
      url: "/api/email/unsubscribe",
      method: "POST",
      body: { token: "tok" },
    });
    // And back on again from the same page.
    fireEvent.click(screen.getByRole("button", { name: "Turn them back on" }));
    expect(await screen.findByRole("heading", { name: "Daily emails are on" })).toBeTruthy();
    expect(calls[1]!.url).toBe("/api/email/resubscribe");
  });

  it("says so when the link is too old to work", async () => {
    server({ status: 404, body: { code: "UNKNOWN_LINK" } });
    render(<EmailUnsubscribe token="tok" />);
    fireEvent.click(screen.getByRole("button", { name: "Stop these emails" }));
    expect((await screen.findByRole("alert")).textContent).toContain("That did not work");
    expect(screen.getByRole("button", { name: "Stop these emails" })).toBeTruthy();
  });
});

describe("the daily email switch", () => {
  const shown = () =>
    render(
      <QueryProvider>
        <ReminderToggle />
      </QueryProvider>,
    );

  it("shows whether the email is on, and saves a change", async () => {
    const calls = server({ body: { enabled: true } }, { body: { enabled: false } });
    shown();
    const box = (await screen.findByRole("checkbox", {
      name: /Email me each day/,
    })) as HTMLInputElement;
    expect(box.checked).toBe(true);
    fireEvent.click(box);
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1]).toEqual({ url: "/api/me/reminders", method: "PUT", body: { enabled: false } });
    await waitFor(() =>
      expect(
        (screen.getByRole("checkbox", { name: /Email me each day/ }) as HTMLInputElement).checked,
      ).toBe(false),
    );
  });

  it("says so when a change does not save, and shows nothing if it cannot load", async () => {
    server({ body: { enabled: true } }, { status: 500, body: {} });
    shown();
    fireEvent.click(await screen.findByRole("checkbox", { name: /Email me each day/ }));
    expect((await screen.findByRole("alert")).textContent).toBe("That did not save. Try again.");
    cleanup();
    server({ status: 401, body: {} });
    const { container } = shown();
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(container.textContent).toBe("");
  });
});
