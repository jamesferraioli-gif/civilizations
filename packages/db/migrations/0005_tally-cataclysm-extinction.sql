ALTER TABLE "regions" ALTER COLUMN "food_reserve" SET DATA TYPE double precision;--> statement-breakpoint
ALTER TABLE "worlds" ADD COLUMN "knowledge" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "worlds" ADD COLUMN "stability" double precision DEFAULT 100 NOT NULL;--> statement-breakpoint
ALTER TABLE "worlds" ADD COLUMN "last_cataclysm_year" integer;--> statement-breakpoint
ALTER TABLE "worlds" ADD CONSTRAINT "worlds_knowledge_not_negative" CHECK ("worlds"."knowledge" >= 0);--> statement-breakpoint
ALTER TABLE "worlds" ADD CONSTRAINT "worlds_stability_not_negative" CHECK ("worlds"."stability" >= 0);