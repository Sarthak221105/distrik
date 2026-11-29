"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, Link2, PlugZap } from "lucide-react";
import { toast } from "sonner";
import { ErrorState, LoadingSkeleton } from "@/components/domain/states";
import { useViewer } from "@/components/providers";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input, Textarea } from "@/components/ui/input";
import { getSupabaseBrowser } from "@/lib/supabase/client";
import { unwrap, RpcError } from "@/lib/errors";
import { invokeFn } from "@/lib/edge";
import { qk } from "@/lib/query-keys";
import { formatDateTime, timeAgo } from "@/lib/format";
import { useRpc } from "@/hooks/use-rpc";
import { t } from "@/lib/i18n";

const CONN = qk.integrations("indiamart");

type Connection = {
  mode: "pull" | "push";
  status: "pending" | "active" | "expired_key" | "error" | "disabled";
  key_hint: string | null;
  last_success_at: string | null;
  last_lead_at: string | null;
  last_error: string | null;
  last_error_at: string | null;
  leads_total: number;
  connected_at: string;
};

export const INDIAMART_STATUS_TONE: Record<Connection["status"], BadgeTone> = {
  pending: "info",
  active: "success",
  expired_key: "danger",
  error: "danger",
  disabled: "neutral",
};

export function webhookUrl(token: string): string {
  return `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/indiamart-webhook/${token}`;
}

/**
 * IndiaMART Lead Manager: each enquiry becomes a lead with a call task for
 * the assigned rep. Distrik never messages the buyer on WhatsApp until they
 * write first; the rep's call and click to chat link get them there.
 */
export function IntegrationsSettings() {
  const supabase = getSupabaseBrowser();
  const viewer = useViewer();
  const owner = viewer.role === "owner";
  const conn = useQuery({
    queryKey: CONN,
    queryFn: async () =>
      unwrap(
        await supabase
          .from("indiamart_connections")
          .select("mode, status, key_hint, last_success_at, last_lead_at, last_error, last_error_at, leads_total, connected_at")
          .maybeSingle(),
      ) as Connection | null,
    refetchInterval: (q) => ((q.state.data as Connection | null)?.status === "pending" ? 10_000 : false),
  });

  if (conn.isLoading) return <LoadingSkeleton variant="detail" />;
  if (conn.error) return <ErrorState error={conn.error} onRetry={() => conn.refetch()} />;
  const c = conn.data && conn.data.status !== "disabled" ? conn.data : null;

  return (
    <div className="grid gap-4 lg:grid-cols-3 [&>*]:min-w-0">
      <Card className="lg:col-span-2">
        <CardHeader>
          <div className="flex flex-wrap items-center gap-2">
            <CardTitle>IndiaMART</CardTitle>
            {c && <Badge tone={INDIAMART_STATUS_TONE[c.status]}>{t(`indiamartStatus.${c.status}`)}</Badge>}
          </div>
          <CardDescription>
            Enquiries from IndiaMART Lead Manager arrive as leads. The assigned rep gets a task to call within 10 minutes, with a link that opens
            your WhatsApp. Distrik does not message an IndiaMART buyer until they write to you on WhatsApp.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          {c ? (
            <>
              <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <Stat label="Connected by" value={c.mode === "pull" ? `CRM key ••${c.key_hint ?? ""}` : "Push URL"} />
                <Stat label="Enquiries" value={c.leads_total.toLocaleString("en-IN")} />
                <Stat label="Last enquiry" value={c.last_lead_at ? timeAgo(c.last_lead_at) : "–"} />
                <Stat
                  label={c.mode === "pull" ? "Last check" : "Connected"}
                  value={c.mode === "pull" ? (c.last_success_at ? timeAgo(c.last_success_at) : "–") : timeAgo(c.connected_at)}
                />
              </dl>
              {c.status === "expired_key" && (
                <p className="rounded-md bg-danger-soft p-3 text-sm text-danger" role="status">
                  IndiaMART rejected the CRM key, so no enquiries are coming in. Keys expire after 7 days without use or when a new one is
                  generated. Generate a new key in IndiaMART (Lead Manager → Import/Export Leads → Pull API) and paste it below.
                </p>
              )}
              {c.status === "error" && c.last_error && (
                <p className="rounded-md bg-danger-soft p-3 text-sm text-danger" role="status">
                  The last checks failed ({c.last_error_at ? formatDateTime(c.last_error_at) : "recently"}): {c.last_error}. Distrik keeps
                  retrying and has been alerted.
                </p>
              )}
              {c.status === "pending" && (
                <p className="rounded-md bg-info-soft p-3 text-sm text-info" role="status">
                  {c.mode === "pull"
                    ? "Checking the key with IndiaMART. This takes about a minute."
                    : "Waiting for the first enquiry from IndiaMART. Use IndiaMART's test button to send one."}
                </p>
              )}
            </>
          ) : (
            <p className="text-sm text-muted-foreground">Not connected. You need a paid IndiaMART seller account with Lead Manager.</p>
          )}
          {owner ? (
            <ConnectForms current={c} />
          ) : (
            <p className="text-sm text-muted-foreground">Only the owner can connect or change IndiaMART.</p>
          )}
        </CardContent>
      </Card>
      {c && <TestEnquiry />}
    </div>
  );
}

