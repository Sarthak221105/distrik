"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { ErrorState, LoadingSkeleton } from "@/components/domain/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/misc";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { useRpc } from "@/hooks/use-rpc";
import { invokeFn } from "@/lib/edge";
import { unwrap } from "@/lib/errors";
import { timeAgo } from "@/lib/format";
import { qk } from "@/lib/query-keys";
import { getSupabaseBrowser } from "@/lib/supabase/client";

const HEALTH = qk.system("signal-health");
const SETTINGS = qk.system("ad-settings");

type PurchaseCheck = { ok: boolean; sandbox: boolean; variant: string | null; detail: string; at: string };
type Row = {
  manufacturer_id: string;
  manufacturer_name: string;
  sent: number;
  waiting: number;
  failed: number;
  expired: number;
  outside_whatsapp: number;
  ad_orders: number;
  ad_orders_sent: number;
  median_delay_seconds: number | null;
  last_sent_at: string | null;
  last_error: string | null;
  stopped: boolean;
  purchase: { eligible: boolean; reasons: string[]; purchases_30d: number; min_events: number; override: boolean };
  purchase_check: PurchaseCheck | null;
  override_reason: string | null;
};

function delay(seconds: number | null): string {
  if (seconds == null) return "–";
  if (seconds < 90) return `${Math.round(seconds)} sec`;
  if (seconds < 5400) return `${Math.round(seconds / 60)} min`;
  return `${Math.round(seconds / 3600)} hours`;
}

/** What reaches Meta from each manufacturer's ads, and whether it is enough to look for buyers. */
export function SignalHealth() {
  const supabase = getSupabaseBrowser();
  const [early, setEarly] = useState<Row | null>(null);
  const [checking, setChecking] = useState<string | null>(null);
  const list = useQuery({
    queryKey: HEALTH,
    refetchInterval: 60_000,
    queryFn: async () => (unwrap(await supabase.rpc("sysadmin_signal_health")) ?? []) as unknown as Row[],
  });
  const override = useRpc(
    async (v: { mid: string; on: boolean; reason?: string }) =>
      unwrap(await supabase.rpc("sysadmin_set_purchase_override", { p_manufacturer: v.mid, p_on: v.on, p_reason: v.reason })),
    { invalidate: [HEALTH], success: (_d, v) => (v.on ? "They may start early" : "The minimum applies again"), onSuccess: () => setEarly(null) },
  );
  async function check(mid: string) {
    setChecking(mid);
    try {
      const r = await invokeFn<PurchaseCheck>("connections", { action: "purchase_check", manufacturer_id: mid });
      if (r.ok) toast.success(r.detail);
      else toast.error(r.detail);
      await list.refetch();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "The check could not run");
    } finally {
      setChecking(null);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Signal to Meta</CardTitle>
        <CardDescription>
          What ad buyers go on to do, sent back so Meta finds more like them. Last 30 days. Only orders placed in the WhatsApp chat count: Meta does
          not accept phone orders as messaging events.
        </CardDescription>
      </CardHeader>
      <BuyerSettings />
      {list.isLoading ? (
        <div className="p-4"><LoadingSkeleton variant="table" /></div>
      ) : list.error ? (
        <div className="p-4"><ErrorState error={list.error} onRetry={() => list.refetch()} /></div>
      ) : (list.data ?? []).length === 0 ? (
        <p className="px-6 pb-6 text-sm text-muted-foreground">Nothing yet. Enter a manufacturer&apos;s ids on Meta setup first.</p>
      ) : (
        <Table className="min-w-[1040px]">
          <THead>
            <TR>
              <TH className="min-w-44">Manufacturer</TH>
              <TH className="text-right">Sent</TH>
              <TH className="text-right">Waiting</TH>
              <TH className="text-right">Failed</TH>
              <TH className="text-right">Expired</TH>
              <TH>Orders from ads</TH>
              <TH>Order to Meta</TH>
              <TH className="min-w-72">Ads that look for buyers</TH>
            </TR>
          </THead>
          <TBody>
            {list.data!.map((r) => (
              <TR key={r.manufacturer_id}>
                <TD className="align-top">
                  <div className="font-medium">{r.manufacturer_name}</div>
                  <div className="mt-1">
                    {r.stopped ? <Badge tone="danger">Events stopped</Badge> : r.sent > 0 ? <Badge tone="success">Flowing</Badge> : <Badge>No events yet</Badge>}
                  </div>
                  {r.last_sent_at && <div className="mt-1 text-xs text-muted-foreground">Last sent {timeAgo(r.last_sent_at)}</div>}
                  {r.last_error && <div className="mt-1 max-w-56 text-xs text-danger" title={r.last_error}>{r.last_error.slice(0, 90)}</div>}
                </TD>
                <TD className="tabular text-right align-top">{r.sent}</TD>
                <TD className="tabular text-right align-top">{r.waiting}</TD>
                <TD className={r.failed ? "tabular text-right align-top text-danger" : "tabular text-right align-top"}>{r.failed}</TD>
                <TD className="tabular text-right align-top">{r.expired}</TD>
                <TD className="align-top text-xs">
                  {r.ad_orders_sent} of {r.ad_orders} sent with a value
                  {r.outside_whatsapp > 0 && <div className="mt-1 text-muted-foreground">{r.outside_whatsapp} closed outside WhatsApp, not sent</div>}
                </TD>
                <TD className="align-top text-xs">{delay(r.median_delay_seconds)}</TD>
                <TD className="align-top text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    {r.purchase.eligible ? <Badge tone="success">Ready</Badge> : <Badge tone="neutral">Not ready</Badge>}
                    <span>
                      {r.purchase.purchases_30d} of {r.purchase.min_events} orders
                    </span>
                  </div>
                  <ul className="mt-1 grid gap-0.5 text-muted-foreground">
                    {r.purchase.reasons.map((x) => <li key={x}>{x}</li>)}
                    {r.purchase_check && !r.purchase_check.ok && <li className="text-danger">{r.purchase_check.detail}</li>}
                    {r.purchase_check?.sandbox && <li>Checked in the sandbox only</li>}
                    {r.purchase.override && <li>May start early: {r.override_reason}</li>}
                  </ul>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <Button size="sm" variant="outline" loading={checking === r.manufacturer_id} onClick={() => check(r.manufacturer_id)}>
                      Ask Meta
                    </Button>
                    {r.purchase.override ? (
                      <Button size="sm" variant="ghost" onClick={() => override.mutate({ mid: r.manufacturer_id, on: false })}>
                        Apply the minimum
                      </Button>
                    ) : (
                      r.purchase.purchases_30d < r.purchase.min_events && (
                        <Button size="sm" variant="ghost" onClick={() => setEarly(r)}>
                          Allow early
                        </Button>
                      )
                    )}
                  </div>
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      )}
      <Dialog open={!!early} onOpenChange={(o) => !o && setEarly(null)}>
        <DialogContent title="Let them start early?" description={early ? `${early.manufacturer_name} has ${early.purchase.purchases_30d} of ${early.purchase.min_events} orders. With few orders, Meta has little to learn from and results may be worse.` : undefined}>
          {early && <EarlyForm busy={override.isPending} onSubmit={(reason) => override.mutate({ mid: early.manufacturer_id, on: true, reason })} />}
        </DialogContent>
      </Dialog>
    </Card>
  );
}

function EarlyForm({ busy, onSubmit }: { busy: boolean; onSubmit: (reason: string) => void }) {
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string>();
  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (reason.trim().length < 3) return setError("Say why they may start early");
        onSubmit(reason.trim());
      }}
    >
      <Field label="Reason" htmlFor="early-reason" error={error}>
        <Input id="early-reason" value={reason} onChange={(e) => setReason(e.target.value)} aria-invalid={!!error} />
      </Field>
      <div className="flex justify-end">
        <Button type="submit" loading={busy}>Allow early</Button>
      </div>
    </form>
  );
}

