"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Wallet } from "lucide-react";
import { EmptyState, ErrorState, LoadingSkeleton } from "@/components/domain/states";
import { LedgerTable, parseRupees, type LedgerRow } from "@/components/domain/ads";
import { useViewer } from "@/components/providers";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/input";
import { getSupabaseBrowser } from "@/lib/supabase/client";
import { unwrap } from "@/lib/errors";
import { qk } from "@/lib/query-keys";
import { can } from "@/lib/permissions";
import { formatINR } from "@/lib/format";
import { useRpc } from "@/hooks/use-rpc";
import { useWalletProjection } from "../ads/ads-client";

const LEDGER = qk.ads("ledger");
// Set per deployment; never hard-coded. Without it the team sends details by email.
const BANK_DETAILS = process.env.NEXT_PUBLIC_AD_WALLET_BANK_DETAILS;

const pct = (bps: number) => `${(bps / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}%`;

export function WalletSettings() {
  const supabase = getSupabaseBrowser();
  const viewer = useViewer();
  const approver = can(viewer, "approve_ads");
  const projection = useWalletProjection();
  const ledger = useQuery({
    queryKey: LEDGER,
    queryFn: async () => {
      const [rows, campaigns] = await Promise.all([
        supabase
          .from("ad_wallet_ledger")
          .select("id, kind, amount_paise, arrears_delta_paise, balance_after, arrears_after, ad_campaign_id, day, revision, reference, receipt_no, source_account_ref, refund_of, reason, created_at")
          .order("seq", { ascending: false })
          .limit(200),
        supabase.from("ad_campaigns").select("id, name"),
      ]);
      return {
        rows: (unwrap(rows) ?? []) as LedgerRow[],
        names: Object.fromEntries(((unwrap(campaigns) ?? []) as { id: string; name: string }[]).map((c) => [c.id, c.name])),
      };
    },
  });

  if (projection.isLoading || ledger.isLoading) return <LoadingSkeleton variant="detail" />;
  if (projection.error) return <ErrorState error={projection.error} onRetry={() => projection.refetch()} />;
  if (ledger.error) return <ErrorState error={ledger.error} onRetry={() => ledger.refetch()} />;
  const p = projection.data!;
  const { rows, names } = ledger.data!;
  const low = p.arrears_paise > 0 || p.balance_paise <= p.threshold_paise;

  return (
    <div className="grid gap-4 lg:grid-cols-3 [&>*]:min-w-0">
      <Card className="lg:col-span-2">
        <CardHeader>
          <CardTitle>Ad wallet</CardTitle>
          <CardDescription>
            Prepaid money for your ads. Each day&apos;s Meta spend is charged with a {pct(p.fee_bps)} management fee and {pct(p.gst_on_fee_bps)} GST
            on the fee. The balance can only be spent on your ads; refunds go back to the account you paid from.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Stat label="Balance" value={formatINR(p.balance_paise)} tone={low ? "warning" : undefined} />
            <Stat label="Arrears" value={formatINR(p.arrears_paise)} tone={p.arrears_paise > 0 ? "danger" : undefined} />
            <Stat
              label="Days covered"
              value={p.days_covered === null ? "–" : String(p.days_covered)}
              hint={p.days_covered === null ? "No campaigns running" : `At ${formatINR(p.daily_budget_paise, { whole: true })} a day`}
            />
            <Stat label="Average spend" value={formatINR(p.avg_spend_7d_paise, { whole: true })} hint="Per day, last 7 days" />
          </dl>
          {p.arrears_paise > 0 ? (
            <p className="rounded-md bg-danger-soft p-3 text-sm text-danger" role="status">
              Meta spent more than the wallet held. Ads are paused until the {formatINR(p.arrears_paise)} arrears are paid; your next top-up pays
              them first.
            </p>
          ) : low ? (
            <p className="rounded-md bg-warning-soft p-3 text-sm text-warning" role="status">
              The balance is at or below the {formatINR(p.threshold_paise, { whole: true })} low-balance mark, so campaigns are paused. They
              resume after a top-up.
            </p>
          ) : (
            <p className="text-xs text-muted-foreground">
              Campaigns pause by themselves when the balance reaches {formatINR(p.threshold_paise, { whole: true })} and resume after a top-up.
              The next 7 days of approved budgets come to {formatINR(p.needed_next_7d_paise, { whole: true })}.
            </p>
          )}
        </CardContent>
      </Card>

      {approver ? (
        <TopUpRequest suggestedPaise={Math.max(p.needed_next_7d_paise + p.threshold_paise - p.balance_paise + p.arrears_paise, 0)} />
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>Add money</CardTitle>
            <CardDescription>The owner, or a sales head allowed to approve ads, can request a top-up.</CardDescription>
          </CardHeader>
        </Card>
      )}

      <Card className="lg:col-span-3">
        <CardHeader>
          <CardTitle>Ledger</CardTitle>
          <CardDescription>Every top-up, charge and refund. Entries are never edited; corrections are new entries.</CardDescription>
        </CardHeader>
        <CardContent>
          {rows.length === 0 ? (
            <EmptyState icon={<Wallet aria-hidden />} title="No entries yet" description="Your first top-up appears here with its receipt number." />
          ) : (
            <div className="overflow-x-auto">
              <LedgerTable rows={rows} campaignNames={names} />
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function Stat({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: "warning" | "danger" }) {
  return (
    <div className="rounded-lg border border-border p-3">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={tone === "danger" ? "tabular text-lg font-semibold text-danger" : tone === "warning" ? "tabular text-lg font-semibold text-warning" : "tabular text-lg font-semibold"}>
        {value}
      </dd>
      {hint && <dd className="text-[11px] text-muted-foreground">{hint}</dd>}
    </div>
  );
}

function TopUpRequest({ suggestedPaise }: { suggestedPaise: number }) {
  const supabase = getSupabaseBrowser();
  // Suggest enough for a week of running budgets, rounded up to ₹1,000.
  const suggested = Math.max(1000, Math.ceil(suggestedPaise / 100 / 1000) * 1000);
  const [amount, setAmount] = useState(String(suggested));
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | undefined>();
  const [sent, setSent] = useState(false);
  const request = useRpc(
    async (paise: number) => unwrap(await supabase.rpc("request_wallet_top_up", { p_amount_paise: paise, p_note: note.trim() || undefined })),
    {
      success: "The Distrik team has been told. The balance updates once the payment arrives.",
      onSuccess: () => setSent(true),
      onError: (e) => setError(e.message),
    },
  );
  return (
    <Card>
      <CardHeader>
        <CardTitle>Add money</CardTitle>
        <CardDescription>Pay by bank transfer (NEFT, RTGS or IMPS). A receipt is issued when the payment is recorded.</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        {BANK_DETAILS ? (
          <pre className="whitespace-pre-wrap rounded-md border border-border bg-surface-muted p-3 font-sans text-sm">{BANK_DETAILS}</pre>
        ) : (
          <p className="text-sm text-muted-foreground">Send a request and the Distrik team will reply with bank details.</p>
        )}
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            const paise = parseRupees(amount);
            if (!(paise >= 100000)) return setError("Top-ups start at ₹1,000");
            setError(undefined);
            request.mutate(paise);
          }}
        >
          <Field label="Amount (₹)" htmlFor="wallet-request-amount" error={error}>
            <Input id="wallet-request-amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} aria-invalid={!!error} />
          </Field>
          <Field label="Note" htmlFor="wallet-request-note" hint="Optional, for example the UTR once paid">
            <Input id="wallet-request-note" value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
          <Button type="submit" loading={request.isPending} variant={sent ? "outline" : "default"}>
            {sent ? "Send another request" : "Tell Distrik I'm paying"}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
