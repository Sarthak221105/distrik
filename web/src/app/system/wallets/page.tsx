import type { Metadata } from "next";
import { WalletsView } from "@/components/system/wallets-view";

export const metadata: Metadata = { title: "Ad wallets" };

export default function Page() {
  return <WalletsView />;
}
