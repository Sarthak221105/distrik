"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bot, CheckCircle2, CircleDashed, FlaskConical, Hourglass, Image as ImageIcon, KeyRound, MessageCircle, MinusCircle, Rocket, TriangleAlert, XCircle } from "lucide-react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/domain/confirm-dialog";
import { ErrorState, LoadingSkeleton } from "@/components/domain/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/input";
import { useRpc } from "@/hooks/use-rpc";
import { invokeFn } from "@/lib/edge";
import { unwrap } from "@/lib/errors";
import { formatDate, formatDateTime, formatINR, timeAgo } from "@/lib/format";
import { qk } from "@/lib/query-keys";
import { getSupabaseBrowser } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

export type Check = { state: "not_connected" | "connected" | "error"; reason: string; sandbox?: boolean; checked_at?: string | null };
type GoLive = { ok: boolean; sandbox: boolean; at: string; steps: { key: string; label: string; status: "pass" | "fail" | "skipped"; detail: string }[] };
export type ManufacturerConnections = {
  id: string;
  name: string;
  waiting_ads: number;
  waiting_events: number;
  products: number;
  products_with_photo: number;
  go_live: GoLive | null;
  go_live_passed_at: string | null;
  meta_assets: Check;
  conversions: Check;
  whatsapp: Check;
};
export type Connections = {
  live_project: boolean;
  services: { meta_token: Check; whatsapp: Check; anthropic: Check; creative: Check };
  manufacturers: ManufacturerConnections[];
  resumed: { events: number; ad_changes: number };
};

export const CONNECTIONS = qk.system("connections");
const WAITING = qk.system("waiting-ads");

export function useConnections() {
  return useQuery({
    queryKey: CONNECTIONS,
    refetchInterval: 60_000,
    queryFn: () => invokeFn<Connections>("connections", { action: "status" }),
  });
}

/** Asks every service again now; the answer replaces what the page shows. */
export function TestConnectionsButton() {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  return (
    <Button
      variant="outline"
      loading={busy}
      onClick={async () => {
        setBusy(true);
        try {
          const r = await invokeFn<Connections>("connections", { action: "test" });
          qc.setQueryData(CONNECTIONS, r);
          qc.invalidateQueries({ queryKey: WAITING });
          toast.success(r.resumed.events ? `Checked. ${r.resumed.events} waiting conversion events are being sent.` : "Checked. Results are up to date.");
        } catch (e) {
          toast.error(e instanceof Error ? e.message : "Could not run the checks");
        } finally {
          setBusy(false);
        }
      }}
    >
      Test connections
    </Button>
  );
}

export function StateBadge({ check }: { check: Check }) {
  if (check.sandbox && check.state === "connected") return <Badge tone="info">Sandbox</Badge>;
  if (check.state === "connected") return <Badge tone="success">Connected</Badge>;
  if (check.state === "error") return <Badge tone="danger">Needs fixing</Badge>;
  return <Badge tone="neutral">Not connected</Badge>;
}

const SERVICES = [
  {
    key: "meta_token",
    label: "Meta token",
    icon: KeyRound,
    secret: "META_SYSTEM_USER_TOKEN",
    where: "Meta Business Settings, Users, System users, Generate token. Turn on the ads, Pages and WhatsApp permissions listed in docs/go-live-meta.md.",
  },
  {
    key: "whatsapp",
    label: "WhatsApp",
    icon: MessageCircle,
    secret: "WHATSAPP_ACCESS_TOKEN, WHATSAPP_APP_SECRET, WHATSAPP_VERIFY_TOKEN",
    where: "Meta for Developers, your app: the app secret is under App settings, Basic. You choose the verify token yourself.",
  },
  {
    key: "anthropic",
    label: "Claude (Anthropic)",
    icon: Bot,
    secret: "ANTHROPIC_API_KEY",
    where: "Claude Console, API keys. Used for ad picks, copy and WhatsApp replies.",
  },
  { key: "creative", label: "Images and video", icon: ImageIcon, secret: "BRIA_API_TOKEN", where: "Bria Platform, Organization management, API keys. Used for cut-outs and photographic backgrounds." },
] as const;

