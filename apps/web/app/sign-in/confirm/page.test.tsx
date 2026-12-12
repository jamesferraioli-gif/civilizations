// @vitest-environment jsdom
import { AUTH } from "@civ/config";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

let cookieNames: string[] = [];
vi.mock("next/headers", () => ({
  cookies: async () => ({ has: (name: string) => cookieNames.includes(name) }),
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
}));

const { default: ConfirmSignInPage } = await import("./page");

async function show(token = "abc") {
  render(await ConfirmSignInPage({ searchParams: Promise.resolve({ token }) }));
}

afterEach(() => {
  cleanup();
  cookieNames = [];
});

describe("the page the emailed link opens", () => {
  it("signs in straight away in the browser that asked for the email", async () => {
    cookieNames = [AUTH.startedCookie];
    await show();
    expect(screen.getByRole("heading", { name: "Finish signing in" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sign in" })).toBeTruthy();
  });

  it("in any other browser, such as an email app's own, asks for the code where they started", async () => {
    await show();
    expect(screen.getByRole("heading", { name: "Type the code instead" })).toBeTruthy();
    expect(screen.getByText(/opened in a different browser/)).toBeTruthy();
    // Signing in here is still possible, on purpose.
    expect(screen.getByRole("button", { name: "Sign in here instead" })).toBeTruthy();
  });

  it("sends a link with no token back to sign in", async () => {
    await expect(show("")).rejects.toThrow("redirect /sign-in?error=expired");
  });
});
