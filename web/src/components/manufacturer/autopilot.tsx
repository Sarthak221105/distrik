"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Check, CircleStop, Gauge, Pencil, Play, Undo2, X } from "lucide-react";
import { ConfirmDialog } from "@/components/domain/confirm-dialog";
import { costPer, parseRupees } from "@/components/domain/ads";
import { useViewer } from "@/components/providers";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/input";
import { getSupabaseBrowser } from "@/lib/supabase/client";
import { unwrap } from "@/lib/errors";
import { qk } from "@/lib/query-keys";
import { can } from "@/lib/permissions";
import { formatDate, formatINR, formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useAdImage } from "@/hooks/use-ad-image";
import { useRpc } from "@/hooks/use-rpc";

const KEY = qk.ads("autopilot");
const REFRESH = [KEY, qk.ads("overview"), qk.ads("creatives"), qk.ads("wallet")];

type Plan = {
  status: "off" | "on" | "stopped";
  stop_reason: string | null;
  monthly_budget_paise: number;
  cities: string[];
  product_ids: string[];
  creative_ids: string[];
  allowed_actions: string[];
};
type Action = {
  id: string;
  day: string;
  kind: string;
  status: "suggested" | "queued" | "reviewing" | "done" | "failed" | "undone";
  ad_campaign_id: string | null;
  summary: string;
  error: string | null;
  after: { city?: string; product_id?: string; template_id?: string } | null;
};
type Overview = {
  available: boolean;
  plan: Plan | null;
  month: { budget_paise: number; spent_paise: number; daily_paise: number } | null;
  covered: number;
  actions: Action[];
  week: { spend_paise: number; new_customers: number; cost_per_first_order_paise: number | null; next_step: string } | null;
  cities: string[];
  products: { id: string; name: string; advertised: boolean }[];
  creatives: { id: string; path: string; product_id: string | null; headline: string | null }[];
};

const MAY = [
  { key: "pause_creative", label: "Pause an image that clearly loses", hint: "Only after enough spend and chats to be sure. The last image in a campaign always stays on." },
  { key: "move_budget", label: "Move budget to the campaign that works better", hint: "A fifth at most, at most once a day. The total never goes up." },
  { key: "replace_creative", label: "Replace a worn-out image", hint: "Only with an image you tick below. Meta checks it before the old one stops." },
];

const NOTE: Partial<Record<Action["status"], string>> = {
  queued: "The new image is being sent to Meta",
  reviewing: "Meta is checking the new image. The old one runs until then",
  undone: "Undone",
};

