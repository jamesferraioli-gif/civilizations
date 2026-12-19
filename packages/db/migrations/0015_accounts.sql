ALTER TABLE "lineages" DROP CONSTRAINT "lineages_only_bots_retire";--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "adult_confirmed_at" timestamp with time zone;