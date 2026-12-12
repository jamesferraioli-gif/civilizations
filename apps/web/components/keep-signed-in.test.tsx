// @vitest-environment jsdom
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { KeepSignedIn } from "./keep-signed-in";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("keeping the player signed in", () => {
  it("renews the sign-in from the browser, then not again the same day", async () => {
    const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    render(<KeepSignedIn />);
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith("/api/auth/renew", { method: "POST" }),
    );
    await waitFor(() => expect(localStorage.getItem("civ_session_renewed_at")).toBeTruthy());
    cleanup();
    render(<KeepSignedIn />);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("tries again next visit when nobody is signed in", async () => {
    const fetchMock = vi.fn(async () => new Response("{}", { status: 401 }));
    vi.stubGlobal("fetch", fetchMock);
    render(<KeepSignedIn />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(localStorage.getItem("civ_session_renewed_at")).toBeNull();
  });
});
