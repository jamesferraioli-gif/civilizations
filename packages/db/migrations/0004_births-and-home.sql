DROP INDEX "queue_entries_world_id_joined_at_idx";--> statement-breakpoint
ALTER TABLE "characters" ADD COLUMN "learn_from_year" integer;--> statement-breakpoint
ALTER TABLE "characters" ADD COLUMN "briefing_seen" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX "queue_entries_world_id_joined_at_id_idx" ON "queue_entries" USING btree ("world_id","joined_at","id");