function ConnectForms({ current }: { current: Connection | null }) {
  const supabase = getSupabaseBrowser();
  const [mode, setMode] = useState<"pull" | "push">(current?.mode ?? "pull");
  const [key, setKey] = useState("");
  const [keyError, setKeyError] = useState<string | undefined>();
  const [url, setUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const pull = useRpc(async (k: string) => unwrap(await supabase.rpc("indiamart_connect_pull", { p_key: k })), {
    invalidate: [CONN],
    success: "Key saved. The first check runs in about a minute.",
    onSuccess: () => setKey(""),
    onError: (e) => setKeyError(e.field === "key" ? e.message : undefined),
  });
  const push = useRpc(async () => unwrap(await supabase.rpc("indiamart_connect_push")) as { token: string }, {
    invalidate: [CONN],
    onSuccess: (r) => setUrl(webhookUrl(r.token)),
  });
  const disconnect = useRpc(async () => unwrap(await supabase.rpc("indiamart_disconnect")), {
    invalidate: [CONN],
    success: "IndiaMART disconnected",
  });

  return (
    <div className="grid gap-4 border-t border-border pt-4">
      <div role="radiogroup" aria-label="How to connect" className="flex flex-wrap gap-2">
        {(["pull", "push"] as const).map((m) => (
          <Button key={m} type="button" role="radio" aria-checked={mode === m} variant={mode === m ? "default" : "outline"} size="sm" onClick={() => setMode(m)}>
            {m === "pull" ? "CRM key (Pull API)" : "Webhook (Push API)"}
          </Button>
        ))}
      </div>
      {mode === "pull" ? (
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (key.trim().length < 16) return setKeyError("Paste the full CRM key");
            setKeyError(undefined);
            pull.mutate(key.trim());
          }}
        >
          <Field
            label={current?.mode === "pull" ? "Replace the CRM key" : "CRM key"}
            htmlFor="indiamart-key"
            error={keyError}
            hint="In IndiaMART: Lead Manager → Import/Export Leads → Pull API → Generate key. It is stored encrypted and never shown again."
          >
            <Input
              id="indiamart-key"
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={key}
              onChange={(e) => setKey(e.target.value)}
              aria-invalid={!!keyError}
            />
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" loading={pull.isPending}>
              <PlugZap aria-hidden /> {current?.mode === "pull" ? "Save new key" : "Connect"}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">Distrik checks for new enquiries about every 6 minutes, which IndiaMART allows.</p>
        </form>
      ) : (
        <div className="grid gap-3">
          <p className="text-sm text-muted-foreground">
            Enquiries arrive within seconds. Create a URL, then in IndiaMART open Lead Manager → Import/Export Leads → Push API, choose
            &ldquo;Other&rdquo;, paste the URL and confirm with the OTP.
            {current?.mode === "push" && " Creating a new URL stops the old one."}
          </p>
          {url ? (
            <div className="grid gap-2">
              <Field label="Your IndiaMART webhook URL" htmlFor="indiamart-url" hint="Shown only once. Anyone with it can send leads to your account.">
                <Textarea id="indiamart-url" readOnly rows={2} value={url} className="font-mono text-xs" onFocus={(e) => e.currentTarget.select()} />
              </Field>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="justify-self-start"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(url);
                    setCopied(true);
                  } catch {
                    toast.error("Copy failed; select the URL and copy it");
                  }
                }}
              >
                {copied ? <Check aria-hidden /> : <Copy aria-hidden />} {copied ? "Copied" : "Copy URL"}
              </Button>
            </div>
          ) : (
            <Button type="button" className="justify-self-start" loading={push.isPending} onClick={() => push.mutate(undefined)}>
              <Link2 aria-hidden /> {current?.mode === "push" ? "Create a new URL" : "Create webhook URL"}
            </Button>
          )}
        </div>
      )}
      {current && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="justify-self-start text-danger"
          loading={disconnect.isPending}
          onClick={() => {
            if (window.confirm("Disconnect IndiaMART? New enquiries will stop arriving in Distrik.")) disconnect.mutate(undefined);
          }}
        >
          Disconnect
        </Button>
      )}
    </div>
  );
}

