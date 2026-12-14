CREATE TABLE "eras" (
	"number" integer PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"gateway_skill_id" text,
	"knowledge_target" double precision NOT NULL,
	"gateway_share" double precision NOT NULL,
	"min_years" integer NOT NULL,
	"floor_population" double precision NOT NULL,
	"floor_share" double precision NOT NULL,
	"transition_risk" text NOT NULL,
	"transition_size_min" double precision NOT NULL,
	"transition_size_max" double precision NOT NULL,
	"band_narrowing" double precision NOT NULL,
	"core_skill_ids" text[] NOT NULL,
	"new_skill_ids" text[] NOT NULL,
	CONSTRAINT "eras_number_positive" CHECK ("eras"."number" >= 1),
	CONSTRAINT "eras_risk_named" CHECK (length(trim("eras"."transition_risk")) > 0),
	CONSTRAINT "eras_sizes_in_order" CHECK ("eras"."transition_size_min" <= "eras"."transition_size_max")
);
--> statement-breakpoint
ALTER TABLE "characters" ADD COLUMN "skill_since_year" integer;--> statement-breakpoint
ALTER TABLE "worlds" ADD COLUMN "era_started_year" integer;--> statement-breakpoint
ALTER TABLE "worlds" ADD COLUMN "transition_start_year" integer;--> statement-breakpoint
ALTER TABLE "worlds" ADD COLUMN "transition_era" integer;--> statement-breakpoint
ALTER TABLE "worlds" ADD COLUMN "transition_sync_score" double precision;--> statement-breakpoint
ALTER TABLE "worlds" ADD COLUMN "years_below_floor" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "worlds" ADD COLUMN "regression_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "worlds" ADD COLUMN "floor_status" text DEFAULT 'above' NOT NULL;--> statement-breakpoint
ALTER TABLE "worlds" ADD COLUMN "highest_era_reached" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "worlds" ADD COLUMN "accumulated_industry" double precision DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "eras" ADD CONSTRAINT "eras_gateway_skill_id_skills_id_fk" FOREIGN KEY ("gateway_skill_id") REFERENCES "public"."skills"("id") ON DELETE restrict ON UPDATE no action;