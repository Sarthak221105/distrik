"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import { CheckCircle2, Copy, Hourglass, Megaphone, PauseCircle, PlayCircle, Plus, Target, Wallet, XCircle } from "lucide-react";
import { EmptyState, ErrorState, LoadingSkeleton, PageHeader } from "@/components/domain/states";
import { KpiCard } from "@/components/domain/kpi-card";
import { ConfirmDialog } from "@/components/domain/confirm-dialog";
import { type AdCreative, CreativeStrip } from "@/components/domain/creatives";
import { AdPreview, AdStatusBadge, BuyersBadge, ChangeStatusBadge, costPer, type CreativeResult, CreativeResults, MetaReviewBadge, parseRupees } from "@/components/domain/ads";
import { AdSpendChart, type AdSpendPoint } from "@/components/manufacturer/charts";
import { AdChats } from "@/components/manufacturer/ad-chats";
import { Autopilot } from "@/components/manufacturer/autopilot";
import { useTrackScreen } from "@/components/manufacturer/hooks";
import { useViewer } from "@/components/providers";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, Input, NativeSelect, Textarea } from "@/components/ui/input";
import { getSupabaseBrowser } from "@/lib/supabase/client";
import { unwrap } from "@/lib/errors";
import { qk } from "@/lib/query-keys";
import { can } from "@/lib/permissions";
import { formatDate, formatINR, formatINRCompact, formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useAdImage } from "@/hooks/use-ad-image";
import { useRpc } from "@/hooks/use-rpc";

const OVERVIEW = qk.ads("overview");
const BY_DAY = qk.ads("by-day");
const CHANGES = qk.ads("changes");
export const WALLET = qk.ads("wallet");

export type AdRow = {
  ad_campaign_id: string;
  campaign_id: string;
  name: string;
  city: string;
  radius_km: number;
  language: string;
  status: string;
  daily_budget_paise: number;
  starts_on: string;
  ends_on: string | null;
  created_at: string;
  rejection_reason: string | null;
  meta_review_status: string | null;
  template_name: string;
  headline: string;
  body: string;
  prefilled_text: string;
  spend_today_paise: number;
  spend_7d_paise: number;
  spend_30d_paise: number;
  spend_total_paise: number;
  conversations: number;
  leads: number;
  qualified: number;
  quoted: number;
  orders: number;
  revenue_paise: number;
  image_paths: string[] | null;
  origin: "admin" | "manufacturer";
  template_id: string;
  product_id: string | null;
  goal: string | null;
  review_note: string | null;
  waiting_since: string | null;
  questions: string[] | null;
  optimize_for: string;
  launch_notes: string | null;
  creatives: AdCreative[] | null;
};

type ChangeRow = {
  id: string;
  ad_campaign_id: string;
  changes: { daily_budget_paise?: number; ends_on?: string | null; radius_km?: number };
  reason: string | null;
  status: string;
  created_at: string;
};

export type Projection = {
  balance_paise: number;
  arrears_paise: number;
  threshold_paise: number;
  fee_bps: number;
  gst_on_fee_bps: number;
  daily_budget_paise: number;
  avg_spend_7d_paise: number;
  needed_next_7d_paise: number;
  days_covered: number | null;
};

const RUNNING = ["approved", "active"];
const CLOSED = ["ended", "rejected", "rejected_by_meta"];

export function useWalletProjection(enabled = true) {
  const supabase = getSupabaseBrowser();
  return useQuery({
    queryKey: WALLET,
    enabled,
    queryFn: async () => unwrap(await supabase.rpc("wallet_projection", {})) as unknown as Projection,
  });
}

