"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CircleStop } from "lucide-react";
import { ConfirmDialog } from "@/components/domain/confirm-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Textarea } from "@/components/ui/input";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { getSupabaseBrowser } from "@/lib/supabase/client";
import { unwrap } from "@/lib/errors";
import { qk } from "@/lib/query-keys";
import { formatDate, formatINR } from "@/lib/format";
import { useRpc } from "@/hooks/use-rpc";

const LIST = qk.system("autopilots");
const OPEN = qk.system("autopilot-open");

type Row = {
  manufacturer_id: string;
  manufacturer_name: string;
  status: "off" | "on" | "stopped";
  stop_reason: string | null;
  monthly_budget_paise: number;
  spent_paise: number;
  allowed_actions: string[];
  changes_30d: number;
  undone_30d: number;
  last_run: string | null;
};
const TONE = { on: "success", stopped: "danger", off: "neutral" } as const;

/** The platform switch, and what autopilot does for each company. */
export function Autopilots() {
  const supabase = getSupabaseBrowser();
  const [reason, setReason] = useState("");
  const open = useQuery({
    queryKey: OPEN,
    queryFn: async () => unwrap(await supabase.rpc("sysadmin_autopilot_available")) as boolean,
  });
  const list = useQuery({ queryKey: LIST, refetchInterval: 60_000, queryFn: async () => (unwrap(await supabase.rpc("sysadmin_autopilots")) ?? []) as Row[] });
  const allow = useRpc(async (on: boolean) => unwrap(await supabase.rpc("sysadmin_set_autopilot_available", { p_on: on })), {
    invalidate: [OPEN, LIST],
    success: (_, on) => (on ? "Companies can now switch autopilot on" : "Autopilot is off for everyone"),
  });
  const stop = useRpc(async (id: string) => unwrap(await supabase.rpc("sysadmin_stop_autopilot", { p_manufacturer: id, p_reason: reason })), {
    invalidate: [LIST],
    success: "Stopped. The owner has been told.",
    onSuccess: () => setReason(""),
  });
  if (open.data === undefined) return null;

  return (
    <Card id="autopilot">
      <CardHeader className="flex-row flex-wrap items-start justify-between gap-3">
        <div className="grid gap-1">
          <CardTitle className="flex items-center gap-2">
            Autopilot <Badge tone={open.data ? "success" : "neutral"}>{open.data ? "Open to companies" : "Off for everyone"}</Badge>
          </CardTitle>
          <CardDescription>Small daily changes to running ads, inside a monthly plan each owner approves. It stops itself when spend figures are late, order events stop, Meta rejects an ad or the wallet is low.</CardDescription>
        </div>
        <ConfirmDialog
          trigger={
            <Button size="sm" variant="outline">
              {open.data ? "Switch off for everyone" : "Open to companies"}
            </Button>
          }
          title={open.data ? "Switch autopilot off for everyone?" : "Open autopilot to companies?"}
          description={
            open.data
              ? "No company's ads are changed from now on, and monthly plans are no longer held. Running ads keep running."
              : "Each owner can then save a plan and switch it on. Nothing changes until they do."
          }
          confirmLabel={open.data ? "Switch off" : "Open"}
          variant={open.data ? "danger" : "default"}
          onConfirm={() => allow.mutateAsync(!open.data)}
        />
      </CardHeader>
      {(list.data ?? []).length > 0 && (
        <CardContent className="p-0">
          <Table className="min-w-[760px]">
            <THead>
              <TR>
                <TH>Company</TH>
                <TH>Status</TH>
                <TH className="text-right">This month</TH>
                <TH className="text-right">Plan</TH>
                <TH className="text-right">Changes, 30 days</TH>
                <TH>Last look</TH>
                <TH>
                  <span className="sr-only">Actions</span>
                </TH>
              </TR>
            </THead>
            <TBody>
              {list.data!.map((r) => (
                <TR key={r.manufacturer_id}>
                  <TD className="font-medium">{r.manufacturer_name}</TD>
                  <TD>
                    <Badge tone={TONE[r.status]}>{r.status === "on" ? "On" : r.status === "stopped" ? "Stopped" : "Off"}</Badge>
                    {r.stop_reason && <span className="mt-1 block text-xs text-muted-foreground">{r.stop_reason}</span>}
                  </TD>
                  <TD className="tabular text-right">{formatINR(r.spent_paise, { whole: true })}</TD>
                  <TD className="tabular text-right">{formatINR(r.monthly_budget_paise, { whole: true })}</TD>
                  <TD className="tabular text-right">
                    {r.changes_30d}
                    {r.undone_30d > 0 && <span className="text-muted-foreground"> · {r.undone_30d} undone</span>}
                  </TD>
                  <TD>{formatDate(r.last_run, "d MMM")}</TD>
                  <TD className="text-right">
                    {r.status === "on" && (
                      <ConfirmDialog
                        trigger={
                          <Button size="sm" variant="outline">
                            <CircleStop aria-hidden /> Stop
                          </Button>
                        }
                        title={`Stop autopilot for ${r.manufacturer_name}?`}
                        description="Their ads keep running, still inside the month's budget. The owner can switch it on again."
                        confirmLabel="Stop"
                        variant="danger"
                        onConfirm={() => stop.mutateAsync(r.manufacturer_id)}
                      >
                        <Field label="Why" htmlFor={`stop-${r.manufacturer_id}`} hint="The owner reads this.">
                          <Textarea id={`stop-${r.manufacturer_id}`} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
                        </Field>
                      </ConfirmDialog>
                    )}
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </CardContent>
      )}
    </Card>
  );
}
