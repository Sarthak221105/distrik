"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, Check, ImagePlus, Lock, Sparkles, Store, Truck, PartyPopper, Rocket, UtensilsCrossed, PackageOpen, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { AdPreview } from "@/components/domain/ads";
import { ErrorState, LoadingSkeleton, PageHeader } from "@/components/domain/states";
import { useViewer } from "@/components/providers";
import { CreativeStep, type Picked } from "@/components/manufacturer/creative-step";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input, NativeSelect, Textarea } from "@/components/ui/input";
import { useAdImage } from "@/hooks/use-ad-image";
import { invokeFn } from "@/lib/edge";
import { factsFor, fillCopy, type Lang, questionsFor, type TemplateCopy } from "@/lib/ad-fill";
import { formatINR } from "@/lib/format";
import { t as tr } from "@/lib/i18n";
import { can } from "@/lib/permissions";
import { qk } from "@/lib/query-keys";
import { getSupabaseBrowser } from "@/lib/supabase/client";
import { unwrap } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { useWalletProjection, type AdRow } from "@/app/(manufacturer)/ads/ads-client";

// ---------------------------------------------------------------------------
// Shapes returned by the ad-creative function
// ---------------------------------------------------------------------------
type Draft = {
  template_id: string;
  language: Lang;
  product_id: string | null;
  city: string;
  headline: string;
  body: string;
  prefilled_text: string;
  offer: string | null;
  image_path: string | null;
};
type EditableFields = Partial<Record<"headline" | "body" | "offer" | "image", { max_length?: number }>>;
type StudioTemplate = TemplateCopy & {
  id: string;
  name: string;
  goal: string;
  consent_phrase: string;
  languages: string[];
  variants: Partial<Record<string, TemplateCopy>>;
  editable_fields: EditableFields;
  image_slot: "product_photo" | "fixed";
  image_paths: string[];
  quick_replies: string[];
  greeting: string;
  catalogue_button?: boolean;
  default_targeting: { radius_km?: number } | null;
};
type Suggestion = { draft: Draft; reason: string; template: StudioTemplate };
type Product = {
  id: string;
  name: string;
  category: string | null;
  unit: string;
  moq: number;
  mrp_paise: number | null;
  distributor_price_paise: number | null;
  image_paths: string[];
};
type SuggestResult = { suggestions: Suggestion[]; products: Product[]; cities: string[]; brand: string; method: string };
type FieldError = { field: string; message: string };
type CheckResult = { ok: boolean; errors: FieldError[] };

const GOAL_ICON: Record<string, typeof Store> = {
  new_retailers: Store,
  distributors: Truck,
  festive: PartyPopper,
  launch: Rocket,
  horeca_bulk: UtensilsCrossed,
  first_order: PackageOpen,
  reorder: RefreshCw,
};
const GOAL_HINT: Record<string, string> = {
  new_retailers: "Kirana and general stores in your city",
  distributors: "Distributors and wholesalers for new areas",
  festive: "Stock-up before festivals and weddings",
  launch: "Get a new product onto shelves",
  horeca_bulk: "Hotels, restaurants and caterers",
  first_order: "Shops trying you for the first time",
  reorder: "Regular buyers ordering again",
};
const GOALS = Object.keys(GOAL_ICON);
const STEPS = ["Goal", "Pick an ad", "Edit", "Images", "Budget"] as const;
const OVERVIEW = qk.ads("overview");

function languagesOf(t: StudioTemplate): Lang[] {
  const all = [...t.languages, ...Object.keys(t.variants ?? {})];
  return (["en", "hi", "hinglish"] as Lang[]).filter((l) => all.includes(l));
}

function today() {
  const d = new Date(Date.now() + 5.5 * 3600_000);
  return d.toISOString().slice(0, 10);
}

