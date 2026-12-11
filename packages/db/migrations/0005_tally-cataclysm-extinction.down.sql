-- Undoes 0005_tally-cataclysm-extinction.sql.
ALTER TABLE "worlds" DROP CONSTRAINT "worlds_stability_not_negative";
ALTER TABLE "worlds" DROP CONSTRAINT "worlds_knowledge_not_negative";
ALTER TABLE "worlds" DROP COLUMN "last_cataclysm_year";
ALTER TABLE "worlds" DROP COLUMN "stability";
ALTER TABLE "worlds" DROP COLUMN "knowledge";
-- Part units of food are rounded away.
ALTER TABLE "regions" ALTER COLUMN "food_reserve" SET DATA TYPE integer USING round("food_reserve")::integer;
