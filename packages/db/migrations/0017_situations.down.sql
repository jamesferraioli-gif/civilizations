DROP TABLE "world_situations";--> statement-breakpoint
DROP TABLE "situations";--> statement-breakpoint
DROP TABLE "windfalls";--> statement-breakpoint
DROP TABLE "world_modifiers";--> statement-breakpoint
ALTER TABLE "worlds" DROP COLUMN "warned_events";--> statement-breakpoint
ALTER TABLE "gold_entries" DROP CONSTRAINT "gold_entries_reason_valid";--> statement-breakpoint
DELETE FROM "gold_entries" WHERE "reason" IN ('rich_find', 'golden_age');--> statement-breakpoint
ALTER TABLE "gold_entries" ADD CONSTRAINT "gold_entries_reason_valid" CHECK ("gold_entries"."reason" in ('daily', 'discovery', 'goal', 'deficit_work', 'common_good', 'learn_spend', 'donation', 'destroyed'));
