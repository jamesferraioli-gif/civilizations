import { type Database, type ProjectView, donateToProject, loadProjects } from "@civ/db";
import type { Ruleset } from "@civ/rules";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { optionalUser, requireUser } from "../auth/plugin";

/**
 * Shared projects.
 *
 *   GET  /api/projects              public    every project, its progress, upkeep and roll of builders
 *   POST /api/projects/:id/donate   private   gives the caller's gold to a project
 *
 * Gold can be given to a project and to nothing else. The donate request takes
 * an amount and no other field, so there is no way to name another player.
 */
export interface ProjectDeps {
  db: Database;
  ruleset: () => Promise<Ruleset>;
}

const NO_WORLD = { code: "NO_ACTIVE_WORLD", message: "There is no world right now." } as const;

// Strict: an unknown field, such as a recipient, is refused, not ignored.
const donateBody = z.strictObject({ amount: z.number().int().positive() });
const projectId = z.coerce.number().int().positive();

/** A project as anyone may see it. Built here and nowhere else. */
export function publicProject(project: ProjectView) {
  return {
    id: project.id,
    type: project.type,
    name: project.name,
    benefit: project.benefit,
    region: project.region,
    era_available: project.eraAvailable,
    labour_required: Math.round(project.labourRequired),
    progress: Math.min(Math.floor(project.progress), Math.round(project.labourRequired)),
    progress_percent: Math.min(Math.floor((project.progress / project.labourRequired) * 100), 100),
    state: project.state,
    completed_year: project.completedYear,
    strength: project.strength,
    /** For a finished project: how it is kept up. Null while it is being built, and once destroyed. */
    upkeep: project.upkeep
      ? {
          status: project.upkeep.status,
          required_builder_share: project.upkeep.requiredBuilderShare,
          builder_share: project.upkeep.builderShare,
        }
      : null,
    /** Everyone who has put labour or gold in, largest total first. Sorted here, never by the reader. */
    roll: project.roll.map((entry) => ({
      rank: entry.rank,
      lineage_id: entry.lineageId,
      lineage: entry.lineageName,
      labour: Math.round(entry.labour),
      gold: entry.gold,
    })),
  };
}

export function installProjects(app: FastifyInstance, deps: ProjectDeps): void {
  const { db } = deps;
  app.after(() => {
    app.get("/api/projects", { preHandler: optionalUser }, async (_request, reply) => {
      const found = await loadProjects(db, await deps.ruleset());
      if (!found) return reply.code(503).send(NO_WORLD);
      return { world: found.world, projects: found.projects.map(publicProject) };
    });

    app.post("/api/projects/:id/donate", { preHandler: requireUser }, async (request, reply) => {
      const id = projectId.safeParse((request.params as { id?: string }).id);
      const body = donateBody.safeParse(request.body);
      if (!id.success || !body.success) {
        return reply.code(400).send({
          code: "INVALID_DONATION",
          message: "Send an amount of gold: a whole number above zero, and nothing else.",
        });
      }
      const ruleset = await deps.ruleset();
      const result = await donateToProject(db, {
        userId: request.user!.id,
        projectId: id.data,
        amount: body.data.amount,
        ruleset,
      });
      switch (result.status) {
        case "not_living":
          return reply.code(403).send({
            code: "NOT_LIVING",
            message: "Only a living character can give gold.",
          });
        case "no_project":
          return reply.code(400).send({ code: "NO_PROJECT", message: "There is no such project." });
        case "not_open":
          return reply.code(400).send({
            code: "PROJECT_NOT_OPEN",
            message:
              result.state === "complete" || result.state === "decaying"
                ? "That project is already finished."
                : "That project can no longer be built.",
          });
        case "insufficient_gold":
          return reply.code(400).send({
            code: "INSUFFICIENT_GOLD",
            message: `You have ${result.balance} gold.`,
            balance: result.balance,
          });
        case "ok":
          return {
            balance: result.balance,
            project: {
              id: id.data,
              progress: Math.min(Math.floor(result.progress), Math.round(result.labourRequired)),
              labour_required: Math.round(result.labourRequired),
              progress_percent: Math.min(
                Math.floor((result.progress / result.labourRequired) * 100),
                100,
              ),
            },
            /** What the caller has given this project this year, in gold. */
            given_this_year: result.gold,
          };
      }
    });
  });
}
