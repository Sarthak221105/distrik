import type { ReactNode } from "react";
import { useAdImage } from "@/hooks/use-ad-image";
import { Megaphone, QrCode, Store, Users, MessageCircle, CalendarDays, Search } from "lucide-react";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { formatDate, formatDateTime, formatINR } from "@/lib/format";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/utils";

// Shared by the manufacturer's Ads page and wallet tab and the system console.

const AD_STATUS_TONE: Record<string, BadgeTone> = {
  draft: "neutral",
  pending_review: "info",
  pending_approval: "warning",
  approved: "info",
  active: "success",
  paused: "neutral",
  paused_low_balance: "danger",
  rejected: "neutral",
  rejected_by_meta: "danger",
  ended: "neutral",
};

/** `waiting`: approved, but Meta is not connected yet, so nothing has launched. */
export function AdStatusBadge({ status, waiting = false, className }: { status: string; waiting?: boolean; className?: string }) {
  if (waiting && status === "approved") {
    return (
      <Badge tone="warning" className={className}>
        {t("adStatus.waiting_connection")}
      </Badge>
    );
  }
  return (
    <Badge tone={AD_STATUS_TONE[status] ?? "neutral"} className={className}>
      {t(`adStatus.${status}`)}
    </Badge>
  );
}

/** Shown only on campaigns that ask Meta for likely buyers rather than chats. */
export function BuyersBadge({ optimizeFor }: { optimizeFor: string | null | undefined }) {
  return optimizeFor === "purchase" ? <Badge tone="info">Looks for buyers</Badge> : null;
}

export function ChangeStatusBadge({ status }: { status: string }) {
  const tone: BadgeTone = status === "pending" ? "warning" : status === "approved" ? "success" : "neutral";
  return <Badge tone={tone}>{t(`changeStatus.${status}`)}</Badge>;
}

const SOURCE_ICON: Record<string, typeof Megaphone> = {
  ctwa_ad: Megaphone,
  post: Megaphone,
  indiamart: Store,
  qr: QrCode,
  referral: Users,
  expo: CalendarDays,
  google_ads: Search,
  whatsapp_inbound: MessageCircle,
};

/**
 * Where a lead first came from. `sourceType` is the Click to WhatsApp referral
 * type: a boosted post reads differently from an ad. Discovery and CSV leads
 * have no first source and show nothing.
 */
export function SourceBadge({
  source,
  sourceType,
  headline,
  className,
}: {
  source: string | null | undefined;
  sourceType?: string | null;
  headline?: string | null;
  className?: string;
}) {
  if (!source) return null;
  const key = source === "ctwa_ad" && sourceType === "post" ? "post" : source;
  const Icon = SOURCE_ICON[key] ?? MessageCircle;
  const label = t(`leadSource.${key}`);
  const text = headline && key === "ctwa_ad" ? `${label}: ${headline}` : label;
  return (
    <Badge tone={key === "ctwa_ad" || key === "post" ? "info" : "outline"} className={cn("max-w-full", className)} title={text}>
      <Icon aria-hidden />
      <span className="truncate">{text}</span>
    </Badge>
  );
}

export type LedgerRow = {
  id: string;
  kind: string;
  amount_paise: number;
  arrears_delta_paise: number;
  balance_after: number;
  arrears_after: number;
  ad_campaign_id: string | null;
  day: string | null;
  revision: number | null;
  reference: string | null;
  receipt_no: string | null;
  source_account_ref: string | null;
  refund_of: string | null;
  reason: string | null;
  created_at: string;
};

/** What a ledger row cost (positive) or credited (negative), from the balance or as arrears. */
export function ledgerCharge(r: Pick<LedgerRow, "amount_paise" | "arrears_delta_paise">): number {
  return -r.amount_paise + r.arrears_delta_paise;
}

