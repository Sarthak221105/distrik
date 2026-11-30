"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Plus, Wallet } from "lucide-react";
import { EmptyState, ErrorState, LoadingSkeleton, PageHeader } from "@/components/domain/states";
import { LedgerTable, parseRupees, type LedgerRow } from "@/components/domain/ads";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, Sheet } from "@/components/ui/dialog";
import { Field, Input, NativeSelect, Textarea } from "@/components/ui/input";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { ManufacturerSelect } from "@/components/system/admin-utils";
import { getSupabaseBrowser } from "@/lib/supabase/client";
import { unwrap } from "@/lib/errors";
import { qk } from "@/lib/query-keys";
import { formatDate, formatINR } from "@/lib/format";
import { useRpc } from "@/hooks/use-rpc";

const LIST = qk.system("wallets");
const ledgerKey = (mid: string) => qk.system("wallet-ledger", { mid });

type WalletRow = {
  manufacturer_id: string;
  manufacturer_name: string;
  balance_paise: number;
  arrears_paise: number;
  low_balance_threshold_paise: number;
  fee_bps: number;
  gst_on_fee_bps: number;
  status: string;
  daily_budget_paise: number;
  spend_30d_paise: number;
  last_top_up_at: string | null;
  is_low: boolean;
};

function daysCovered(w: Pick<WalletRow, "balance_paise" | "low_balance_threshold_paise" | "daily_budget_paise">): number | null {
  if (!w.daily_budget_paise) return null;
  return Math.max(0, Math.floor((w.balance_paise - w.low_balance_threshold_paise) / w.daily_budget_paise));
}

const pct = (bps: number) => `${(bps / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}%`;

export function WalletsView() {
  const supabase = getSupabaseBrowser();
  const [open, setOpen] = useState<WalletRow | null>(null);
  const [topUpFor, setTopUpFor] = useState<{ mid: string; name?: string } | null>(null);
  const list = useQuery({
    queryKey: LIST,
    queryFn: async () => (unwrap(await supabase.rpc("sysadmin_wallets")) ?? []) as WalletRow[],
  });
  // Keep the open sheet in step with the refreshed list.
  const current = open ? ((list.data ?? []).find((w) => w.manufacturer_id === open.manufacturer_id) ?? open) : null;

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Ad wallets"
        description="Prepaid balances that fund each manufacturer's ads. Spend is charged with the management fee and GST on the fee. Refunds go back only to the account a top-up came from."
        actions={
          <Button onClick={() => setTopUpFor({ mid: "" })}>
            <Plus aria-hidden /> Record top-up
          </Button>
        }
      />
      {list.isLoading ? (
        <LoadingSkeleton variant="table" />
      ) : list.error ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : (list.data ?? []).length === 0 ? (
        <EmptyState
          icon={<Wallet aria-hidden />}
          title="No wallets yet"
          description="A wallet opens with a manufacturer's first top-up."
          action={<Button onClick={() => setTopUpFor({ mid: "" })}>Record top-up</Button>}
        />
      ) : (
        <Card>
          <Table>
            <THead>
              <TR>
                <TH>Manufacturer</TH>
                <TH className="text-right">Balance</TH>
                <TH className="text-right">Arrears</TH>
                <TH className="text-right">Daily budgets</TH>
                <TH className="text-right">Days covered</TH>
                <TH className="text-right">Spend, 30 days</TH>
                <TH>Fee</TH>
                <TH>Last top-up</TH>
                <TH><span className="sr-only">Actions</span></TH>
              </TR>
            </THead>
            <TBody>
              {list.data!.map((w) => {
                const days = daysCovered(w);
                return (
                  <TR key={w.manufacturer_id}>
                    <TD>
                      <div className="font-medium">{w.manufacturer_name}</div>
                      <div className="mt-1 flex gap-1">
                        {w.status === "frozen" && <Badge tone="danger">Frozen</Badge>}
                        {w.arrears_paise > 0 ? <Badge tone="danger">Arrears due</Badge> : w.is_low && <Badge tone="warning">Low balance</Badge>}
                      </div>
                    </TD>
                    <TD className="text-right tabular">{formatINR(w.balance_paise)}</TD>
                    <TD className={w.arrears_paise > 0 ? "text-right tabular text-danger" : "text-right tabular"}>{formatINR(w.arrears_paise)}</TD>
                    <TD className="text-right tabular">{formatINR(w.daily_budget_paise, { whole: true })}</TD>
                    <TD className="text-right tabular">{days === null ? "–" : days}</TD>
                    <TD className="text-right tabular">{formatINR(w.spend_30d_paise, { whole: true })}</TD>
                    <TD className="text-xs">
                      {pct(w.fee_bps)} + GST {pct(w.gst_on_fee_bps)}
                    </TD>
                    <TD className="text-xs">{formatDate(w.last_top_up_at)}</TD>
                    <TD className="text-right">
                      <Button size="sm" variant="outline" onClick={() => setOpen(w)}>
                        Open
                      </Button>
                    </TD>
                  </TR>
                );
              })}
            </TBody>
          </Table>
        </Card>
      )}

      {current && (
        <WalletSheet
          wallet={current}
          onClose={() => setOpen(null)}
          onTopUp={() => setTopUpFor({ mid: current.manufacturer_id, name: current.manufacturer_name })}
        />
      )}
      <TopUpDialog target={topUpFor} onClose={() => setTopUpFor(null)} />
    </div>
  );
}