export function AdsClient({ focus }: { focus?: string }) {
  useTrackScreen("ads");
  const supabase = getSupabaseBrowser();
  const viewer = useViewer();
  const approver = can(viewer, "approve_ads");

  const overview = useQuery({
    queryKey: OVERVIEW,
    queryFn: async () => (unwrap(await supabase.rpc("ads_overview")) ?? []) as AdRow[],
  });
  const byDay = useQuery({
    queryKey: BY_DAY,
    queryFn: async () =>
      ((unwrap(await supabase.rpc("ads_spend_by_day", { p_days: 30 })) ?? []) as { day: string; spend_paise: number; conversations: number }[]).map(
        (d): AdSpendPoint => ({ ...d, label: format(new Date(`${d.day}T00:00:00`), "d MMM") }),
      ),
  });
  const changes = useQuery({
    queryKey: CHANGES,
    queryFn: async () =>
      (unwrap(
        await supabase
          .from("ad_change_requests")
          .select("id, ad_campaign_id, changes, reason, status, created_at")
          .eq("status", "pending")
          .order("created_at"),
      ) ?? []) as unknown as ChangeRow[],
  });
  const wallet = useWalletProjection();
  const creatives = useQuery({
    queryKey: qk.ads("creatives"),
    queryFn: async () => (unwrap(await supabase.rpc("ad_creative_results")) ?? []) as CreativeResult[],
  });
  const creativesOf = (id: string) => (creatives.data ?? []).filter((c) => c.ad_campaign_id === id);

  const rows = useMemo(() => overview.data ?? [], [overview.data]);
  const pending = rows.filter((r) => r.status === "pending_approval");
  const inReview = rows.filter((r) => r.status === "pending_review");
  const live = rows.filter((r) => !["pending_approval", "pending_review"].includes(r.status) && !CLOSED.includes(r.status));
  const closed = rows.filter((r) => CLOSED.includes(r.status));
  const names = Object.fromEntries(rows.map((r) => [r.ad_campaign_id, r.name]));

  // Scroll to the campaign a notification linked to.
  useEffect(() => {
    if (focus && overview.data) document.getElementById(`ad-${focus}`)?.scrollIntoView({ block: "center" });
  }, [focus, overview.data]);

  const pauseAll = useRpc(async () => unwrap(await supabase.rpc("pause_all_ads", { p_reason: "Paused from the Ads page" })), {
    invalidate: [OVERVIEW, WALLET],
    success: (n) => `${n} campaign${n === 1 ? "" : "s"} paused`,
  });

  if (overview.isLoading) return <LoadingSkeleton variant="cards" />;
  if (overview.error) return <ErrorState error={overview.error} onRetry={() => overview.refetch()} />;

  const anyRunning = rows.some((r) => [...RUNNING, "paused_low_balance"].includes(r.status));

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Ads"
        description="Click to WhatsApp ads on your Page and number. Shop owners who tap an ad message you, and your agent replies straight away."
        actions={
          approver ? (
            <div className="flex flex-wrap gap-2">
              {anyRunning && (
            <ConfirmDialog
              trigger={
                <Button variant="outline">
                  <PauseCircle aria-hidden /> Pause all ads
                </Button>
              }
              title="Pause all ads?"
              description="Every running campaign stops spending. Buyers already talking to you are not affected. You can resume each campaign later."
              confirmLabel="Pause all"
              variant="danger"
              onConfirm={() => pauseAll.mutateAsync(undefined)}
            />
              )}
              <Button variant="brand" asChild>
                <Link href="/ads/new">
                  <Plus aria-hidden /> Create an ad
                </Link>
              </Button>
            </div>
          ) : null
        }
      />

      {rows.length === 0 ? (
        <EmptyState
          icon={<Megaphone aria-hidden />}
          title="No ad campaigns yet"
          description="Pick a tested ad, fill it with your product and city, and Distrik checks it before it runs. The Distrik team can also propose campaigns for you to approve."
          action={
            approver ? (
              <Button variant="brand" asChild>
                <Link href="/ads/new">
                  <Plus aria-hidden /> Create your first ad
                </Link>
              </Button>
            ) : undefined
          }
        />
      ) : (
        <>
          <Summary rows={rows} />
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <WalletKpi projection={wallet.data} />
            <KpiCard label="Spend, last 30 days" value={formatINRCompact(sum(rows, "spend_30d_paise"))} hint="Meta's figure, before fee and GST" />
            <KpiCard
              label="Shop owners who messaged"
              value={formatNumber(sum(rows, "leads"))}
              hint={`${costPer(sum(rows, "spend_total_paise"), sum(rows, "leads"))} per lead`}
            />
            <KpiCard
              label="Orders from ads"
              value={formatNumber(sum(rows, "orders"))}
              hint={`${costPer(sum(rows, "spend_total_paise"), sum(rows, "orders"))} per order · ${formatINRCompact(sum(rows, "revenue_paise"))} revenue`}
            />
          </div>
        </>
      )}

      {approver && <BuyerSuggestion projection={wallet.data} />}

      {pending.length > 0 && (
        <section className="grid gap-3" aria-labelledby="ads-pending">
          <h2 id="ads-pending" className="text-base font-semibold">
            Awaiting your approval
          </h2>
          {!approver && (
            <p className="text-sm text-muted-foreground">Only the owner, or a sales head the owner allows to approve ads, can approve these.</p>
          )}
          {pending.map((r) => (
            <ProposalCard key={r.ad_campaign_id} row={r} canDecide={approver} projection={wallet.data} focused={focus === r.ad_campaign_id} />
          ))}
        </section>
      )}

      {inReview.length > 0 && (
        <section className="grid gap-3" aria-labelledby="ads-review">
          <h2 id="ads-review" className="text-base font-semibold">
            With Distrik for review
          </h2>
          <div className="grid gap-4 lg:grid-cols-2">
            {inReview.map((r) => (
              <Card key={r.ad_campaign_id} id={`ad-${r.ad_campaign_id}`} className={cn("grid gap-3 p-4", focus === r.ad_campaign_id && "ring-2 ring-primary")}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="grid gap-0.5">
                    <span className="font-semibold">{r.name}</span>
                    <span className="text-xs text-muted-foreground">
                      {r.city}, {r.radius_km} km · {formatINR(r.daily_budget_paise, { whole: true })} a day · <Schedule row={r} />
                    </span>
                  </div>
                  <AdStatusBadge status={r.status} />
                </div>
                <CampaignAdPreview row={r} />
                <p className="flex items-center gap-2 text-xs text-muted-foreground">
                  <Hourglass className="size-3.5" aria-hidden /> Distrik checks every ad before it goes to Meta, usually within a working day.
                  Nothing is spent until it runs.
                </p>
              </Card>
            ))}
          </div>
        </section>
      )}

      {(changes.data ?? []).length > 0 && (
        <section className="grid gap-3" aria-labelledby="ads-changes">
          <h2 id="ads-changes" className="text-base font-semibold">
            Changes awaiting approval
          </h2>
          {changes.data!.map((c) => (
            <ChangeCard key={c.id} change={c} campaign={rows.find((r) => r.ad_campaign_id === c.ad_campaign_id)} canDecide={approver} />
          ))}
        </section>
      )}

      {rows.length > 0 && (byDay.data ?? []).some((d) => d.spend_paise > 0) && (
        <Card>
          <CardHeader>
            <CardTitle>Daily spend</CardTitle>
            <CardDescription>Last 30 days, all campaigns.</CardDescription>
          </CardHeader>
          <CardContent>
            <AdSpendChart data={byDay.data!} />
          </CardContent>
        </Card>
      )}

      <Autopilot />

      {live.length > 0 && (
        <section className="grid gap-3" aria-labelledby="ads-live">
          <h2 id="ads-live" className="text-base font-semibold">
            Campaigns
          </h2>
          <div className="grid gap-4 lg:grid-cols-2">
            {live.map((r) => (
              <CampaignCard key={r.ad_campaign_id} row={r} creatives={creativesOf(r.ad_campaign_id)} canManage={approver} canCreate={approver} focused={focus === r.ad_campaign_id} />
            ))}
          </div>
        </section>
      )}

      <AdChats />

      {rows.length > 0 && <BestCities rows={rows} />}

      {closed.length > 0 && (
        <section className="grid gap-3" aria-labelledby="ads-closed">
          <h2 id="ads-closed" className="text-base font-semibold text-muted-foreground">
            Ended and rejected
          </h2>
          <div className="grid gap-4 lg:grid-cols-2">
            {closed.map((r) => (
              <CampaignCard key={r.ad_campaign_id} row={r} creatives={creativesOf(r.ad_campaign_id)} canManage={false} canCreate={approver} focused={focus === r.ad_campaign_id} />
            ))}
          </div>
        </section>
      )}
      {Object.keys(names).length > 0 && (
        <p className="text-xs text-muted-foreground">
          Spend is charged to your <Link href="/settings?tab=wallet" className="underline underline-offset-4">ad wallet</Link> with the
          management fee and GST on the fee. A lead is a shop owner who messaged from an ad; qualified, quoted and ordered follow that lead
          through your pipeline.
        </p>
      )}
    </div>
  );
}