export function LedgerTable({
  rows,
  campaignNames = {},
  actions,
}: {
  rows: LedgerRow[];
  campaignNames?: Record<string, string>;
  actions?: (row: LedgerRow) => ReactNode;
}) {
  return (
    <Table>
      <THead>
        <TR>
          <TH>Date</TH>
          <TH>Entry</TH>
          <TH>Details</TH>
          <TH className="text-right">Amount</TH>
          <TH className="text-right">Balance</TH>
          <TH className="text-right">Arrears</TH>
          {actions && <TH><span className="sr-only">Actions</span></TH>}
        </TR>
      </THead>
      <TBody>
        {rows.map((r) => {
          // Paying arrears from the balance moves money without a new charge.
          const settled = r.kind === "arrears_settled";
          const charge = settled ? -r.amount_paise : ledgerCharge(r);
          const credit = !settled && charge < 0;
          return (
            <TR key={r.id}>
              <TD className="whitespace-nowrap text-xs">{formatDateTime(r.created_at)}</TD>
              <TD className="whitespace-nowrap text-xs font-medium">{t(`ledgerKind.${r.kind}`)}</TD>
              <TD className="text-xs text-muted-foreground">
                {r.receipt_no && <div className="font-mono text-foreground">{r.receipt_no}</div>}
                {r.reference && <div>UTR {r.reference}</div>}
                {r.source_account_ref && <div>{r.kind === "refund" ? "To" : "From"} {r.source_account_ref}</div>}
                {r.ad_campaign_id && (
                  <div>
                    {campaignNames[r.ad_campaign_id] ?? "Campaign"} · {formatDate(r.day)}
                    {r.revision && r.revision > 1 ? ` · revision ${r.revision}` : ""}
                  </div>
                )}
                {r.reason && r.kind !== "top_up" && <div>{r.reason}</div>}
              </TD>
              <TD className={cn("whitespace-nowrap text-right tabular", credit ? "text-success" : "")}>
                {settled ? "" : credit ? "+" : "−"}
                {formatINR(Math.abs(charge))}
              </TD>
              <TD className="text-right tabular">{formatINR(r.balance_after)}</TD>
              <TD className={cn("text-right tabular", r.arrears_after > 0 && "text-danger")}>{formatINR(r.arrears_after)}</TD>
              {actions && <TD className="text-right">{actions(r)}</TD>}
            </TR>
          );
        })}
      </TBody>
    </Table>
  );
}

/** Rupee input value → paise, or NaN when it isn't a positive amount with at most two decimals. */
export function parseRupees(v: string, { allowNegative = false } = {}): number {
  const s = v.replace(/[₹,\s]/g, "");
  const re = allowNegative ? /^-?\d+(\.\d{1,2})?$/ : /^\d+(\.\d{1,2})?$/;
  if (!re.test(s)) return NaN;
  return Math.round(Number(s) * 100);
}

export function costPer(spendPaise: number, count: number): string {
  return count > 0 ? formatINR(Math.round(spendPaise / count), { whole: true }) : "–";
}

