"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { LayoutTemplate, Megaphone, PauseCircle, Plus, Rocket } from "lucide-react";
import { EmptyState, ErrorState, LoadingSkeleton, PageHeader } from "@/components/domain/states";
import { KpiCard } from "@/components/domain/kpi-card";
import { ConfirmDialog } from "@/components/domain/confirm-dialog";
import { AdStatusBadge, BuyersBadge, costPer, type CreativeResult, CreativeResults, MetaReviewBadge } from "@/components/domain/ads";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, Input, NativeSelect } from "@/components/ui/input";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { ManufacturerSelect } from "@/components/system/admin-utils";
import { SystemAdChats } from "@/components/system/ad-chats";
import { Autopilots } from "@/components/system/autopilots";
import { AdReviewQueue } from "@/components/system/ad-review-queue";
import { getSupabaseBrowser } from "@/lib/supabase/client";
import { unwrap } from "@/lib/errors";
import { qk } from "@/lib/query-keys";
import { formatDate, formatINR, formatINRCompact, formatNumber } from "@/lib/format";
import { useRpc } from "@/hooks/use-rpc";

const KEY = qk.system("ads-overview");
const OPS = qk.system("ad-ops");

type Ops = {
  ad_campaign_id: string;
  meta_campaign_id: string | null;
  meta_review_status: string | null;
  launch_requested_at: string | null;
  meta_sync_pending: boolean;
  meta_synced_at: string | null;
  meta_sync_error: string | null;
  ads: number;
  waiting_since: string | null;
  waiting_reason: string | null;
  optimize_for: string;
};

type OverviewRow = {
  ad_campaign_id: string;
  manufacturer_id: string;
  manufacturer_name: string;
  name: string;
  city: string;
  status: string;
  daily_budget_paise: number;
  starts_on: string;
  ends_on: string | null;
  spend_today_paise: number;
  spend_7d_paise: number;
  spend_30d_paise: number;
  conversations_30d: number;
  leads: number;
  qualified: number;
  orders: number;
  revenue_paise: number;
};

const STATUS_FILTERS: { value: string; label: string; match: (s: string) => boolean }[] = [
  { value: "", label: "All statuses", match: () => true },
  { value: "running", label: "Running", match: (s) => s === "active" || s === "approved" },
  { value: "review", label: "With Distrik for review", match: (s) => s === "pending_review" },
  { value: "waiting", label: "Awaiting the manufacturer", match: (s) => s === "pending_approval" },
  { value: "paused", label: "Paused", match: (s) => s === "paused" || s === "paused_low_balance" },
  { value: "closed", label: "Ended or rejected", match: (s) => ["ended", "rejected", "rejected_by_meta"].includes(s) },
];