export function ServiceCards({ data }: { data: Connections }) {
  const [testing, setTesting] = useState(false);
  async function testAi() {
    setTesting(true);
    try {
      const r = await invokeFn<{ ok: boolean; reason?: string; model?: string; reply?: string }>("connections", { action: "ai_test" });
      if (r.ok) toast.success(`${r.model} answered: ${r.reply || "(no text)"}`);
      else toast.error(r.reason ?? "The test call failed");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "The test call failed");
    } finally {
      setTesting(false);
    }
  }
  return (
    <section className="grid gap-3" aria-labelledby="services">
      <h2 id="services" className="font-display text-lg font-semibold">Services</h2>
      <div className="grid gap-4 md:grid-cols-2">
        {SERVICES.map((s) => {
          const c = data.services[s.key];
          return (
            <Card key={s.key} className="grid content-start gap-2 p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2 font-medium">
                  <s.icon className="size-4 text-accent" aria-hidden /> {s.label}
                </span>
                <StateBadge check={c} />
              </div>
              <p className={cn("text-sm", c.state === "error" ? "text-danger" : "text-muted-foreground")}>{c.reason}</p>
              {s.secret && c.state !== "connected" && (
                <dl className="grid gap-1 text-xs text-muted-foreground">
                  <div>
                    <dt className="inline font-medium text-foreground">Secret: </dt>
                    <dd className="inline break-words font-mono">{s.secret}</dd>
                  </div>
                  <div>
                    <dt className="inline font-medium text-foreground">Where: </dt>
                    <dd className="inline">{s.where}</dd>
                  </div>
                </dl>
              )}
              {s.key === "anthropic" && c.state !== "not_connected" && (
                <div>
                  <Button size="sm" variant="outline" loading={testing} onClick={testAi}>
                    Send a test message
                  </Button>
                </div>
              )}
              {c.checked_at && c.state !== "not_connected" && <p className="text-[11px] text-muted-foreground">Checked {timeAgo(c.checked_at)}</p>}
            </Card>
          );
        })}
      </div>
      <p className="text-xs text-muted-foreground">
        Secrets are entered in Supabase (Edge Functions, Secrets), never on this page. A new secret is picked up within 15 minutes, or at once
        with Test connections. No deploy is needed.
      </p>
    </section>
  );
}

// ---------------------------------------------------------------------------
type WaitingAd = {
  ad_campaign_id: string;
  manufacturer_name: string;
  name: string;
  city: string;
  daily_budget_paise: number;
  starts_on: string;
  ends_on: string | null;
  waiting_since: string;
  waiting_reason: string | null;
  issues: { code: string; blocking: boolean; message: string }[];
};

