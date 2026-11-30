import type { Metadata } from "next";
import { MetaView } from "@/components/system/meta-view";

export const metadata: Metadata = { title: "Meta assets" };

export default function Page() {
  return <MetaView />;
}
