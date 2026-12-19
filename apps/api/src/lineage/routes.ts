import { type LineageNameRule, lineageNameSchema } from "@civ/config";
import { type Database, bornNow, confirmAdult, createLineage } from "@civ/db";
import type { Ruleset } from "@civ/rules";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireUser } from "../auth/plugin";

export interface LineageDeps {
  db: Database;
  /** Names no lineage may take, from the active ruleset. */
  blockedNames: () => Promise<readonly string[]>;
  /** The active ruleset. Without it, a new lineage always waits in the queue. */
  ruleset?: () => Promise<Ruleset>;
  now?: () => Date;
}

/**
 * POST /api/lineage: a signed-in player names their lineage, once, confirming
 * as they do that they are an adult and accept the terms.
 *
 * There is deliberately no route that changes a name.
 */
export function installLineage(app: FastifyInstance, deps: LineageDeps): void {
  const now = deps.now ?? (() => new Date());

  // Registered after sign-in has loaded, so the session hook runs for this route.
  app.after(() => {
    app.post("/api/lineage", { preHandler: requireUser }, async (request, reply) => {
      // Asked before the name is looked at: accounts are for adults, who may play
      // with their children. See docs/privacy-and-accounts.md.
      const adult = z.object({ adult: z.literal(true) }).safeParse(request.body);
      if (!adult.success) {
        return reply.code(400).send({
          code: "ADULT_CONFIRMATION_REQUIRED",
          message: "Confirm that you are 18 or older and accept the terms.",
        });
      }
      const body = z
        .strictObject({
          name: lineageNameSchema(await deps.blockedNames()),
          adult: z.literal(true),
        })
        .safeParse(request.body);
      if (!body.success) {
        const issue = body.error.issues[0];
        const rule = (issue && "params" in issue ? issue.params?.rule : undefined) as
          LineageNameRule | undefined;
        return reply.code(400).send({
          code: "INVALID_LINEAGE_NAME",
          message: rule ? issue!.message : "Send a lineage name.",
          ...(rule ? { rule } : {}),
        });
      }

      const result = await createLineage(deps.db, {
        userId: request.user!.id,
        name: body.data.name,
        now: now(),
        ruleset: deps.ruleset ? await deps.ruleset() : undefined,
      });

      switch (result.status) {
        case "created": {
          await confirmAdult(deps.db, request.user!.id, now());
          // While the world is small nobody waits: the new player is born now.
          const birth = deps.ruleset
            ? await bornNow(deps.db, {
                lineageId: result.lineage.id,
                ruleset: await deps.ruleset(),
                now: now(),
              })
            : null;
          const born = birth?.status === "born";
          return reply.code(201).send({
            lineage: { name: result.lineage.name },
            born,
            queue: born ? null : { position: result.queuePosition },
          });
        }
        case "name_taken":
          return reply
            .code(409)
            .send({ code: "LINEAGE_NAME_TAKEN", message: "That lineage name is taken" });
        case "already_named":
          return reply.code(409).send({
            code: "LINEAGE_ALREADY_NAMED",
            message: "You have already named your lineage. A lineage name cannot be changed.",
          });
        case "no_active_world":
          return reply.code(503).send({
            code: "NO_ACTIVE_WORLD",
            message: "There is no world to join right now. Try again shortly.",
          });
      }
    });
  });
}
