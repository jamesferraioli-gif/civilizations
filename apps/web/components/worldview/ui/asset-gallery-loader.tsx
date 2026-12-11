"use client";

import dynamic from "next/dynamic";

export const AssetGalleryLoader = dynamic(
  () => import("../scene/asset-gallery").then((module) => module.AssetGallery),
  { ssr: false, loading: () => <p role="status">Loading the viewer…</p> },
);
