import { AdsClient } from "./ads-client";

export const metadata = { title: "Ads" };

export default async function AdsPage({ searchParams }: { searchParams: Promise<{ [key: string]: string | string[] | undefined }> }) {
  const sp = await searchParams;
  return <AdsClient focus={typeof sp.campaign === "string" ? sp.campaign : undefined} />;
}
