import type { Metadata } from "next";
import { AdTemplatesView } from "@/components/system/ad-templates-view";

export const metadata: Metadata = { title: "Ad templates" };

export default function Page() {
  return <AdTemplatesView />;
}
