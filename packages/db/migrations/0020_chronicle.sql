CREATE TABLE "chronicle_entries" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "chronicle_entries_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"world_id" bigint NOT NULL,
	"year" integer NOT NULL,
	"kind" text NOT NULL,
	"event_ref" text NOT NULL,
	"text" text NOT NULL,
	"lineage_ids" bigint[] DEFAULT '{}'::bigint[] NOT NULL,
	"data" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chronicle_entries_world_year_kind_ref_key" UNIQUE("world_id","year","kind","event_ref"),
	CONSTRAINT "chronicle_entries_kind_valid" CHECK ("chronicle_entries"."kind" in ('era_change', 'regression', 'die_off', 'cataclysm', 'death', 'discovery', 'project_credit', 'notable_life')),
	CONSTRAINT "chronicle_entries_year_positive" CHECK ("chronicle_entries"."year" >= 1)
);
--> statement-breakpoint
CREATE TABLE "monuments" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "monuments_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"world_id" bigint NOT NULL,
	"year" integer NOT NULL,
	"event_ref" text NOT NULL,
	"region_id" bigint NOT NULL,
	"toll_pct" double precision NOT NULL,
	"lineage_ids" bigint[] DEFAULT '{}'::bigint[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "monuments_world_year_ref_key" UNIQUE("world_id","year","event_ref"),
	CONSTRAINT "monuments_toll_pct_valid" CHECK ("monuments"."toll_pct" > 0 and "monuments"."toll_pct" <= 1)
);
--> statement-breakpoint
CREATE TABLE "world_archives" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "world_archives_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"world_id" bigint NOT NULL,
	"furthest_era" integer NOT NULL,
	"years_lasted" integer NOT NULL,
	"cause" text NOT NULL,
	"planets_settled" integer DEFAULT 0 NOT NULL,
	"planets_alive" integer DEFAULT 0 NOT NULL,
	"thousand_year" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "world_archives_world_id_key" UNIQUE("world_id"),
	CONSTRAINT "world_archives_years_lasted_positive" CHECK ("world_archives"."years_lasted" >= 1),
	CONSTRAINT "world_archives_planets_valid" CHECK ("world_archives"."planets_settled" >= 0 and "world_archives"."planets_alive" >= 0 and "world_archives"."planets_alive" <= "world_archives"."planets_settled")
);
--> statement-breakpoint
ALTER TABLE "chronicle_entries" ADD CONSTRAINT "chronicle_entries_world_id_worlds_id_fk" FOREIGN KEY ("world_id") REFERENCES "public"."worlds"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "monuments" ADD CONSTRAINT "monuments_world_id_worlds_id_fk" FOREIGN KEY ("world_id") REFERENCES "public"."worlds"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "monuments" ADD CONSTRAINT "monuments_region_id_regions_id_fk" FOREIGN KEY ("region_id") REFERENCES "public"."regions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "world_archives" ADD CONSTRAINT "world_archives_world_id_worlds_id_fk" FOREIGN KEY ("world_id") REFERENCES "public"."worlds"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "chronicle_entries_world_id_year_idx" ON "chronicle_entries" USING btree ("world_id","year","id");--> statement-breakpoint
CREATE INDEX "chronicle_entries_world_id_kind_idx" ON "chronicle_entries" USING btree ("world_id","kind");--> statement-breakpoint
CREATE INDEX "monuments_world_id_year_idx" ON "monuments" USING btree ("world_id","year");--> statement-breakpoint
CREATE INDEX "world_archives_years_lasted_idx" ON "world_archives" USING btree ("years_lasted");