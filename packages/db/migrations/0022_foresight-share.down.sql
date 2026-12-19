ALTER TABLE "queue_entries" DROP CONSTRAINT "queue_entries_foresight_at_most_all";--> statement-breakpoint
ALTER TABLE "queue_entries" ALTER COLUMN "foresight" SET DATA TYPE integer USING 0;
