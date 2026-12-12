import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({
  cookies: async () => ({ toString: () => "civ_session=abc" }),
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
}));

const { ApiUnavailableError, getMe, getMeOrThrow, requirePlayer } = await import("./api");

const me = { email: "ash@example.com", hasLineage: true, lineage: { name: "Ash" } };

afterEach(() => vi.unstubAllGlobals());

describe("who is signed in", () => {
  it("is the player when the server knows the session", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json(me)),
    );
    expect(await getMeOrThrow()).toEqual(me);
  });

  it("is nobody only when the server says so", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 401 })),
    );
    expect(await getMeOrThrow()).toBeNull();
    await expect(requirePlayer()).rejects.toThrow("redirect:/sign-in");
  });

  it("is unknown, never signed out, when the server does not answer or fails", async () => {
    for (const fail of [
      async () => {
        throw new DOMException("timed out", "TimeoutError");
      },
      async () => new Response("{}", { status: 502 }),
    ]) {
      vi.stubGlobal("fetch", vi.fn(fail));
      await expect(getMeOrThrow()).rejects.toBeInstanceOf(ApiUnavailableError);
      // A signed-in page goes to the error page, not to sign-in.
      await expect(requirePlayer()).rejects.toBeInstanceOf(ApiUnavailableError);
      // A public page just shows as signed out.
      expect(await getMe()).toBeNull();
    }
  });
});
