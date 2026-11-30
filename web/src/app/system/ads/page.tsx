import type { Metadata } from "next";
import { AdsView } from "@/components/system/ads-view";

export const metadata: Metadata = { title: "Ads" };

export default async function Page({ searchParams }: { searchParams: Promise<{ [key: string]: string | string[] | undefined }> }) {
  const sp = await searchParams;
  return <AdsView focus={typeof sp.review === "string" ? sp.review : undefined} />;
}
