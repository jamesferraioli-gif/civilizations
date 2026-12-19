import {
  type Database,
  findWhereabouts,
  type LineageProfile,
  loadAdoption,
  loadGoalsForUser,
  loadLineageProfile,
  loadSkillCatalogue,
  longestLifeEver,
} from "@civ/db";
import { type SkillDef, isSkillActive } from "@civ/rules";
import type { FastifyInstance } from "fastify";
import { optionalUser } from "../auth/plugin";

export interface SkillsDeps {
  db: Database;
  now?: () => Date;
}

const FIRST_ERA = 1;

/** How long the public catalogue is served from memory. */
const CATALOGUE_CACHE_MS = 60_000;

/** A skill as anyone may see it. The whole catalogue is public; nothing here is about a player. */
const publicSkill = (skill: SkillDef, worldEra: number) => ({
  id: skill.id,
  // False for a skill from an era the civilization does not hold: it does nothing until then.
  active: isSkillActive(skill, worldEra),
  name: skill.name,
  era: skill.era,
  role: skill.role,
  cost: skill.cost,
  upgrade_costs: skill.upgradeCosts,
  output: {
    food: skill.output.food,
    labour: skill.output.labour,
    discovery: skill.output.discovery,
    per_level: skill.output.perLevel,
  },
  resilience: { base: skill.resilience.base, per_level: skill.resilience.perLevel },
  risk_tags: skill.riskTags,
  safe_band_min: skill.safeBandMin,
  safe_band_max: skill.safeBandMax,
  is_gateway: skill.isGateway,
  is_starting: skill.isStarting,
});

/**
 * The fields of a lineage that anyone may see, and no others. Written out one
 * by one, never spread from a row, so gold, actions and dilemma answers cannot
 * leak into it by accident. The public lineage card is built from this.
 */
export function publicLineageCard(profile: LineageProfile) {
  return {
    name: profile.lineage.name,
    record: {
      lives: profile.record.lives,
      longest_life: profile.record.longestLife,
      eras_witnessed: profile.record.erasWitnessed,
      die_offs_survived: profile.record.dieOffsSurvived,
      goals_completed: profile.record.goalsCompleted,
      discoveries: profile.record.discoveries,
      projects_contributed: profile.record.projectsContributed,
    },
    titles: profile.titles.map((title) => ({ title: title.title, earned_year: title.earnedYear })),
    character: profile.character
      ? {
          region: profile.character.region,
          skill: profile.character.skill
            ? { name: profile.character.skill.name, role: profile.character.skill.role }
            : null,
          skill_level: profile.character.skillLevel,
          born_year: profile.character.bornYear,
          years_lived: profile.character.yearsLived,
        }
      : null,
  };
}

/**
 * Skills, goals and the lineage's own profile.
 *
 *   GET /api/skills          public    the whole skill catalogue
 *   GET /api/world/adoption  public    each skill's share against its safe band
 *   GET /api/me/goals        private   the caller's three goals
 *   GET /api/me/lineage      private   the caller's record, titles and current life
 */
export function installSkills(app: FastifyInstance, deps: SkillsDeps): void {
  const { db } = deps;
  const now = deps.now ?? (() => new Date());
  let cached: { at: number; body: { skills: ReturnType<typeof publicSkill>[] } } | null = null;

  app.after(() => {
    app.get("/api/skills", { preHandler: optionalUser }, async (_request, reply) => {
      const at = now().getTime();
      if (!cached || at - cached.at >= CATALOGUE_CACHE_MS) {
        // The active world's era decides which skills do anything. With no world, the first.
        const era = (await loadAdoption(db))?.era ?? FIRST_ERA;
        cached = {
          at,
          body: { skills: (await loadSkillCatalogue(db)).map((skill) => publicSkill(skill, era)) },
        };
      }
      reply.header("cache-control", "public, max-age=60");
      return cached.body;
    });

    app.get("/api/world/adoption", { preHandler: optionalUser }, async (_request, reply) => {
      const adoption = await loadAdoption(db);
      if (!adoption) {
        return reply
          .code(503)
          .send({ code: "NO_ACTIVE_WORLD", message: "There is no world right now." });
      }
      return {
        /** The resolved year these shares are from. Null before the first year resolves. */
        year: adoption.year,
        era: adoption.era,
        skills: adoption.skills.map((skill) => ({
          skill_id: skill.skillId,
          name: skill.name,
          role: skill.role,
          era: skill.era,
          share: skill.share,
          band_min: skill.bandMin,
          band_max: skill.bandMax,
          status: skill.status,
          judged: skill.judged,
          indicator: skill.indicator,
        })),
      };
    });

    app.get("/api/me/goals", async (request) => {
      const goals = await loadGoalsForUser(db, request.user!.id);
      return {
        goals: goals.map((goal) => ({
          id: goal.goalId,
          description: goal.description,
          type: goal.type,
          progress: goal.progress,
          target: goal.target,
          completed: goal.completedYear !== null,
          completed_year: goal.completedYear,
        })),
      };
    });

    // Where the caller's own character is, for the world view's "Find me". The
    // lineage id and its region are both public already (search gives them for
    // any name); this only saves the caller searching for themselves.
    app.get("/api/me/whereabouts", async (request, reply) => {
      const found = await findWhereabouts(db, request.user!.id);
      if (!found) {
        return reply
          .code(404)
          .send({ code: "NO_LINEAGE", message: "You have not named your lineage yet." });
      }
      return { lineage_id: found.lineageId, name: found.name, region_id: found.regionId };
    });

    app.get("/api/me/lineage", async (request, reply) => {
      const profile = await loadLineageProfile(db, request.user!.id);
      if (!profile) {
        return reply
          .code(404)
          .send({ code: "NO_LINEAGE", message: "You have not named your lineage yet." });
      }
      const longest = await longestLifeEver(db);
      return {
        /** Exactly what others may see. */
        card: publicLineageCard(profile),
        /** For the owner only. */
        private: { gold: profile.character?.gold ?? null },
        records: {
          longest_life_ever: longest ? { name: longest.name, years: longest.years } : null,
        },
      };
    });
  });
}
