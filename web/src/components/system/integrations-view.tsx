"use client";

import { useQuery } from "@tanstack/react-query";
import { PlugZap } from "lucide-react";
import { EmptyState, ErrorState, LoadingSkeleton, PageHeader } from "@/components/domain/states";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { getSupabaseBrowser } from "@/lib/supabase/client";
import { unwrap } from "@/lib/errors";
import { qk } from "@/lib/query-keys";
import { formatDateTime, timeAgo } from "@/lib/format";
import { t } from "@/lib/i18n";
import { CreativeLimits } from "@/components/system/creative-limits";
import { SignalHealth } from "@/components/system/signal-health";

const STATUS_TONE: Record<string, BadgeTone> = {
  pending: "info",
  active: "success",
  expired_key: "danger",
  error: "danger",
  disabled: "neutral",
};

type Row = {
  manufacturer_id: string;
  manufacturer_name: string;
  mode: string;
  status: string;
  connected_at: string;
  last_success_at: string | null;
  last_lead_at: string | null;
  last_error: string | null;
  last_error_at: string | null;
  consecutive_errors: number;
  leads_total: number;
  leads_7d: number;
  calls_30d: number;
  calls_on_time_30d: number;
  events_failed_7d: number;
};

/** IndiaMART connection health and Conversions API delivery per manufacturer: counts only, no buyers. */
export function IntegrationsView() {
  const supabase = getSupabaseBrowser();
  const list = useQuery({
    queryKey: qk.system("integrations"),
    refetchInterval: 30_000,
    queryFn: async () => (unwrap(await supabase.rpc("sysadmin_integrations")) ?? []) as unknown as Row[],
  });

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Integrations"
        description="IndiaMART connections and Conversions API delivery per manufacturer. Owners connect IndiaMART from Settings; keys stay in Vault. Failing pulls alert you after three tries in a row."
      />
      {list.isLoading ? (
        <LoadingSkeleton variant="table" />
      ) : list.error ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : (list.data ?? []).length === 0 ? (
        <EmptyState icon={<PlugZap aria-hidden />} title="No IndiaMART connections" description="Owners connect IndiaMART in Settings → Integrations." />
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>IndiaMART</CardTitle>
            <CardDescription>&ldquo;Called on time&rdquo; is the share of call tasks closed within 10 minutes, last 30 days.</CardDescription>
          </CardHeader>
          <div className="overflow-x-auto">
            <Table>
              <THead>
                <TR>
                  <TH>Manufacturer</TH>
                  <TH>Mode</TH>
                  <TH>Status</TH>
                  <TH className="text-right">Enquiries (7 days)</TH>
                  <TH className="text-right">Total</TH>
                  <TH>Last enquiry</TH>
                  <TH className="text-right">Called on time</TH>
                  <TH>Last error</TH>
                </TR>
              </THead>
              <TBody>
                {list.data!.map((r) => (
                  <TR key={r.manufacturer_id}>
                    <TD className="font-medium">{r.manufacturer_name}</TD>
                    <TD>{r.mode === "pull" ? "Pull (CRM key)" : "Push (webhook)"}</TD>
                    <TD>
                      <Badge tone={STATUS_TONE[r.status] ?? "neutral"}>{t(`indiamartStatus.${r.status}`)}</Badge>
                      {r.mode === "pull" && r.last_success_at && (
                        <div className="mt-1 text-[11px] text-muted-foreground">Checked {timeAgo(r.last_success_at)}</div>
                      )}
                    </TD>
                    <TD className="tabular text-right">{r.leads_7d}</TD>
                    <TD className="tabular text-right">{r.leads_total}</TD>
                    <TD className="text-xs">{r.last_lead_at ? timeAgo(r.last_lead_at) : "–"}</TD>
                    <TD className="tabular text-right">
                      {r.calls_30d > 0 ? `${Math.round((100 * r.calls_on_time_30d) / r.calls_30d)}% of ${r.calls_30d}` : "–"}
                    </TD>
                    <TD className="max-w-64 text-xs">
                      {r.last_error ? (
                        <span className="text-danger" title={r.last_error}>
                          {r.last_error.slice(0, 90)}
                          {r.last_error_at && <span className="block text-muted-foreground">{formatDateTime(r.last_error_at)}</span>}
                        </span>
                      ) : r.events_failed_7d > 0 ? (
                        <span className="text-warning">{r.events_failed_7d} malformed enquiries this week</span>
                      ) : (
                        "–"
                      )}
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </div>
        </Card>
      )}

      <CreativeLimits />
      <SignalHealth />
    </div>
  );
}
