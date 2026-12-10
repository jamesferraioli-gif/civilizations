-- Undoes 0003_daily-resolution.sql.
ALTER TABLE "tick_runs" DROP CONSTRAINT "tick_runs_status_valid";
UPDATE "tick_runs" SET "status" = 'succeeded' WHERE "status" = 'finished';
ALTER TABLE "tick_runs" DROP CONSTRAINT "tick_runs_world_id_year_key";
ALTER TABLE "tick_runs" DROP COLUMN "steps";
CREATE INDEX "tick_runs_world_id_year_idx" ON "tick_runs" USING btree ("world_id","year");
ALTER TABLE "tick_runs" ADD CONSTRAINT "tick_runs_status_valid" CHECK ("tick_runs"."status" in ('running', 'succeeded', 'failed'));
