CREATE TABLE "cataclysms" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "cataclysms_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"world_id" bigint NOT NULL,
	"year" integer NOT NULL,
	"tier" text NOT NULL,
	"type" text NOT NULL,
	"toll_pct" double precision NOT NULL,
	"region_ids" bigint[] NOT NULL,
	"effect_years" integer NOT NULL,
	CONSTRAINT "cataclysms_tier_valid" CHECK ("cataclysms"."tier" in ('minor', 'major', 'extinction')),
	CONSTRAINT "cataclysms_toll_pct_valid" CHECK ("cataclysms"."toll_pct" >= 0 and "cataclysms"."toll_pct" <= 1),
	CONSTRAINT "cataclysms_effect_years_positive" CHECK ("cataclysms"."effect_years" >= 1)
);
--> statement-breakpoint
ALTER TABLE "characters" ADD COLUMN "last_action_year" integer;--> statement-breakpoint
ALTER TABLE "worlds" ADD COLUMN "output_multiplier" double precision DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "worlds" ADD COLUMN "output_penalty_until_year" integer;--> statement-breakpoint
ALTER TABLE "cataclysms" ADD CONSTRAINT "cataclysms_world_id_worlds_id_fk" FOREIGN KEY ("world_id") REFERENCES "public"."worlds"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cataclysms_world_id_year_idx" ON "cataclysms" USING btree ("world_id","year");--> statement-breakpoint
CREATE INDEX "characters_world_id_missed_turns_idx" ON "characters" USING btree ("world_id","missed_turns");