"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, ClipboardCheck, CornerUpLeft, TriangleAlert } from "lucide-react";
import { AdPreview } from "@/components/domain/ads";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Textarea } from "@/components/ui/input";
import { getSupabaseBrowser } from "@/lib/supabase/client";
import { unwrap } from "@/lib/errors";
import { qk } from "@/lib/query-keys";
import { formatDate, formatINR, timeAgo } from "@/lib/format";
import { t as tr } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { useRpc } from "@/hooks/use-rpc";

export const REVIEW_KEY = qk.system("ad-review");

type Wallet = { balance_paise: number; arrears_paise: number; threshold_paise: number; daily_budget_paise: number };
type ReviewRow = {
  ad_campaign_id: string;
  manufacturer_id: string;
  manufacturer_name: string;
  name: string;
  city: string;
  radius_km: number;
  language: string;
  daily_budget_paise: number;
  starts_on: string;
  ends_on: string | null;
  created_at: string;
  template_name: string;
  goal: string | null;
  product_name: string | null;
  creative: { headline: string; body: string; prefilled_text: string; offer?: string | null; image_path?: string | null; consent_phrase?: string };
  check_result: { ok: boolean; errors: { field: string; message: string }[]; checked_at?: string; method?: string } | null;
  wallet: Wallet;
  assets_ready: boolean;
};

/** Ads manufacturers wrote themselves, waiting for Distrik before they go to Meta. */
export function AdReviewQueue({ focus, invalidate }: { focus?: string; invalidate: readonly (readonly unknown[])[] }) {
  const supabase = getSupabaseBrowser();
  const list = useQuery({
    queryKey: REVIEW_KEY,
    refetchInterval: 30_000,
    queryFn: async () => (unwrap(await supabase.rpc("sysadmin_ad_review_queue")) ?? []) as unknown as ReviewRow[],
  });
  const rows = list.data ?? [];
  if (!rows.length) return null;
  return (
    <section className="grid gap-3" aria-labelledby="ads-to-review">
      <h2 id="ads-to-review" className="flex items-center gap-2 font-display text-lg font-semibold">
        <ClipboardCheck className="size-5 text-accent" aria-hidden /> To review
        <Badge tone="warning">{rows.length}</Badge>
      </h2>
      <p className="text-sm text-muted-foreground">
        Written by manufacturers from the template library. Approving launches the ad on Meta; sending it back tells the manufacturer what to change.
      </p>
      <div className="grid gap-4 xl:grid-cols-2">
        {rows.map((r) => (
          <ReviewCard key={r.ad_campaign_id} row={r} focused={focus === r.ad_campaign_id} invalidate={invalidate} />
        ))}
      </div>
    </section>
  );
}

