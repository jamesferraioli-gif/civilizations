import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Workspace packages are TypeScript source and are compiled by Next.
  transpilePackages: ["@civ/config"],
  // The workspace root, so Next can read packages outside apps/web.
  turbopack: { root: path.join(import.meta.dirname, "../..") },
};

export default nextConfig;
