-- Foresight was a count of places up the line; it is now a share of the line, so
-- that a right guess is worth as much in a long line as in a short one. The two
-- cannot be converted into each other, and no world had paid any foresight when
-- this shipped, so anything stored starts again at nothing.
ALTER TABLE "queue_entries" ALTER COLUMN "foresight" SET DATA TYPE double precision USING 0;--> statement-breakpoint
ALTER TABLE "queue_entries" ADD CONSTRAINT "queue_entries_foresight_at_most_all" CHECK ("queue_entries"."foresight" <= 1);
