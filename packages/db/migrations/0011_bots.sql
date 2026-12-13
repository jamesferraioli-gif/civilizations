ALTER TABLE "lineages" ADD COLUMN "is_bot" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "lineages" ADD COLUMN "retired_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "lineages_is_bot_idx" ON "lineages" USING btree ("is_bot") WHERE "lineages"."is_bot";--> statement-breakpoint
ALTER TABLE "lineages" ADD CONSTRAINT "lineages_only_bots_retire" CHECK ("lineages"."retired_at" is null or "lineages"."is_bot");