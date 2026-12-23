"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { format, addDays } from "date-fns";
import { ArrowLeft } from "lucide-react";
import { PageHeader } from "@/components/domain/states";
import { AdPreview, parseRupees } from "@/components/domain/ads";
import { factsFor, fillCopy, questionsFor } from "@/lib/ad-fill";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/misc";
import { Field, Input, NativeSelect } from "@/components/ui/input";
import { useAdTemplates, useCreativeUrl } from "@/components/system/ad-templates-view";
import { getSupabaseBrowser } from "@/lib/supabase/client";
import { unwrap } from "@/lib/errors";
import { qk } from "@/lib/query-keys";
import { formatINR } from "@/lib/format";
import { useRpc } from "@/hooks/use-rpc";

type Assets = { manufacturer_id: string; manufacturer_name: string; page_id: string | null; ad_account_id: string | null; whatsapp_phone_number_id: string | null };
type Wallet = { manufacturer_id: string; balance_paise: number; arrears_paise: number; low_balance_threshold_paise: number; daily_budget_paise: number };
type Product = { id: string; name: string; sku: string; category: string | null };

/** Same rule as ad_budget_guard: the balance above the threshold covers 1.75 days of every running budget. */
function shortfall(w: Wallet | undefined, budgetPaise: number): number {
  if (!w) return Math.ceil(budgetPaise * 1.75);
  const needed = Math.ceil((w.daily_budget_paise + budgetPaise) * 1.75);
  return Math.max(0, needed - (w.balance_paise - w.low_balance_threshold_paise)) + w.arrears_paise;
}

