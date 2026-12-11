import type { Metadata } from "next";
import { SiteHeader } from "../../../components/site-header";
import { AssetGalleryLoader } from "../../../components/worldview/ui/asset-gallery-loader";

export const metadata: Metadata = {
  title: "World art kit · Civilizations",
  robots: { index: false },
};

/** A viewer for the world view's art kit: every model and sprite, loaded as the game loads it. */
export default function WorldAssetsPage() {
  return (
    <main className="mx-auto min-h-screen max-w-6xl px-4 py-6 sm:px-6">
      <SiteHeader signedIn={false} />
      <h1 className="mb-3 text-2xl font-semibold tracking-tight">World art kit</h1>
      <AssetGalleryLoader />
    </main>
  );
}
