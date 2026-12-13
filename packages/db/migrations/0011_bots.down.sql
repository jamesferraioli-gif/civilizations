ALTER TABLE "lineages" DROP CONSTRAINT "lineages_only_bots_retire";--> statement-breakpoint
DROP INDEX "lineages_is_bot_idx";--> statement-breakpoint
ALTER TABLE "lineages" DROP COLUMN "retired_at";--> statement-breakpoint
ALTER TABLE "lineages" DROP COLUMN "is_bot";
