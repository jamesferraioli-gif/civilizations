-- Undoes 0002_action-submission.sql.
ALTER TABLE "actions" DROP CONSTRAINT "actions_dilemma_answer_valid";
ALTER TABLE "actions" DROP CONSTRAINT "actions_target_region_id_regions_id_fk";
ALTER TABLE "actions" DROP COLUMN "target_region_id";
-- Answers stored as a or b have no meaning under the old rule, so they are cleared.
UPDATE "actions" SET "dilemma_answer" = NULL WHERE "dilemma_answer" IS NOT NULL;
ALTER TABLE "actions" ADD CONSTRAINT "actions_dilemma_answer_valid" CHECK ("actions"."dilemma_answer" is null or "actions"."dilemma_answer" in ('common', 'safe'));
DROP TABLE "tick_runs";
