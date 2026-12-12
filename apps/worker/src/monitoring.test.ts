import { describe, expect, it, vi } from "vitest";
import { startMonitoring } from "./monitoring";

const URL = "https://uptime.example.com/api/v1/heartbeat/abc";

function monitor(response: () => Promise<Response> = async () => new Response("ok")) {
  const calls: string[] = [];
  const logs: Record<string, unknown>[] = [];
  const fetchMock = vi.fn(async (url: string | URL | Request) => {
    calls.push(String(url));
    return response();
  });
  const monitoring = startMonitoring({
    sentryDsn: null,
    heartbeatUrl: URL,
    release: "abc",
    environment: "test",
    log: (entry) => logs.push(entry),
    fetch: fetchMock as unknown as typeof fetch,
  });
  return { monitoring, calls, logs };
}

describe("the heartbeat", () => {
  it("pings when a year finishes", async () => {
    const { monitoring, calls } = monitor();
    await monitoring.report({ status: "finished", world: 1, year: 12 });
    expect(calls).toEqual([URL]);
  });

  it("pings the fail address when a year fails, so the alert goes out at once", async () => {
    const { monitoring, calls } = monitor();
    await monitoring.report({ status: "failed", world: 1, year: 12, error: "boom" });
    expect(calls).toEqual([`${URL}/fail`]);
  });

  it("never throws: an unreachable monitor is logged and the worker carries on", async () => {
    const { monitoring, logs } = monitor(async () => {
      throw new Error("network down");
    });
    await expect(
      monitoring.report({ status: "finished", world: 1, year: 12 }),
    ).resolves.toBeUndefined();
    expect(logs).toEqual([{ event: "worker.heartbeat_failed", message: "network down" }]);
  });

  it("logs a monitor that answers with an error", async () => {
    const { monitoring, logs } = monitor(async () => new Response("no", { status: 404 }));
    await monitoring.report({ status: "finished", world: 1, year: 12 });
    expect(logs).toEqual([{ event: "worker.heartbeat_failed", status: 404 }]);
  });

  it("does nothing at all when no heartbeat is configured", async () => {
    const fetchMock = vi.fn();
    const monitoring = startMonitoring({
      sentryDsn: null,
      heartbeatUrl: null,
      release: "abc",
      environment: "test",
      log: () => undefined,
      fetch: fetchMock as unknown as typeof fetch,
    });
    await monitoring.report({ status: "failed", world: null, year: null, error: "x" });
    await monitoring.flush();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
