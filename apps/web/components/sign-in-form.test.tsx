// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SignInForm, readPending } from "./sign-in-form";

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

async function requestCode(fetchMock: ReturnType<typeof vi.fn>) {
  vi.stubGlobal("fetch", fetchMock);
  render(<SignInForm />);
  fireEvent.change(screen.getByLabelText("Email address"), {
    target: { value: "ash@example.com" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Email me a sign-in code" }));
  return screen.findByLabelText("Sign-in code");
}

describe("sign-in form", () => {
  it("asks for the emailed code straight after sending, in the same page", async () => {
    const field = (await requestCode(
      vi.fn(async () => json(200, { status: "sent" })),
    )) as HTMLInputElement;
    expect(screen.getByText(/a sign-in code is on its way/)).toBeTruthy();
    // Phones offer the code from the email, and show a number pad.
    expect(field.getAttribute("autocomplete")).toBe("one-time-code");
    expect(field.getAttribute("inputmode")).toBe("numeric");
  });

  it("signs in with the code and goes where the server says", async () => {
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json(200, { status: "sent" }))
      .mockResolvedValueOnce(json(200, { next: "/home" }));
    const field = await requestCode(fetchMock);
    fireEvent.change(field, { target: { value: "482913" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await vi.waitFor(() => expect(assign).toHaveBeenCalledWith("/home"));
    expect(fetchMock).toHaveBeenLastCalledWith(
      "/api/auth/code",
      expect.objectContaining({
        body: JSON.stringify({ email: "ash@example.com", code: "482913" }),
      }),
    );
  });

  it("says so when the code is wrong, and lets the player try again", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json(200, { status: "sent" }))
      .mockResolvedValueOnce(json(400, { message: "That code is wrong or has expired." }));
    const field = await requestCode(fetchMock);
    fireEvent.change(field, { target: { value: "000000" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "That code is wrong or has expired.",
    );
    expect(screen.getByLabelText("Sign-in code")).toBeTruthy();
  });

  it("can go back and use a different email", async () => {
    await requestCode(vi.fn(async () => json(200, { status: "sent" })));
    fireEvent.click(screen.getByRole("button", { name: "Use a different email" }));
    expect(screen.getByLabelText("Email address")).toBeTruthy();
  });

  it("still asks for the code after the page reloads, as phones do on the way back from email", async () => {
    await requestCode(vi.fn(async () => json(200, { status: "sent" })));
    cleanup();
    render(<SignInForm />);
    expect(await screen.findByLabelText("Sign-in code")).toBeTruthy();
    expect(screen.getByText(/ash@example.com/)).toBeTruthy();
  });

  it("forgets the sent code once it has expired, or once the player starts over", async () => {
    await requestCode(vi.fn(async () => json(200, { status: "sent" })));
    expect(readPending()).toBe("ash@example.com");
    expect(readPending(Date.now() + 16 * 60_000)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Use a different email" }));
    expect(readPending()).toBeNull();
  });
});
