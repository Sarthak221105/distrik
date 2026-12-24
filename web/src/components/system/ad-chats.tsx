"use client";

import { useQuery } from "@tanstack/react-query";
import { LOST_REASONS } from "@/components/domain/lost-reason";
import { seconds, type Speed } from "@/components/manufacturer/ad-chats";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { getSupabaseBrowser } from "@/lib/supabase/client";
import { unwrap } from "@/lib/errors";
import { qk } from "@/lib/query-keys";

type Row = {
  manufacturer_id: string;
  manufacturer_name: string;
  speed: Speed;
  followups_sent: number;
  form_mode: string;
  form_state: string;
  reasons: Partial<Record<string, number | null>>;
};

/** How each company's ad buyers are answered. Counts only. */
export function SystemAdChats() {
  const supabase = getSupabaseBrowser();
  const q = useQuery({ queryKey: qk.system("ad-chats"), refetchInterval: 60_000, queryFn: async () => (unwrap(await supabase.rpc("sysadmin_ad_chats")) ?? []) as unknown as Row[] });
  if (!q.data?.length) return null;
  return (
    <Card id="chats" className="scroll-mt-20">
      <CardHeader>
        <CardTitle>After the tap</CardTitle>
        <CardDescription>How fast the agent answers buyers from ads, and why they don&apos;t buy. Last 30 days, counts only.</CardDescription>
      </CardHeader>
      <CardContent className="p-0">
        <Table className="min-w-[820px]">
          <THead>
            <TR>
              <TH>Company</TH>
              <TH className="text-right">Buyers</TH>
              <TH>First answer, typical</TH>
              <TH className="text-right">Over a minute</TH>
              <TH className="text-right">Follow-ups sent</TH>
              <TH>Short form</TH>
              <TH>Main reasons</TH>
            </TR>
          </THead>
          <TBody>
            {q.data.map((r) => {
              const top = [...LOST_REASONS, { value: "unanswered", label: "We never answered" }].map((x) => ({ label: x.label, n: r.reasons[x.value] ?? 0 })).filter((x) => x.n > 0).sort((a, b) => b.n - a.n).slice(0, 2);
              return (
                <TR key={r.manufacturer_id}>
                  <TD className="font-medium">{r.manufacturer_name}</TD>
                  <TD className="tabular text-right">{r.speed.buyers}</TD>
                  <TD>
                    {seconds(r.speed.median_seconds)}
                    {r.speed.waiting > 0 && <Badge tone="danger" className="ml-2">{r.speed.waiting} waiting</Badge>}
                  </TD>
                  <TD className="tabular text-right">{r.speed.late}</TD>
                  <TD className="tabular text-right">{r.followups_sent}</TD>
                  <TD>{r.form_mode === "off" ? "Off" : r.form_state === "error" ? "Could not be made" : r.form_state !== "ready" ? "Being made" : r.form_mode === "test" ? "Testing" : "On"}</TD>
                  <TD className="text-sm text-muted-foreground">{top.length ? top.map((x) => `${x.label} (${x.n})`).join(", ") : "None yet"}</TD>
                </TR>
              );
            })}
          </TBody>
        </Table>
      </CardContent>
    </Card>
  );
}