function sum(rows: AdRow[], key: keyof AdRow): number {
  return rows.reduce((s, r) => s + Number(r[key] ?? 0), 0);
}

type Suggestions = { eligible: boolean; purchases_30d?: number; early?: boolean; campaigns: { ad_campaign_id: string; name: string; daily_budget_paise: number }[] };

/** Once enough WhatsApp orders have reached Meta, offers a second campaign that looks for buyers. A person decides. */
function BuyerSuggestion({ projection }: { projection?: Projection }) {
  const supabase = getSupabaseBrowser();
  const [open, setOpen] = useState(false);
  const [source, setSource] = useState("");
  const [budget, setBudget] = useState("");
  const [error, setError] = useState<string | undefined>();
  const q = useQuery({
    queryKey: qk.ads("purchase-suggestions"),
    queryFn: async () => unwrap(await supabase.rpc("purchase_suggestions")) as unknown as Suggestions,
  });
  const start = useRpc(
    async (v: { id: string; paise: number }) => unwrap(await supabase.rpc("start_purchase_campaign", { p_source: v.id, p_daily_budget_paise: v.paise })),
    {
      invalidate: [OVERVIEW, WALLET, qk.ads("purchase-suggestions")],
      success: "Approved. The Distrik team will launch it on Meta.",
      onSuccess: () => setOpen(false),
    },
  );
  const campaigns = q.data?.campaigns ?? [];
  if (!q.data?.eligible || campaigns.length === 0) return null;
  const chosen = campaigns.find((c) => c.ad_campaign_id === source) ?? campaigns[0];
  const paise = parseRupees(budget || String(chosen.daily_budget_paise / 100));
  const needed = Math.ceil(((projection?.daily_budget_paise ?? 0) + (Number.isFinite(paise) ? paise : 0)) * 1.75);
  const short = projection ? Math.max(0, needed - (projection.balance_paise - projection.threshold_paise)) : 0;
  return (
    <Card className="flex flex-wrap items-center justify-between gap-4 border-accent-bright/30 bg-gradient-to-br from-surface to-accent-soft/60 p-4">
      <div className="grid min-w-0 flex-1 basis-72 gap-1">
        <p className="flex items-center gap-2 font-semibold"><Target className="size-4 text-accent" aria-hidden /> Meta can now look for buyers, not just chats</p>
        <p className="text-sm text-muted-foreground">
          {q.data.early
            ? "Distrik has opened this for you early. You can run a second ad that looks for people likely to order. Meta knows little about your buyers yet, so start small."
            : `${q.data.purchases_30d} WhatsApp orders from your ads reached Meta in the last 30 days, so it can learn who buys from you. You can run a second ad that looks for people like them.`}
        </p>
      </div>
      <Button variant="brand" onClick={() => setOpen(true)}>Set it up</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          title="Run an ad that looks for buyers"
          description="It copies an ad you already run and starts beside it, so nothing you have now is disturbed. It may bring fewer chats, but more of them should order. Compare the two on cost per order."
        >
          <form
            className="grid gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (!Number.isFinite(paise) || paise < 10000) return setError("At least ₹100 a day");
              setError(undefined);
              start.mutate({ id: chosen.ad_campaign_id, paise });
            }}
          >
            <Field label="Copy this ad" htmlFor="buyers-source">
              <NativeSelect id="buyers-source" value={chosen.ad_campaign_id} onChange={(e) => setSource(e.target.value)}>
                {campaigns.map((c) => <option key={c.ad_campaign_id} value={c.ad_campaign_id}>{c.name}</option>)}
              </NativeSelect>
            </Field>
            <Field label="Daily budget (₹)" htmlFor="buyers-budget" error={error} hint="On top of what you spend now. To keep the total the same, lower the other ad's budget.">
              <Input id="buyers-budget" inputMode="decimal" value={budget} placeholder={String(chosen.daily_budget_paise / 100)} onChange={(e) => setBudget(e.target.value)} aria-invalid={!!error} />
            </Field>
            {short > 0 && (
              <p className="rounded-md bg-warning-soft p-3 text-sm text-warning" role="status">
                Top up {formatINR(short, { whole: true })} first: the wallet must cover 1.75 days of all running budgets.
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>Not now</Button>
              <Button type="submit" loading={start.isPending} disabled={short > 0}>Approve</Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

/** The month in one sentence: what was spent and what it brought. */
function Summary({ rows }: { rows: AdRow[] }) {
  const spend = sum(rows, "spend_30d_paise");
  const total = sum(rows, "spend_total_paise");
  const leads = sum(rows, "leads");
  const qualified = sum(rows, "qualified");
  const orders = sum(rows, "orders");
  if (total === 0) {
    return (
      <p className="rounded-lg border border-border bg-surface-muted/50 p-4 text-sm">
        No spend yet. Results appear here once an approved campaign starts running on Meta.
      </p>
    );
  }
  return (
    <p className="rounded-lg border border-border bg-surface-muted/50 p-4 text-sm leading-relaxed">
      <span className="font-semibold">{formatINR(spend, { whole: true })}</span> spent in the last 30 days.{" "}
      All told, your ads brought <span className="font-semibold">{formatNumber(leads)}</span> shop owner{leads === 1 ? "" : "s"} to WhatsApp;{" "}
      <span className="font-semibold">{formatNumber(qualified)}</span> qualified and <span className="font-semibold">{formatNumber(orders)}</span>{" "}
      ordered{orders > 0 && <>, <span className="font-semibold">{costPer(total, orders)}</span> per new outlet</>}.
    </p>
  );
}

function WalletKpi({ projection }: { projection?: Projection }) {
  if (!projection) return <KpiCard label="Ad wallet" value="–" icon={<Wallet aria-hidden />} href="/settings?tab=wallet" />;
  const low = projection.arrears_paise > 0 || projection.balance_paise <= projection.threshold_paise;
  const hint =
    projection.arrears_paise > 0
      ? `${formatINR(projection.arrears_paise)} arrears due`
      : projection.days_covered === null
        ? "No campaigns running"
        : `About ${projection.days_covered} day${projection.days_covered === 1 ? "" : "s"} of ads`;
  return (
    <KpiCard
      label="Ad wallet"
      value={formatINRCompact(projection.balance_paise)}
      hint={hint}
      icon={<Wallet aria-hidden />}
      href="/settings?tab=wallet"
      tone={low ? "attention" : "default"}
    />
  );
}

/** The campaign's ad with its first creative (signed URL; managers can read their templates' images). */
function CampaignAdPreview({ row }: { row: AdRow }) {
  const image = useAdImage(row.image_paths?.[0]);
  return (
    <div className="grid gap-4">
      <AdPreview headline={row.headline} body={row.body} prefilledText={row.prefilled_text} imageUrl={image.data} questions={row.questions} />
      <CreativeStrip creatives={row.creatives} />
      {row.launch_notes && <p className="rounded-md bg-warning-soft p-3 text-sm text-warning">{row.launch_notes} Your images are running.</p>}
    </div>
  );
}

function Schedule({ row }: { row: AdRow }) {
  return (
    <>
      {formatDate(row.starts_on)}
      {row.ends_on ? ` to ${formatDate(row.ends_on)}` : ", no end date"}
    </>
  );
}

function ProposalCard({ row, canDecide, projection, focused }: { row: AdRow; canDecide: boolean; projection?: Projection; focused: boolean }) {
  const supabase = getSupabaseBrowser();
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | undefined>();
  const decide = useRpc(
    async (v: { decision: "approve" | "reject"; note?: string }) =>
      unwrap(await supabase.rpc("decide_ad_campaign", { p_id: row.ad_campaign_id, p_decision: v.decision, p_note: v.note })),
    {
      invalidate: [OVERVIEW, WALLET],
      success: (d) => (d === "approved" ? "Campaign approved. Distrik will launch it on Meta." : "Campaign rejected"),
      onSuccess: () => setRejecting(false),
    },
  );
  // Meta can spend up to 75% over a daily budget on a given day.
  const needed = Math.ceil((((projection?.daily_budget_paise ?? 0) + row.daily_budget_paise) * 175) / 100);
  const available = projection ? projection.balance_paise - projection.threshold_paise : 0;
  const short = projection ? Math.max(0, needed - available) + (projection.arrears_paise > 0 ? projection.arrears_paise : 0) : 0;

  return (
    <Card id={`ad-${row.ad_campaign_id}`} className={cn(focused && "ring-2 ring-primary")}>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>{row.name}</CardTitle>
          <AdStatusBadge status={row.status} />
        </div>
        <CardDescription>
          {row.city}, {row.radius_km} km around · {formatINR(row.daily_budget_paise, { whole: true })} a day · <Schedule row={row} />
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        <CampaignAdPreview row={row} />
        {projection && short > 0 && (
          <p className="rounded-md bg-warning-soft p-3 text-sm text-warning" role="status">
            Top up at least {formatINR(short, { whole: true })} before approving: the wallet must cover 1.75 days of all running budgets above
            the {formatINR(projection.threshold_paise, { whole: true })} low-balance mark.{" "}
            <Link href="/settings?tab=wallet" className="font-medium underline underline-offset-4">
              Go to the wallet
            </Link>
          </p>
        )}
        {canDecide &&
          (rejecting ? (
            <form
              className="grid gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                if (note.trim().length < 3) return setError("Say why, so the Distrik team can propose something better");
                setError(undefined);
                decide.mutate({ decision: "reject", note: note.trim() });
              }}
            >
              <Field label="Reason" htmlFor={`reject-${row.ad_campaign_id}`} error={error}>
                <Textarea id={`reject-${row.ad_campaign_id}`} value={note} onChange={(e) => setNote(e.target.value)} aria-invalid={!!error} />
              </Field>
              <div className="flex gap-2">
                <Button type="submit" variant="danger" loading={decide.isPending}>
                  Reject campaign
                </Button>
                <Button type="button" variant="outline" onClick={() => setRejecting(false)}>
                  Cancel
                </Button>
              </div>
            </form>
          ) : (
            <div className="flex flex-wrap gap-2">
              <Button variant="success" loading={decide.isPending} onClick={() => decide.mutate({ decision: "approve" })}>
                <CheckCircle2 aria-hidden /> Approve
              </Button>
              <Button variant="outline" onClick={() => setRejecting(true)}>
                <XCircle aria-hidden /> Reject
              </Button>
            </div>
          ))}
      </CardContent>
    </Card>
  );
}

