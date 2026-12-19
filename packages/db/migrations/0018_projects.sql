CREATE TABLE "project_contributions" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "project_contributions_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"project_id" bigint NOT NULL,
	"lineage_id" bigint NOT NULL,
	"labour" double precision DEFAULT 0 NOT NULL,
	"gold" integer DEFAULT 0 NOT NULL,
	"year" integer NOT NULL,
	CONSTRAINT "project_contributions_project_lineage_year_key" UNIQUE("project_id","lineage_id","year"),
	CONSTRAINT "project_contributions_labour_not_negative" CHECK ("project_contributions"."labour" >= 0),
	CONSTRAINT "project_contributions_gold_not_negative" CHECK ("project_contributions"."gold" >= 0),
	CONSTRAINT "project_contributions_year_positive" CHECK ("project_contributions"."year" >= 1)
);
--> statement-breakpoint
CREATE TABLE "projects" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "projects_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"world_id" bigint NOT NULL,
	"planet_id" bigint,
	"region_id" bigint NOT NULL,
	"type" text NOT NULL,
	"era_available" integer NOT NULL,
	"labour_required" double precision NOT NULL,
	"progress" double precision DEFAULT 0 NOT NULL,
	"state" text DEFAULT 'open' NOT NULL,
	"completed_year" integer,
	"strength" double precision DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "projects_type_valid" CHECK ("projects"."type" in ('granary', 'walls', 'aqueduct', 'library', 'hospital', 'university', 'sewers', 'seed_vault', 'planetary_defence', 'ark', 'colony_ship')),
	CONSTRAINT "projects_state_valid" CHECK ("projects"."state" in ('open', 'complete', 'decaying', 'ruined', 'destroyed')),
	CONSTRAINT "projects_labour_required_positive" CHECK ("projects"."labour_required" > 0),
	CONSTRAINT "projects_progress_not_negative" CHECK ("projects"."progress" >= 0),
	CONSTRAINT "projects_strength_valid" CHECK ("projects"."strength" >= 0 and "projects"."strength" <= 1)
);
--> statement-breakpoint
ALTER TABLE "project_contributions" ADD CONSTRAINT "project_contributions_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_contributions" ADD CONSTRAINT "project_contributions_lineage_id_lineages_id_fk" FOREIGN KEY ("lineage_id") REFERENCES "public"."lineages"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_world_id_worlds_id_fk" FOREIGN KEY ("world_id") REFERENCES "public"."worlds"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_region_id_regions_id_fk" FOREIGN KEY ("region_id") REFERENCES "public"."regions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "project_contributions_lineage_id_idx" ON "project_contributions" USING btree ("lineage_id");--> statement-breakpoint
CREATE UNIQUE INDEX "projects_world_type_region_standing_key" ON "projects" USING btree ("world_id","type","region_id") WHERE "projects"."state" <> 'destroyed' and "projects"."type" <> 'colony_ship';--> statement-breakpoint
CREATE INDEX "projects_world_id_idx" ON "projects" USING btree ("world_id");