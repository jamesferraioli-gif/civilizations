DROP TABLE "region_links";--> statement-breakpoint
ALTER TABLE "regions" DROP CONSTRAINT "regions_terrain_valid";--> statement-breakpoint
ALTER TABLE "regions" DROP COLUMN "discovered_year";--> statement-breakpoint
ALTER TABLE "regions" DROP COLUMN "map_x";--> statement-breakpoint
ALTER TABLE "regions" DROP COLUMN "map_y";