function describeChange(c: ChangeRow["changes"]): string[] {
  const out: string[] = [];
  if (c.daily_budget_paise !== undefined) out.push(`Daily budget ${formatINR(c.daily_budget_paise, { whole: true })}`);
  if ("ends_on" in c) out.push(c.ends_on ? `End on ${formatDate(c.ends_on)}` : "No end date");
  if (c.radius_km !== undefined) out.push(`${c.radius_km} km radius`);
  return out;
}

function ChangeCard({ change, campaign, canDecide }: { change: ChangeRow; campaign?: AdRow; canDecide: boolean }) {
  const supabase = getSupabaseBrowser();
  const decide = useRpc(
    async (decision: "approve" | "reject") => unwrap(await supabase.rpc("decide_ad_change", { p_id: change.id, p_decision: decision })),
    { invalidate: [OVERVIEW, CHANGES, WALLET], success: (d) => (d === "approved" ? "Change approved" : "Change rejected") },
  );
  return (
    <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
      <div className="grid gap-1 text-sm">
        <div className="flex items-center gap-2">
          <span className="font-medium">{campaign?.name ?? "Campaign"}</span>
          <ChangeStatusBadge status={change.status} />
        </div>
        <div>{describeChange(change.changes).join(" · ")}</div>
        {campaign && (
          <div className="text-xs text-muted-foreground">
            Now {formatINR(campaign.daily_budget_paise, { whole: true })} a day, {campaign.radius_km} km,{" "}
            {campaign.ends_on ? `ends ${formatDate(campaign.ends_on)}` : "no end date"}
          </div>
        )}
        {change.reason && <div className="text-xs text-muted-foreground">“{change.reason}”</div>}
      </div>
      {canDecide && (
        <div className="flex gap-2">
          <Button size="sm" variant="success" loading={decide.isPending && decide.variables === "approve"} onClick={() => decide.mutate("approve")}>
            Approve
          </Button>
          <Button size="sm" variant="outline" loading={decide.isPending && decide.variables === "reject"} onClick={() => decide.mutate("reject")}>
            Reject
          </Button>
        </div>
      )}
    </Card>
  );
}

