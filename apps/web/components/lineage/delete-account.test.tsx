// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DeleteAccount } from "./delete-account";

function respondWith(status: number) {
  const fetchMock = vi.fn(async () => new Response("{}", { status }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}
const open = () => fireEvent.click(screen.getByRole("button", { name: "Delete my account" }));
const typeIn = (value: string) =>
  fireEvent.change(screen.getByRole("textbox"), { target: { value } });
const go = () => screen.getByRole("button", { name: "Delete for good" }) as HTMLButtonElement;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("deleting your account", () => {
  it("does nothing on one tap: it opens a warning that says what is lost", () => {
    const fetchMock = respondWith(200);
    render(<DeleteAccount onDeleted={() => {}} />);
    open();
    expect(screen.getByText(/cannot be undone/).textContent).toMatch(/email address/);
    expect(go().disabled).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("stays locked until the phrase is typed, whatever its capitals", () => {
    render(<DeleteAccount onDeleted={() => {}} />);
    open();
    typeIn("delete");
    expect(go().disabled).toBe(true);
    typeIn(" Delete My Account ");
    expect(go().disabled).toBe(false);
  });

  it("asks the server to delete, with the phrase, and moves on when it has", async () => {
    const fetchMock = respondWith(200);
    const onDeleted = vi.fn();
    render(<DeleteAccount onDeleted={onDeleted} />);
    open();
    typeIn("delete my account");
    fireEvent.click(go());
    await waitFor(() => expect(onDeleted).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls[0]).toMatchObject([
      "/api/me",
      { method: "DELETE", body: JSON.stringify({ confirm: "delete my account" }) },
    ]);
  });

  it("says nothing was deleted when the server fails, and lets the player try again", async () => {
    respondWith(500);
    const onDeleted = vi.fn();
    render(<DeleteAccount onDeleted={onDeleted} />);
    open();
    typeIn("delete my account");
    fireEvent.click(go());
    expect((await screen.findByRole("alert")).textContent).toMatch(/Nothing was deleted/);
    expect(onDeleted).not.toHaveBeenCalled();
    expect(go().disabled).toBe(false);
  });

  it("can be backed out of, which clears what was typed", () => {
    render(<DeleteAccount onDeleted={() => {}} />);
    open();
    typeIn("delete my account");
    fireEvent.click(screen.getByRole("button", { name: "Keep my account" }));
    open();
    expect((screen.getByRole("textbox") as HTMLInputElement).value).toBe("");
  });
});
