// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LineageForm } from "./lineage-form";

const input = () => screen.getByLabelText("Lineage name") as HTMLInputElement;
const button = () => screen.getByRole("button") as HTMLButtonElement;
const box = () => screen.getByRole("checkbox") as HTMLInputElement;
/** Types a name. Unless told otherwise, also ticks the box, as a player ready to go would have. */
const type = (value: string, confirm = true) => {
  fireEvent.change(input(), { target: { value } });
  if (confirm && !box().checked) fireEvent.click(box());
};
const hint = (rule: string) =>
  document.querySelector(`[data-rule="${rule}"]`)!.getAttribute("data-state");

function respondWith(status: number, body: unknown) {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify(body), { status }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("lineage naming form", () => {
  it("warns before submitting that the name is permanent and public", () => {
    render(<LineageForm onNamed={() => {}} />);
    expect(screen.getByText(/permanent/).textContent).toMatch(/publicly in the\s+chronicle/);
  });

  it("shows which rules are met and which are not, as the player types", () => {
    render(<LineageForm onNamed={() => {}} />);
    expect(hint("too_short")).toBe("waiting");

    type("Al");
    expect(hint("too_short")).toBe("failed");
    expect(hint("invalid_characters")).toBe("met");

    type("Ash!");
    expect(hint("too_short")).toBe("met");
    expect(hint("invalid_characters")).toBe("failed");

    type("a".repeat(25));
    expect(hint("too_long")).toBe("failed");

    type("12345");
    expect(hint("needs_letter")).toBe("failed");

    type("Oak-wood");
    for (const rule of ["too_short", "too_long", "invalid_characters", "needs_letter"]) {
      expect(hint(rule)).toBe("met");
    }
  });

  it("shows the rule that failed and sends nothing when an invalid name is submitted", () => {
    const fetchMock = respondWith(201, {});
    render(<LineageForm onNamed={() => {}} />);
    type("Al");
    fireEvent.click(button());
    expect(screen.getByRole("alert").textContent).toBe("Use at least 3 characters.");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shows a clear message when the name is taken, and lets the player try again", async () => {
    respondWith(409, { code: "LINEAGE_NAME_TAKEN", message: "That lineage name is taken" });
    const onNamed = vi.fn();
    render(<LineageForm onNamed={onNamed} />);
    type("Oakwood");
    fireEvent.click(button());

    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toBe(
        "That lineage name is taken. Choose a different one.",
      ),
    );
    expect(onNamed).not.toHaveBeenCalled();
    expect(button().disabled).toBe(false);

    // Typing again clears the message.
    type("Oakwood2");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows the server's rule message for a name only the server refuses", async () => {
    respondWith(400, {
      code: "INVALID_LINEAGE_NAME",
      rule: "blocked",
      message: "That name is not allowed. Choose another.",
    });
    render(<LineageForm onNamed={() => {}} />);
    type("Admin");
    fireEvent.click(button());
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toBe(
        "That name is not allowed. Choose another.",
      ),
    );
  });

  it("disables the button while saving, sends the name once, and moves on after 201", async () => {
    let finish!: (response: Response) => void;
    const fetchMock = vi.fn(() => new Promise<Response>((resolve) => (finish = resolve)));
    vi.stubGlobal("fetch", fetchMock);
    const onNamed = vi.fn();
    render(<LineageForm onNamed={onNamed} />);

    type("Oakwood");
    fireEvent.click(button());
    await waitFor(() => expect(button().disabled).toBe(true));
    expect(button().textContent).toBe("Saving…");
    fireEvent.submit(input().form!);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]).toMatchObject([
      "/api/lineage",
      { method: "POST", body: JSON.stringify({ name: "Oakwood", ageConfirmed: true }) },
    ]);

    finish(new Response("{}", { status: 201 }));
    await waitFor(() => expect(onNamed).toHaveBeenCalledTimes(1));
  });

  it("says so when the server cannot be reached or the sign-in has expired", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("offline");
      }),
    );
    render(<LineageForm onNamed={() => {}} />);
    type("Oakwood");
    fireEvent.click(button());
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/Could not reach/));

    respondWith(401, { code: "NOT_SIGNED_IN" });
    fireEvent.click(button());
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/Sign in again/));
  });

  it("asks the player to confirm they are 13 or older and accept the terms, and sends nothing until they do", () => {
    const fetchMock = respondWith(201, {});
    render(<LineageForm onNamed={() => {}} />);
    expect(box().checked).toBe(false);
    expect(box().closest("label")!.textContent).toMatch(
      /^I am 13 or older, and I accept the terms/,
    );
    // The game is for everyone, not only families: nothing here is about children.
    expect(document.body.textContent).not.toMatch(/child|parent/i);
    expect(screen.getByRole("link", { name: "terms" }).getAttribute("href")).toBe("/terms");
    expect(screen.getByRole("link", { name: "privacy policy" }).getAttribute("href")).toBe(
      "/privacy",
    );

    type("Oakwood", false);
    fireEvent.click(button());
    expect(screen.getByRole("alert").textContent).toMatch(/13 or older/);
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.click(box());
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(button());
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("refuses a name that is not fit for all ages before it is sent", () => {
    const fetchMock = respondWith(201, {});
    render(<LineageForm onNamed={() => {}} />);
    type("Sh1t Lords");
    fireEvent.click(button());
    expect(screen.getByRole("alert").textContent).toMatch(/all ages/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("tells the player not to use a real name", () => {
    render(<LineageForm onNamed={() => {}} />);
    expect(screen.getByText(/permanent/).textContent).toMatch(/real name/);
  });
});
