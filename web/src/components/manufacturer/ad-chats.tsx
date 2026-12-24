"use client";

import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { ConfirmDialog } from "@/components/domain/confirm-dialog";
import { KpiCard } from "@/components/domain/kpi-card";
import { LOST_REASONS } from "@/components/domain/lost-reason";
import { useViewer } from "@/components/providers";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { getSupabaseBrowser } from "@/lib/supabase/client";
import { unwrap } from "@/lib/errors";
import { qk } from "@/lib/query-keys";
import { formatNumber } from "@/lib/format";
import { useRpc } from "@/hooks/use-rpc";

const KEY = qk.ads("chats");

export type Speed = { buyers: number; answered: number; median_seconds: number | null; late: number; waiting: number };
type Arm = { leads: number; filled: number; told_us: number; qualified: number; buyers: number };
type Mode = "off" | "test" | "on";
type Overview = {
  speed: Speed;
  free_open: number;
  followups: { waiting: number; sent: number; people: number; came_back: number };
  campaigns: ({ campaign_id: string | null; name: string; leads: number; bought: number; talking: number; unanswered: number } & Record<(typeof LOST_REASONS)[number]["value"], number>)[];
  form: { mode: Mode; state: "none" | "making" | "ready" | "error"; reason: string | null; sandbox: boolean } | null;
  form_results: Partial<Record<"form" | "chat", Arm>>;
  form_minimum: number;
};

export function seconds(s: number | null): string {
  if (s === null) return "No answer yet";
  return s < 90 ? `${s} seconds` : s < 5400 ? `${Math.round(s / 60)} minutes` : `${Math.round(s / 3600)} hours`;
}

/** What happens after a buyer taps an ad: how fast we answer, the follow-ups, the short form, and why some don't buy. */
export function AdChats() {
  const supabase = getSupabaseBrowser();
  const viewer = useViewer();
  const manager = viewer.role === "owner" || viewer.role === "sales_head";
  const q = useQuery({
    enabled: manager,
    queryKey: KEY,
    refetchInterval: 60_000,
    queryFn: async () => unwrap(await supabase.rpc("ad_chats_overview")) as unknown as Overview,
  });
  const has = !!q.data;
  useEffect(() => {
    if (has && window.location.hash === "#chats") document.getElementById("chats")?.scrollIntoView();
  }, [has]);
  if (!q.data || q.data.campaigns.length === 0) return null;
  const { speed, followups: f, campaigns } = q.data;

  return (
    <section id="chats" className="grid scroll-mt-20 gap-3" aria-labelledby="ads-chats">
      <div>
        <h2 id="ads-chats" className="text-base font-semibold">After the tap</h2>
        <p className="text-sm text-muted-foreground">Buyers who came from your ads in the last 30 days.</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <KpiCard
          label="First answer"
          value={speed.buyers === 0 ? "No chats yet" : seconds(speed.median_seconds)}
          tone={speed.waiting > 0 ? "attention" : "default"}
          hint={speed.waiting > 0 ? `${speed.waiting} waiting for an answer now` : speed.buyers === 0 ? "Counted from the next buyer on" : `Half are answered faster. ${speed.late} of ${speed.buyers} waited over a minute`}
        />
        <KpiCard label="Came back after a follow-up" value={`${formatNumber(f.came_back)} of ${formatNumber(f.people)}`} hint={`${f.sent} sent · ${f.waiting} planned. They stop when the buyer replies, buys or says STOP`} />
        <KpiCard label="Free window open" value={formatNumber(q.data.free_open)} hint="Buyers WhatsApp lets you write to free of charge for 7 days after our first answer" />
      </div>
      <Reasons campaigns={campaigns} />
      <ShortForm data={q.data} />
    </section>
  );
}

