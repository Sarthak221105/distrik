"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link2 } from "lucide-react";
import { EmptyState, ErrorState, LoadingSkeleton, PageHeader } from "@/components/domain/states";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, Input, NativeSelect } from "@/components/ui/input";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { getSupabaseBrowser } from "@/lib/supabase/client";
import { unwrap } from "@/lib/errors";
import { qk } from "@/lib/query-keys";
import { formatDateTime, formatINR, timeAgo, titleCase } from "@/lib/format";
import { useRpc } from "@/hooks/use-rpc";

const KEY = qk.system("meta-assets");

type AssetRow = {
  manufacturer_id: string;
  manufacturer_name: string;
  whatsapp_phone_number_id: string | null;
  whatsapp_display_number: string | null;
  waba_id: string | null;
  page_id: string | null;
  ad_account_id: string | null;
  dataset_id: string | null;
  business_verification: string;
  status: string;
  last_checked_at: string | null;
  health: { ok?: boolean; checks?: { key: string; ok: boolean; detail: string }[] } | null;
  amount_spent_paise: number | null;
  spend_cap_paise: number | null;
  spend_cap_synced_at: string | null;
  insights_synced_at: string | null;
  sync_error: string | null;
};

const STATUS_TONE: Record<string, BadgeTone> = { connected: "success", pending: "warning", error: "danger" };
const VERIFICATION_TONE: Record<string, BadgeTone> = { verified: "success", pending: "warning", rejected: "danger", unknown: "neutral" };

/** Ads can run once the Page, ad account and WhatsApp number are all set. */
function readiness(a: AssetRow): { ready: boolean; missing: string[] } {
  const missing = [
    !a.whatsapp_phone_number_id && "WhatsApp number",
    !a.page_id && "Facebook Page",
    !a.ad_account_id && "ad account",
  ].filter(Boolean) as string[];
  return { ready: missing.length === 0, missing };
}

export function MetaView() {
  const supabase = getSupabaseBrowser();
  const [editing, setEditing] = useState<AssetRow | null>(null);
  const list = useQuery({
    queryKey: KEY,
    refetchInterval: 15_000,
    queryFn: async () => (unwrap(await supabase.rpc("sysadmin_meta_assets")) ?? []) as unknown as AssetRow[],
  });
  const check = useRpc(async (mid: string) => unwrap(await supabase.rpc("sysadmin_check_meta_assets", { p_manufacturer: mid })), {
    invalidate: [KEY],
    success: "Checking with Meta. The result appears here in a few seconds.",
  });

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Meta assets"
        description="Each manufacturer's Facebook Page, ad account in Distrik's Business Portfolio, WhatsApp number and Conversions API dataset. Tokens stay in Edge Function secrets; only ids are kept here."
      />
      {list.isLoading ? (
        <LoadingSkeleton variant="table" />
      ) : list.error ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : (list.data ?? []).length === 0 ? (
        <EmptyState icon={<Link2 aria-hidden />} title="No tenants yet" description="Activate a manufacturer first." />
      ) : (
        <Card>
          <Table>
            <THead>
              <TR>
                <TH>Manufacturer</TH>
                <TH>WhatsApp</TH>
                <TH>Page</TH>
                <TH>Ad account</TH>
                <TH>Dataset</TH>
                <TH>Business verification</TH>
                <TH>Status</TH>
                <TH>Spend sync</TH>
                <TH><span className="sr-only">Actions</span></TH>
              </TR>
            </THead>
            <TBody>
              {list.data!.map((a) => {
                const r = readiness(a);
                return (
                  <TR key={a.manufacturer_id}>
                    <TD>
                      <div className="font-medium">{a.manufacturer_name}</div>
                      <div className="text-xs text-muted-foreground">
                        {r.ready ? "Ready for ads" : `Missing ${r.missing.join(", ")}`}
                      </div>
                    </TD>
                    <TD className="text-xs">
                      {a.whatsapp_phone_number_id ? (
                        <>
                          <div className="font-mono">{a.whatsapp_phone_number_id}</div>
                          <div className="text-muted-foreground">{a.whatsapp_display_number ?? ""}</div>
                        </>
                      ) : (
                        <Badge tone="warning">Not connected</Badge>
                      )}
                    </TD>
                    <TD className="font-mono text-xs">{a.page_id ?? "–"}</TD>
                    <TD className="font-mono text-xs">{a.ad_account_id ?? "–"}</TD>
                    <TD className="font-mono text-xs">{a.dataset_id ?? "–"}</TD>
                    <TD>
                      <Badge tone={VERIFICATION_TONE[a.business_verification] ?? "neutral"}>{titleCase(a.business_verification)}</Badge>
                    </TD>
                    <TD>
                      <Badge tone={STATUS_TONE[a.status] ?? "neutral"}>{titleCase(a.status)}</Badge>
                      {a.last_checked_at && <div className="mt-1 text-[11px] text-muted-foreground">Checked {formatDateTime(a.last_checked_at)}</div>}
                      {(a.health?.checks ?? []).filter((c) => !c.ok).map((c) => (
                        <div key={c.key} className="mt-1 max-w-56 text-[11px] text-danger">{c.detail}</div>
                      ))}
                    </TD>
                    <TD className="text-xs">
                      {a.insights_synced_at ? (
                        <>
                          <div>Synced {timeAgo(a.insights_synced_at)}</div>
                          <div className="text-muted-foreground">
                            Spent {formatINR(a.amount_spent_paise ?? 0, { whole: true })} · cap {a.spend_cap_paise ? formatINR(a.spend_cap_paise, { whole: true }) : "none"}
                          </div>
                        </>
                      ) : (
                        <span className="text-muted-foreground">Not synced yet</span>
                      )}
                      {a.sync_error && <div className="mt-1 max-w-56 text-[11px] text-danger" title={a.sync_error}>{a.sync_error.slice(0, 90)}</div>}
                    </TD>
                    <TD className="text-right">
                      <div className="flex justify-end gap-1">
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={!a.ad_account_id}
                          loading={check.isPending && check.variables === a.manufacturer_id}
                          onClick={() => check.mutate(a.manufacturer_id)}
                        >
                          Check
                        </Button>
                        <Button size="sm" variant="outline" onClick={() => setEditing(a)}>
                          Edit
                        </Button>
                      </div>
                    </TD>
                  </TR>
                );
              })}
            </TBody>
          </Table>
        </Card>
      )}
      <p className="text-xs text-muted-foreground">
        The WhatsApp number is connected from Tenants. Check asks Meta whether the ad account is active, in INR and on Indian time, and
        whether the Page is reachable. The spend cap is reset by the spend sync so Meta never spends more than the wallet holds.
      </p>
      <AssetsDialog row={editing} onClose={() => setEditing(null)} />
    </div>
  );
}