/** Sandbox only: an enquiry as IndiaMART would push it. */
function TestEnquiry() {
  const viewer = useViewer();
  const qc = useQueryClient();
  const [mobile, setMobile] = useState("");
  const [company, setCompany] = useState("");
  const [product, setProduct] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [off, setOff] = useState(false);
  const [done, setDone] = useState<string | null>(null);

  if (off) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Send a test enquiry</CardTitle>
        <CardDescription>Test mode only. Creates a lead and a call task exactly as a real enquiry would.</CardDescription>
      </CardHeader>
      <CardContent>
        <form
          className="grid gap-3"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!/^[6-9]\d{9}$/.test(mobile.replace(/\D/g, "").slice(-10))) return setError("Enter a 10 digit mobile");
            setError(undefined);
            setBusy(true);
            try {
              const r = await invokeFn<{ prospect_id: string | null; duplicate: boolean }>("simulate-inbound", {
                manufacturer_id: viewer.manufacturerId,
                indiamart: { mobile, company: company.trim() || undefined, product: product.trim() || undefined, name: "Test Buyer",
                  message: "Please share your distributor price list." },
              });
              setDone(r.prospect_id);
              void qc.invalidateQueries({ queryKey: CONN });
              toast.success("Test enquiry received");
            } catch (err) {
              if (err instanceof RpcError && err.code === "sandbox_only") return setOff(true);
              setError(err instanceof Error ? err.message : "The test failed");
            } finally {
              setBusy(false);
            }
          }}
        >
          <Field label="Buyer mobile" htmlFor="im-test-mobile" error={error}>
            <Input id="im-test-mobile" inputMode="tel" value={mobile} onChange={(e) => setMobile(e.target.value)} aria-invalid={!!error} />
          </Field>
          <Field label="Company" htmlFor="im-test-company">
            <Input id="im-test-company" value={company} onChange={(e) => setCompany(e.target.value)} />
          </Field>
          <Field label="Product asked about" htmlFor="im-test-product">
            <Input id="im-test-product" value={product} onChange={(e) => setProduct(e.target.value)} />
          </Field>
          <Button type="submit" loading={busy}>Send test enquiry</Button>
          {done && (
            <a href={`/prospects/${done}`} className="text-sm font-medium text-primary hover:underline">
              Open the lead
            </a>
          )}
        </form>
      </CardContent>
    </Card>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-border p-3">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="tabular truncate text-sm font-semibold">{value}</dd>
    </div>
  );
}