function Metric({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="tabular font-semibold">{value}</dd>
      {hint && <dd className="text-[11px] text-muted-foreground">{hint}</dd>}
    </div>
  );
}

function CampaignCard({ row, creatives, canManage, canCreate, focused }: { row: AdRow; creatives: CreativeResult[]; canManage: boolean; canCreate: boolean; focused: boolean }) {
  const supabase = getSupabaseBrowser();
  const [editing, setEditing] = useState(false);
  const toggle = useRpc(
    async (paused: boolean) => unwrap(await supabase.rpc("set_ad_campaign_paused", { p_id: row.ad_campaign_id, p_paused: paused })),
    { invalidate: [OVERVIEW, WALLET], success: (s) => (s === "paused" ? "Campaign paused" : "Campaign resumed") },
  );
  return (
    <Card id={`ad-${row.ad_campaign_id}`} className={cn("grid gap-4 p-4", focused && "ring-2 ring-primary")}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="grid gap-0.5">
          <span className="font-semibold">{row.name}</span>
          <span className="text-xs text-muted-foreground">
            {row.city}, {row.radius_km} km · {formatINR(row.daily_budget_paise, { whole: true })} a day · <Schedule row={row} />
          </span>
          <span className="text-xs text-muted-foreground">“{row.headline}”</span>
        </div>
        <div className="flex flex-wrap justify-end gap-1">
          <AdStatusBadge status={row.status} waiting={Boolean(row.waiting_since)} />
          <BuyersBadge optimizeFor={row.optimize_for} />
          {row.status !== "rejected_by_meta" && <MetaReviewBadge status={row.meta_review_status} />}
        </div>
      </div>
      {row.status === "paused_low_balance" && (
        <p className="rounded-md bg-danger-soft p-2 text-xs text-danger">
          Paused because the wallet reached its low-balance mark. It resumes on its own after a{" "}
          <Link href="/settings?tab=wallet" className="font-medium underline underline-offset-4">
            top-up
          </Link>
          .
        </p>
      )}
      {row.status === "approved" && (
        <p className="text-xs text-muted-foreground">
          {row.waiting_since
            ? "Approved. It is waiting for the Distrik team to finish connecting Meta, and nothing is spent until it runs."
            : "Approved. The Distrik team is launching it on Meta."}
        </p>
      )}
      {row.rejection_reason && (
        <p className={cn("text-xs", row.origin === "manufacturer" && row.status === "rejected" ? "rounded-md bg-warning-soft p-2 text-warning" : "text-muted-foreground")}>
          {row.status === "rejected_by_meta" ? "Meta's reason" : row.origin === "manufacturer" ? "Sent back by Distrik" : "Reason"}: {row.rejection_reason}
        </p>
      )}
      <dl className="grid grid-cols-3 gap-3 text-sm sm:grid-cols-6">
        <Metric label="Today" value={formatINR(row.spend_today_paise, { whole: true })} />
        <Metric label="30 days" value={formatINR(row.spend_30d_paise, { whole: true })} />
        <Metric label="Conversations" value={formatNumber(row.conversations)} />
        <Metric label="Leads" value={formatNumber(row.leads)} hint={`${costPer(row.spend_total_paise, row.leads)} each`} />
        <Metric label="Qualified" value={formatNumber(row.qualified)} hint={`${formatNumber(row.quoted)} quoted`} />
        <Metric label="Orders" value={formatNumber(row.orders)} hint={`${costPer(row.spend_total_paise, row.orders)} each`} />
      </dl>
      {creatives.length > 0 && (
        <details className="group">
          <summary className="cursor-pointer text-xs font-medium text-accent hover:underline">
            Results per image ({creatives.length})
          </summary>
          <div className="mt-2">
            <CreativeResults rows={creatives} />
          </div>
        </details>
      )}
      {canManage && (
        <div className="flex flex-wrap gap-2">
          {row.status === "paused" ? (
            <Button size="sm" variant="outline" loading={toggle.isPending} onClick={() => toggle.mutate(false)}>
              <PlayCircle aria-hidden /> Resume
            </Button>
          ) : [...RUNNING, "paused_low_balance"].includes(row.status) ? (
            <Button size="sm" variant="outline" loading={toggle.isPending} onClick={() => toggle.mutate(true)}>
              <PauseCircle aria-hidden /> Pause
            </Button>
          ) : null}
          <Button size="sm" variant="ghost" onClick={() => setEditing(true)}>
            Change budget or end date
          </Button>
        </div>
      )}
      {canCreate && (
        <div className="flex flex-wrap gap-2 border-t border-border pt-3">
          <Button size="sm" variant={row.status === "rejected" && row.origin === "manufacturer" ? "brand" : "outline"} asChild>
            <Link href={`/ads/new?from=${row.ad_campaign_id}`}>
              <Copy aria-hidden />
              {row.status === "rejected" && row.origin === "manufacturer" ? "Edit and send again" : "Duplicate for another city or product"}
            </Link>
          </Button>
        </div>
      )}
      <ChangeDialog row={row} open={editing} onClose={() => setEditing(false)} />
    </Card>
  );
}

