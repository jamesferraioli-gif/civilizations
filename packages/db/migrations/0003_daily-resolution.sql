ALTER TABLE "tick_runs" DROP CONSTRAINT "tick_runs_status_valid";--> statement-breakpoint
DROP INDEX "tick_runs_world_id_year_idx";--> statement-breakpoint
ALTER TABLE "tick_runs" ADD COLUMN "steps" jsonb;--> statement-breakpoint
ALTER TABLE "tick_runs" ADD CONSTRAINT "tick_runs_world_id_year_key" UNIQUE("world_id","year");--> statement-breakpoint
-- Hand-written: no run has finished yet, but rename the status if one has.
UPDATE "tick_runs" SET "status" = 'finished' WHERE "status" = 'succeeded';--> statement-breakpoint
ALTER TABLE "tick_runs" ADD CONSTRAINT "tick_runs_status_valid" CHECK ("tick_runs"."status" in ('running', 'finished', 'failed'));