function WalletSheet({ wallet, onClose, onTopUp }: { wallet: WalletRow; onClose: () => void; onTopUp: () => void }) {
  const supabase = getSupabaseBrowser();
  const mid = wallet.manufacturer_id;
  const [dialog, setDialog] = useState<"adjust" | "terms" | null>(null);
  const [refunding, setRefunding] = useState<{ top: LedgerRow; remaining: number } | null>(null);
  const ledger = useQuery({
    queryKey: ledgerKey(mid),
    queryFn: async () => (unwrap(await supabase.rpc("sysadmin_wallet_ledger", { p_manufacturer: mid, p_limit: 200 })) ?? []) as LedgerRow[],
  });
  // Campaign names come from the admin's ads overview (no direct table read).
  const campaigns = useQuery({
    queryKey: qk.system("ads-overview"),
    queryFn: async () => (unwrap(await supabase.rpc("sysadmin_ads_overview")) ?? []) as { ad_campaign_id: string; name: string }[],
  });
  const names = Object.fromEntries((campaigns.data ?? []).map((c) => [c.ad_campaign_id, c.name]));
  const rows = ledger.data ?? [];
  const refundedOf = (id: string) => rows.filter((r) => r.kind === "refund" && r.refund_of === id).reduce((s, r) => s - r.amount_paise, 0);
  const days = daysCovered(wallet);

  return (
    <Sheet open onOpenChange={(o) => !o && onClose()} title={`${wallet.manufacturer_name} · ad wallet`} className="max-w-3xl">
      <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
        <Stat label="Balance" value={formatINR(wallet.balance_paise)} />
        <Stat label="Arrears" value={formatINR(wallet.arrears_paise)} danger={wallet.arrears_paise > 0} />
        <Stat label="Low-balance threshold" value={formatINR(wallet.low_balance_threshold_paise, { whole: true })} />
        <Stat label="Days covered" value={days === null ? "No running ads" : String(days)} />
      </dl>
      <p className="text-xs text-muted-foreground">
        Fee {pct(wallet.fee_bps)} of spend, GST {pct(wallet.gst_on_fee_bps)} on the fee. Wallet {wallet.status}. Ads pause when the balance
        reaches the threshold and resume after a top-up.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button onClick={onTopUp}>Record top-up</Button>
        <Button variant="outline" onClick={() => setDialog("adjust")}>
          Adjust
        </Button>
        <Button variant="outline" onClick={() => setDialog("terms")}>
          Terms
        </Button>
      </div>

      <div className="grid gap-2">
        <h3 className="text-sm font-semibold">Ledger</h3>
        {ledger.isLoading ? (
          <LoadingSkeleton variant="table" rows={4} />
        ) : ledger.error ? (
          <ErrorState error={ledger.error} onRetry={() => ledger.refetch()} />
        ) : rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">No entries yet.</p>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-border">
            <LedgerTable
              rows={rows}
              campaignNames={names}
              actions={(r) => {
                if (r.kind !== "top_up") return null;
                const remaining = r.amount_paise - refundedOf(r.id);
                return remaining > 0 ? (
                  <Button size="sm" variant="ghost" onClick={() => setRefunding({ top: r, remaining })}>
                    Refund
                  </Button>
                ) : (
                  <span className="text-xs text-muted-foreground">Refunded</span>
                );
              }}
            />
          </div>
        )}
      </div>

      <AdjustDialog open={dialog === "adjust"} wallet={wallet} onClose={() => setDialog(null)} />
      <TermsDialog open={dialog === "terms"} wallet={wallet} onClose={() => setDialog(null)} />
      <RefundDialog target={refunding} wallet={wallet} onClose={() => setRefunding(null)} />
    </Sheet>
  );
}