export function NewAdCampaignView() {
  const supabase = getSupabaseBrowser();
  const router = useRouter();
  const templates = useAdTemplates();
  const assets = useQuery({
    queryKey: qk.system("meta-assets"),
    queryFn: async () => (unwrap(await supabase.rpc("sysadmin_meta_assets")) ?? []) as unknown as Assets[],
  });
  const wallets = useQuery({
    queryKey: qk.system("wallets"),
    queryFn: async () => (unwrap(await supabase.rpc("sysadmin_wallets")) ?? []) as unknown as Wallet[],
  });

  const tomorrow = format(addDays(new Date(), 1), "yyyy-MM-dd");
  const [v, setV] = useState({
    mid: "", template: "", city: "", state: "", radius: "15", budget: "1000", starts: tomorrow, ends: "", language: "en", name: "", lat: "", lng: "",
  });
  const [products, setProducts] = useState<string[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = (k: keyof typeof v, val: string) => setV((s) => ({ ...s, [k]: val }));

  const ready = (assets.data ?? []).filter((a) => a.page_id && a.ad_account_id && a.whatsapp_phone_number_id);
  const catalogue = useQuery({
    queryKey: qk.system("tenant-products", { mid: v.mid }),
    enabled: Boolean(v.mid),
    queryFn: async () => (unwrap(await supabase.rpc("sysadmin_tenant_products", { p_manufacturer: v.mid })) ?? []) as Product[],
  });
  const active = (templates.data ?? []).filter((t) => t.status === "active");
  const template = active.find((t) => t.id === v.template);
  const image = useCreativeUrl(template?.image_paths[0]);
  // Placeholders filled as at launch: company, city and the first product (its price and MOQ are added at launch).
  const firstProduct = (catalogue.data ?? []).find((p) => products.includes(p.id));
  const filled = template
    ? fillCopy(
        template,
        v.language,
        factsFor(firstProduct ? { name: firstProduct.name } : null, (assets.data ?? []).find((a) => a.manufacturer_id === v.mid)?.manufacturer_name ?? null, v.city || null),
      )
    : null;
  const budgetPaise = parseRupees(v.budget);
  const wallet = (wallets.data ?? []).find((w) => w.manufacturer_id === v.mid);
  const short = useMemo(() => (Number.isFinite(budgetPaise) ? shortfall(wallet, budgetPaise) : 0), [wallet, budgetPaise]);

  const propose = useRpc(
    async () => {
      const id = unwrap(
        await supabase.rpc("sysadmin_propose_ad_campaign", {
          p_manufacturer: v.mid,
          p_template: v.template,
          p_product_ids: products,
          p_city: v.city.trim(),
          p_daily_budget_paise: budgetPaise,
          p_radius_km: Number(v.radius),
          p_starts_on: v.starts,
          p_ends_on: v.ends || undefined,
          p_language: v.language,
          p_name: v.name.trim() || undefined,
          p_state: v.state.trim() || undefined,
        }),
      ) as string;
      if (v.lat && v.lng) {
        unwrap(await supabase.rpc("sysadmin_set_ad_location", { p_id: id, p_latitude: Number(v.lat), p_longitude: Number(v.lng) }));
      }
      return id;
    },
    {
      invalidate: [qk.system("ads-overview"), qk.system("ad-ops")],
      success: "Proposed. The manufacturer has been asked to approve it.",
      onSuccess: () => router.push("/system/ads"),
      onError: (e) => e.field && setErrors({ [e.field]: e.message }),
    },
  );

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const next: Record<string, string> = {};
    if (!v.mid) next.manufacturer = "Choose a manufacturer";
    if (!v.template) next.template_id = "Choose an active template";
    if (products.length === 0) next.product_ids = "Pick at least one product";
    if (!v.city.trim()) next.city = "Enter the city";
    const km = Number(v.radius);
    if (!Number.isInteger(km) || km < 1 || km > 80) next.radius = "Between 1 and 80 km";
    if (!(budgetPaise >= 10000)) next.daily_budget_paise = "At least ₹100 a day";
    if (v.ends && v.ends < v.starts) next.ends = "After the start date";
    if ((v.lat || v.lng) && !(Math.abs(Number(v.lat)) <= 90 && Math.abs(Number(v.lng)) <= 180 && v.lat && v.lng)) next.lat = "Enter both, as decimal degrees";
    setErrors(next);
    if (Object.keys(next).length === 0) propose.mutate(undefined);
  }

  return (
    <div className="grid gap-6">
      <PageHeader
        back={
          <Link href="/system/ads" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:underline">
            <ArrowLeft className="size-3" aria-hidden /> Ads
          </Link>
        }
        title="New ad campaign"
        description="Proposed campaigns wait for the manufacturer's approval. Nothing is spent until they approve and you launch it."
      />
      <form className="grid gap-6 lg:grid-cols-[1fr_minmax(0,26rem)]" onSubmit={submit}>
        <div className="grid content-start gap-4">
          <Field label="Manufacturer" htmlFor="new-mid" error={errors.manufacturer} hint={ready.length < (assets.data ?? []).length ? "Only manufacturers with a Page, ad account and WhatsApp number are listed" : undefined}>
            <NativeSelect id="new-mid" value={v.mid} onChange={(e) => { set("mid", e.target.value); setProducts([]); }}>
              <option value="">Choose…</option>
              {ready.map((a) => (
                <option key={a.manufacturer_id} value={a.manufacturer_id}>{a.manufacturer_name}</option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Template" htmlFor="new-template" error={errors.template_id}>
            <NativeSelect id="new-template" value={v.template} onChange={(e) => set("template", e.target.value)}>
              <option value="">Choose…</option>
              {active.map((t) => (
                <option key={t.id} value={t.id}>{t.name}{t.image_slot === "fixed" && !t.image_paths.length ? " (no image)" : ""}</option>
              ))}
            </NativeSelect>
          </Field>
          <fieldset className="grid gap-2">
            <legend className="text-sm font-medium">Products</legend>
            {!v.mid ? (
              <p className="text-xs text-muted-foreground">Choose a manufacturer first.</p>
            ) : (catalogue.data ?? []).length === 0 ? (
              <p className="text-xs text-muted-foreground">{catalogue.isLoading ? "Loading…" : "No active products."}</p>
            ) : (
              <div className="grid max-h-48 gap-1 overflow-y-auto rounded-md border border-border p-2">
                {catalogue.data!.map((p) => (
                  <label key={p.id} className="flex items-center gap-2 text-sm">
                    <Checkbox
                      checked={products.includes(p.id)}
                      onCheckedChange={(c) => setProducts((s) => (c === true ? [...s, p.id] : s.filter((x) => x !== p.id)))}
                    />
                    {p.name} <span className="text-xs text-muted-foreground">{p.sku}</span>
                  </label>
                ))}
              </div>
            )}
            {errors.product_ids && <p className="text-xs text-danger" role="alert">{errors.product_ids}</p>}
          </fieldset>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="City" htmlFor="new-city" error={errors.city} className="sm:col-span-2">
              <Input id="new-city" value={v.city} onChange={(e) => set("city", e.target.value)} placeholder="Bhopal" />
            </Field>
            <Field label="Radius (km)" htmlFor="new-radius" error={errors.radius}>
              <Input id="new-radius" inputMode="numeric" value={v.radius} onChange={(e) => set("radius", e.target.value)} />
            </Field>
          </div>
          <details className="rounded-md border border-border p-3 text-sm">
            <summary className="cursor-pointer">Centre of the radius (optional)</summary>
            <p className="mt-2 text-xs text-muted-foreground">Leave empty to use the city centre. Needed for towns not in Distrik&apos;s city list.</p>
            <div className="mt-2 grid gap-3 sm:grid-cols-3">
              <Field label="Latitude" htmlFor="new-lat" error={errors.lat}>
                <Input id="new-lat" inputMode="decimal" value={v.lat} onChange={(e) => set("lat", e.target.value)} />
              </Field>
              <Field label="Longitude" htmlFor="new-lng">
                <Input id="new-lng" inputMode="decimal" value={v.lng} onChange={(e) => set("lng", e.target.value)} />
              </Field>
              <Field label="State" htmlFor="new-state">
                <Input id="new-state" value={v.state} onChange={(e) => set("state", e.target.value)} />
              </Field>
            </div>
          </details>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Daily budget (₹)" htmlFor="new-budget" error={errors.daily_budget_paise}>
              <Input id="new-budget" inputMode="decimal" value={v.budget} onChange={(e) => set("budget", e.target.value)} />
            </Field>
            <Field label="Starts" htmlFor="new-starts">
              <Input id="new-starts" type="date" value={v.starts} onChange={(e) => set("starts", e.target.value)} />
            </Field>
            <Field label="Ends" htmlFor="new-ends" error={errors.ends} hint="Optional">
              <Input id="new-ends" type="date" min={v.starts} value={v.ends} onChange={(e) => set("ends", e.target.value)} />
            </Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Language" htmlFor="new-lang">
              <NativeSelect id="new-lang" value={v.language} onChange={(e) => set("language", e.target.value)}>
                <option value="en">English</option>
                <option value="hi">Hindi</option>
              </NativeSelect>
            </Field>
            <Field label="Name" htmlFor="new-name" hint="Optional; defaults to “Ads · City · Month”">
              <Input id="new-name" value={v.name} onChange={(e) => set("name", e.target.value)} />
            </Field>
          </div>
          <div className="flex justify-end gap-2">
            <Button asChild variant="outline">
              <Link href="/system/ads">Cancel</Link>
            </Button>
            <Button type="submit" loading={propose.isPending}>
              Send for approval
            </Button>
          </div>
        </div>

        <div className="grid content-start gap-4">
          {template ? (
            <AdPreview
              headline={filled!.headline}
              body={filled!.body}
              prefilledText={filled!.prefilled_text}
              imageUrl={image.data}
              consentPhrase={template.consent_phrase}
              questions={questionsFor(template, v.language)}
            />
          ) : (
            <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">Choose a template to preview the ad.</p>
          )}
          {v.mid && (
            <Card>
              <CardHeader>
                <CardTitle>Wallet</CardTitle>
                <CardDescription>Approval needs the balance above the low-balance mark to cover 1.75 days of every running budget.</CardDescription>
              </CardHeader>
              <CardContent className="grid gap-1 text-sm">
                <div className="flex justify-between"><span className="text-muted-foreground">Balance</span><span className="tabular">{formatINR(wallet?.balance_paise ?? 0)}</span></div>
                <div className="flex justify-between"><span className="text-muted-foreground">Running daily budgets</span><span className="tabular">{formatINR(wallet?.daily_budget_paise ?? 0, { whole: true })}</span></div>
                {short > 0 ? (
                  <p className="mt-2 rounded-md bg-warning-soft p-2 text-warning">
                    The manufacturer needs to top up {formatINR(short, { whole: true })} before they can approve this.
                  </p>
                ) : (
                  <p className="mt-2 text-success">The wallet covers this budget.</p>
                )}
              </CardContent>
            </Card>
          )}
        </div>
      </form>
    </div>
  );
}
