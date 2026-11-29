import type { ReactNode } from "react";
import { Megaphone, QrCode, Store, Users, MessageCircle, CalendarDays, Search } from "lucide-react";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { formatDate, formatDateTime, formatINR } from "@/lib/format";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/utils";

// Shared by the manufacturer's Ads page and wallet tab and the system console.

const AD_STATUS_TONE: Record<string, BadgeTone> = {
  draft: "neutral",
  pending_approval: "warning",
  approved: "info",
  active: "success",
  paused: "neutral",
  paused_low_balance: "danger",
  rejected: "neutral",
  rejected_by_meta: "danger",
  ended: "neutral",
};

export function AdStatusBadge({ status, className }: { status: string; className?: string }) {
  return (
    <Badge tone={AD_STATUS_TONE[status] ?? "neutral"} className={className}>
      {t(`adStatus.${status}`)}
    </Badge>
  );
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
