"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Waypoints } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { NativeSelect } from "@/components/ui/input";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { EmptyState, ErrorState, Skeleton } from "@/components/domain/states";
import { getSupabaseBrowser } from "@/lib/supabase/client";
import { unwrap } from "@/lib/errors";
import { qk } from "@/lib/query-keys";
import { formatINR, formatNumber } from "@/lib/format";
import { t } from "@/lib/i18n";

type Row = {
  channel: string;
  leads: number;
  conversations: number;
  qualified: number;
  customers: number;
  orders: number;
  revenue_paise: number;
  cost_paise: number | null;
  median_first_response_minutes: number | null;
};

const PERIODS = [
  { days: 30, label: "Last 30 days" },
  { days: 90, label: "Last 90 days" },
  { days: 365, label: "Last 12 months" },
];

const CHANNEL_LABEL: Record<string, string> = { discovery: "Discovery", csv_upload: "Your lists (CSV)" };

export function channelLabel(c: string): string {
  if (CHANNEL_LABEL[c]) return CHANNEL_LABEL[c];
  const label = t(`leadSource.${c}`);
  return label === `leadSource.${c}` ? c : label;
}

function isoDay(d: Date): string {
  return new Date(d.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);
}

function fmtMinutes(v: number | null) {
  if (v === null || v === undefined) return "–";
  if (v < 1) return "< 1 min";
  if (v < 60) return `${Math.round(v)} min`;
  if (v < 48 * 60) return `${(v / 60).toFixed(1)} h`;
  return `${(v / 1440).toFixed(1)} days`;
}

/**
 * Lead sources compared on what matters: of the leads each brought in the
 * period, how many talked, qualified and bought, and what a new customer
 * cost. Orders count to today, so a recent period still fills in.
 */
export function LeadSourceSection() {
  const supabase = getSupabaseBrowser();
  const [days, setDays] = useState(90);
  const q = useQuery({
    queryKey: qk.analytics(`lead-sources-${days}`),
    queryFn: async () => {
      const now = Date.now();
      const to = isoDay(new Date(now));
      const from = isoDay(new Date(now - (days - 1) * 86_400_000));
      return ((unwrap(await supabase.rpc("lead_source_performance", { p_from: from, p_to: to })) ?? []) as unknown as Row[])
        .map((r) => ({ ...r, leads: Number(r.leads), customers: Number(r.customers), orders: Number(r.orders) }))
        .sort((a, b) => b.leads - a.leads);
    },
    staleTime: 60_000,
  });
  const rows = q.data ?? [];
  const showCost = rows.some((r) => r.cost_paise !== null);

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
        <div className="grid gap-1">
          <CardTitle>Lead sources</CardTitle>
          <CardDescription>
            Leads that arrived in the period by where they first came from, and what became of them. Ad cost is what the wallet was charged
            (spend, fee and GST).
          </CardDescription>
        </div>
        <NativeSelect aria-label="Period" className="w-40" value={String(days)} onChange={(e) => setDays(Number(e.target.value))}>
          {PERIODS.map((p) => (
            <option key={p.days} value={p.days}>{p.label}</option>
          ))}
        </NativeSelect>
      </CardHeader>
      <CardContent>
        {q.isLoading ? (
          <Skeleton className="h-40" />
        ) : q.error ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState icon={<Waypoints aria-hidden />} title="No leads in this period" description="Try a longer period." />
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <THead>
                <TR>
                  <TH>Source</TH>
                  <TH className="text-right">Leads</TH>
                  <TH className="text-right">Talked</TH>
                  <TH className="text-right">Qualified</TH>
                  <TH className="text-right">Customers</TH>
                  <TH className="text-right">Revenue</TH>
                  {showCost && <TH className="text-right">Cost</TH>}
                  {showCost && <TH className="text-right">Per customer</TH>}
                  <TH className="text-right">First response</TH>
                </TR>
              </THead>
              <TBody>
                {rows.map((r) => (
                  <TR key={r.channel}>
                    <TD className="font-medium">{channelLabel(r.channel)}</TD>
                    <TD className="tabular text-right">{formatNumber(r.leads)}</TD>
                    <TD className="tabular text-right">{formatNumber(Number(r.conversations))}</TD>
                    <TD className="tabular text-right">{formatNumber(Number(r.qualified))}</TD>
                    <TD className="tabular text-right">
                      {formatNumber(r.customers)}
                      {r.orders > r.customers && <span className="block text-[11px] text-muted-foreground">{r.orders} orders</span>}
                    </TD>
                    <TD className="tabular text-right">{formatINR(Number(r.revenue_paise), { whole: true })}</TD>
                    {showCost && <TD className="tabular text-right">{r.cost_paise === null ? "–" : formatINR(Number(r.cost_paise), { whole: true })}</TD>}
                    {showCost && (
                      <TD className="tabular text-right">
                        {r.cost_paise === null ? "–" : r.customers > 0 ? formatINR(Math.round(Number(r.cost_paise) / r.customers), { whole: true }) : "No customers yet"}
                      </TD>
                    )}
                    <TD className="tabular text-right" title="Median time from the lead arriving to the first reply or logged call">
                      {fmtMinutes(r.median_first_response_minutes === null ? null : Number(r.median_first_response_minutes))}
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