function useImage(path: string | null | undefined) {
  return useQuery({
    queryKey: ["ad-image", path],
    enabled: Boolean(path),
    staleTime: 4 * 60_000,
    queryFn: async () =>
      (await getSupabaseBrowser().storage.from(/^(ads|templates)\//.test(path!) ? "ad-creatives" : "catalogues").createSignedUrl(path!, 300)).data
        ?.signedUrl ?? null,
  });
}

function ReviewCard({ row, focused, invalidate }: { row: ReviewRow; focused: boolean; invalidate: readonly (readonly unknown[])[] }) {
  const supabase = getSupabaseBrowser();
  const img = useImage(row.creative.image_path);
  const [sending, setSending] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | undefined>();
  const review = useRpc(
    async (v: { decision: "approve" | "send_back"; note?: string }) =>
      unwrap(await supabase.rpc("sysadmin_review_ad_campaign", { p_id: row.ad_campaign_id, p_decision: v.decision, p_note: v.note })),
    {
      invalidate: [REVIEW_KEY, ...invalidate],
      success: (d) => (d === "approved" ? "Approved. It launches now, or waits if Meta is not connected." : "Sent back to the manufacturer"),
    },
  );

  const w = row.wallet;
  const available = w.balance_paise - w.threshold_paise;
  const needed = Math.ceil((w.daily_budget_paise + row.daily_budget_paise) * 1.75);
  const short = Math.max(0, needed - available) + w.arrears_paise;
  const days = Math.max(0, Math.floor(available / (w.daily_budget_paise + row.daily_budget_paise)));
  const issues = row.check_result?.errors ?? [];

  return (
    <Card id={`review-${row.ad_campaign_id}`} className={cn("grid gap-4 p-4", focused && "ring-2 ring-primary")}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="grid gap-0.5">
          <span className="font-semibold">{row.manufacturer_name}</span>
          <span className="text-xs text-muted-foreground">
            {row.city}, {row.radius_km} km · {formatINR(row.daily_budget_paise, { whole: true })} a day · {formatDate(row.starts_on)}
            {row.ends_on ? ` to ${formatDate(row.ends_on)}` : ", no end date"}
          </span>
          <span className="text-xs text-muted-foreground">
            {row.template_name}
            {row.goal ? ` · ${tr(`adGoal.${row.goal}`)}` : ""} · {tr(`adLanguage.${row.language}`)}
            {row.product_name ? ` · ${row.product_name}` : ""} · sent {timeAgo(row.created_at)}
          </span>
        </div>
        <Badge tone="info">With Distrik</Badge>
      </div>

      <AdPreview
        headline={row.creative.headline}
        body={row.creative.body}
        prefilledText={row.creative.prefilled_text}
        imageUrl={img.data}
        consentPhrase={row.creative.consent_phrase}
      />
      {row.creative.offer && <p className="text-xs">Offer: {row.creative.offer}</p>}

      <ul className="grid gap-1.5 text-sm">
        <li className={cn("flex items-start gap-2", issues.length ? "text-danger" : "text-success")}>
          {issues.length ? <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden /> : <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden />}
          {issues.length
            ? issues.map((i) => i.message).join(" ")
            : "Automatic check passed: opt-in line, prices within the price rules, lengths and wording."}
        </li>
        <li className={cn("flex items-start gap-2", short > 0 ? "text-danger" : "text-success")}>
          {short > 0 ? <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden /> : <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden />}
          {short > 0
            ? `Wallet short by ${formatINR(short, { whole: true })}; approving will be refused until they top up.`
            : `Wallet covers about ${days} day${days === 1 ? "" : "s"} with this ad (balance ${formatINR(w.balance_paise, { whole: true })}).`}
        </li>
        <li className={cn("flex items-start gap-2", row.assets_ready ? "text-success" : "text-warning")}>
          {row.assets_ready ? <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden /> : <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />}
          {row.assets_ready ? "Page, ad account and WhatsApp number connected." : "Page, ad account or WhatsApp number not connected: if you approve, the ad waits in Meta setup until they are."}
        </li>
      </ul>
      <p className="text-xs text-muted-foreground">Also check by eye: the image suits the product, and nothing in the copy is misleading.</p>

      {sending ? (
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (note.trim().length < 3) return setError("Tell the manufacturer what to change");
            setError(undefined);
            review.mutate({ decision: "send_back", note: note.trim() });
          }}
        >
          <Field label="What should they change?" htmlFor={`back-${row.ad_campaign_id}`} error={error}>
            <Textarea id={`back-${row.ad_campaign_id}`} value={note} onChange={(e) => setNote(e.target.value)} aria-invalid={!!error} />
          </Field>
          <div className="flex gap-2">
            <Button type="submit" variant="danger" loading={review.isPending}>
              Send back
            </Button>
            <Button type="button" variant="outline" onClick={() => setSending(false)}>
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button
            variant="success"
            disabled={short > 0}
            loading={review.isPending}
            onClick={() => review.mutate({ decision: "approve" })}
          >
            <CheckCircle2 aria-hidden /> {row.assets_ready ? "Approve and launch" : "Approve"}
          </Button>
          <Button variant="outline" onClick={() => setSending(true)}>
            <CornerUpLeft aria-hidden /> Send back
          </Button>
        </div>
      )}
    </Card>
  );
}
