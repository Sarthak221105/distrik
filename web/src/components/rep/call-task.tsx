"use client";

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, PhoneCall } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { getSupabaseBrowser } from "@/lib/supabase/client";
import { unwrap } from "@/lib/errors";
import { t } from "@/lib/i18n";
import { useRpc } from "@/hooks/use-rpc";
import { useRealtime } from "@/hooks/use-realtime";

export type RepTask = {
  id: string;
  prospect_id: string;
  title: string;
  detail: string | null;
  due_at: string;
  status: string;
  source: string;
};

export const REP_TASKS = ["rep-tasks"] as const;

/** Re-renders every 15 seconds so countdowns stay current. */
export function useNow(intervalMs = 15_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

/** "8 min left" / "3 min late", for the 10 minute call target. */
export function SlaBadge({ dueAt, now }: { dueAt: string; now: number }) {
  const mins = Math.round((new Date(dueAt).getTime() - now) / 60_000);
  if (mins >= 0) {
    return <Badge tone={mins <= 3 ? "warning" : "info"}>{mins === 0 ? "Due now" : `${mins} min left`}</Badge>;
  }
  const late = -mins;
  return <Badge tone="danger">{late < 60 ? `${late} min late` : `${Math.floor(late / 60)} h late`}</Badge>;
}

/**
 * The open call task on a lead (IndiaMART enquiries): what the buyer asked
 * and how long is left. Logging a call or the buyer writing on WhatsApp
 * closes it; "Done" covers a call made from another phone.
 */
export function CallTaskBanner({ prospectId, enquiry }: { prospectId: string; enquiry?: Record<string, unknown> | null }) {
  const supabase = getSupabaseBrowser();
  const now = useNow();
  const key = [...REP_TASKS, prospectId];
  const task = useQuery({
    queryKey: key,
    queryFn: async () =>
      unwrap(
        await supabase
          .from("rep_tasks")
          .select("id, prospect_id, title, detail, due_at, status, source")
          .eq("prospect_id", prospectId)
          .eq("status", "open")
          .maybeSingle(),
      ) as RepTask | null,
  });
  useRealtime({ table: "rep_tasks", filter: `prospect_id=eq.${prospectId}`, invalidate: [key] });
  const done = useRpc(async (id: string) => unwrap(await supabase.rpc("complete_rep_task", { p_task: id })), {
    invalidate: [key, REP_TASKS],
    success: "Marked as called",
  });

  const tk = task.data;
  if (!tk) return null;
  const product = typeof enquiry?.product === "string" ? enquiry.product : null;
  const message = typeof enquiry?.message === "string" ? enquiry.message : null;
  const queryType = typeof enquiry?.query_type === "string" ? enquiry.query_type : null;
  return (
    <div className="grid gap-2 rounded-lg border border-info/30 bg-info-soft p-3 text-sm" role="status">
      <div className="flex flex-wrap items-center gap-2">
        <PhoneCall className="size-4 text-info" aria-hidden />
        <span className="font-medium">{tk.source === "indiamart" ? "IndiaMART enquiry: call the buyer" : tk.title}</span>
        <SlaBadge dueAt={tk.due_at} now={now} />
        {queryType && <Badge tone="neutral">{t(`indiamartQueryType.${queryType}`) === `indiamartQueryType.${queryType}` ? queryType : t(`indiamartQueryType.${queryType}`)}</Badge>}
      </div>
      {(product || message) ? (
        <div className="grid gap-0.5">
          {product && <p className="font-medium">{product}</p>}
          {message && <p className="whitespace-pre-wrap text-muted-foreground">{message}</p>}
        </div>
      ) : (
        tk.detail && <p className="text-muted-foreground">{tk.detail}</p>
      )}
      <p className="text-xs text-muted-foreground">
        Call, then log it. If they want rates on WhatsApp, send the invite: once they write to your business number, the AI replies.
      </p>
      <Button size="sm" variant="outline" className="justify-self-start" loading={done.isPending} onClick={() => done.mutate(tk.id)}>
        <Check aria-hidden /> Done, I called
      </Button>
    </div>
  );
}
