CREATE TABLE "follows" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "follows_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"user_id" bigint NOT NULL,
	"lineage_id" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "follows_user_id_lineage_id_key" UNIQUE("user_id","lineage_id")
);
--> statement-breakpoint
CREATE TABLE "lineage_reports" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "lineage_reports_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"reporter_user_id" bigint NOT NULL,
	"lineage_id" bigint NOT NULL,
	"reason" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lineage_reports_status_valid" CHECK ("lineage_reports"."status" in ('open', 'upheld', 'dismissed')),
	CONSTRAINT "lineage_reports_reason_length" CHECK (char_length("lineage_reports"."reason") between 1 and 500)
);
--> statement-breakpoint
CREATE TABLE "predictions" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "predictions_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"queue_entry_id" bigint NOT NULL,
	"world_id" bigint NOT NULL,
	"year" integer NOT NULL,
	"kind" text NOT NULL,
	"answer" boolean NOT NULL,
	"resolved" boolean DEFAULT false NOT NULL,
	"correct" boolean,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "predictions_queue_entry_id_year_key" UNIQUE("queue_entry_id","year"),
	CONSTRAINT "predictions_kind_valid" CHECK ("predictions"."kind" in ('die_off_this_year', 'era_advance_within_10')),
	CONSTRAINT "predictions_resolved_has_result" CHECK ("predictions"."resolved" = ("predictions"."correct" is not null))
);
--> statement-breakpoint
ALTER TABLE "follows" ADD CONSTRAINT "follows_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "follows" ADD CONSTRAINT "follows_lineage_id_lineages_id_fk" FOREIGN KEY ("lineage_id") REFERENCES "public"."lineages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lineage_reports" ADD CONSTRAINT "lineage_reports_reporter_user_id_users_id_fk" FOREIGN KEY ("reporter_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lineage_reports" ADD CONSTRAINT "lineage_reports_lineage_id_lineages_id_fk" FOREIGN KEY ("lineage_id") REFERENCES "public"."lineages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "predictions" ADD CONSTRAINT "predictions_queue_entry_id_queue_entries_id_fk" FOREIGN KEY ("queue_entry_id") REFERENCES "public"."queue_entries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "predictions" ADD CONSTRAINT "predictions_world_id_worlds_id_fk" FOREIGN KEY ("world_id") REFERENCES "public"."worlds"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "follows_lineage_id_idx" ON "follows" USING btree ("lineage_id");--> statement-breakpoint
CREATE INDEX "lineage_reports_reporter_created_idx" ON "lineage_reports" USING btree ("reporter_user_id","created_at");--> statement-breakpoint
CREATE INDEX "lineage_reports_status_idx" ON "lineage_reports" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "lineage_reports_one_open_key" ON "lineage_reports" USING btree ("reporter_user_id","lineage_id") WHERE "lineage_reports"."status" = 'open';--> statement-breakpoint
CREATE INDEX "predictions_open_idx" ON "predictions" USING btree ("world_id","year") WHERE not "predictions"."resolved";--> statement-breakpoint
-- Search by name: finds "ash" inside "Greenash" without reading every lineage.
-- Written by hand: the schema file does not describe this index.
-- Search works without it, only slower, so a database that will not allow the
-- extension does not stop the deploy.
DO $$
BEGIN
  CREATE EXTENSION IF NOT EXISTS pg_trgm;
  CREATE INDEX "lineages_name_trgm_idx" ON "lineages" USING gin (lower("name") gin_trgm_ops);
EXCEPTION WHEN insufficient_privilege OR undefined_file OR feature_not_supported THEN
  RAISE NOTICE 'pg_trgm is not available: search by name runs without its index';
END
$$;--> statement-breakpoint
CREATE INDEX "projects_type_idx" ON "projects" USING btree ("type");--> statement-breakpoint
CREATE INDEX "monuments_region_id_idx" ON "monuments" USING btree ("region_id");
