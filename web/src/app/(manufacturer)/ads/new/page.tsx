import { AdStudio } from "@/components/manufacturer/ad-studio";

export const metadata = { title: "Create an ad" };

export default async function NewAdPage({ searchParams }: { searchParams: Promise<{ [key: string]: string | string[] | undefined }> }) {
  const sp = await searchParams;
  return <AdStudio fromId={typeof sp.from === "string" ? sp.from : undefined} />;
}
