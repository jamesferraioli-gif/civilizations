CREATE TABLE "attrition_events" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "attrition_events_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"world_id" bigint NOT NULL,
	"year" integer NOT NULL,
	"triggers" jsonb NOT NULL,
	"expected_toll" double precision NOT NULL,
	"luck" double precision NOT NULL,
	"final_toll" double precision NOT NULL,
	"factors" jsonb NOT NULL,
	CONSTRAINT "attrition_events_world_id_year_key" UNIQUE("world_id","year"),
	CONSTRAINT "attrition_events_year_positive" CHECK ("attrition_events"."year" >= 1),
	CONSTRAINT "attrition_events_tolls_valid" CHECK ("attrition_events"."expected_toll" >= 0 and "attrition_events"."expected_toll" <= 1 and "attrition_events"."final_toll" >= 0 and "attrition_events"."final_toll" <= 1),
	CONSTRAINT "attrition_events_luck_positive" CHECK ("attrition_events"."luck" > 0)
);
--> statement-breakpoint
ALTER TABLE "attrition_events" ADD CONSTRAINT "attrition_events_world_id_worlds_id_fk" FOREIGN KEY ("world_id") REFERENCES "public"."worlds"("id") ON DELETE restrict ON UPDATE no action;