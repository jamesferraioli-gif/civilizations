CREATE TABLE "actions" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "actions_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"character_id" bigint NOT NULL,
	"year" integer NOT NULL,
	"action_type" text NOT NULL,
	"dilemma_answer" text,
	"target_project_id" bigint,
	"submitted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "actions_character_id_year_key" UNIQUE("character_id","year"),
	CONSTRAINT "actions_year_positive" CHECK ("actions"."year" >= 1),
	CONSTRAINT "actions_action_type_valid" CHECK ("actions"."action_type" in ('work', 'explore', 'build', 'rest', 'learn', 'migrate')),
	CONSTRAINT "actions_dilemma_answer_valid" CHECK ("actions"."dilemma_answer" is null or "actions"."dilemma_answer" in ('common', 'safe'))
);
--> statement-breakpoint
CREATE TABLE "characters" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "characters_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"lineage_id" bigint NOT NULL,
	"world_id" bigint NOT NULL,
	"region_id" bigint NOT NULL,
	"born_year" integer NOT NULL,
	"died_year" integer,
	"cause_of_death" text,
	"status" text GENERATED ALWAYS AS (case when died_year is null then 'living' else 'dead' end) STORED,
	"gold" integer DEFAULT 0 NOT NULL,
	"missed_turns" integer DEFAULT 0 NOT NULL,
	"default_action" text DEFAULT 'work' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "characters_born_year_positive" CHECK ("characters"."born_year" >= 1),
	CONSTRAINT "characters_died_after_born" CHECK ("characters"."died_year" is null or "characters"."died_year" >= "characters"."born_year"),
	CONSTRAINT "characters_death_has_cause" CHECK (("characters"."died_year" is null) = ("characters"."cause_of_death" is null)),
	CONSTRAINT "characters_gold_not_negative" CHECK ("characters"."gold" >= 0),
	CONSTRAINT "characters_missed_turns_not_negative" CHECK ("characters"."missed_turns" >= 0),
	CONSTRAINT "characters_default_action_valid" CHECK ("characters"."default_action" in ('work', 'explore', 'build', 'rest', 'learn', 'migrate'))
);
--> statement-breakpoint
CREATE TABLE "lineages" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "lineages_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"user_id" bigint NOT NULL,
	"name" text NOT NULL,
	"lives" integer DEFAULT 0 NOT NULL,
	"longest_life" integer DEFAULT 0 NOT NULL,
	"eras_witnessed" integer DEFAULT 0 NOT NULL,
	"die_offs_survived" integer DEFAULT 0 NOT NULL,
	"goals_completed" integer DEFAULT 0 NOT NULL,
	"discoveries" integer DEFAULT 0 NOT NULL,
	"titles" text[] DEFAULT '{}'::text[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lineages_user_id_key" UNIQUE("user_id"),
	CONSTRAINT "lineages_name_not_blank" CHECK (length(trim("lineages"."name")) > 0),
	CONSTRAINT "lineages_record_not_negative" CHECK ("lineages"."lives" >= 0 and "lineages"."longest_life" >= 0 and "lineages"."eras_witnessed" >= 0 and "lineages"."die_offs_survived" >= 0 and "lineages"."goals_completed" >= 0 and "lineages"."discoveries" >= 0)
);
--> statement-breakpoint
CREATE TABLE "queue_entries" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "queue_entries_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"lineage_id" bigint NOT NULL,
	"world_id" bigint NOT NULL,
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL,
	"foresight" integer DEFAULT 0 NOT NULL,
	"projected_birth_year" integer,
	CONSTRAINT "queue_entries_lineage_id_world_id_key" UNIQUE("lineage_id","world_id"),
	CONSTRAINT "queue_entries_foresight_not_negative" CHECK ("queue_entries"."foresight" >= 0)
);
--> statement-breakpoint
CREATE TABLE "regions" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "regions_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"world_id" bigint NOT NULL,
	"name" text NOT NULL,
	"terrain" text NOT NULL,
	"capacity" integer NOT NULL,
	"discovered" boolean DEFAULT false NOT NULL,
	"food_reserve" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "regions_world_id_name_key" UNIQUE("world_id","name"),
	CONSTRAINT "regions_id_world_id_key" UNIQUE("id","world_id"),
	CONSTRAINT "regions_capacity_not_negative" CHECK ("regions"."capacity" >= 0),
	CONSTRAINT "regions_food_reserve_not_negative" CHECK ("regions"."food_reserve" >= 0)
);
--> statement-breakpoint
CREATE TABLE "ruleset_versions" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "ruleset_versions_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"version" integer NOT NULL,
	"active" boolean DEFAULT false NOT NULL,
	"config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"activated_at" timestamp with time zone,
	CONSTRAINT "ruleset_versions_version_key" UNIQUE("version"),
	CONSTRAINT "ruleset_versions_version_positive" CHECK ("ruleset_versions"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "users_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"email" text,
	"google_id" text,
	"reminder_opt_in" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "users_google_id_key" UNIQUE("google_id"),
	CONSTRAINT "users_email_present" CHECK ("users"."email" is not null or "users"."deleted_at" is not null)
);
--> statement-breakpoint
CREATE TABLE "worlds" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "worlds_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"number" integer NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"seed" bigint NOT NULL,
	"current_year" integer DEFAULT 1 NOT NULL,
	"era" integer DEFAULT 1 NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	"final_record" jsonb,
	CONSTRAINT "worlds_number_key" UNIQUE("number"),
	CONSTRAINT "worlds_status_valid" CHECK ("worlds"."status" in ('active', 'ended')),
	CONSTRAINT "worlds_number_positive" CHECK ("worlds"."number" >= 1),
	CONSTRAINT "worlds_current_year_positive" CHECK ("worlds"."current_year" >= 1),
	CONSTRAINT "worlds_era_positive" CHECK ("worlds"."era" >= 1),
	CONSTRAINT "worlds_ended_has_end_time" CHECK (("worlds"."status" = 'ended') = ("worlds"."ended_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "year_results" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "year_results_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"world_id" bigint NOT NULL,
	"year" integer NOT NULL,
	"summary" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"resolved_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "year_results_world_id_year_key" UNIQUE("world_id","year"),
	CONSTRAINT "year_results_year_positive" CHECK ("year_results"."year" >= 1)
);
--> statement-breakpoint
ALTER TABLE "actions" ADD CONSTRAINT "actions_character_id_characters_id_fk" FOREIGN KEY ("character_id") REFERENCES "public"."characters"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "characters" ADD CONSTRAINT "characters_lineage_id_lineages_id_fk" FOREIGN KEY ("lineage_id") REFERENCES "public"."lineages"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "characters" ADD CONSTRAINT "characters_world_id_worlds_id_fk" FOREIGN KEY ("world_id") REFERENCES "public"."worlds"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "characters" ADD CONSTRAINT "characters_region_in_world_fkey" FOREIGN KEY ("region_id","world_id") REFERENCES "public"."regions"("id","world_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lineages" ADD CONSTRAINT "lineages_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "queue_entries" ADD CONSTRAINT "queue_entries_lineage_id_lineages_id_fk" FOREIGN KEY ("lineage_id") REFERENCES "public"."lineages"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "queue_entries" ADD CONSTRAINT "queue_entries_world_id_worlds_id_fk" FOREIGN KEY ("world_id") REFERENCES "public"."worlds"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "regions" ADD CONSTRAINT "regions_world_id_worlds_id_fk" FOREIGN KEY ("world_id") REFERENCES "public"."worlds"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "year_results" ADD CONSTRAINT "year_results_world_id_worlds_id_fk" FOREIGN KEY ("world_id") REFERENCES "public"."worlds"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "actions_year_idx" ON "actions" USING btree ("year");--> statement-breakpoint
CREATE UNIQUE INDEX "characters_one_living_per_lineage_key" ON "characters" USING btree ("lineage_id") WHERE "characters"."died_year" is null;--> statement-breakpoint
CREATE INDEX "characters_world_id_died_year_idx" ON "characters" USING btree ("world_id","died_year");--> statement-breakpoint
CREATE INDEX "characters_lineage_id_idx" ON "characters" USING btree ("lineage_id");--> statement-breakpoint
CREATE UNIQUE INDEX "lineages_name_lower_key" ON "lineages" USING btree (lower("name"));--> statement-breakpoint
CREATE INDEX "queue_entries_world_id_joined_at_idx" ON "queue_entries" USING btree ("world_id","joined_at");--> statement-breakpoint
CREATE UNIQUE INDEX "ruleset_versions_one_active_key" ON "ruleset_versions" USING btree ("active") WHERE "ruleset_versions"."active";--> statement-breakpoint
CREATE UNIQUE INDEX "users_email_lower_key" ON "users" USING btree (lower("email"));--> statement-breakpoint
CREATE UNIQUE INDEX "worlds_one_active_key" ON "worlds" USING btree ("status") WHERE "worlds"."status" = 'active';