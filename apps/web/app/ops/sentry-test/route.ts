import { loadWebEnv } from "@civ/config";
import { opsTokenMatches } from "../../../lib/ops-token";

export const dynamic = "force-dynamic";

/**
 * A deliberate error, to check that error tracking receives the web server's
 * errors. Needs the ops token in the x-ops-token header; without a token set
 * it does not exist. See docs/runbook.md.
 */
export async function POST(request: Request) {
  const { opsToken } = loadWebEnv();
  if (!opsTokenMatches(opsToken, request.headers.get("x-ops-token"))) {
    return Response.json({ code: "NOT_FOUND", message: "Not found." }, { status: 404 });
  }
  throw new Error("Sentry test error from the web server (POST /ops/sentry-test)");
}