export function AdsView({ focus }: { focus?: string }) {
  const supabase = getSupabaseBrowser();
  const [tenant, setTenant] = useState("");
  const [status, setStatus] = useState("");
  const [mapping, setMapping] = useState<OverviewRow | null>(null);
  const [showing, setShowing] = useState<OverviewRow | null>(null);
  const creatives = useQuery({
    queryKey: qk.system("ad-creatives"),
    refetchInterval: 60_000,
    queryFn: async () => (unwrap(await supabase.rpc("sysadmin_ad_creative_results")) ?? []) as CreativeResult[],
  });
  const creativesOf = (id: string) => (creatives.data ?? []).filter((c) => c.ad_campaign_id === id);

  const list = useQuery({
    queryKey: KEY,
    refetchInterval: 30_000,
    // Configuration, money and counts only: no buyer is visible here.
    queryFn: async () => (unwrap(await supabase.rpc("sysadmin_ads_overview")) ?? []) as OverviewRow[],
  });

  const ops = useQuery({
    queryKey: OPS,
    refetchInterval: 15_000,
    queryFn: async () => (unwrap(await supabase.rpc("sysadmin_ad_campaign_ops")) ?? []) as Ops[],
  });
  const opsById = useMemo(() => new Map((ops.data ?? []).map((o) => [o.ad_campaign_id, o])), [ops.data]);
  const launch = useRpc(async (id: string) => unwrap(await supabase.rpc("sysadmin_launch_ad_campaign", { p_id: id })), {
    invalidate: [KEY, OPS],
    success: (r) =>
      (r as { waiting?: boolean } | null)?.waiting
        ? "Meta is not connected yet, so the ad is waiting. Nothing is spent."
        : "Launching on Meta. It goes into Meta's ad review in a minute.",
  });

  const rows = useMemo(() => {
    const f = STATUS_FILTERS.find((x) => x.value === status) ?? STATUS_FILTERS[0];
    return (list.data ?? []).filter((r) => (!tenant || r.manufacturer_id === tenant) && f.match(r.status));
  }, [list.data, tenant, status]);

  const totals = useMemo(
    () =>
      rows.reduce(
        (t, r) => ({
          today: t.today + r.spend_today_paise,
          d30: t.d30 + r.spend_30d_paise,
          conversations: t.conversations + r.conversations_30d,
          leads: t.leads + r.leads,
          qualified: t.qualified + r.qualified,
          orders: t.orders + r.orders,
          revenue: t.revenue + r.revenue_paise,
        }),
        { today: 0, d30: 0, conversations: 0, leads: 0, qualified: 0, orders: 0, revenue: 0 },
      ),
    [rows],
  );

  const pauseAll = useRpc(
    async (mid: string) => unwrap(await supabase.rpc("pause_all_ads", { p_manufacturer: mid, p_reason: "Paused from the system console" })),
    { invalidate: [KEY], success: (n) => `${n} campaign${n === 1 ? "" : "s"} paused` },
  );
  const tenantName = (list.data ?? []).find((r) => r.manufacturer_id === tenant)?.manufacturer_name;

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Ads"
        description="Click to WhatsApp campaigns across manufacturers: spend, conversations and results. Counts only; buyers stay with each manufacturer."
        actions={
          <>
            <Button asChild variant="outline">
              <Link href="/system/ads/templates">
                <LayoutTemplate aria-hidden /> Templates
              </Link>
            </Button>
            <Button asChild>
              <Link href="/system/ads/new">
                <Plus aria-hidden /> New campaign
              </Link>
            </Button>
          {tenant ? (
            <ConfirmDialog
              trigger={
                <Button variant="outline">
                  <PauseCircle aria-hidden /> Pause all for {tenantName ?? "tenant"}
                </Button>
              }
              title="Pause all ads?"
              description={`Every running or approved campaign of ${tenantName ?? "this tenant"} is paused. The manufacturer can resume them.`}
              confirmLabel="Pause all"
              variant="danger"
              onConfirm={() => pauseAll.mutateAsync(tenant)}
            />
          ) : null}
          </>
        }
      />

      <AdReviewQueue focus={focus} invalidate={[KEY, OPS]} />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <KpiCard label="Spend today" value={formatINRCompact(totals.today)} />
        <KpiCard label="Spend, 30 days" value={formatINRCompact(totals.d30)} hint={`${costPer(totals.d30, totals.conversations)} per conversation`} />
        <KpiCard label="Conversations, 30 days" value={formatNumber(totals.conversations)} />
        <KpiCard label="Leads · qualified" value={`${formatNumber(totals.leads)} · ${formatNumber(totals.qualified)}`} />
        <KpiCard label="Orders" value={formatNumber(totals.orders)} hint={`${formatINRCompact(totals.revenue)} revenue`} />
      </div>

      <div className="flex flex-wrap gap-3">
        <ManufacturerSelect id="ads-tenant" value={tenant} onChange={setTenant} className="w-56" />
        <NativeSelect id="ads-status" aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)} className="w-48">
          {STATUS_FILTERS.map((f) => (
            <option key={f.value} value={f.value}>{f.label}</option>
          ))}
        </NativeSelect>
      </div>

      {list.isLoading ? (
        <LoadingSkeleton variant="table" />
      ) : list.error ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={<Megaphone aria-hidden />}
          title={(list.data ?? []).length ? "No campaigns match" : "No ad campaigns yet"}
          description={
            (list.data ?? []).length
              ? "Change the filters to see more."
              : "Set up a manufacturer's Page and ad account in Meta setup, fund the wallet, then propose a campaign."
          }
        />
      ) : (
        <Card>
          <Table className="min-w-[1240px]">
            <THead>
              <TR>
                <TH className="min-w-56">Campaign</TH>
                <TH>Status</TH>
                <TH className="min-w-40">Meta</TH>
                <TH className="text-right">Daily budget</TH>
                <TH className="text-right">Today</TH>
                <TH className="text-right">7 days</TH>
                <TH className="text-right">30 days</TH>
                <TH className="text-right">Conversations</TH>
                <TH className="text-right">Leads</TH>
                <TH className="text-right">Qualified</TH>
                <TH className="text-right">Orders</TH>
                <TH className="text-right">Revenue</TH>
                <TH><span className="sr-only">Actions</span></TH>
              </TR>
            </THead>
            <TBody>
              {rows.map((r) => (
                <TR key={r.ad_campaign_id}>
                  <TD>
                    <div className="font-medium">{r.name}</div>
                    <div className="text-xs text-muted-foreground">
                      {r.manufacturer_name} · {r.city} · from {formatDate(r.starts_on)}
                      {r.ends_on ? ` to ${formatDate(r.ends_on)}` : ""}
                    </div>
                  </TD>
                  <TD><AdStatusBadge status={r.status} waiting={Boolean(opsById.get(r.ad_campaign_id)?.waiting_since)} /></TD>
                  <TD className="text-xs">
                    <BuyersBadge optimizeFor={opsById.get(r.ad_campaign_id)?.optimize_for} />
                    <MetaCell op={opsById.get(r.ad_campaign_id)} status={r.status} />
                  </TD>
                  <TD className="text-right tabular">{formatINR(r.daily_budget_paise, { whole: true })}</TD>
                  <TD className="text-right tabular">{formatINR(r.spend_today_paise, { whole: true })}</TD>
                  <TD className="text-right tabular">{formatINR(r.spend_7d_paise, { whole: true })}</TD>
                  <TD className="text-right tabular">{formatINR(r.spend_30d_paise, { whole: true })}</TD>
                  <TD className="text-right tabular">{formatNumber(r.conversations_30d)}</TD>
                  <TD className="text-right tabular">{formatNumber(r.leads)}</TD>
                  <TD className="text-right tabular">{formatNumber(r.qualified)}</TD>
                  <TD className="text-right tabular">{formatNumber(r.orders)}</TD>
                  <TD className="text-right tabular">{formatINRCompact(r.revenue_paise)}</TD>
                  <TD className="text-right">
                    <div className="flex justify-end gap-1">
                      {r.status === "approved" && opsById.get(r.ad_campaign_id)?.waiting_since && (
                        <Button size="sm" variant="outline" asChild>
                          <Link href="/system/meta">Meta setup</Link>
                        </Button>
                      )}
                      {r.status === "approved" && !opsById.get(r.ad_campaign_id)?.meta_campaign_id && !opsById.get(r.ad_campaign_id)?.waiting_since && (
                        <ConfirmDialog
                          trigger={
                            <Button size="sm" loading={launch.isPending && launch.variables === r.ad_campaign_id}>
                              <Rocket aria-hidden /> Launch
                            </Button>
                          }
                          title={`Launch ${r.name}?`}
                          description={`Creates the campaign on ${r.manufacturer_name}'s ad account at ${formatINR(r.daily_budget_paise, { whole: true })} a day. Spend starts once Meta approves the ads.`}
                          confirmLabel="Launch"
                          onConfirm={() => launch.mutateAsync(r.ad_campaign_id)}
                        />
                      )}
                      {creativesOf(r.ad_campaign_id).length > 0 && (
                        <Button size="sm" variant="ghost" onClick={() => setShowing(r)}>
                          Per image
                        </Button>
                      )}
                      <Button size="sm" variant="outline" onClick={() => setMapping(r)}>
                        Map ad
                      </Button>
                    </div>
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </Card>
      )}
      <p className="text-xs text-muted-foreground">
        Spend columns are Meta&apos;s figures before the management fee and GST. Conversations are the last 30 days; leads, orders and revenue
        count every lead the campaign brought.
      </p>
      <Dialog open={!!showing} onOpenChange={(o) => !o && setShowing(null)}>
        <DialogContent title="Results per image" description={showing ? `${showing.manufacturer_name}, ${showing.name}. Buyers who tapped several of its ads count for the first.` : undefined}>
          {showing && <CreativeResults rows={creativesOf(showing.ad_campaign_id)} />}
        </DialogContent>
      </Dialog>
      <SystemAdChats />
      <Autopilots />
      <MapAdDialog row={mapping} onClose={() => setMapping(null)} />
    </div>
  );
}

