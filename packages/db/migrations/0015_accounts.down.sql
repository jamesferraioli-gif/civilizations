UPDATE "lineages" SET "retired_at" = NULL WHERE NOT "is_bot";--> statement-breakpoint
ALTER TABLE "lineages" ADD CONSTRAINT "lineages_only_bots_retire" CHECK ("retired_at" is null or "is_bot");--> statement-breakpoint
ALTER TABLE "users" DROP COLUMN "adult_confirmed_at";