const ID_FIELDS = [
  { key: "page_id", label: "Facebook Page id", hint: "Shared with Distrik as a partner, or created in Distrik's portfolio" },
  { key: "ad_account_id", label: "Ad account id", hint: "Format act_1234567890. One ad account belongs to one manufacturer." },
  { key: "waba_id", label: "WhatsApp Business Account id", hint: "" },
  { key: "dataset_id", label: "Conversions API dataset id", hint: "Used to send qualified leads and orders back to Meta" },
] as const;

function AssetsDialog({ row, onClose }: { row: AssetRow | null; onClose: () => void }) {
  return (
    <Dialog open={!!row} onOpenChange={(o) => !o && onClose()}>
      <DialogContent title="Meta assets" description={row ? `Ids for ${row.manufacturer_name}.` : undefined}>
        {row && <AssetsForm key={row.manufacturer_id} row={row} onDone={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

function AssetsForm({ row, onDone }: { row: AssetRow; onDone: () => void }) {
  const supabase = getSupabaseBrowser();
  const [values, setValues] = useState<Record<string, string>>({
    page_id: row.page_id ?? "",
    ad_account_id: row.ad_account_id ?? "",
    waba_id: row.waba_id ?? "",
    dataset_id: row.dataset_id ?? "",
    business_verification: row.business_verification,
    status: row.status,
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useRpc(
    async () => unwrap(await supabase.rpc("sysadmin_set_meta_assets", { p_manufacturer: row.manufacturer_id, p_assets: values })),
    {
      invalidate: [KEY],
      success: "Meta assets saved",
      onSuccess: onDone,
      onError: (e) => e.field && setErrors({ [e.field]: e.message }),
    },
  );
  const set = (k: string, v: string) => setValues((s) => ({ ...s, [k]: v }));
  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        const acct = values.ad_account_id.trim();
        if (acct && !/^act_\d+$/.test(acct)) return setErrors({ ad_account_id: "Use the form act_1234567890" });
        setErrors({});
        save.mutate(undefined);
      }}
    >
      {ID_FIELDS.map((f) => (
        <Field key={f.key} label={f.label} htmlFor={`meta-${f.key}`} error={errors[f.key]} hint={f.hint || undefined}>
          <Input
            id={`meta-${f.key}`}
            value={values[f.key]}
            onChange={(e) => set(f.key, e.target.value)}
            className="font-mono"
            aria-invalid={!!errors[f.key]}
          />
        </Field>
      ))}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Business verification" htmlFor="meta-verification">
          <NativeSelect id="meta-verification" value={values.business_verification} onChange={(e) => set("business_verification", e.target.value)}>
            {["unknown", "pending", "verified", "rejected"].map((v) => (
              <option key={v} value={v}>{titleCase(v)}</option>
            ))}
          </NativeSelect>
        </Field>
        <Field label="Status" htmlFor="meta-status">
          <NativeSelect id="meta-status" value={values.status} onChange={(e) => set("status", e.target.value)}>
            {["pending", "connected", "error"].map((v) => (
              <option key={v} value={v}>{titleCase(v)}</option>
            ))}
          </NativeSelect>
        </Field>
      </div>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" loading={save.isPending}>
          Save
        </Button>
      </div>
    </form>
  );
}
