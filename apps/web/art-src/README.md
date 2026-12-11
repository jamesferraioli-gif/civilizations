# Art sources

`kaykit/` holds the pieces of four KayKit packs by Kay Lousberg (kaylousberg.com) that
the world view's art kit is built from: Medieval Hexagon (1.0), City Builder Bits (1.0),
Space Base Bits (1.0) and Forest Nature (1.0), each with its own `License.txt`.
All four are CC0: free for any use, no credit required. Only the pieces the kit uses
are kept; the full packs are free from kaylousberg.itch.io.

`apps/web/scripts/build-world-assets.mjs` reads these and writes the kit to
`public/assets/world/`. See `public/assets/world/ASSET-GUIDE.md`.
