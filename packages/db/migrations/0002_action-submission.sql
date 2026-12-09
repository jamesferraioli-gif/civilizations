CREATE TABLE "tick_runs" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "tick_runs_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"world_id" bigint NOT NULL,
	"year" integer NOT NULL,
	"status" text DEFAULT 'running' NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"error" text,
	CONSTRAINT "tick_runs_status_valid" CHECK ("tick_runs"."status" in ('running', 'succeeded', 'failed')),
	CONSTRAINT "tick_runs_year_positive" CHECK ("tick_runs"."year" >= 1),
	CONSTRAINT "tick_runs_finished_has_end_time" CHECK (("tick_runs"."status" = 'running') = ("tick_runs"."finished_at" is null))
);
--> statement-breakpoint
ALTER TABLE "actions" DROP CONSTRAINT "actions_dilemma_answer_valid";--> statement-breakpoint
ALTER TABLE "actions" ADD COLUMN "target_region_id" bigint;--> statement-breakpoint
ALTER TABLE "tick_runs" ADD CONSTRAINT "tick_runs_world_id_worlds_id_fk" FOREIGN KEY ("world_id") REFERENCES "public"."worlds"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "tick_runs_one_running_per_world_key" ON "tick_runs" USING btree ("world_id") WHERE "tick_runs"."status" = 'running';--> statement-breakpoint
CREATE INDEX "tick_runs_world_id_year_idx" ON "tick_runs" USING btree ("world_id","year");--> statement-breakpoint
ALTER TABLE "actions" ADD CONSTRAINT "actions_target_region_id_regions_id_fk" FOREIGN KEY ("target_region_id") REFERENCES "public"."regions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "actions" ADD CONSTRAINT "actions_dilemma_answer_valid" CHECK ("actions"."dilemma_answer" is null or "actions"."dilemma_answer" in ('a', 'b'));