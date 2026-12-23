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
import { formatINR, timeAgo, titleCase } from "@/lib/format";
import { useRpc } from "@/hooks/use-rpc";
import {
  type Check,
  CONNECTIONS,
  ConnectionsLoading,
  GoLiveDialog,
  GoLiveStatus,
  ServiceCards,
  StateBadge,
  TestConnectionsButton,
  useConnections,
  WaitingAds,
} from "@/components/system/meta-connections";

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
  amount_spent_paise: number | null;
  spend_cap_paise: number | null;
  spend_cap_synced_at: string | null;
  insights_synced_at: string | null;
  sync_error: string | null;
};

const VERIFICATION_TONE: Record<string, BadgeTone> = { verified: "success", pending: "warning", rejected: "danger", unknown: "neutral" };

export function MetaView() {
  const supabase = getSupabaseBrowser();
  const [editing, setEditing] = useState<AssetRow | null>(null);
  const list = useQuery({
    queryKey: KEY,
    refetchInterval: 15_000,
    queryFn: async () => (unwrap(await supabase.rpc("sysadmin_meta_assets")) ?? []) as unknown as AssetRow[],
  });
  const conn = useConnections();
  const byId = new Map((conn.data?.manufacturers ?? []).map((m) => [m.id, m]));
  const [testing, setTesting] = useState<string | null>(null);

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Meta setup"
        description="What is connected, what is missing and where to get it. Until everything is in place, ads and conversion events wait; nothing fails and nothing is made up."
        actions={<TestConnectionsButton />}
      />
      {conn.isLoading ? <ConnectionsLoading /> : conn.error ? <ErrorState error={conn.error} onRetry={() => conn.refetch()} /> : <ServiceCards data={conn.data!} />}
      <WaitingAds />
      <h2 className="font-display text-lg font-semibold">Manufacturers</h2>
      {list.isLoading ? (
        <LoadingSkeleton variant="table" />
      ) : list.error ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : (list.data ?? []).length === 0 ? (
        <EmptyState icon={<Link2 aria-hidden />} title="No tenants yet" description="Activate a manufacturer first." />
      ) : (
        <Card>
          <Table className="min-w-[1080px]">
            <THead>
              <TR>
                <TH className="min-w-40">Manufacturer</TH>
                <TH className="min-w-72">Ids</TH>
                <TH className="min-w-64">Connection</TH>
                <TH className="min-w-44">Go-live test</TH>
                <TH className="min-w-40">Spend sync</TH>
                <TH><span className="sr-only">Actions</span></TH>
              </TR>
            </THead>
            <TBody>
              {list.data!.map((a) => {
                const c = byId.get(a.manufacturer_id);
                return (
                  <TR key={a.manufacturer_id}>
                    <TD className="align-top">
                      <div className="mb-1 font-medium">{a.manufacturer_name}</div>
                      <Badge tone={VERIFICATION_TONE[a.business_verification] ?? "neutral"}>
                        {a.business_verification === "unknown" ? "Business not verified yet" : `Business ${a.business_verification}`}
                      </Badge>
                    </TD>
                    <TD className="align-top text-xs">
                      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
                        <IdLine label="WhatsApp" value={a.whatsapp_display_number ?? a.whatsapp_phone_number_id} />
                        <IdLine label="Page" value={a.page_id} />
                        <IdLine label="Ad account" value={a.ad_account_id} />
                        <IdLine label="WhatsApp acct" value={a.waba_id} />
                        <IdLine label="Dataset" value={a.dataset_id} />
                        <IdLine
                          label="Photos"
                          value={c && c.products_with_photo > 0 ? `${c.products_with_photo} of ${c.products} products` : c ? null : "…"}
                        />
                      </dl>
                    </TD>
                    <TD className="align-top text-xs">
                      {c ? (
                        <div className="grid gap-2">
                          <CheckLine label="Ads" check={c.meta_assets} />
                          <CheckLine label="Conversions" check={c.conversions} />
                          <CheckLine label="WhatsApp" check={c.whatsapp} />
                        </div>
                      ) : (
                        <span className="text-muted-foreground">{conn.error ? "Unknown" : "Checking…"}</span>
                      )}
                    </TD>
                    <TD className="align-top text-xs">
                      {c && <GoLiveStatus m={c} />}
                      <Button size="sm" variant="outline" className="mt-2" disabled={!c} onClick={() => c && setTesting(c.id)}>
                        Run the test
                      </Button>
                      {c && c.waiting_events > 0 && <div className="mt-1 text-muted-foreground">{c.waiting_events} conversion event{c.waiting_events === 1 ? "" : "s"} waiting</div>}
                    </TD>
                    <TD className="align-top text-xs">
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
                    <TD className="text-right align-top">
                      <div className="flex justify-end gap-1">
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
        The WhatsApp number is connected from Tenants; the Page, ad account, WhatsApp Business Account and dataset ids are entered with Edit. The
        checks ask Meta whether the ad account is active, in INR and on Indian time, and whether the Page is linked to the WhatsApp number. The spend cap is reset by the spend sync so Meta never spends more than the wallet holds.
      </p>
      <AssetsDialog row={editing} onClose={() => setEditing(null)} />
      <GoLiveDialog m={testing ? (byId.get(testing) ?? null) : null} onClose={() => setTesting(null)} />
    </div>
  );
}

function IdLine({ label, value }: { label: string; value: string | null }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={value ? "break-all font-mono" : "text-warning"}>{value ?? "Missing"}</dd>
    </>
  );
}

function CheckLine({ label, check }: { label: string; check: Check }) {
  return (
    <div className="grid gap-0.5">
      <div className="flex items-center gap-2">
        <span className="font-medium">{label}</span>
        <StateBadge check={check} />
      </div>
      {!(check.state === "connected" && check.sandbox) && (
        <span className={check.state === "error" ? "max-w-72 text-danger" : "max-w-72 text-muted-foreground"}>{check.reason}</span>
      )}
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
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useRpc(
    async () => unwrap(await supabase.rpc("sysadmin_set_meta_assets", { p_manufacturer: row.manufacturer_id, p_assets: values })),
    {
      invalidate: [KEY, CONNECTIONS],
      success: "Ids saved",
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