function Reasons({ campaigns }: { campaigns: Overview["campaigns"] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Why leads don&apos;t buy</CardTitle>
        <CardDescription>From what buyers say in the chat, or what your team picks when marking a lead lost. Quiet for a week counts as no reply, STOP without a reason as other.</CardDescription>
      </CardHeader>
      <CardContent className="p-0">
        <Table className="min-w-[820px]">
          <THead>
            <TR>
              <TH className="min-w-48">Campaign</TH>
              <TH className="text-right">Leads</TH>
              <TH className="text-right">Ordered</TH>
              <TH className="text-right">Still talking</TH>
              <TH className="text-right" title="Quiet for a week without an answer from us">We never answered</TH>
              {LOST_REASONS.map((r) => <TH key={r.value} className="text-right" title={r.label}>{r.short}</TH>)}
            </TR>
          </THead>
          <TBody>
            {campaigns.map((c) => {
              const most = Math.max(...LOST_REASONS.map((r) => c[r.value]));
              return (
                <TR key={c.campaign_id ?? "none"}>
                  <TD className="font-medium">{c.name}</TD>
                  <TD className="tabular text-right">{c.leads}</TD>
                  <TD className="tabular text-right">{c.bought}</TD>
                  <TD className="tabular text-right">{c.talking}</TD>
                  <TD className={`tabular text-right ${c.unanswered ? "font-semibold text-danger" : "text-muted-foreground"}`}>{c.unanswered}</TD>
                  {LOST_REASONS.map((r) => (
                    <TD key={r.value} className={`tabular text-right ${c[r.value] === 0 ? "text-muted-foreground" : c[r.value] === most ? "font-semibold" : ""}`}>{c[r.value]}</TD>
                  ))}
                </TR>
              );
            })}
          </TBody>
        </Table>
      </CardContent>
    </Card>
  );
}

const MODE = {
  off: { badge: "Off", tone: "neutral" },
  test: { badge: "Testing", tone: "info" },
  on: { badge: "On for new buyers", tone: "success" },
} as const;

function ShortForm({ data }: { data: Overview }) {
  const supabase = getSupabaseBrowser();
  const { form, form_results: r, form_minimum: min } = data;
  const mode = form?.mode ?? "off";
  const set = useRpc(async (m: Mode) => unwrap(await supabase.rpc("set_lead_form", { p_mode: m })), {
    invalidate: [KEY],
    success: (_, m) => (m === "off" ? "The form is off. The agent asks in the chat." : m === "test" ? "The test has started" : "New buyers now get the form"),
  });
  const enough = Math.min(r.form?.leads ?? 0, r.chat?.leads ?? 0) >= min;
  return (
    <Card>
      <CardHeader className="flex-row flex-wrap items-start justify-between gap-3">
        <div className="grid gap-1">
          <CardTitle className="flex items-center gap-2">
            Short form <Badge tone={MODE[mode].tone}>{MODE[mode].badge}</Badge>
          </CardTitle>
          <CardDescription>
            Asks a new buyer for shop name, type of business, area, monthly need and GSTIN right inside WhatsApp. If they skip it, the agent asks in the chat.
          </CardDescription>
        </div>
        <div className="flex flex-wrap gap-2">
          {mode === "off" && (
            <Button size="sm" loading={set.isPending} onClick={() => set.mutate("test")}>Test it</Button>
          )}
          {mode === "test" && enough && (
            <ConfirmDialog
              trigger={<Button size="sm">Use it for everyone</Button>}
              title="Send the form to every new buyer?"
              description="Look at the orders first: a form that gets filled but brings fewer orders is not better."
              confirmLabel="Use it for everyone"
              onConfirm={() => set.mutateAsync("on")}
            />
          )}
          {mode !== "off" && (
            <Button size="sm" variant="outline" loading={set.isPending} onClick={() => set.mutate("off")}>Switch off</Button>
          )}
        </div>
      </CardHeader>
      {mode !== "off" && form?.state !== "ready" && (
        <CardContent className="text-sm text-muted-foreground">
          {form?.state === "error" ? `The form could not be made: ${form.reason ?? "try again later"}. Until then the agent asks in the chat.` : "The form is being made. Until it is ready the agent asks in the chat."}
        </CardContent>
      )}
      {(r.form || r.chat) && (
        <CardContent className="grid gap-3">
          <div className="grid gap-3 sm:grid-cols-2">
            {([["form", "With the form"], ["chat", "Asked in the chat"]] as const).map(([k, label]) => {
              const a = r[k];
              return (
                <div key={k} className="rounded-lg border border-border p-3 text-sm">
                  <p className="font-medium">{label}</p>
                  <p className="text-muted-foreground">
                    {a ? (
                      <>
                        <span className="font-medium text-foreground">{a.buyers} ordered</span> of {a.leads} buyers · {a.qualified} qualified · {a.told_us} told us about their shop
                        {k === "form" && ` · ${a.filled} filled it in`}
                      </>
                    ) : "Nobody yet"}
                  </p>
                </div>
              );
            })}
          </div>
          {mode === "test" && !enough && (
            <p className="text-xs text-muted-foreground">Half of the new buyers get the form. After {min} on each side you can make it the default.</p>
          )}
        </CardContent>
      )}
      {mode !== "off" && form?.sandbox && (
        <CardContent className="pt-0 text-xs text-muted-foreground">WhatsApp is in test mode: the form is not sent to real phones.</CardContent>
      )}
    </Card>
  );
}
