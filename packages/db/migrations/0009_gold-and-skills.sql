CREATE TABLE "character_goals" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "character_goals_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"character_id" bigint NOT NULL,
	"goal_id" text NOT NULL,
	"progress" integer DEFAULT 0 NOT NULL,
	"completed_year" integer,
	CONSTRAINT "character_goals_character_id_goal_id_key" UNIQUE("character_id","goal_id"),
	CONSTRAINT "character_goals_progress_not_negative" CHECK ("character_goals"."progress" >= 0)
);
--> statement-breakpoint
CREATE TABLE "goals" (
	"id" text PRIMARY KEY NOT NULL,
	"era" integer,
	"description" text NOT NULL,
	"condition" jsonb NOT NULL,
	"reward" integer,
	"retired" boolean DEFAULT false NOT NULL,
	CONSTRAINT "goals_era_positive" CHECK ("goals"."era" is null or "goals"."era" >= 1)
);
--> statement-breakpoint
CREATE TABLE "gold_entries" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "gold_entries_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"character_id" bigint NOT NULL,
	"year" integer NOT NULL,
	"amount" integer NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "gold_entries_reason_valid" CHECK ("gold_entries"."reason" in ('daily', 'discovery', 'goal', 'deficit_work', 'common_good', 'learn_spend', 'donation', 'destroyed')),
	CONSTRAINT "gold_entries_amount_not_zero" CHECK ("gold_entries"."amount" <> 0),
	CONSTRAINT "gold_entries_year_positive" CHECK ("gold_entries"."year" >= 1)
);
--> statement-breakpoint
CREATE TABLE "lineage_titles" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "lineage_titles_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"lineage_id" bigint NOT NULL,
	"title" text NOT NULL,
	"earned_year" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lineage_titles_lineage_id_title_key" UNIQUE("lineage_id","title")
);
--> statement-breakpoint
CREATE TABLE "skills" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"era" integer NOT NULL,
	"role" text NOT NULL,
	"cost" integer NOT NULL,
	"upgrade_costs" integer[] NOT NULL,
	"output" jsonb NOT NULL,
	"resilience" jsonb NOT NULL,
	"risk_tags" text[] NOT NULL,
	"safe_band_min" double precision NOT NULL,
	"safe_band_max" double precision NOT NULL,
	"is_gateway" boolean DEFAULT false NOT NULL,
	"is_starting" boolean DEFAULT false NOT NULL,
	CONSTRAINT "skills_name_key" UNIQUE("name"),
	CONSTRAINT "skills_role_valid" CHECK ("skills"."role" in ('producer', 'builder', 'organiser', 'protector')),
	CONSTRAINT "skills_cost_not_negative" CHECK ("skills"."cost" >= 0),
	CONSTRAINT "skills_era_positive" CHECK ("skills"."era" >= 1),
	CONSTRAINT "skills_safe_band_valid" CHECK ("skills"."safe_band_min" >= 0 and "skills"."safe_band_max" <= 1 and "skills"."safe_band_min" < "skills"."safe_band_max"),
	CONSTRAINT "skills_has_risk_tag" CHECK (cardinality("skills"."risk_tags") >= 1)
);
--> statement-breakpoint
ALTER TABLE "actions" ADD COLUMN "target_skill_id" text;--> statement-breakpoint
ALTER TABLE "actions" ADD COLUMN "learn_mode" text;--> statement-breakpoint
ALTER TABLE "characters" ADD COLUMN "skill_id" text;--> statement-breakpoint
ALTER TABLE "characters" ADD COLUMN "skill_level" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "lineages" ADD COLUMN "projects_contributed" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "character_goals" ADD CONSTRAINT "character_goals_character_id_characters_id_fk" FOREIGN KEY ("character_id") REFERENCES "public"."characters"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "character_goals" ADD CONSTRAINT "character_goals_goal_id_goals_id_fk" FOREIGN KEY ("goal_id") REFERENCES "public"."goals"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gold_entries" ADD CONSTRAINT "gold_entries_character_id_characters_id_fk" FOREIGN KEY ("character_id") REFERENCES "public"."characters"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lineage_titles" ADD CONSTRAINT "lineage_titles_lineage_id_lineages_id_fk" FOREIGN KEY ("lineage_id") REFERENCES "public"."lineages"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "gold_entries_character_id_year_idx" ON "gold_entries" USING btree ("character_id","year");--> statement-breakpoint
CREATE UNIQUE INDEX "gold_entries_character_year_reason_key" ON "gold_entries" USING btree ("character_id","year","reason") WHERE "gold_entries"."reason" <> 'donation';--> statement-breakpoint
ALTER TABLE "actions" ADD CONSTRAINT "actions_target_skill_id_skills_id_fk" FOREIGN KEY ("target_skill_id") REFERENCES "public"."skills"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "characters" ADD CONSTRAINT "characters_skill_id_skills_id_fk" FOREIGN KEY ("skill_id") REFERENCES "public"."skills"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "actions" ADD CONSTRAINT "actions_learn_mode_valid" CHECK ("actions"."learn_mode" is null or "actions"."learn_mode" in ('learn', 'upgrade'));--> statement-breakpoint
ALTER TABLE "actions" ADD CONSTRAINT "actions_learn_target_complete" CHECK (("actions"."target_skill_id" is null) = ("actions"."learn_mode" is null));--> statement-breakpoint
ALTER TABLE "characters" ADD CONSTRAINT "characters_skill_level_matches" CHECK (("characters"."skill_id" is null and "characters"."skill_level" = 0) or ("characters"."skill_id" is not null and "characters"."skill_level" >= 1));--> statement-breakpoint
ALTER TABLE "lineages" ADD CONSTRAINT "lineages_projects_contributed_not_negative" CHECK ("lineages"."projects_contributed" >= 0);