function Stat({ label, value, danger }: { label: string; value: string; danger?: boolean }) {
  return (
    <div className="rounded-lg border border-border p-3">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={danger ? "tabular text-lg font-semibold text-danger" : "tabular text-lg font-semibold"}>{value}</dd>
    </div>
  );
}

function FormButtons({ onCancel, busy, label }: { onCancel: () => void; busy: boolean; label: string }) {
  return (
    <div className="flex justify-end gap-2">
      <Button type="button" variant="outline" onClick={onCancel}>
        Cancel
      </Button>
      <Button type="submit" loading={busy}>
        {label}
      </Button>
    </div>
  );
}

function TopUpDialog({ target, onClose }: { target: { mid: string; name?: string } | null; onClose: () => void }) {
  return (
    <Dialog open={!!target} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title="Record a top-up"
        description="Record money received by bank transfer. A receipt is issued as an advance against ad services, and any arrears are paid first."
      >
        {target && <TopUpForm key={target.mid} target={target} onDone={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

function TopUpForm({ target, onDone }: { target: { mid: string; name?: string }; onDone: () => void }) {
  const supabase = getSupabaseBrowser();
  const [mid, setMid] = useState(target.mid);
  const [amount, setAmount] = useState("");
  const [reference, setReference] = useState("");
  const [source, setSource] = useState("");
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useRpc(
    async (paise: number) =>
      unwrap(
        await supabase.rpc("wallet_top_up", {
          p_manufacturer: mid,
          p_amount_paise: paise,
          p_reference: reference.trim(),
          p_source_account_ref: source.trim(),
          p_note: note.trim() || undefined,
        }),
      ) as { receipt_no: string; arrears_settled_paise: number },
    {
      invalidate: [LIST, ledgerKey(mid)],
      success: (r) =>
        `Receipt ${r.receipt_no} issued${r.arrears_settled_paise ? `; ${formatINR(r.arrears_settled_paise)} of arrears paid` : ""}`,
      onSuccess: onDone,
      onError: (e) => e.field && setErrors({ [e.field]: e.message }),
    },
  );
  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        const next: Record<string, string> = {};
        const paise = parseRupees(amount);
        if (!mid) next.manufacturer = "Choose the manufacturer";
        if (!(paise >= 100)) next.amount_paise = "Enter an amount in rupees, for example 25000";
        if (!reference.trim()) next.reference = "Enter the UTR or bank reference";
        if (!source.trim()) next.source_account_ref = "Enter the account the money came from";
        setErrors(next);
        if (Object.keys(next).length === 0) save.mutate(paise);
      }}
    >
      {target.mid ? (
        <p className="text-sm">
          For <span className="font-medium">{target.name}</span>
        </p>
      ) : (
        <Field label="Manufacturer" htmlFor="topup-tenant" error={errors.manufacturer}>
          <ManufacturerSelect id="topup-tenant" value={mid} onChange={setMid} allowAll={false} />
        </Field>
      )}
      <Field label="Amount (₹)" htmlFor="topup-amount" error={errors.amount_paise}>
        <Input id="topup-amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} aria-invalid={!!errors.amount_paise} />
      </Field>
      <Field label="UTR / bank reference" htmlFor="topup-ref" error={errors.reference} hint="Each reference can be recorded once">
        <Input id="topup-ref" className="font-mono" value={reference} onChange={(e) => setReference(e.target.value)} aria-invalid={!!errors.reference} />
      </Field>
      <Field
        label="Paid from account"
        htmlFor="topup-source"
        error={errors.source_account_ref}
        hint="Bank and last digits, for example HDFC ••4821. Refunds of this top-up can only go back here."
      >
        <Input id="topup-source" value={source} onChange={(e) => setSource(e.target.value)} aria-invalid={!!errors.source_account_ref} />
      </Field>
      <Field label="Note" htmlFor="topup-note" hint="Optional">
        <Input id="topup-note" value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
      <FormButtons onCancel={onDone} busy={save.isPending} label="Record top-up" />
    </form>
  );
}

function AdjustDialog({ open, wallet, onClose }: { open: boolean; wallet: WalletRow; onClose: () => void }) {
  const supabase = getSupabaseBrowser();
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const close = () => {
    setAmount("");
    setReason("");
    setErrors({});
    onClose();
  };
  const save = useRpc(
    async (paise: number) =>
      unwrap(await supabase.rpc("wallet_adjust", { p_manufacturer: wallet.manufacturer_id, p_amount_paise: paise, p_reason: reason.trim() })),
    {
      invalidate: [LIST, ledgerKey(wallet.manufacturer_id)],
      success: "Adjustment recorded",
      onSuccess: close,
      onError: (e) => e.field && setErrors({ [e.field]: e.message }),
    },
  );
  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent title="Adjust the balance" description="For corrections and goodwill credits. Every adjustment is kept in the ledger with its reason.">
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            const paise = parseRupees(amount, { allowNegative: true });
            const next: Record<string, string> = {};
            if (!Number.isFinite(paise) || paise === 0) next.amount_paise = "Enter a rupee amount; use a minus sign to take money off";
            if (reason.trim().length < 5) next.reason = "Explain the adjustment";
            setErrors(next);
            if (Object.keys(next).length === 0) save.mutate(paise);
          }}
        >
          <Field label="Amount (₹)" htmlFor="adj-amount" error={errors.amount_paise} hint="Positive adds to the balance, negative takes off">
            <Input id="adj-amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} aria-invalid={!!errors.amount_paise} />
          </Field>
          <Field label="Reason" htmlFor="adj-reason" error={errors.reason}>
            <Textarea id="adj-reason" value={reason} onChange={(e) => setReason(e.target.value)} aria-invalid={!!errors.reason} />
          </Field>
          <FormButtons onCancel={close} busy={save.isPending} label="Record adjustment" />
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RefundDialog({
  target,
  wallet,
  onClose,
}: {
  target: { top: LedgerRow; remaining: number } | null;
  wallet: WalletRow;
  onClose: () => void;
}) {
  const supabase = getSupabaseBrowser();
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const close = () => {
    setAmount("");
    setReason("");
    setErrors({});
    onClose();
  };
  const save = useRpc(
    async (paise: number) =>
      unwrap(
        await supabase.rpc("wallet_refund", {
          p_manufacturer: wallet.manufacturer_id,
          p_top_up: target!.top.id,
          p_amount_paise: paise,
          p_reason: reason.trim(),
        }),
      ) as { refunded_to: string },
    {
      invalidate: [LIST, ledgerKey(wallet.manufacturer_id)],
      success: (r) => `Refund recorded to ${r.refunded_to}. Send the bank transfer to that account.`,
      onSuccess: close,
      onError: (e) => e.field && setErrors({ [e.field]: e.message }),
    },
  );
  const max = target ? Math.min(target.remaining, wallet.balance_paise) : 0;
  return (
    <Dialog open={!!target} onOpenChange={(o) => !o && close()}>
      <DialogContent
        title="Refund a top-up"
        description={
          target
            ? `Back to ${target.top.source_account_ref ?? "the source account"} only, for receipt ${target.top.receipt_no}. Up to ${formatINR(max)}.`
            : undefined
        }
      >
        {target && (
          <form
            className="grid gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              const paise = parseRupees(amount);
              const next: Record<string, string> = {};
              if (!(paise > 0)) next.amount_paise = "Enter the amount to refund";
              else if (paise > max) next.amount_paise = `At most ${formatINR(max)}`;
              if (reason.trim().length < 5) next.reason = "Explain the refund";
              setErrors(next);
              if (Object.keys(next).length === 0) save.mutate(paise);
            }}
          >
            <Field label="Amount (₹)" htmlFor="refund-amount" error={errors.amount_paise}>
              <Input id="refund-amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} aria-invalid={!!errors.amount_paise} />
            </Field>
            <Field label="Reason" htmlFor="refund-reason" error={errors.reason}>
              <Textarea id="refund-reason" value={reason} onChange={(e) => setReason(e.target.value)} aria-invalid={!!errors.reason} />
            </Field>
            <FormButtons onCancel={close} busy={save.isPending} label="Record refund" />
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

function TermsDialog({ open, wallet, onClose }: { open: boolean; wallet: WalletRow; onClose: () => void }) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent title="Wallet terms" description="Changes apply to spend charged from now on. Earlier ledger rows keep the terms they were charged at.">
        {open && <TermsForm wallet={wallet} onDone={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

function TermsForm({ wallet, onDone }: { wallet: WalletRow; onDone: () => void }) {
  const supabase = getSupabaseBrowser();
  const [threshold, setThreshold] = useState(String(wallet.low_balance_threshold_paise / 100));
  const [fee, setFee] = useState(String(wallet.fee_bps / 100));
  const [gst, setGst] = useState(String(wallet.gst_on_fee_bps / 100));
  const [status, setStatus] = useState(wallet.status);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useRpc(
    async (v: { threshold: number; fee: number; gst: number }) =>
      unwrap(
        await supabase.rpc("sysadmin_set_wallet_terms", {
          p_manufacturer: wallet.manufacturer_id,
          p_threshold_paise: v.threshold,
          p_fee_bps: v.fee,
          p_gst_on_fee_bps: v.gst,
          p_status: status,
        }),
      ),
    { invalidate: [LIST], success: "Terms saved", onSuccess: onDone },
  );
  // Percent with up to two decimals → basis points.
  const bps = (s: string) => (/^\d{1,2}(\.\d{1,2})?$/.test(s.trim()) ? Math.round(Number(s) * 100) : NaN);
  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        const v = { threshold: parseRupees(threshold), fee: bps(fee), gst: bps(gst) };
        const next: Record<string, string> = {};
        if (!Number.isFinite(v.threshold)) next.threshold = "Enter a rupee amount";
        if (!Number.isFinite(v.fee) || v.fee > 5000) next.fee = "Between 0 and 50%";
        if (!Number.isFinite(v.gst) || v.gst > 2800) next.gst = "Between 0 and 28%";
        setErrors(next);
        if (Object.keys(next).length === 0) save.mutate(v);
      }}
    >
      <Field label="Low-balance threshold (₹)" htmlFor="terms-threshold" error={errors.threshold} hint="Ads pause when the balance reaches this">
        <Input id="terms-threshold" inputMode="decimal" value={threshold} onChange={(e) => setThreshold(e.target.value)} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Management fee (%)" htmlFor="terms-fee" error={errors.fee}>
          <Input id="terms-fee" inputMode="decimal" value={fee} onChange={(e) => setFee(e.target.value)} />
        </Field>
        <Field label="GST on the fee (%)" htmlFor="terms-gst" error={errors.gst}>
          <Input id="terms-gst" inputMode="decimal" value={gst} onChange={(e) => setGst(e.target.value)} />
        </Field>
      </div>
      <Field label="Wallet status" htmlFor="terms-status" hint="A frozen wallet takes no top-ups">
        <NativeSelect id="terms-status" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="active">Active</option>
          <option value="frozen">Frozen</option>
        </NativeSelect>
      </Field>
      <FormButtons onCancel={onDone} busy={save.isPending} label="Save terms" />
    </form>
  );
}
