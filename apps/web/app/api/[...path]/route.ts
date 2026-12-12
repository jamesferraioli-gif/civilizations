import { loadWebEnv } from "@civ/config";

/**
 * Passes every /api request from the browser on to the API service.
 *
 * The web app and the API are separate services with separate addresses. Going
 * through this route makes the browser see one address, so the session cookie
 * belongs to the web app's own address and is sent with every request.
 */
export const dynamic = "force-dynamic";

const REQUEST_HEADERS = ["cookie", "content-type", "accept", "x-forwarded-for"];
const RESPONSE_HEADERS = [
  "content-type",
  "location",
  "retry-after",
  "cache-control",
  "x-accel-buffering",
];

async function forward(request: Request): Promise<Response> {
  const { apiUrl } = loadWebEnv();
  const incoming = new URL(request.url);

  const headers = new Headers();
  for (const name of REQUEST_HEADERS) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }

  const hasBody = request.method !== "GET" && request.method !== "HEAD";
  // An event stream stays open for as long as the browser listens, and closes
  // with it. Every other request gets a time limit.
  const isStream = request.headers.get("accept")?.includes("text/event-stream") ?? false;
  let upstream: Response;
  try {
    upstream = await fetch(`${apiUrl}${incoming.pathname}${incoming.search}`, {
      method: request.method,
      headers,
      body: hasBody ? await request.arrayBuffer() : undefined,
      // Redirects and cookies are for the browser, not for this server.
      redirect: "manual",
      cache: "no-store",
      // Long enough for a server that has been idle to start.
      signal: isStream ? request.signal : AbortSignal.timeout(50_000),
    });
  } catch {
    return Response.json(
      { code: "API_UNREACHABLE", message: "The game server did not answer. Try again." },
      { status: 502 },
    );
  }

  const responseHeaders = new Headers();
  for (const name of RESPONSE_HEADERS) {
    const value = upstream.headers.get(name);
    if (value) responseHeaders.set(name, value);
  }
  for (const cookie of upstream.headers.getSetCookie()) {
    responseHeaders.append("set-cookie", cookie);
  }

  return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
}

export { forward as GET, forward as POST, forward as PUT, forward as PATCH, forward as DELETE };
