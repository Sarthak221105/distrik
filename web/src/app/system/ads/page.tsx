import type { Metadata } from "next";
import { AdsView } from "@/components/system/ads-view";

export const metadata: Metadata = { title: "Ads" };

export default function Page() {
  return <AdsView />;
}