function BuyerSettings() {
  const supabase = getSupabaseBrowser();
  const q = useQuery({
    queryKey: SETTINGS,
    queryFn: async () => unwrap(await supabase.rpc("sysadmin_ad_settings")) as unknown as { purchase_enabled: boolean; purchase_min_events: number },
  });
  const save = useRpc(
    async (v: { on: boolean; min: number }) =>
      unwrap(await supabase.rpc("sysadmin_set_ad_settings", { p_purchase_enabled: v.on, p_purchase_min_events: v.min })),
    { invalidate: [SETTINGS, HEALTH], success: "Saved" },
  );
  const [min, setMin] = useState<string | null>(null);
  if (!q.data) return null;
  const value = min ?? String(q.data.purchase_min_events);
  return (
    <div className="mx-6 mb-4 grid gap-3 rounded-xl border border-border bg-surface-muted/50 p-4 text-sm">
      <label className="flex items-center gap-3 font-medium">
        <Switch checked={q.data.purchase_enabled} onCheckedChange={(on) => save.mutate({ on, min: q.data.purchase_min_events })} aria-label="Allow ads that look for buyers" />
        Allow ads that look for buyers
      </label>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate({ on: q.data.purchase_enabled, min: Number(value) });
        }}
      >
        <Field label="WhatsApp orders needed in 30 days" htmlFor="buyer-min">
          <Input id="buyer-min" type="number" min={1} max={1000} value={value} onChange={(e) => setMin(e.target.value)} className="w-28" />
        </Field>
        <Button type="submit" variant="outline" disabled={value === String(q.data.purchase_min_events)} loading={save.isPending}>Save</Button>
      </form>
      <p className="text-xs text-muted-foreground">
        The minimum is our assumption. Meta&apos;s documentation gives no number; third-party guides report 10. “Ask Meta” checks whether Meta accepts this
        kind of ad on the account. It creates no ad and spends nothing.
      </p>
    </div>
  );
}