/** Links a Meta ad id to a campaign so arriving buyers are attributed to it. */
function MapAdDialog({ row, onClose }: { row: OverviewRow | null; onClose: () => void }) {
  const supabase = getSupabaseBrowser();
  const [adId, setAdId] = useState("");
  const [adsetId, setAdsetId] = useState("");
  const [label, setLabel] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const reset = () => {
    setAdId("");
    setAdsetId("");
    setLabel("");
    setErrors({});
  };
  const map = useRpc(
    async (id: string) =>
      unwrap(
        await supabase.rpc("sysadmin_map_ad", {
          p_ad_campaign: id,
          p_meta_ad_id: adId.trim(),
          p_meta_adset_id: adsetId.trim() || undefined,
          p_label: label.trim() || undefined,
        }),
      ),
    {
      invalidate: [KEY],
      success: "Ad mapped",
      onSuccess: () => {
        reset();
        onClose();
      },
      onError: (e) => e.field && setErrors({ [e.field]: e.message }),
    },
  );
  return (
    <Dialog
      open={!!row}
      onOpenChange={(o) => {
        if (!o) {
          reset();
          onClose();
        }
      }}
    >
      <DialogContent
        title="Map a Meta ad"
        description={row ? `Buyers who message from this ad are attributed to ${row.name}. Use it for ads built in Ads Manager.` : undefined}
      >
        {row && (
          <form
            className="grid gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (!/^\d{6,25}$/.test(adId.trim())) return setErrors({ meta_ad_id: "Enter the numeric ad id from Ads Manager" });
              setErrors({});
              map.mutate(row.ad_campaign_id);
            }}
          >
            <Field label="Meta ad id" htmlFor="map-ad" error={errors.meta_ad_id}>
              <Input id="map-ad" inputMode="numeric" className="font-mono" value={adId} onChange={(e) => setAdId(e.target.value)} aria-invalid={!!errors.meta_ad_id} />
            </Field>
            <Field label="Ad set id" htmlFor="map-adset" hint="Optional">
              <Input id="map-adset" inputMode="numeric" className="font-mono" value={adsetId} onChange={(e) => setAdsetId(e.target.value)} />
            </Field>
            <Field label="Label" htmlFor="map-label" hint="Optional, for example “Hindi creative B”">
              <Input id="map-label" value={label} onChange={(e) => setLabel(e.target.value)} />
            </Field>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" loading={map.isPending}>
                Map ad
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Where the campaign stands on Meta: not launched, launching, in review, or a sync error. */
function MetaCell({ op, status }: { op?: Ops; status: string }) {
  if (!op) return <span className="text-muted-foreground">–</span>;
  return (
    <div className="grid gap-1">
      {op.meta_campaign_id ? (
        <MetaReviewBadge status={op.meta_review_status} />
      ) : op.waiting_since && status === "approved" ? (
        <span className="max-w-48 text-muted-foreground">{op.waiting_reason ?? "Waiting for the Meta connection"}</span>
      ) : op.launch_requested_at ? (
        <span className="text-muted-foreground">Launching…</span>
      ) : (
        <span className="text-muted-foreground">{status === "approved" ? "Ready to launch" : "Not on Meta"}</span>
      )}
      {op.meta_campaign_id && <span className="text-muted-foreground">{op.ads} ad{op.ads === 1 ? "" : "s"}{op.meta_sync_pending ? " · syncing" : ""}</span>}
      {op.meta_sync_error && <span className="max-w-48 text-danger" title={op.meta_sync_error}>{op.meta_sync_error.slice(0, 80)}</span>}
    </div>
  );
}
