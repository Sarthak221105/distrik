import type { Metadata } from "next";
import { NewAdCampaignView } from "@/components/system/new-ad-campaign-view";

export const metadata: Metadata = { title: "New ad campaign" };

export default function Page() {
  return <NewAdCampaignView />;
}