/** Ads approved before Meta was connected. Each is checked again and launched only when an admin confirms it. */
export function WaitingAds() {
  const supabase = getSupabaseBrowser();
  const list = useQuery({
    queryKey: WAITING,
    refetchInterval: 60_000,
    queryFn: async () => (unwrap(await supabase.rpc("sysadmin_waiting_ads")) ?? []) as unknown as WaitingAd[],
  });
  const confirm = useRpc(
    async (id: string) => unwrap(await supabase.rpc("sysadmin_confirm_waiting_ad", { p_id: id })) as { queued?: boolean; waiting?: boolean },
    {
      invalidate: [WAITING, CONNECTIONS],
      success: (r) => (r.waiting ? "Still waiting for the Meta connection" : "Launching on Meta"),
    },
  );
  if (list.error) return <ErrorState error={list.error} onRetry={() => list.refetch()} />;
  const rows = list.data ?? [];
  if (!rows.length) return null;
  return (
    <section className="grid gap-3" aria-labelledby="waiting-ads">
      <h2 id="waiting-ads" className="flex items-center gap-2 font-display text-lg font-semibold">
        <Hourglass className="size-5 text-accent" aria-hidden /> Waiting ads <Badge tone="warning">{rows.length}</Badge>
      </h2>
      <p className="text-sm text-muted-foreground">
        Approved before Meta was connected. They never launch by themselves: dates, prices, wallet and template are checked again, then you confirm.
      </p>
      <div className="grid gap-3">
        {rows.map((r) => {
          const blocked = r.issues.some((i) => i.blocking);
          return (
            <Card key={r.ad_campaign_id} className="flex flex-wrap items-start justify-between gap-4 p-4">
              <div className="grid min-w-0 flex-1 basis-72 gap-1.5">
                <span className="font-semibold">{r.name}</span>
                <span className="text-xs text-muted-foreground">
                  {r.manufacturer_name} · {r.city} · {formatINR(r.daily_budget_paise, { whole: true })} a day · {formatDate(r.starts_on)}
                  {r.ends_on ? ` to ${formatDate(r.ends_on)}` : ", no end date"} · waiting since {formatDate(r.waiting_since)}
                </span>
                <ul className="grid gap-1 text-sm">
                  {r.issues.length === 0 && (
                    <li className="flex items-start gap-2 text-success">
                      <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden /> Dates, prices, wallet and template are still right
                    </li>
                  )}
                  {r.issues.map((i) => (
                    <li key={i.code + i.message} className={cn("flex items-start gap-2", i.blocking ? "text-danger" : "text-warning")}>
                      <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden /> {i.message}
                    </li>
                  ))}
                </ul>
              </div>
              <ConfirmDialog
                trigger={
                  <Button size="sm" disabled={blocked} loading={confirm.isPending && confirm.variables === r.ad_campaign_id}>
                    <Rocket aria-hidden /> Confirm launch
                  </Button>
                }
                title={`Launch ${r.name}?`}
                description={`Creates the campaign on ${r.manufacturer_name}'s ad account at ${formatINR(r.daily_budget_paise, { whole: true })} a day. Spend starts once Meta approves the ads.`}
                confirmLabel="Launch"
                onConfirm={() => confirm.mutateAsync(r.ad_campaign_id)}
              />
            </Card>
          );
        })}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
const STEP_ICON = { pass: CheckCircle2, fail: XCircle, skipped: MinusCircle };
const STEP_TONE = { pass: "text-success", fail: "text-danger", skipped: "text-muted-foreground" };

export function GoLiveStatus({ m }: { m: ManufacturerConnections }) {
  if (m.go_live_passed_at) {
    return (
      <span className="inline-flex items-center gap-1 text-success">
        <CheckCircle2 className="size-3.5" aria-hidden /> Passed {formatDate(m.go_live_passed_at)}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-muted-foreground">
      <CircleDashed className="size-3.5" aria-hidden /> Not yet tested with a real account
    </span>
  );
}

export function GoLiveDialog({ m, onClose }: { m: ManufacturerConnections | null; onClose: () => void }) {
  return (
    <Dialog open={!!m} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title="Go-live test"
        description={m ? `${m.name}. Creates one paused ad on Meta, deletes it, and sends one test conversion. It never spends money.` : undefined}
      >
        {m && <GoLiveForm key={m.id} m={m} />}
      </DialogContent>
    </Dialog>
  );
}

function GoLiveForm({ m }: { m: ManufacturerConnections }) {
  const qc = useQueryClient();
  const [code, setCode] = useState("");
  const [result, setResult] = useState<GoLive | null>(m.go_live);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  return (
    <form
      className="grid gap-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(undefined);
        try {
          setResult(await invokeFn<GoLive>("connections", { action: "go_live", manufacturer_id: m.id, test_event_code: code.trim() || undefined }));
          qc.invalidateQueries({ queryKey: CONNECTIONS });
        } catch (err) {
          setError(err instanceof Error ? err.message : "The test could not run");
        } finally {
          setBusy(false);
        }
      }}
    >
      <Field
        label="Test event code"
        htmlFor="golive-code"
        error={error}
        hint="Events Manager, your dataset, Test events. It keeps the test conversion apart from real ones."
      >
        <Input id="golive-code" className="font-mono" placeholder="TEST12345" value={code} onChange={(e) => setCode(e.target.value)} />
      </Field>
      {result && (
        <div className="grid gap-2" role="status">
          <p className="text-sm font-medium">
            {result.sandbox ? "Sandbox run, not proof of a real connection" : result.ok ? "Everything passed" : "Some steps need fixing"}
            <span className="ml-2 text-xs font-normal text-muted-foreground">{formatDateTime(result.at)}</span>
          </p>
          <ul className="grid gap-2">
            {result.steps.map((s) => {
              const Icon = STEP_ICON[s.status];
              return (
                <li key={s.key} className="flex items-start gap-2 text-sm">
                  <Icon className={cn("mt-0.5 size-4 shrink-0", STEP_TONE[s.status])} aria-label={s.status} />
                  <span className="min-w-0 break-words">
                    <span className="font-medium">{s.label}.</span> <span className="text-muted-foreground">{s.detail}</span>
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      <div className="flex justify-end">
        <Button type="submit" loading={busy}>
          <FlaskConical aria-hidden /> Run the test
        </Button>
      </div>
    </form>
  );
}

export function ConnectionsLoading() {
  return <LoadingSkeleton variant="cards" />;
}
