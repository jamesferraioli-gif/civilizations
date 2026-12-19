CREATE TABLE "situations" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "situations_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"key" text NOT NULL,
	"era" integer NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"effect" jsonb NOT NULL,
	"answer_a" text,
	"answer_b" text,
	"retired" boolean DEFAULT false NOT NULL,
	CONSTRAINT "situations_key_key" UNIQUE("key"),
	CONSTRAINT "situations_kind_valid" CHECK ("situations"."kind" in ('quiet', 'condition', 'dilemma')),
	CONSTRAINT "situations_era_positive" CHECK ("situations"."era" >= 1),
	CONSTRAINT "situations_answers_match_kind" CHECK (("situations"."kind" = 'dilemma') = ("situations"."answer_a" is not null and "situations"."answer_b" is not null))
);
--> statement-breakpoint
CREATE TABLE "windfalls" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "windfalls_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"world_id" bigint NOT NULL,
	"year" integer NOT NULL,
	"type" text NOT NULL,
	"ends_year" integer NOT NULL,
	CONSTRAINT "windfalls_world_id_year_type_key" UNIQUE("world_id","year","type"),
	CONSTRAINT "windfalls_years_in_order" CHECK ("windfalls"."ends_year" >= "windfalls"."year")
);
--> statement-breakpoint
CREATE TABLE "world_modifiers" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "world_modifiers_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"world_id" bigint NOT NULL,
	"year" integer NOT NULL,
	"source" text NOT NULL,
	"type" text NOT NULL,
	"ends_year" integer NOT NULL,
	"values" jsonb NOT NULL,
	CONSTRAINT "world_modifiers_world_year_source_type_key" UNIQUE("world_id","year","source","type"),
	CONSTRAINT "world_modifiers_source_valid" CHECK ("world_modifiers"."source" in ('dilemma', 'windfall', 'cataclysm')),
	CONSTRAINT "world_modifiers_years_in_order" CHECK ("world_modifiers"."ends_year" >= "world_modifiers"."year")
);
--> statement-breakpoint
CREATE TABLE "world_situations" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "world_situations_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"world_id" bigint NOT NULL,
	"year" integer NOT NULL,
	"situation_id" bigint,
	"dilemma_split" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "world_situations_world_id_year_key" UNIQUE("world_id","year"),
	CONSTRAINT "world_situations_year_positive" CHECK ("world_situations"."year" >= 1)
);
--> statement-breakpoint
ALTER TABLE "gold_entries" DROP CONSTRAINT "gold_entries_reason_valid";--> statement-breakpoint
ALTER TABLE "worlds" ADD COLUMN "warned_events" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "windfalls" ADD CONSTRAINT "windfalls_world_id_worlds_id_fk" FOREIGN KEY ("world_id") REFERENCES "public"."worlds"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "world_modifiers" ADD CONSTRAINT "world_modifiers_world_id_worlds_id_fk" FOREIGN KEY ("world_id") REFERENCES "public"."worlds"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "world_situations" ADD CONSTRAINT "world_situations_world_id_worlds_id_fk" FOREIGN KEY ("world_id") REFERENCES "public"."worlds"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "world_situations" ADD CONSTRAINT "world_situations_situation_id_situations_id_fk" FOREIGN KEY ("situation_id") REFERENCES "public"."situations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "situations_era_kind_idx" ON "situations" USING btree ("era","kind");--> statement-breakpoint
CREATE INDEX "world_modifiers_world_id_ends_year_idx" ON "world_modifiers" USING btree ("world_id","ends_year");--> statement-breakpoint
ALTER TABLE "gold_entries" ADD CONSTRAINT "gold_entries_reason_valid" CHECK ("gold_entries"."reason" in ('daily', 'discovery', 'goal', 'deficit_work', 'common_good', 'rich_find', 'golden_age', 'learn_spend', 'donation', 'destroyed'));