/** An approver's own change applies at once (the database approves it); a raise still has to pass the wallet check. */
function ChangeDialog({ row, open, onClose }: { row: AdRow; open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent title="Change the campaign" description={`${row.name}. A higher budget needs the wallet to cover 1.75 days of all running budgets.`}>
        {open && <ChangeForm row={row} onDone={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

function ChangeForm({ row, onDone }: { row: AdRow; onDone: () => void }) {
  const supabase = getSupabaseBrowser();
  const [budget, setBudget] = useState(String(row.daily_budget_paise / 100));
  const [endsOn, setEndsOn] = useState(row.ends_on ?? "");
  const [radius, setRadius] = useState(String(row.radius_km));
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useRpc(
    async (changes: Record<string, unknown>) =>
      unwrap(await supabase.rpc("request_ad_change", { p_ad_campaign: row.ad_campaign_id, p_changes: changes as never, p_reason: reason.trim() || undefined })),
    {
      invalidate: [OVERVIEW, CHANGES, WALLET],
      success: "Campaign updated",
      onSuccess: onDone,
      onError: (e) => setErrors({ [e.field === "daily_budget_paise" || e.field === "wallet" ? "daily_budget_paise" : (e.field ?? "form")]: e.message }),
    },
  );
  const today = format(new Date(), "yyyy-MM-dd");
  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        const next: Record<string, string> = {};
        const paise = parseRupees(budget);
        const km = Number(radius);
        if (!(paise >= 10000)) next.daily_budget_paise = "At least ₹100 a day";
        if (!Number.isInteger(km) || km < 1 || km > 80) next.radius_km = "Between 1 and 80 km";
        if (endsOn && (endsOn < today || endsOn < row.starts_on)) next.ends_on = "Pick a date from today on";
        setErrors(next);
        if (Object.keys(next).length) return;
        const changes: Record<string, unknown> = {};
        if (paise !== row.daily_budget_paise) changes.daily_budget_paise = paise;
        if ((endsOn || null) !== row.ends_on) changes.ends_on = endsOn || null;
        if (km !== row.radius_km) changes.radius_km = km;
        if (Object.keys(changes).length === 0) return setErrors({ form: "Nothing changed" });
        save.mutate(changes);
      }}
    >
      <Field label="Daily budget (₹)" htmlFor="chg-budget" error={errors.daily_budget_paise}>
        <Input id="chg-budget" inputMode="decimal" value={budget} onChange={(e) => setBudget(e.target.value)} aria-invalid={!!errors.daily_budget_paise} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="End date" htmlFor="chg-ends" error={errors.ends_on} hint="Leave empty to keep running">
          <Input id="chg-ends" type="date" min={today} value={endsOn} onChange={(e) => setEndsOn(e.target.value)} />
        </Field>
        <Field label="Radius (km)" htmlFor="chg-radius" error={errors.radius_km}>
          <Input id="chg-radius" inputMode="numeric" value={radius} onChange={(e) => setRadius(e.target.value)} />
        </Field>
      </div>
      <Field label="Note" htmlFor="chg-reason" hint="Optional">
        <Input id="chg-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
      {errors.form && (
        <p className="text-sm text-danger" role="alert">
          {errors.form}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" loading={save.isPending}>
          Save change
        </Button>
      </div>
    </form>
  );
}

/** Cities ranked by cost per lead, so the best places to spend are obvious. */
function BestCities({ rows }: { rows: AdRow[] }) {
  const cities = Object.values(
    rows.reduce<Record<string, { city: string; spend: number; leads: number; qualified: number; orders: number }>>((acc, r) => {
      const c = (acc[r.city] ??= { city: r.city, spend: 0, leads: 0, qualified: 0, orders: 0 });
      c.spend += r.spend_total_paise;
      c.leads += r.leads;
      c.qualified += r.qualified;
      c.orders += r.orders;
      return acc;
    }, {}),
  )
    .filter((c) => c.spend > 0)
    .sort((a, b) => b.orders - a.orders || (a.leads ? a.spend / a.leads : Infinity) - (b.leads ? b.spend / b.leads : Infinity));
  if (cities.length < 2) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Best cities</CardTitle>
        <CardDescription>Ranked by orders, then by cost per lead.</CardDescription>
      </CardHeader>
      <CardContent>
        <ol className="grid gap-2 text-sm">
          {cities.map((c, i) => (
            <li key={c.city} className="flex flex-wrap items-center justify-between gap-2">
              <span>
                <Badge tone={i === 0 ? "success" : "neutral"} className="mr-2">
                  {i + 1}
                </Badge>
                {c.city}
              </span>
              <span className="tabular text-muted-foreground">
                {formatNumber(c.leads)} leads · {formatNumber(c.qualified)} qualified · {formatNumber(c.orders)} orders ·{" "}
                {costPer(c.spend, c.leads)} per lead
              </span>
            </li>
          ))}
        </ol>
      </CardContent>
    </Card>
  );
}