/** How the ad looks in the feed and the message WhatsApp fills in for the buyer. */
export function AdPreview({
  headline,
  body,
  prefilledText,
  imageUrl,
  consentPhrase,
  questions,
  catalogueButton = false,
  stacked = false,
}: {
  headline: string;
  body: string;
  prefilledText: string;
  imageUrl?: string | null;
  /** Highlighted in the message, so reviewers see the line that opts buyers in. */
  consentPhrase?: string | null;
  /** Tappable questions, shown instead of the prefilled message. */
  questions?: string[] | null;
  /** A "View catalogue" button beside the message; Meta does not combine it with questions. */
  catalogueButton?: boolean;
  /** One column, for narrow cards. */
  stacked?: boolean;
}) {
  const at = consentPhrase ? prefilledText.toLowerCase().indexOf(consentPhrase.toLowerCase()) : -1;
  return (
    <div className={cn("grid gap-3", !stacked && "sm:grid-cols-2")}>
      <div className="overflow-hidden rounded-lg border border-border bg-surface">
        <p className="px-3 pt-3 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Ad · Facebook and Instagram</p>
        <p className="px-3 pt-2 text-sm">{body}</p>
        {imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- short lived signed URL
          <img src={imageUrl} alt="Ad creative" className="mt-2 aspect-square w-full object-cover" />
        ) : (
          <div className="mt-2 grid aspect-[2/1] place-items-center bg-surface-muted text-xs text-muted-foreground">No image yet</div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2 p-3">
          <p className="min-w-[9rem] flex-1 font-semibold leading-snug">{headline}</p>
          <span className="shrink-0 rounded-md bg-success px-3 py-1.5 text-xs font-medium text-white">Send WhatsApp message</span>
        </div>
      </div>
      <div className="rounded-lg border border-border bg-[#e7ddd3] p-3 dark:bg-[#1f2c33]">
        <p className="text-[11px] font-medium uppercase tracking-wide text-[#54656f] dark:text-[#aebac1]">
          {questions?.length ? "Questions the buyer can tap" : "Message the buyer sends"}
        </p>
        {questions?.length ? (
          <ul className="mt-2 grid justify-items-end gap-1.5">
            {questions.map((q, i) => (
              <li
                key={q}
                className="max-w-[90%] rounded-lg border border-[#25a56a]/40 bg-white px-3 py-1.5 text-sm font-medium text-[#0b7a4b] dark:bg-[#1f2c33] dark:text-[#7fe0b0]"
              >
                {i === 0 && consentPhrase && q.toLowerCase().includes(consentPhrase.toLowerCase()) ? (
                  <mark className="rounded bg-[#ffe08a] px-0.5 text-inherit dark:bg-[#8a6d00]">{q}</mark>
                ) : (
                  q
                )}
              </li>
            ))}
          </ul>
        ) : (
        <div className="mt-2 ml-auto max-w-[90%] rounded-lg rounded-tr-none bg-[#d9fdd3] px-3 py-2 text-sm text-[#111b21] shadow-sm dark:bg-[#005c4b] dark:text-[#e9edef]">
          {at >= 0 && consentPhrase ? (
            <>
              {prefilledText.slice(0, at)}
              <mark className="rounded bg-[#ffe08a] px-0.5 text-inherit dark:bg-[#8a6d00]">{prefilledText.slice(at, at + consentPhrase.length)}</mark>
              {prefilledText.slice(at + consentPhrase.length)}
            </>
          ) : (
            prefilledText
          )}
        </div>
        )}
        {catalogueButton && !questions?.length && (
          <p className="mt-2 w-fit rounded-lg bg-white px-3 py-1.5 text-sm font-medium text-[#0b7a4b] shadow-sm dark:bg-[#1f2c33] dark:text-[#7fe0b0]">View catalogue</p>
        )}
        <p className="mt-2 text-[11px] text-[#54656f] dark:text-[#aebac1]">
          {questions?.length
            ? "Buyers who tap the first question are opted in to offers. The agent replies to everyone."
            : "Buyers who keep the request for rates and offers are opted in to offers. The agent replies to everyone."}
        </p>
      </div>
    </div>
  );
}

const REVIEW: Record<string, { tone: BadgeTone; label: string }> = {
  in_review: { tone: "warning", label: "In Meta review" },
  approved: { tone: "success", label: "Approved by Meta" },
  with_issues: { tone: "warning", label: "Some ads rejected" },
  rejected: { tone: "danger", label: "Rejected by Meta" },
};

export function MetaReviewBadge({ status }: { status: string | null | undefined }) {
  if (!status || !REVIEW[status]) return null;
  return <Badge tone={REVIEW[status].tone}>{REVIEW[status].label}</Badge>;
}

export type CreativeResult = {
  ad_campaign_id: string;
  meta_ad_id: string;
  label: string | null;
  image_path: string | null;
  spend_paise: number;
  conversations: number;
  leads: number;
  qualified: number;
  orders: number;
  paused?: boolean;
};

/** How each image of a campaign did, judged on qualified leads and orders rather than clicks. */
export function CreativeResults({ rows }: { rows: CreativeResult[] }) {
  return (
    <Table className="min-w-[460px] text-xs [&_td]:px-2 [&_th]:px-2">
      <caption className="sr-only">Results per creative</caption>
      <THead>
        <TR>
          <TH>Creative</TH>
          <TH className="text-right">Spend</TH>
          <TH className="text-right">Chats</TH>
          <TH className="text-right">Qualified</TH>
          <TH className="text-right">Orders</TH>
          <TH className="text-right">Per qualified</TH>
        </TR>
      </THead>
      <TBody>
        {rows.map((r) => (
          <TR key={r.meta_ad_id}>
            <TD className="py-2">
              <span className="flex items-center gap-2 whitespace-nowrap">
                <CreativeThumb path={r.image_path} />
                {r.label ?? "Ad"}
                {r.paused && <Badge tone="neutral">Paused</Badge>}
              </span>
            </TD>
            <TD className="tabular py-2 text-right">{formatINR(r.spend_paise, { whole: true })}</TD>
            <TD className="tabular py-2 text-right">{r.conversations}</TD>
            <TD className="tabular py-2 text-right">{r.qualified}</TD>
            <TD className="tabular py-2 text-right">{r.orders}</TD>
            <TD className="tabular py-2 text-right">{costPer(r.spend_paise, r.qualified)}</TD>
          </TR>
        ))}
      </TBody>
    </Table>
  );
}

function CreativeThumb({ path }: { path: string | null }) {
  const url = useAdImage(path);
  return (
    <span className="size-9 shrink-0 overflow-hidden rounded-md border border-border bg-surface-muted">
      {url.data && (
        // eslint-disable-next-line @next/next/no-img-element -- short lived signed URL
        <img src={url.data} alt="" className="size-full object-cover" />
      )}
    </span>
  );
}
