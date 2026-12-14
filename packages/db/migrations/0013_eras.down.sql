ALTER TABLE "worlds" DROP COLUMN "accumulated_industry";--> statement-breakpoint
ALTER TABLE "worlds" DROP COLUMN "highest_era_reached";--> statement-breakpoint
ALTER TABLE "worlds" DROP COLUMN "floor_status";--> statement-breakpoint
ALTER TABLE "worlds" DROP COLUMN "regression_count";--> statement-breakpoint
ALTER TABLE "worlds" DROP COLUMN "years_below_floor";--> statement-breakpoint
ALTER TABLE "worlds" DROP COLUMN "transition_sync_score";--> statement-breakpoint
ALTER TABLE "worlds" DROP COLUMN "transition_era";--> statement-breakpoint
ALTER TABLE "worlds" DROP COLUMN "transition_start_year";--> statement-breakpoint
ALTER TABLE "worlds" DROP COLUMN "era_started_year";--> statement-breakpoint
ALTER TABLE "characters" DROP COLUMN "skill_since_year";--> statement-breakpoint
DROP TABLE "eras";
