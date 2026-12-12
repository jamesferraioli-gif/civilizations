import net from "node:net";
import tls from "node:tls";

/**
 * Whether the Redis at `url` answers. Sends AUTH when the URL holds a password,
 * then PING, and wants PONG back. Never throws and never waits longer than
 * `timeoutMs`. Written against the protocol directly because nothing else in
 * the app talks to Redis yet, so it is not worth a client library.
 */
export async function pingRedis(url: string, timeoutMs = 2000): Promise<boolean> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  const secure = parsed.protocol === "rediss:";
  const port = Number(parsed.port || 6379);
  const host = parsed.hostname;
  const user = decodeURIComponent(parsed.username);
  const password = decodeURIComponent(parsed.password);

  const command = (...parts: string[]) =>
    `*${parts.length}\r\n${parts.map((part) => `$${Buffer.byteLength(part)}\r\n${part}\r\n`).join("")}`;
  const wanted = password ? 2 : 1;
  const request =
    (password ? (user ? command("AUTH", user, password) : command("AUTH", password)) : "") +
    command("PING");

  return new Promise((resolve) => {
    let answer = "";
    let settled = false;
    const socket = secure
      ? tls.connect({ host, port, servername: host })
      : net.connect({ host, port });
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      resolve(ok);
    };
    const timer = setTimeout(() => finish(false), timeoutMs);
    socket.once(secure ? "secureConnect" : "connect", () => socket.write(request));
    socket.on("data", (chunk) => {
      answer += chunk.toString("utf8");
      const lines = answer.split("\r\n").filter(Boolean);
      if (lines.some((line) => line.startsWith("-"))) return finish(false);
      if (lines.length >= wanted) finish(lines[wanted - 1] === "+PONG");
    });
    socket.on("error", () => finish(false));
    socket.on("close", () => finish(false));
  });
}