/** Small daily changes to running ads inside a plan the owner approved. Hidden until Distrik opens it. */
export function Autopilot() {
  const supabase = getSupabaseBrowser();
  const viewer = useViewer();
  const approver = can(viewer, "approve_ads");
  const [editing, setEditing] = useState(false);
  const q = useQuery({
    queryKey: KEY,
    refetchInterval: 60_000,
    queryFn: async () => unwrap(await supabase.rpc("autopilot_overview")) as unknown as Overview,
  });
  const d = q.data;
  const shown = Boolean(d && (d.available || d.plan));
  // A notification links here, and this arrives after the page has scrolled.
  useEffect(() => {
    if (shown && window.location.hash === "#autopilot") document.getElementById("autopilot")?.scrollIntoView();
  }, [shown]);

  const turn = useRpc(async (on: boolean) => unwrap(await supabase.rpc("set_autopilot", { p_on: on })), {
    invalidate: REFRESH,
    success: (s) => (s === "on" ? "Autopilot is on. It looks at your ads every night." : "Autopilot is off. Your ads keep running as they are."),
  });
  const decide = useRpc(
    async (v: { id: string; yes: boolean }) => unwrap(await supabase.rpc("decide_autopilot_action", { p_id: v.id, p_decision: v.yes ? "accept" : "dismiss" })),
    { invalidate: REFRESH, success: (r) => (r === "accept" ? "Done" : null) },
  );
  const undo = useRpc(async (id: string) => unwrap(await supabase.rpc("undo_autopilot_action", { p_id: id })), { invalidate: REFRESH, success: "Put back as it was" });

  if (!d || !shown) return null;
  const { plan, month, week } = d;
  const status = plan?.status ?? "off";
  const suggestions = d.actions.filter((a) => a.status === "suggested");
  const history = d.actions.filter((a) => a.status !== "suggested" && !(a.status === "done" && a.kind.startsWith("suggest_")));
  const used = month ? Math.min(100, Math.round((month.spent_paise / month.budget_paise) * 100)) : 0;

  return (
    <section id="autopilot" className="grid scroll-mt-20 gap-3" aria-labelledby="autopilot-title">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="autopilot-title" className="flex items-center gap-2 text-base font-semibold">
          <Gauge className="size-4 text-accent" aria-hidden /> Autopilot
          <Badge tone={status === "on" ? "success" : status === "stopped" ? "danger" : "neutral"}>{status === "on" ? "On" : status === "stopped" ? "Stopped" : "Off"}</Badge>
        </h2>
        {approver && plan && (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
              <Pencil aria-hidden /> Change plan
            </Button>
            {status !== "off" && (
              <Button size="sm" variant="outline" loading={turn.isPending && turn.variables === false} onClick={() => turn.mutate(false)}>
                <CircleStop aria-hidden /> Switch off
              </Button>
            )}
            {status !== "on" && d.available && (
              <ConfirmDialog
                trigger={
                  <Button size="sm">
                    <Play aria-hidden /> Switch on
                  </Button>
                }
                title="Switch on autopilot?"
                description={`Every night it looks at your running ads in ${plan.cities.join(", ")}. ${
                  plan.allowed_actions.length ? "It makes the changes you ticked by itself" : "It makes no change by itself"
                } and asks you about the rest. It keeps these campaigns inside ${formatINR(plan.monthly_budget_paise, { whole: true })} a month and pauses some if they would pass it.`}
                confirmLabel="Switch on"
                onConfirm={() => turn.mutateAsync(true)}
              />
            )}
          </div>
        )}
      </div>

      <Card>
        <CardContent className="grid gap-5 p-5">
          {!plan ? (
            <div className="flex flex-wrap items-center justify-between gap-4">
              <p className="max-w-prose text-sm text-muted-foreground">
                Autopilot looks at your running ads every night. It pauses images that clearly lose and moves budget to what brings orders, inside
                a monthly budget you set. You choose what it may do alone, and you can undo every change.
              </p>
              {approver ? <Button onClick={() => setEditing(true)}>Set up a plan</Button> : <p className="text-sm text-muted-foreground">The owner sets this up.</p>}
            </div>
          ) : (
            <>
              {status === "stopped" && (
                <p role="status" className="rounded-lg border border-danger/30 bg-danger/5 p-3 text-sm">
                  <span className="font-medium">Autopilot stopped itself: {plan.stop_reason}.</span> Your ads keep running, still inside the
                  month&apos;s budget. Switch it on again once this is sorted out.
                </p>
              )}
              <div className="grid gap-5 sm:grid-cols-2">
                <div className="grid content-start gap-2">
                  <p className="text-sm">
                    <span className="tabular font-semibold">{formatINR(month?.spent_paise ?? 0, { whole: true })}</span> of{" "}
                    <span className="tabular">{formatINR(plan.monthly_budget_paise, { whole: true })}</span> spent this month
                  </p>
                  <div role="progressbar" aria-label="This month's ad budget" aria-valuenow={used} aria-valuemin={0} aria-valuemax={100} className="h-2 overflow-hidden rounded-full bg-surface-muted">
                    <div className={cn("h-full rounded-full", used >= 90 ? "bg-danger" : "bg-accent")} style={{ width: `${used}%` }} />
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {d.covered} running campaign{d.covered === 1 ? "" : "s"} in the plan: {plan.cities.join(", ")}
                    {status === "off" ? ". The limit counts once autopilot is on" : ""}
                  </p>
                </div>
                {week && (
                  <dl className="grid grid-cols-3 content-start gap-3 text-sm">
                    <Stat label="Spent, 7 days" value={formatINR(week.spend_paise, { whole: true })} />
                    <Stat label="New customers" value={formatNumber(week.new_customers)} />
                    <Stat label="Cost per first order" value={costPer(week.spend_paise, week.new_customers)} />
                  </dl>
                )}
              </div>

              {suggestions.length > 0 && (
                <div className="grid gap-2">
                  <h3 className="text-sm font-semibold">Waiting for you</h3>
                  <ul className="grid gap-2">
                    {suggestions.map((a) => (
                      <li key={a.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-accent/30 bg-accent/5 p-3">
                        <p className="min-w-0 flex-1 basis-64 text-sm">
                          {a.summary} <span className="text-xs text-muted-foreground">{formatDate(a.day, "d MMM")}</span>
                        </p>
                        {approver && (
                          <div className="flex gap-2">
                            {a.kind.startsWith("suggest_") ? (
                              <Button size="sm" asChild>
                                <Link href={studioLink(a)} onClick={() => decide.mutate({ id: a.id, yes: true })}>
                                  {a.kind === "suggest_creative" ? "Make an image" : "Set it up"}
                                </Link>
                              </Button>
                            ) : (
                              <Button size="sm" loading={decide.isPending && decide.variables?.id === a.id && decide.variables.yes} onClick={() => decide.mutate({ id: a.id, yes: true })}>
                                <Check aria-hidden /> Do it
                              </Button>
                            )}
                            <Button size="sm" variant="ghost" onClick={() => decide.mutate({ id: a.id, yes: false })}>
                              <X aria-hidden /> No
                            </Button>
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {history.length > 0 ? (
                <div className="grid gap-2">
                  <h3 className="text-sm font-semibold">What it did</h3>
                  <ul className="divide-y divide-border">
                    {history.map((a) => (
                      <li key={a.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2">
                        <div className="min-w-0 flex-1 basis-64">
                          <p className={cn("text-sm", (a.status === "undone" || a.status === "failed") && "text-muted-foreground line-through")}>{a.summary}</p>
                          <p className="text-xs text-muted-foreground">
                            {formatDate(a.day, "d MMM")}
                            {a.status === "failed" ? ` · Not done: ${a.error ?? "Meta did not accept it"}` : NOTE[a.status] ? ` · ${NOTE[a.status]}` : ""}
                          </p>
                        </div>
                        {approver && ["done", "queued", "reviewing"].includes(a.status) && (
                          <Button size="sm" variant="ghost" loading={undo.isPending && undo.variables === a.id} onClick={() => undo.mutate(a.id)}>
                            <Undo2 aria-hidden /> Undo
                          </Button>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : (
                suggestions.length === 0 && (
                  <p className="text-sm text-muted-foreground">
                    {status === "on" ? "No changes yet. It acts only when an ad has had enough spend and chats to be sure." : "Nothing has been changed."}
                  </p>
                )
              )}
            </>
          )}
        </CardContent>
      </Card>

      <Dialog open={editing} onOpenChange={setEditing}>
        <DialogContent title="Autopilot plan" description="What autopilot may work with. Anything outside this is never touched." className="max-w-2xl">
          {editing && <PlanForm data={d} onDone={() => setEditing(false)} />}
        </DialogContent>
      </Dialog>
    </section>
  );
}

function studioLink(a: Action): string {
  const sp = new URLSearchParams({ from: a.ad_campaign_id ?? "" });
  if (a.after?.city) sp.set("city", a.after.city);
  if (a.after?.product_id) sp.set("product", a.after.product_id);
  if (a.after?.template_id) sp.set("template", a.after.template_id);
  return `/ads/new?${sp}`;
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="tabular font-medium">{value}</dd>
    </div>
  );
}

const toggle = (list: string[], x: string) => (list.includes(x) ? list.filter((y) => y !== x) : [...list, x]);
const box = "mt-0.5 size-4 shrink-0 accent-[var(--accent)]";

function PlanForm({ data, onDone }: { data: Overview; onDone: () => void }) {
  const p = data.plan;
  const [budget, setBudget] = useState(p ? String(Math.round(p.monthly_budget_paise / 100)) : "");
  const [cities, setCities] = useState<string[]>(p?.cities ?? data.cities);
  const [city, setCity] = useState("");
  const [products, setProducts] = useState<string[]>(p?.product_ids ?? data.products.filter((x) => x.advertised).map((x) => x.id));
  const [creatives, setCreatives] = useState<string[]>(p?.creative_ids ?? []);
  const [may, setMay] = useState<string[]>(p?.allowed_actions ?? []);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const offered = [...new Set([...data.cities, ...cities])].sort();
  // Only what is offered on screen is saved: an image of a product that is no longer ticked goes too.
  const images = data.creatives.filter((c) => c.product_id && products.includes(c.product_id));
  const save = useRpc(
    async () =>
      unwrap(
        await getSupabaseBrowser().rpc("save_autopilot_plan", {
          p_plan: {
            monthly_budget_paise: parseRupees(budget),
            cities,
            product_ids: products,
            creative_ids: creatives.filter((id) => images.some((c) => c.id === id)),
            allowed_actions: may,
          },
        }),
      ),
    {
      invalidate: REFRESH,
      success: p?.status === "on" ? "Plan saved" : "Plan saved. Switch autopilot on when you are ready.",
      onSuccess: onDone,
      onError: (e) => e.field && setErrors({ [e.field]: e.message }),
    },
  );
  const addCity = () => {
    const name = city.trim().replace(/\s+/g, " ");
    if (name && !cities.some((c) => c.toLowerCase() === name.toLowerCase())) setCities([...cities, name.replace(/\b\p{L}/gu, (l) => l.toUpperCase())]);
    setCity("");
  };

  return (
    <form
      className="grid gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        setErrors({});
        save.mutate(undefined);
      }}
    >
      <Field label="Budget for a month (₹)" htmlFor="ap-budget" error={errors.monthly_budget_paise} hint="What Meta may spend on these campaigns, before Distrik's fee. Autopilot never raises it.">
        <Input id="ap-budget" inputMode="numeric" value={budget} onChange={(e) => setBudget(e.target.value)} placeholder="30000" className="max-w-48" required />
      </Field>

      <fieldset className="grid gap-2">
        <legend className="mb-2 text-sm font-medium">Cities</legend>
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          {offered.map((c) => (
            <label key={c} className="flex items-start gap-2 text-sm">
              <input type="checkbox" className={box} checked={cities.includes(c)} onChange={() => setCities(toggle(cities, c))} /> {c}
            </label>
          ))}
        </div>
        <div className="flex gap-2">
          <Input
            aria-label="Add a city"
            placeholder="Add a city"
            value={city}
            onChange={(e) => setCity(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                addCity();
              }
            }}
            className="max-w-48"
          />
          <Button variant="outline" onClick={addCity} disabled={!city.trim()}>
            Add
          </Button>
        </div>
        {errors.cities && <p className="text-xs text-danger">{errors.cities}</p>}
      </fieldset>

      <fieldset className="grid gap-2">
        <legend className="mb-2 text-sm font-medium">Products</legend>
        <div className="grid max-h-44 gap-2 overflow-y-auto sm:grid-cols-2">
          {data.products.map((x) => (
            <label key={x.id} className="flex items-start gap-2 text-sm">
              <input type="checkbox" className={box} checked={products.includes(x.id)} onChange={() => setProducts(toggle(products, x.id))} />
              <span>
                {x.name}
                {x.advertised && <span className="text-muted-foreground"> · has an ad</span>}
              </span>
            </label>
          ))}
        </div>
        {errors.product_ids && <p className="text-xs text-danger">{errors.product_ids}</p>}
      </fieldset>

      <fieldset className="grid gap-3">
        <legend className="mb-2 text-sm font-medium">May do without asking</legend>
        {MAY.map((m) => (
          <label key={m.key} className="flex items-start gap-2 text-sm">
            <input type="checkbox" className={box} checked={may.includes(m.key)} onChange={() => setMay(toggle(may, m.key))} />
            <span>
              {m.label}
              <span className="block text-xs text-muted-foreground">{m.hint}</span>
            </span>
          </label>
        ))}
        <p className="text-xs text-muted-foreground">Anything you leave unticked it suggests, and you decide. New cities, products and ads always need your yes.</p>
      </fieldset>

      <fieldset className="grid gap-2">
        <legend className="mb-2 text-sm font-medium">Images it may use to replace a worn-out one</legend>
        {images.length ? (
          <>
            <div className="grid max-h-64 grid-cols-3 gap-3 overflow-y-auto sm:grid-cols-5">
              {images.map((c) => (
                <ImageChoice key={c.id} c={c} on={creatives.includes(c.id)} onChange={() => setCreatives(toggle(creatives, c.id))} />
              ))}
            </div>
            <p className="text-xs text-muted-foreground">Ticking an image approves it: it goes to Meta without another check by Distrik. Its product, language, offer and price must fit the campaign.</p>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">No images made for these products yet. Make some while creating an ad.</p>
        )}
        {errors.creative_ids && <p className="text-xs text-danger">{errors.creative_ids}</p>}
      </fieldset>

      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" loading={save.isPending}>
          Approve plan
        </Button>
      </div>
    </form>
  );
}

function ImageChoice({ c, on, onChange }: { c: Overview["creatives"][number]; on: boolean; onChange: () => void }) {
  const url = useAdImage(c.path);
  return (
    <label className={cn("relative grid cursor-pointer overflow-hidden rounded-lg border bg-surface-muted has-focus-visible:ring-2 has-focus-visible:ring-accent", on ? "border-accent ring-1 ring-accent" : "border-border")}>
      <input type="checkbox" className="absolute left-2 top-2 size-4 accent-[var(--accent)]" checked={on} onChange={onChange} aria-label={c.headline ?? "Image"} />
      {/* eslint-disable-next-line @next/next/no-img-element -- short lived signed URL */}
      {url.data ? <img src={url.data} alt="" className="aspect-square w-full object-cover" /> : <span className="aspect-square" />}
    </label>
  );
}
