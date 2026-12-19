CREATE TABLE "region_links" (
	"region_a_id" bigint NOT NULL,
	"region_b_id" bigint NOT NULL,
	CONSTRAINT "region_links_pair_key" UNIQUE("region_a_id","region_b_id"),
	CONSTRAINT "region_links_ordered" CHECK ("region_links"."region_a_id" < "region_links"."region_b_id")
);
--> statement-breakpoint
ALTER TABLE "regions" ADD COLUMN "discovered_year" integer;--> statement-breakpoint
ALTER TABLE "regions" ADD COLUMN "map_x" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "regions" ADD COLUMN "map_y" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "region_links" ADD CONSTRAINT "region_links_region_a_id_regions_id_fk" FOREIGN KEY ("region_a_id") REFERENCES "public"."regions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "region_links" ADD CONSTRAINT "region_links_region_b_id_regions_id_fk" FOREIGN KEY ("region_b_id") REFERENCES "public"."regions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "region_links_region_b_id_idx" ON "region_links" USING btree ("region_b_id");--> statement-breakpoint
UPDATE "regions" SET "terrain" = 'river_valley' WHERE "terrain" NOT IN ('river_valley', 'coast', 'mountain', 'steppe');--> statement-breakpoint
ALTER TABLE "regions" ADD CONSTRAINT "regions_terrain_valid" CHECK ("regions"."terrain" in ('river_valley', 'coast', 'mountain', 'steppe'));