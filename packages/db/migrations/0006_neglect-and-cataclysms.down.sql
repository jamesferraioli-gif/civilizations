-- Undoes 0006_neglect-and-cataclysms.sql.
DROP INDEX "characters_world_id_missed_turns_idx";
ALTER TABLE "characters" DROP COLUMN "last_action_year";
ALTER TABLE "worlds" DROP COLUMN "output_penalty_until_year";
ALTER TABLE "worlds" DROP COLUMN "output_multiplier";
DROP TABLE "cataclysms";