// ---------------------------------------------------------------------------
export function AdStudio({ fromId, change }: { fromId?: string; change?: { city?: string; product_id?: string; template_id?: string } }) {
  const viewer = useViewer();
  const allowed = can(viewer, "approve_ads");
  const router = useRouter();
  const qc = useQueryClient();
  const [step, setStep] = useState(0);
  const [goal, setGoal] = useState<string>("new_retailers");
  const [requirement, setRequirement] = useState("");
  const [request, setRequest] = useState<Record<string, unknown> | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [picked, setPicked] = useState<Suggestion | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  // The check result for a given draft; the draft is "checking" until its own result arrives.
  const [checked, setChecked] = useState<{ key: string; result: CheckResult } | null>(null);
  const [where, setWhere] = useState({ radius_km: "15", budget: "500", starts_on: today(), ends_on: "" });
  const [creatives, setCreatives] = useState<Picked[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const duplicated = useRef(false);

  // Duplicating an ad: start from its template, product and creative.
  const source = useQuery({
    queryKey: [...OVERVIEW, "from", fromId],
    enabled: Boolean(fromId),
    queryFn: async () =>
      ((unwrap(await getSupabaseBrowser().rpc("ads_overview")) ?? []) as unknown as (AdRow & { template_id: string; product_id: string | null; goal: string | null })[]).find(
        (r) => r.ad_campaign_id === fromId,
      ) ?? null,
  });
  useEffect(() => {
    if (!fromId || duplicated.current || !source.data) return;
    duplicated.current = true;
    const r = source.data;
    setGoal(r.goal ?? "new_retailers");
    setWhere((w) => ({ ...w, radius_km: String(r.radius_km), budget: String(Math.round(r.daily_budget_paise / 100)) }));
    setRequest({ action: "suggest", template_id: change?.template_id ?? r.template_id, product_id: change?.product_id ?? r.product_id, language: r.language, city: change?.city ?? r.city, all: true });
    setStep(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the ad it starts from arrives
  }, [fromId, source.data]);

  const suggest = useQuery({
    queryKey: ["ad-studio", "suggest", request],
    enabled: Boolean(request) && allowed,
    staleTime: 5 * 60_000,
    queryFn: () => invokeFn<SuggestResult>("ad-creative", request!),
  });
  const products = useMemo(() => suggest.data?.products ?? [], [suggest.data]);
  const wallet = useWalletProjection(allowed);

  // Duplicate: skip straight to editing the one template.
  useEffect(() => {
    if (fromId && request?.template_id && suggest.data && !picked) {
      const s = suggest.data.suggestions[0];
      if (s) choose(s);
      else toast.error("That ad's template is no longer available. Pick a new one.");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the duplicate's suggestion arrives
  }, [fromId, request, suggest.data]);

  function choose(s: Suggestion) {
    setPicked(s);
    setDraft(s.draft);
    setCreatives([]);
    setStep(2);
  }

  /** Rewrites the copy from the template for a new product, city, language or offer. */
  function refill(next: Partial<Pick<Draft, "product_id" | "city" | "language" | "offer">>) {
    if (!picked || !draft || !suggest.data) return;
    const merged = { ...draft, ...next };
    const product = products.find((p) => p.id === merged.product_id) ?? null;
    const ed = picked.template.editable_fields ?? {};
    const filled = fillCopy(picked.template, merged.language, factsFor(product, suggest.data.brand, merged.city, ed.offer ? merged.offer : null));
    // They show the old product, language or offer.
    setCreatives([]);
    const productChanged = next.product_id !== undefined && next.product_id !== draft.product_id;
    setDraft({
      ...merged,
      headline: filled.headline,
      body: filled.body,
      prefilled_text: filled.prefilled_text,
      image_path:
        productChanged && picked.template.image_slot === "product_photo" ? product?.image_paths[0] ?? merged.image_path : merged.image_path,
    });
  }

  // Check every change, shortly after typing stops.
  const draftKey = draft ? JSON.stringify(draft) : "";
  const check = checked && checked.key === draftKey ? checked.result : null;
  const checking = Boolean(draft) && !check;
  useEffect(() => {
    if (!draft || step < 2) return;
    const key = JSON.stringify(draft);
    const id = setTimeout(async () => {
      let result: CheckResult;
      try {
        result = await invokeFn<CheckResult>("ad-creative", { action: "check", draft });
      } catch (e) {
        result = { ok: false, errors: [{ field: "template", message: e instanceof Error ? e.message : "Could not check the ad" }] };
      }
      setChecked({ key, result });
    }, 450);
    return () => clearTimeout(id);
  }, [draft, step]);

  if (!allowed) {
    return (
      <div className="grid gap-6">
        <PageHeader title="Create an ad" />
        <Card className="p-6 text-sm text-muted-foreground">
          Only the owner, or a sales head the owner allows to approve ads, can create ads.
        </Card>
      </div>
    );
  }

  // Wallet: the budget guard the database applies on submit and review.
  const budgetPaise = Math.round(Number(where.budget) * 100) || 0;
  const w = wallet.data;
  const available = w ? w.balance_paise - w.threshold_paise : 0;
  const needed = w ? Math.ceil((w.daily_budget_paise + budgetPaise) * 1.75) : 0;
  const short = w ? Math.max(0, needed - available) + w.arrears_paise : 0;
  const days = w && budgetPaise > 0 ? Math.max(0, Math.floor(available / (w.daily_budget_paise + budgetPaise))) : null;

  async function submit() {
    if (!draft) return;
    setSubmitting(true);
    try {
      const res = await invokeFn<{ ad_campaign_id: string }>("ad-creative", {
        action: "submit",
        draft: { ...draft, creative_ids: creatives.map((c) => c.id) },
        goal,
        campaign: {
          city: draft.city,
          radius_km: Number(where.radius_km),
          daily_budget_paise: budgetPaise,
          starts_on: where.starts_on || null,
          ends_on: where.ends_on || null,
        },
      });
      qc.invalidateQueries({ queryKey: OVERVIEW });
      toast.success("Sent to Distrik for review. You'll be notified when it's approved.");
      router.push(`/ads?campaign=${res.ad_campaign_id}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not submit the ad");
    } finally {
      setSubmitting(false);
    }
  }

  const errorsFor = (f: string) => (check?.errors ?? []).filter((e) => e.field === f).map((e) => e.message);

  return (
    <div className="grid gap-6">
      <PageHeader
        back={
          <Link href="/ads" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:underline">
            <ArrowLeft className="size-3" aria-hidden /> Ads
          </Link>
        }
        title={fromId ? "Duplicate an ad" : "Create an ad"}
        description="Pick a tested ad, make it yours, and Distrik checks it before it runs on Facebook and Instagram. Buyers who tap it message your WhatsApp number."
      />
      <Stepper step={step} onStep={(i) => i < step && setStep(i)} />

      {step === 0 && (
        <section className="grid gap-5" aria-labelledby="studio-goal">
          <h2 id="studio-goal" className="font-display text-lg font-semibold">What do you want from this ad?</h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {GOALS.map((g) => {
              const Icon = GOAL_ICON[g];
              const on = goal === g;
              return (
                <button
                  key={g}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setGoal(g)}
                  className={cn(
                    "grid gap-2 rounded-2xl border bg-surface p-4 text-left shadow-warm transition-[border-color,box-shadow,transform] hover:-translate-y-0.5 hover:border-border-strong",
                    on ? "border-accent-bright ring-2 ring-accent-bright/30" : "border-border",
                  )}
                >
                  <span className={cn("inline-flex size-9 items-center justify-center rounded-xl", on ? "brand-fill" : "bg-surface-muted text-accent")}>
                    <Icon className="size-4" aria-hidden />
                  </span>
                  <span className="font-medium">{tr(`adGoal.${g}`)}</span>
                  <span className="text-xs text-muted-foreground">{GOAL_HINT[g]}</span>
                </button>
              );
            })}
          </div>
          <Field label="Anything specific? (optional)" htmlFor="studio-req" hint="For example: “new mustard oil for kirana shops in Bhopal, Hindi”">
            <Textarea id="studio-req" rows={2} maxLength={300} value={requirement} onChange={(e) => setRequirement(e.target.value)} />
          </Field>
          <div>
            <Button
              variant="brand"
              size="lg"
              onClick={() => {
                setShowAll(false);
                setRequest({ action: "suggest", goal, requirement: requirement.trim() || undefined });
                setStep(1);
              }}
            >
              <Sparkles aria-hidden /> Show me 3 ads
            </Button>
          </div>
        </section>
      )}

      {step === 1 && (
        <section className="grid gap-4" aria-labelledby="studio-pick">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 id="studio-pick" className="font-display text-lg font-semibold">
                {showAll ? `All ads for ${tr(`adGoal.${goal}`).toLowerCase()}` : "Three ads made for you"}
              </h2>
              <p className="text-sm text-muted-foreground">
                Filled in with your products, prices and city. Pick one to edit.
                {suggest.data && !showAll && !fromId && (
                  <>
                    {" "}
                    {suggest.data.method === "rules"
                      ? "Chosen by matching your goal, products and the season."
                      : "Chosen by AI from our tested ads, then checked against your catalogue and price rules."}
                  </>
                )}
              </p>
            </div>
            {!fromId && (
              <Button
                variant="outline"
                onClick={() => {
                  setShowAll((s) => !s);
                  setRequest({ action: "suggest", goal, requirement: requirement.trim() || undefined, all: !showAll });
                }}
              >
                {showAll ? "Show the top 3" : "See all templates"}
              </Button>
            )}
          </div>
          {suggest.isLoading ? (
            <LoadingSkeleton variant="cards" />
          ) : suggest.error ? (
            <ErrorState error={suggest.error} onRetry={() => suggest.refetch()} />
          ) : (suggest.data?.suggestions ?? []).length === 0 ? (
            <Card className="p-6 text-sm text-muted-foreground">
              No template fits your catalogue for this goal yet. Try another goal, or check your products have a price and photo.
            </Card>
          ) : (
            <div className="grid gap-5 xl:grid-cols-3">
              {suggest.data!.suggestions.map((s) => (
                <SuggestionCard key={s.template.id} s={s} onPick={() => choose(s)} />
              ))}
            </div>
          )}
        </section>
      )}

      {step === 2 && picked && draft && (
        <section className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]" aria-labelledby="studio-edit">
          <div className="grid gap-4">
            <h2 id="studio-edit" className="font-display text-lg font-semibold">Make it yours</h2>
            <Editor
              template={picked.template}
              draft={draft}
              products={products}
              cities={suggest.data?.cities ?? []}
              setDraft={setDraft}
              refill={refill}
              errorsFor={errorsFor}
              manufacturerId={viewer?.manufacturerId ?? null}
            />
            <div className="flex flex-wrap items-center gap-3">
              <Button variant="outline" onClick={() => setStep(1)}>
                <ArrowLeft aria-hidden /> Other ads
              </Button>
              <Button variant="brand" disabled={!check?.ok || checking} onClick={() => setStep(picked.template.editable_fields?.image ? 3 : 4)}>
                {picked.template.editable_fields?.image ? "Images" : "Budget and dates"} <ArrowRight aria-hidden />
              </Button>
              <CheckStatus checking={checking} check={check} />
            </div>
          </div>
          <div className="lg:sticky lg:top-24">
            <LivePreview draft={draft} template={picked.template} />
          </div>
        </section>
      )}

      {step === 3 && draft && picked && (
        <CreativeStep
          draft={draft}
          goal={goal}
          hasPhoto={Boolean(products.find((p) => p.id === draft.product_id)?.image_paths.length)}
          picked={creatives}
          onPick={setCreatives}
          onBack={() => setStep(2)}
          onNext={() => setStep(4)}
        />
      )}

      {step === 4 && draft && picked && (
        <section className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]" aria-labelledby="studio-where">
          <div className="grid gap-4">
            <h2 id="studio-where" className="font-display text-lg font-semibold">Where and how much</h2>
            <p className="text-sm text-muted-foreground">
              Shown to people within the radius of <span className="font-medium text-foreground">{draft.city}</span>.
            </p>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Radius (km)" htmlFor="studio-radius" hint="1 to 80 km around the city centre">
                <Input id="studio-radius" type="number" min={1} max={80} value={where.radius_km} onChange={(e) => setWhere({ ...where, radius_km: e.target.value })} />
              </Field>
              <Field label="Daily budget (₹)" htmlFor="studio-budget" hint="At least ₹100 a day">
                <Input id="studio-budget" type="number" min={100} step={50} value={where.budget} onChange={(e) => setWhere({ ...where, budget: e.target.value })} />
              </Field>
              <Field label="Start" htmlFor="studio-start">
                <Input id="studio-start" type="date" min={today()} value={where.starts_on} onChange={(e) => setWhere({ ...where, starts_on: e.target.value })} />
              </Field>
              <Field label="End (optional)" htmlFor="studio-end" hint="Leave empty to run until you pause it">
                <Input id="studio-end" type="date" min={where.starts_on} value={where.ends_on} onChange={(e) => setWhere({ ...where, ends_on: e.target.value })} />
              </Field>
            </div>
            {budgetPaise >= 10000 && (
              <div className="grid gap-1 rounded-2xl border border-border bg-surface-muted/50 p-4 text-sm">
                <p>
                  About <span className="font-semibold">{formatINR(budgetPaise * 30, { whole: true })}</span> over 30 days. Meta may spend up to{" "}
                  {formatINR(Math.ceil(budgetPaise * 1.75), { whole: true })} on a busy day and less on others.
                </p>
                <p className="text-xs text-muted-foreground">Charged from your ad wallet with the management fee and GST on the fee.</p>
              </div>
            )}
            {w && (
              <div
                className={cn("rounded-2xl p-4 text-sm", short > 0 ? "bg-warning-soft text-warning" : "bg-success-soft text-success")}
                role="status"
              >
                {short > 0 ? (
                  <>
                    Top up {formatINR(short, { whole: true })} first: the wallet must cover 1.75 days of all your running budgets above the{" "}
                    {formatINR(w.threshold_paise, { whole: true })} low-balance mark.{" "}
                    <Link href="/settings?tab=wallet" className="font-medium underline underline-offset-4">Go to the wallet</Link>
                  </>
                ) : (
                  <>
                    Your balance of {formatINR(w.balance_paise, { whole: true })} covers about {days} day{days === 1 ? "" : "s"} of ads, this one included.
                  </>
                )}
              </div>
            )}
            <div className="flex flex-wrap gap-3">
              <Button variant="outline" onClick={() => setStep(picked.template.editable_fields?.image ? 3 : 2)}>
                <ArrowLeft aria-hidden /> Back
              </Button>
              <Button variant="brand" size="lg" loading={submitting} disabled={short > 0 || budgetPaise < 10000 || !check?.ok} onClick={submit}>
                Send to Distrik for review
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              Distrik checks every ad before it goes to Meta, usually within a working day. Nothing is spent until it runs.
            </p>
          </div>
          <div className="lg:sticky lg:top-24">
            <LivePreview draft={creatives[0] ? { ...draft, image_path: (creatives.find((c) => c.kind === "still") ?? creatives[0]).path } : draft} template={picked.template} count={creatives.length} />
          </div>
        </section>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
function Stepper({ step, onStep }: { step: number; onStep: (i: number) => void }) {
  return (
    <ol className="flex flex-wrap items-center gap-2 text-sm" aria-label="Steps">
      {STEPS.map((label, i) => (
        <li key={label} className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onStep(i)}
            disabled={i >= step}
            aria-current={i === step ? "step" : undefined}
            className={cn(
              "inline-flex items-center gap-2 rounded-full border px-3 py-1.5 font-medium transition-colors",
              i === step ? "border-transparent bg-foreground text-background" : i < step ? "border-border bg-surface hover:border-border-strong" : "border-border bg-surface-muted text-muted-foreground",
            )}
          >
            <span className={cn("grid size-5 place-items-center rounded-full text-[11px]", i < step ? "brand-fill" : "bg-surface-muted text-foreground", i === step && "bg-background text-foreground")}>
              {i < step ? <Check className="size-3" aria-hidden /> : i + 1}
            </span>
            {label}
          </button>
          {i < STEPS.length - 1 && <span className="hidden h-px w-6 bg-border sm:block" aria-hidden />}
        </li>
      ))}
    </ol>
  );
}

/** Ads carry the "View catalogue" button only when buyers can really open the catalogue. */
function useCatalogueReady() {
  return useQuery({
    queryKey: ["catalogue", "ready"],
    staleTime: 60_000,
    queryFn: async () => unwrap(await getSupabaseBrowser().rpc("my_catalogue_ready")) === true,
  }).data === true;
}

function SuggestionCard({ s, onPick }: { s: Suggestion; onPick: () => void }) {
  const img = useAdImage(s.draft.image_path);
  const catalogue = useCatalogueReady();
  return (
    <Card className="flex flex-col gap-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">{s.template.name}</span>
        <Badge tone="info">{tr(`adLanguage.${s.draft.language}`)}</Badge>
      </div>
      <p className="flex items-start gap-2 rounded-xl bg-accent-soft px-3 py-2 text-xs text-accent">
        <Sparkles className="mt-0.5 size-3.5 shrink-0" aria-hidden /> {s.reason}
      </p>
      <AdPreview
        headline={s.draft.headline}
        body={s.draft.body}
        prefilledText={s.draft.prefilled_text}
        imageUrl={img.data}
        consentPhrase={s.template.consent_phrase}
        questions={questionsFor(s.template, s.draft.language)}
        catalogueButton={catalogue && s.template.catalogue_button !== false}
        stacked
      />
      <Button className="mt-auto" onClick={onPick}>
        Use this ad
      </Button>
    </Card>
  );
}

function LivePreview({ draft, template, count = 0 }: { draft: Draft; template: StudioTemplate; count?: number }) {
  const img = useAdImage(draft.image_path);
  const catalogue = useCatalogueReady();
  return (
    <Card className="grid gap-3 p-4">
      <p className="text-sm font-medium">Preview{count > 1 ? ` (first of ${count} creatives)` : ""}</p>
      <AdPreview
        headline={draft.headline || "Headline"}
        body={draft.body || "Ad text"}
        prefilledText={draft.prefilled_text}
        imageUrl={img.data}
        consentPhrase={template.consent_phrase}
        questions={questionsFor(template, draft.language)}
        catalogueButton={catalogue && template.catalogue_button !== false}
      />
    </Card>
  );
}

function CheckStatus({ checking, check }: { checking: boolean; check: CheckResult | null }) {
  if (checking || !check) return <span className="text-xs text-muted-foreground">Checking…</span>;
  if (check.ok) {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-success">
        <Check className="size-3.5" aria-hidden /> Ready: prices, opt-in line and wording all pass
      </span>
    );
  }
  return <span className="text-xs text-danger">{check.errors.length} thing{check.errors.length === 1 ? "" : "s"} to fix</span>;
}

function Errors({ messages }: { messages: string[] }) {
  if (!messages.length) return null;
  return (
    <ul className="grid gap-0.5" role="alert">
      {messages.map((m) => (
        <li key={m} className="text-xs text-danger">{m}</li>
      ))}
    </ul>
  );
}

function Editor({
  template,
  draft,
  products,
  cities,
  setDraft,
  refill,
  errorsFor,
  manufacturerId,
}: {
  template: StudioTemplate;
  draft: Draft;
  products: Product[];
  cities: string[];
  setDraft: (d: Draft) => void;
  refill: (next: Partial<Pick<Draft, "product_id" | "city" | "language" | "offer">>) => void;
  errorsFor: (f: string) => string[];
  manufacturerId: string | null;
}) {
  const ed = template.editable_fields ?? {};
  const langs = languagesOf(template);
  const questions = questionsFor(template, draft.language);
  const product = products.find((p) => p.id === draft.product_id) ?? null;
  const [uploading, setUploading] = useState(false);
  const [city, setCity] = useState(draft.city);
  const photos = [...new Set([...(product?.image_paths ?? []), ...(template.image_slot === "fixed" ? template.image_paths : [])])];

  async function upload(file: File | undefined) {
    if (!file || !manufacturerId) return;
    if (!["image/jpeg", "image/png"].includes(file.type)) return toast.error("Use a JPG or PNG");
    if (file.size > 8 * 1024 * 1024) return toast.error("The image is larger than 8 MB");
    setUploading(true);
    try {
      const path = `ads/${manufacturerId}/${Date.now()}-${file.name.replace(/[^a-zA-Z0-9._-]+/g, "-").slice(-60)}`;
      const { error } = await getSupabaseBrowser().storage.from("ad-creatives").upload(path, file, { contentType: file.type });
      if (error) throw new Error(error.message);
      setDraft({ ...draft, image_path: path });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Upload failed");
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className="grid gap-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Product" htmlFor="studio-product">
          <NativeSelect id="studio-product" value={draft.product_id ?? ""} onChange={(e) => refill({ product_id: e.target.value || null })}>
            {products.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
                {p.distributor_price_paise ? ` · ${formatINR(p.distributor_price_paise, { whole: true })}/${p.unit}` : ""}
              </option>
            ))}
          </NativeSelect>
          <Errors messages={errorsFor("product")} />
        </Field>
        <Field label="City" htmlFor="studio-city" hint="Where the ad runs">
          <Input
            id="studio-city"
            list="studio-cities"
            value={city}
            onChange={(e) => setCity(e.target.value)}
            onBlur={() => city.trim() && city.trim() !== draft.city && refill({ city: city.trim() })}
          />
          <datalist id="studio-cities">
            {cities.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
          <Errors messages={errorsFor("city")} />
        </Field>
      </div>

      {langs.length > 1 && (
        <div className="grid gap-1.5">
          <span className="text-sm font-medium">Language</span>
          <div role="radiogroup" aria-label="Language" className="inline-flex w-fit gap-1 rounded-xl border border-border bg-surface-muted p-1">
            {langs.map((l) => (
              <button
                key={l}
                type="button"
                role="radio"
                aria-checked={draft.language === l}
                onClick={() => l !== draft.language && refill({ language: l })}
                className={cn(
                  "h-8 rounded-lg px-3 text-sm font-medium text-muted-foreground hover:text-foreground",
                  draft.language === l && "bg-surface text-foreground shadow-sm",
                )}
              >
                {tr(`adLanguage.${l}`)}
              </button>
            ))}
          </div>
        </div>
      )}

      {ed.offer && (
        <Field label="Offer (optional)" htmlFor="studio-offer" hint={`For example “5% off your first order”. Must be within your price rules. Up to ${ed.offer.max_length} characters.`}>
          <Input
            id="studio-offer"
            maxLength={ed.offer.max_length}
            defaultValue={draft.offer ?? ""}
            onBlur={(e) => (e.target.value.trim() || null) !== draft.offer && refill({ offer: e.target.value.trim() || null })}
          />
          <Errors messages={errorsFor("offer")} />
        </Field>
      )}

      <Field label="Headline" htmlFor="studio-headline" hint={ed.headline ? `${draft.headline.length}/${Math.min(ed.headline.max_length ?? 40, 40)}` : "Fixed for this ad"}>
        <Input id="studio-headline" value={draft.headline} readOnly={!ed.headline} onChange={(e) => setDraft({ ...draft, headline: e.target.value })} />
        <Errors messages={errorsFor("headline")} />
      </Field>
      <Field label="Ad text" htmlFor="studio-body" hint={ed.body ? `${draft.body.length}/${ed.body.max_length}` : "Fixed for this ad"}>
        <Textarea id="studio-body" rows={5} value={draft.body} readOnly={!ed.body} onChange={(e) => setDraft({ ...draft, body: e.target.value })} />
        <Errors messages={errorsFor("body")} />
      </Field>
      <p className="text-xs text-muted-foreground">Changing the product, city, language or offer rewrites the headline and text from the template.</p>

      <div className="grid gap-1.5">
        <span className="flex items-center gap-1.5 text-sm font-medium">
          <Lock className="size-3.5 text-muted-foreground" aria-hidden />{" "}
          {questions.length ? "Questions the buyer can tap on WhatsApp" : "Message the buyer sends on WhatsApp"}
        </span>
        {(questions.length ? questions : [draft.prefilled_text]).map((q) => (
          <p key={q} className="rounded-xl border border-dashed border-border bg-surface-muted/60 px-3 py-2 text-sm">{q}</p>
        ))}
        <p className="text-xs text-muted-foreground">
          Locked. {questions.length ? "The first one asks" : "It asks"} for “{template.consent_phrase}”, which is how buyers agree to receive your offers.
        </p>
        <Errors messages={errorsFor("prefilled_text")} />
      </div>

      {ed.image && (
        <div className="grid gap-2">
          <span className="text-sm font-medium">Image</span>
          <div className="flex flex-wrap gap-2">
            {photos.map((p) => (
              <Thumb key={p} path={p} selected={draft.image_path === p} onSelect={() => setDraft({ ...draft, image_path: p })} />
            ))}
            {draft.image_path && !photos.includes(draft.image_path) && <Thumb path={draft.image_path} selected onSelect={() => undefined} />}
            <label className="grid size-20 cursor-pointer place-items-center rounded-xl border border-dashed border-border text-xs text-muted-foreground hover:bg-surface-muted">
              <span className="grid place-items-center gap-1 text-center">
                <ImagePlus className="size-5" aria-hidden />
                {uploading ? "Uploading…" : "Upload"}
              </span>
              <input type="file" accept="image/jpeg,image/png" className="sr-only" disabled={uploading} onChange={(e) => upload(e.target.files?.[0])} />
            </label>
          </div>
          <p className="text-xs text-muted-foreground">JPG or PNG up to 8 MB. A square photo of the product works best.</p>
          <Errors messages={errorsFor("image")} />
        </div>
      )}
      <Errors messages={errorsFor("template").concat(errorsFor("language"))} />
    </div>
  );
}

function Thumb({ path, selected, onSelect }: { path: string; selected: boolean; onSelect: () => void }) {
  const url = useAdImage(path);
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      aria-label="Use this image"
      className={cn("size-20 overflow-hidden rounded-xl border bg-surface-muted", selected ? "border-accent-bright ring-2 ring-accent-bright/40" : "border-border")}
    >
      {url.data && (
        // eslint-disable-next-line @next/next/no-img-element -- short lived signed URL
        <img src={url.data} alt="" className="size-full object-cover" />
      )}
    </button>
  );
}
