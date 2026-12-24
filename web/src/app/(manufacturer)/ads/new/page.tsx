import { AdStudio } from "@/components/manufacturer/ad-studio";

export const metadata = { title: "Create an ad" };

export default async function NewAdPage({ searchParams }: { searchParams: Promise<{ [key: string]: string | string[] | undefined }> }) {
  const sp = await searchParams;
  const one = (k: string) => (typeof sp[k] === "string" && sp[k] ? sp[k] : undefined);
  // city, product and template: an idea from autopilot, set up from the ad it came from.
  return <AdStudio fromId={one("from")} change={{ city: one("city"), product_id: one("product"), template_id: one("template") }} />;
}
