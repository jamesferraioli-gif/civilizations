-- Undoes 0004_births-and-home.sql.
DROP INDEX "queue_entries_world_id_joined_at_id_idx";
CREATE INDEX "queue_entries_world_id_joined_at_idx" ON "queue_entries" USING btree ("world_id","joined_at");
ALTER TABLE "characters" DROP COLUMN "briefing_seen";
ALTER TABLE "characters" DROP COLUMN "learn_from_year";
