import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Workspace packages are TypeScript source and are compiled by Next.
  transpilePackages: ["@civ/config"],
  // The workspace root, so Next can read packages outside apps/web.
  turbopack: { root: path.join(import.meta.dirname, "../..") },
  // The world view's art kit lives in a versioned folder and never changes in
  // place, so browsers and the CDN may keep each file for a year.
  async headers() {
    return [
      {
        source: "/assets/world/:version(v\\d+)/:file*",
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
    ];
  },
};

export default nextConfig;
