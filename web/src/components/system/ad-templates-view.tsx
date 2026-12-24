"use client";

import { type ChangeEvent, type FocusEvent, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Braces, ImagePlus, LayoutTemplate, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { EmptyState, ErrorState, LoadingSkeleton, PageHeader } from "@/components/domain/states";
import { AdPreview } from "@/components/domain/ads";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Sheet } from "@/components/ui/dialog";
import { Field, Input, Label, NativeSelect, Textarea } from "@/components/ui/input";
import { Checkbox, Switch } from "@/components/ui/misc";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { getSupabaseBrowser } from "@/lib/supabase/client";
import { unwrap } from "@/lib/errors";
import type { Json } from "@/lib/database.types";
import { qk } from "@/lib/query-keys";
import { formatDate, formatINR, formatNumber } from "@/lib/format";
import { t as tr } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import {
  factsFor,
  fillCopy,
  type Lang,
  LANGUAGES,
  PLACEHOLDER_HELP,
  PLACEHOLDERS,
  type TemplateCopy,
  unknownPlaceholders,
} from "@/lib/ad-fill";
import { useRpc } from "@/hooks/use-rpc";

const KEY = qk.system("ad-templates");
const BUCKET = "ad-creatives";

export const GOALS = ["new_retailers", "distributors", "festive", "launch", "horeca_bulk", "first_order", "reorder"] as const;
export const AUDIENCES = ["kirana", "general_trade", "distributor", "wholesaler", "horeca", "pharmacy", "modern_trade"] as const;
type EditableKey = "headline" | "body" | "offer" | "image";
type EditableFields = Partial<Record<EditableKey, { max_length?: number }>>;

export type AdTemplate = {
  id: string;
  name: string;
  headline: string;
  body: string;
  prefilled_text: string;
  consent_phrase: string;
  image_paths: string[];
  languages: string[];
  status: string;
  updated_at: string;
  goal: string;
  audience: string[];
  categories: string[];
  season_start: string | null;
  season_end: string | null;
  editable_fields: EditableFields;
  image_slot: "product_photo" | "fixed";
  variants: Partial<Record<string, TemplateCopy>>;
  quick_replies: string[];
  greeting: "prefilled" | "questions";
  catalogue_button: boolean;
  default_targeting: { radius_km?: number; age_min?: number } | null;
};

const STATUS_TONE: Record<string, BadgeTone> = { draft: "neutral", active: "success", archived: "outline" };
const HEADLINE_MAX = 40;

// Sample company for the preview: a full product, and one without a price or MOQ
// so the admin sees which optional [segments] drop out.
const SAMPLES = {
  full: { label: "Spice brand, priced", brand: "Shakti Foods", city: "Indore", product: { name: "Garam Masala 100 g", unit: "carton", distributor_price_paise: 360000, moq: 12 } },
  bare: { label: "No price or MOQ", brand: "Kaveri Home Care", city: "Bengaluru", product: { name: "Floor Cleaner 1 L", unit: "bottle", distributor_price_paise: null, moq: 1 } },
};
const SAMPLE_OFFER = "5% off your first order";

export function useAdTemplates() {
  return useQuery({
    queryKey: KEY,
    queryFn: async () => (unwrap(await getSupabaseBrowser().rpc("sysadmin_ad_templates")) ?? []) as unknown as AdTemplate[],
  });
}

export function useCreativeUrl(path: string | null | undefined) {
  return useQuery({
    queryKey: ["ad-creative", path],
    enabled: Boolean(path),
    staleTime: 4 * 60_000,
    queryFn: async () => (await getSupabaseBrowser().storage.from(BUCKET).createSignedUrl(path!, 300)).data?.signedUrl ?? null,
  });
}

export function AdTemplatesView() {
  const list = useAdTemplates();
  const [editing, setEditing] = useState<AdTemplate | "new" | null>(null);
  const [goal, setGoal] = useState<string>("all");
  const shown = (list.data ?? []).filter((t) => goal === "all" || t.goal === goal);
  return (
    <div className="grid gap-6">
      <PageHeader
        back={
          <Link href="/system/ads" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:underline">
            <ArrowLeft className="size-3" aria-hidden /> Ads
          </Link>
        }
        title="Ad templates"
        description="Tested Click to WhatsApp ads. Placeholders like {product} and {city} are filled from each manufacturer's catalogue, and the shortlist offers the best three to each company. The WhatsApp message always carries the line asking for rates and offers."
        actions={
          <Button onClick={() => setEditing("new")}>
            <Plus aria-hidden /> New template
          </Button>
        }
      />
      {list.isLoading ? (
        <LoadingSkeleton variant="cards" />
      ) : list.error ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : (list.data ?? []).length === 0 ? (
        <EmptyState
          icon={<LayoutTemplate aria-hidden />}
          title="No templates yet"
          description="Create the first one; campaigns are built from active templates."
          action={<Button onClick={() => setEditing("new")}>New template</Button>}
        />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Label htmlFor="tpl-goal-filter" className="text-sm text-muted-foreground">Goal</Label>
            <NativeSelect id="tpl-goal-filter" value={goal} onChange={(e) => setGoal(e.target.value)} className="w-auto">
              <option value="all">All goals ({list.data!.length})</option>
              {GOALS.map((g) => (
                <option key={g} value={g}>
                  {tr(`adGoal.${g}`)} ({list.data!.filter((t) => t.goal === g).length})
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {shown.map((t) => (
              <TemplateCard key={t.id} t={t} onEdit={() => setEditing(t)} />
            ))}
          </div>
        </>
      )}
      {(list.data ?? []).length > 0 && <TemplateResults templates={list.data!} />}
      {editing && <TemplateEditor key={editing === "new" ? "new" : editing.id} template={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function TemplateCard({ t, onEdit }: { t: AdTemplate; onEdit: () => void }) {
  const img = useCreativeUrl(t.image_slot === "fixed" ? t.image_paths[0] : null);
  const sample = SAMPLES.full;
  const filled = fillCopy(t, t.languages[0] ?? "en", factsFor(sample.product, sample.brand, sample.city));
  const langs = [...new Set([...t.languages, ...Object.keys(t.variants ?? {})])];
  return (
    <Card className="flex flex-col overflow-hidden">
      {img.data ? (
        // eslint-disable-next-line @next/next/no-img-element -- short lived signed URL
        <img src={img.data} alt="" className="aspect-[2/1] w-full object-cover" />
      ) : (
        <div
          className={cn(
            "grid place-items-center bg-surface-muted text-xs text-muted-foreground",
            t.image_slot === "product_photo" ? "h-12" : "aspect-[2/1]",
          )}
        >
          {t.image_slot === "product_photo" ? "Image: the manufacturer's product photo" : "No image yet"}
        </div>
      )}
      <div className="grid flex-1 content-start gap-1.5 p-4">
        <div className="flex items-center justify-between gap-2">
          <span className="font-medium">{t.name}</span>
          <Badge tone={STATUS_TONE[t.status] ?? "neutral"} className="capitalize">{t.status}</Badge>
        </div>
        <div className="flex flex-wrap gap-1">
          <Badge tone="info">{tr(`adGoal.${t.goal}`)}</Badge>
          {t.season_start && <Badge tone="warning">Season {t.season_start} to {t.season_end}</Badge>}
        </div>
        <p className="text-sm font-medium">{filled.headline}</p>
        <p className="line-clamp-2 text-xs text-muted-foreground">{filled.body}</p>
        <p className="text-xs text-muted-foreground">
          {langs.map((l) => tr(`adLanguage.${l}`)).join(", ")} · updated {formatDate(t.updated_at)}
        </p>
      </div>
      <div className="border-t border-border p-3">
        <Button size="sm" variant="outline" onClick={onEdit}>
          Edit
        </Button>
      </div>
    </Card>
  );
}

type CopyKey = "headline" | "body" | "prefilled_text";
const cleanQuestions = (q: string[] | undefined) => (q ?? []).map((x) => x.trim()).filter(Boolean).slice(0, 3);
const EMPTY_COPY: TemplateCopy = { headline: "", body: "", prefilled_text: "" };
const DEFAULT_EDITABLE: EditableFields = { headline: { max_length: 40 }, body: { max_length: 300 }, offer: { max_length: 40 }, image: {} };
const EDITABLE_LABEL: Record<EditableKey, string> = { headline: "Headline", body: "Ad text", offer: "Offer", image: "Image" };
const EDITABLE_CAP: Record<Exclude<EditableKey, "image">, number> = { headline: 40, body: 600, offer: 60 };

function TemplateEditor({ template, onClose }: { template: AdTemplate | null; onClose: () => void }) {
  const supabase = getSupabaseBrowser();
  const qc = useQueryClient();
  const [id, setId] = useState<string | null>(template?.id ?? null);
  const [v, setV] = useState({
    name: template?.name ?? "",
    status: template?.status ?? "draft",
    goal: template?.goal ?? "new_retailers",
    consent_phrase: template?.consent_phrase ?? "send me rates and offers",
    categories: (template?.categories ?? []).join(", "),
    season_start: template?.season_start ?? "",
    season_end: template?.season_end ?? "",
    image_slot: template?.image_slot ?? "product_photo",
    greeting: template?.greeting ?? "prefilled",
    age_min: String(template?.default_targeting?.age_min ?? 21),
  });
  const [audience, setAudience] = useState<string[]>(template?.audience ?? ["kirana"]);
  const initialLangs = (template ? [...template.languages, ...Object.keys(template.variants ?? {})] : ["en"]).filter(
    (l, i, a): l is Lang => (LANGUAGES as readonly string[]).includes(l) && a.indexOf(l) === i,
  );
  const [langs, setLangs] = useState<Lang[]>(initialLangs.length ? initialLangs : ["en"]);
  const [copy, setCopy] = useState<Partial<Record<Lang, TemplateCopy>>>(() => {
    const out: Partial<Record<Lang, TemplateCopy>> = {};
    const base = initialLangs[0] ?? "en";
    out[base] = template
      ? { headline: template.headline, body: template.body, prefilled_text: template.prefilled_text, quick_replies: template.quick_replies }
      : { headline: "", body: "", prefilled_text: "Hi, please send me rates and offers." };
    for (const [l, c] of Object.entries(template?.variants ?? {})) if (c) out[l as Lang] = c;
    return out;
  });
  const [tab, setTab] = useState<Lang>(langs[0]);
  const [button, setButton] = useState(template?.catalogue_button ?? true);
  const [editable, setEditable] = useState<EditableFields>(template?.editable_fields ?? DEFAULT_EDITABLE);
  const [images, setImages] = useState<string[]>(template?.image_paths ?? []);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [uploading, setUploading] = useState(false);
  const [sampleKey, setSampleKey] = useState<keyof typeof SAMPLES>("full");
  const [withOffer, setWithOffer] = useState(true);
  const focused = useRef<{ key: CopyKey; el: HTMLInputElement | HTMLTextAreaElement } | null>(null);
  const preview = useCreativeUrl(v.image_slot === "fixed" ? images[0] : null);
  const set = (k: keyof typeof v, val: string) => setV((s) => ({ ...s, [k]: val }));

  const baseLang = langs[0];
  const cur = copy[tab] ?? EMPTY_COPY;
  const setCopyField = (k: CopyKey, val: string) => setCopy((s) => ({ ...s, [tab]: { ...(s[tab] ?? EMPTY_COPY), [k]: val } }));

  const sample = SAMPLES[sampleKey];
  const filled = useMemo(() => {
    const base = copy[baseLang] ?? EMPTY_COPY;
    const variants = Object.fromEntries(langs.slice(1).map((l) => [l, copy[l] ?? EMPTY_COPY]));
    return fillCopy({ ...base, languages: langs, variants }, tab, factsFor(sample.product, sample.brand, sample.city, withOffer ? SAMPLE_OFFER : null));
  }, [copy, langs, baseLang, tab, sample, withOffer]);
  const phrase = v.consent_phrase.trim();
  const own = cleanQuestions(copy[tab]?.quick_replies);
  const questionsShown = own.length ? own : cleanQuestions(copy[baseLang]?.quick_replies);
  const phraseOkIn = (l: Lang) => phrase.length > 0 && (copy[l]?.prefilled_text ?? "").toLowerCase().includes(phrase.toLowerCase());

  function insert(token: string) {
    const f = focused.current;
    if (!f) {
      toast.info("Click into the headline, ad text or message first");
      return;
    }
    const value = (copy[tab] ?? EMPTY_COPY)[f.key];
    const start = f.el.selectionStart ?? value.length;
    const end = f.el.selectionEnd ?? start;
    const next = token === "[]" ? `${value.slice(0, start)}[${value.slice(start, end)}]${value.slice(end)}` : value.slice(0, start) + token + value.slice(end);
    setCopyField(f.key, next);
    const caret = token === "[]" ? end + 2 : start + token.length;
    requestAnimationFrame(() => {
      f.el.focus();
      f.el.setSelectionRange(caret, caret);
    });
  }

  const payload = (paths: string[]) => {
    const base = copy[baseLang] ?? EMPTY_COPY;
    return {
      name: v.name,
      status: v.status,
      goal: v.goal,
      audience,
      categories: v.categories.split(",").map((x) => x.trim()).filter(Boolean),
      season_start: v.season_start || null,
      season_end: v.season_end || null,
      image_slot: v.image_slot,
      consent_phrase: phrase,
      greeting: v.greeting,
      quick_replies: cleanQuestions(base.quick_replies),
      default_targeting: { ...(template?.default_targeting ?? { radius_km: 15 }), age_min: Number(v.age_min) || 21 },
      headline: base.headline,
      body: base.body,
      prefilled_text: base.prefilled_text,
      languages: langs,
      variants: Object.fromEntries(
        langs.slice(1).map((l) => [l, { ...(copy[l] ?? EMPTY_COPY), quick_replies: cleanQuestions(copy[l]?.quick_replies) }]),
      ),
      editable_fields: editable,
      image_paths: paths,
    };
  };
  const save = useRpc(
    async (paths: string[]) => {
      const saved = unwrap(await supabase.rpc("sysadmin_upsert_ad_template", { p_id: id as string, p_template: payload(paths) as unknown as Json }) /* null creates */) as string;
      unwrap(await supabase.rpc("sysadmin_set_catalogue_button", { p_template: saved, p_on: button }));
      return saved;
    },
    {
      invalidate: [KEY],
      success: () => (id ? "Template saved" : "Template created"),
      onSuccess: (newId) => setId(newId),
      onError: (e) => e.field && setErrors({ [e.field.startsWith("variant_") ? "copy" : e.field]: e.message }),
    },
  );

  const validate = () => {
    const next: Record<string, string> = {};
    if (!v.name.trim()) next.name = "Required";
    if (!phrase) next.consent_phrase = "Required";
    else if (/[{}[\]]/.test(phrase)) next.consent_phrase = "The consent line can't hold placeholders or brackets";
    for (const l of langs) {
      const c = copy[l] ?? EMPTY_COPY;
      const label = tr(`adLanguage.${l}`);
      if (!c.headline.trim() || !c.body.trim() || !c.prefilled_text.trim()) {
        next.copy = `${label}: headline, ad text and message are all required`;
        setTab(l);
        break;
      }
      const bad = unknownPlaceholders(`${c.headline} ${c.body} ${c.prefilled_text}`);
      if (bad.length) {
        next.copy = `${label}: unknown placeholder {${bad[0]}}`;
        setTab(l);
        break;
      }
      if (!phraseOkIn(l)) {
        next.copy = `${label}: the message must contain the consent line “${phrase}”`;
        setTab(l);
        break;
      }
      const asked = cleanQuestions(c.quick_replies);
      if (v.greeting === "questions" && (l === baseLang || asked.length)) {
        const wrong = !asked.length
          ? "add at least one question"
          : !asked[0].toLowerCase().includes(phrase.toLowerCase())
            ? `the first question must contain the consent line “${phrase}”`
            : null;
        if (wrong) {
          next.quick_replies = `${label}: ${wrong}`;
          setTab(l);
          break;
        }
      }
    }
    if (!(Number(v.age_min) >= 18 && Number(v.age_min) <= 65)) next.age_min = "Between 18 and 65";
    if (Boolean(v.season_start) !== Boolean(v.season_end)) next.season = "Give both a start and an end, or neither";
    if (v.status === "active" && v.image_slot === "fixed" && images.length === 0) next.status = "Add at least one image before making it active";
    setErrors(next);
    return Object.keys(next).length === 0;
  };

  async function upload(files: FileList | null) {
    if (!files?.length || !id) return;
    setUploading(true);
    try {
      const added: string[] = [];
      for (const f of Array.from(files)) {
        if (!["image/jpeg", "image/png"].includes(f.type)) throw new Error(`${f.name}: use a JPG or PNG`);
        if (f.size > 8 * 1024 * 1024) throw new Error(`${f.name}: larger than 8 MB`);
        const path = `templates/${id}/${Date.now()}-${f.name.replace(/[^a-zA-Z0-9._-]+/g, "-").slice(-60)}`;
        const { error } = await supabase.storage.from(BUCKET).upload(path, f, { contentType: f.type });
        if (error) throw new Error(error.message);
        added.push(path);
      }
      const next = [...images, ...added].slice(0, 4);
      setImages(next);
      await save.mutateAsync(next);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Upload failed");
    } finally {
      setUploading(false);
    }
  }

  async function removeImage(path: string) {
    const next = images.filter((p) => p !== path);
    setImages(next);
    await save.mutateAsync(next).catch(() => undefined);
    await supabase.storage.from(BUCKET).remove([path]);
    qc.invalidateQueries({ queryKey: ["ad-creative", path] });
  }

  function toggleLang(l: Lang, on: boolean) {
    if (on) {
      setLangs((s) => [...s, l]);
      setCopy((s) => ({ ...s, [l]: s[l] ?? { ...EMPTY_COPY, prefilled_text: copy[baseLang]?.prefilled_text ?? "" } }));
      setTab(l);
    } else if (langs.length > 1) {
      const next = langs.filter((x) => x !== l);
      setLangs(next);
      if (tab === l) setTab(next[0]);
    }
  }

  const copyField = (k: CopyKey, label: string, hint: string | undefined, multiline: boolean) => {
    const common = {
      id: `tpl-${k}`,
      value: cur[k],
      onFocus: (e: FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => (focused.current = { key: k, el: e.currentTarget }),
      onChange: (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setCopyField(k, e.target.value),
      lang: tab === "hi" ? "hi" : "en",
    };
    return (
      <Field label={label} htmlFor={`tpl-${k}`} hint={hint}>
        {multiline ? <Textarea {...common} rows={k === "body" ? 4 : 2} /> : <Input {...common} />}
      </Field>
    );
  };

  return (
    <Sheet open onOpenChange={(o) => !o && onClose()} title={template ? `Edit ${template.name}` : "New ad template"} className="max-w-4xl">
      <div className="grid gap-3 rounded-2xl border border-border bg-surface-muted/50 p-3">
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <span className="font-medium">Preview with</span>
          <NativeSelect aria-label="Sample company" value={sampleKey} onChange={(e) => setSampleKey(e.target.value as keyof typeof SAMPLES)} className="h-9 w-auto">
            {Object.entries(SAMPLES).map(([k, s]) => (
              <option key={k} value={k}>{s.brand}: {s.label}</option>
            ))}
          </NativeSelect>
          <label className="inline-flex items-center gap-2">
            <Switch checked={withOffer} onCheckedChange={setWithOffer} aria-label="Include a sample offer" /> Offer
          </label>
          <span className="text-xs text-muted-foreground">{tr(`adLanguage.${tab}`)}</span>
        </div>
        <AdPreview
          headline={filled.headline || "Headline"}
          body={filled.body || "Ad copy"}
          prefilledText={filled.prefilled_text}
          imageUrl={preview.data}
          consentPhrase={phraseOkIn(tab) ? phrase : null}
          questions={v.greeting === "questions" ? questionsShown : null}
          catalogueButton={button}
        />
        {filled.missing.length > 0 && (
          <p className="text-xs text-warning">
            This sample has no {filled.missing.map((m) => `{${m}}`).join(", ")}, so the template won&apos;t be suggested to companies like it. Put the
            sentence in [square brackets] to make it optional.
          </p>
        )}
        {filled.headline.length > HEADLINE_MAX && (
          <p className="text-xs text-warning">
            Filled headline is {filled.headline.length} characters; over {HEADLINE_MAX}, the template is skipped for that company.
          </p>
        )}
      </div>

      <form
        className="grid gap-5"
        onSubmit={(e) => {
          e.preventDefault();
          if (validate()) save.mutate(images);
        }}
      >
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Name" htmlFor="tpl-name" error={errors.name} hint="For the console, e.g. “Kirana distributor rates”" className="sm:col-span-2">
            <Input id="tpl-name" value={v.name} onChange={(e) => set("name", e.target.value)} />
          </Field>
          <Field label="Status" htmlFor="tpl-status" error={errors.status} hint="Only active templates are suggested">
            <NativeSelect id="tpl-status" value={v.status} onChange={(e) => set("status", e.target.value)}>
              <option value="draft">Draft</option>
              <option value="active">Active</option>
              <option value="archived">Archived</option>
            </NativeSelect>
          </Field>
        </div>

        <fieldset className="grid gap-4 rounded-2xl border border-border p-4">
          <legend className="px-1 text-sm font-semibold">Who it&apos;s for</legend>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Goal" htmlFor="tpl-goal">
              <NativeSelect id="tpl-goal" value={v.goal} onChange={(e) => set("goal", e.target.value)}>
                {GOALS.map((g) => (
                  <option key={g} value={g}>{tr(`adGoal.${g}`)}</option>
                ))}
              </NativeSelect>
            </Field>
            <Field label="Product categories" htmlFor="tpl-cats" hint="Comma separated, as in catalogues, e.g. Spices, Edible oil. Empty suits any.">
              <Input id="tpl-cats" value={v.categories} onChange={(e) => set("categories", e.target.value)} />
            </Field>
          </div>
          <div className="grid gap-2">
            <span className="text-sm font-medium">Buyer types</span>
            <div className="flex flex-wrap gap-x-4 gap-y-2">
              {AUDIENCES.map((a) => (
                <label key={a} className="inline-flex items-center gap-2 text-sm">
                  <Checkbox
                    checked={audience.includes(a)}
                    onCheckedChange={(on) => setAudience((s) => (on ? [...s, a] : s.filter((x) => x !== a)))}
                  />
                  {tr(`adAudience.${a}`)}
                </label>
              ))}
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Season" htmlFor="tpl-season-start" error={errors.season} hint="Optional. MM-DD, e.g. 09-01 to 11-15. Suggested only in season.">
              <div className="flex items-center gap-2">
                <Input id="tpl-season-start" placeholder="09-01" value={v.season_start} onChange={(e) => set("season_start", e.target.value)} className="w-28" />
                <span className="text-muted-foreground">to</span>
                <Input aria-label="Season end" placeholder="11-15" value={v.season_end} onChange={(e) => set("season_end", e.target.value)} className="w-28" />
              </div>
            </Field>
            <Field label="Youngest age to show it to" htmlFor="tpl-age" error={errors.age_min} hint="18 to 65. Older suits distributors.">
              <Input id="tpl-age" type="number" min={18} max={65} value={v.age_min} onChange={(e) => set("age_min", e.target.value)} className="w-28" />
            </Field>
            <Field label="Image" htmlFor="tpl-slot">
              <NativeSelect id="tpl-slot" value={v.image_slot} onChange={(e) => set("image_slot", e.target.value)}>
                <option value="product_photo">The manufacturer&apos;s product photo</option>
                <option value="fixed">Images uploaded here</option>
              </NativeSelect>
            </Field>
          </div>
        </fieldset>

        <fieldset className="grid gap-4 rounded-2xl border border-border p-4">
          <legend className="px-1 text-sm font-semibold">Copy</legend>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <span className="text-sm font-medium">Languages</span>
            {LANGUAGES.map((l) => (
              <label key={l} className="inline-flex items-center gap-2 text-sm">
                <Checkbox checked={langs.includes(l)} onCheckedChange={(on) => toggleLang(l, Boolean(on))} disabled={langs.length === 1 && langs[0] === l} />
                {tr(`adLanguage.${l}`)}
              </label>
            ))}
          </div>
          <div role="tablist" aria-label="Language" className="inline-flex w-fit gap-1 rounded-xl border border-border bg-surface-muted p-1">
            {langs.map((l, i) => (
              <button
                key={l}
                type="button"
                role="tab"
                aria-selected={tab === l}
                onClick={() => setTab(l)}
                className={cn(
                  "h-8 rounded-lg px-3 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground",
                  tab === l && "bg-surface text-foreground shadow-sm",
                )}
              >
                {tr(`adLanguage.${l}`)}
                {i === 0 && <span className="ml-1 text-xs text-muted-foreground">(main)</span>}
              </button>
            ))}
          </div>

          <div className="grid gap-2">
            <span className="flex items-center gap-1.5 text-sm font-medium">
              <Braces className="size-4 text-accent" aria-hidden /> Insert
            </span>
            <div className="flex flex-wrap gap-1.5">
              {PLACEHOLDERS.map((p) => (
                <button
                  key={p}
                  type="button"
                  title={PLACEHOLDER_HELP[p]}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => insert(`{${p}}`)}
                  className="rounded-lg border border-border bg-surface px-2 py-1 font-mono text-xs hover:border-accent hover:text-accent"
                >
                  {`{${p}}`}
                </button>
              ))}
              <button
                type="button"
                title="Make the selected text optional: it is dropped when a value inside is missing"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => insert("[]")}
                className="rounded-lg border border-dashed border-border bg-surface px-2 py-1 font-mono text-xs hover:border-accent hover:text-accent"
              >
                [optional]
              </button>
            </div>
          </div>

          {copyField("headline", "Headline", `${cur.headline.length} characters before filling; aim for ${HEADLINE_MAX} after`, false)}
          {copyField("body", "Ad text", undefined, true)}
          {copyField("prefilled_text", "Message WhatsApp fills in for the buyer", "Fixed for manufacturers. Must contain the consent line.", true)}
          {errors.copy && (
            <p className="text-xs text-danger" role="alert">
              {errors.copy}
            </p>
          )}
          <Field
            label="Consent line"
            htmlFor="tpl-consent"
            error={errors.consent_phrase}
            hint="Words in every language's message that ask for offers. A buyer who sends them is opted in to offers; one who deletes them is not."
          >
            <Input id="tpl-consent" value={v.consent_phrase} onChange={(e) => set("consent_phrase", e.target.value)} aria-invalid={!phraseOkIn(tab)} />
          </Field>
          <Field label="When the chat opens" htmlFor="tpl-greeting" hint="Meta allows one or the other in an ad, not both.">
            <NativeSelect id="tpl-greeting" value={v.greeting} onChange={(e) => set("greeting", e.target.value)}>
              <option value="prefilled">Fill in the message for the buyer</option>
              <option value="questions">Show questions to tap</option>
            </NativeSelect>
          </Field>
          {v.greeting === "prefilled" && (
            <label className="flex items-start gap-2 text-sm">
              <Checkbox checked={button} onCheckedChange={(c) => setButton(c === true)} />
              <span>
                Add a “View catalogue” button
                <span className="block text-xs text-muted-foreground">Shown only for manufacturers whose WhatsApp catalogue is connected and has a product in stock. Others launch without it.</span>
              </span>
            </label>
          )}
          {v.greeting === "questions" && (
            <Field
              label={`Questions to tap, ${tr(`adLanguage.${tab}`)}`}
              htmlFor="tpl-qr"
              error={errors.quick_replies}
              hint={`One per line, up to three. The first must contain the consent line, for example “Send me rates and offers”: tapping it opts the buyer in, tapping another does not.${tab === baseLang ? "" : " Leave empty to use the main language's."}`}
            >
              <Textarea
                id="tpl-qr"
                rows={3}
                lang={tab === "hi" ? "hi" : "en"}
                value={(cur.quick_replies ?? []).join("\n")}
                onChange={(e) => setCopy((s) => ({ ...s, [tab]: { ...(s[tab] ?? EMPTY_COPY), quick_replies: e.target.value.split("\n").slice(0, 3) } }))}
              />
            </Field>
          )}
        </fieldset>

        <fieldset className="grid gap-3 rounded-2xl border border-border p-4">
          <legend className="px-1 text-sm font-semibold">What manufacturers may change</legend>
          <p className="text-xs text-muted-foreground">The WhatsApp message and its consent line are never editable.</p>
          <div className="grid gap-3 sm:grid-cols-2">
            {(Object.keys(EDITABLE_LABEL) as EditableKey[]).map((k) => {
              const on = Boolean(editable[k]);
              return (
                <div key={k} className="flex items-center gap-3">
                  <label className="inline-flex min-w-24 items-center gap-2 text-sm">
                    <Checkbox
                      checked={on}
                      onCheckedChange={(c) =>
                        setEditable((s) => {
                          const next = { ...s };
                          if (c) next[k] = k === "image" ? {} : { max_length: DEFAULT_EDITABLE[k]?.max_length };
                          else delete next[k];
                          return next;
                        })
                      }
                    />
                    {EDITABLE_LABEL[k]}
                  </label>
                  {on && k !== "image" && (
                    <Input
                      type="number"
                      aria-label={`${EDITABLE_LABEL[k]} maximum length`}
                      min={1}
                      max={EDITABLE_CAP[k]}
                      value={editable[k]?.max_length ?? ""}
                      onChange={(e) => setEditable((s) => ({ ...s, [k]: { max_length: Math.min(EDITABLE_CAP[k], Number(e.target.value) || 1) } }))}
                      className="h-9 w-24"
                    />
                  )}
                  {on && k !== "image" && <span className="text-xs text-muted-foreground">characters max</span>}
                </div>
              );
            })}
          </div>
          {errors.editable_fields && <p className="text-xs text-danger">{errors.editable_fields}</p>}
        </fieldset>

        {v.image_slot === "fixed" && (
          <div className="grid gap-2">
            <p className="text-sm font-medium">Images</p>
            {!id ? (
              <p className="text-xs text-muted-foreground">Save the template first, then add images. One ad is made per image (up to 4) so Meta can test them.</p>
            ) : (
              <>
                <div className="flex flex-wrap gap-2">
                  {images.map((p) => (
                    <ImageThumb key={p} path={p} onRemove={() => removeImage(p)} />
                  ))}
                  {images.length < 4 && (
                    <label className="grid size-24 cursor-pointer place-items-center rounded-xl border border-dashed border-border text-xs text-muted-foreground hover:bg-surface-muted">
                      <span className="grid place-items-center gap-1">
                        <ImagePlus className="size-5" aria-hidden />
                        {uploading ? "Uploading…" : "Add image"}
                      </span>
                      <input type="file" accept="image/jpeg,image/png" multiple className="sr-only" disabled={uploading} onChange={(e) => upload(e.target.files)} />
                    </label>
                  )}
                </div>
                <p className="text-xs text-muted-foreground">JPG or PNG, up to 8 MB. Square 1080 × 1080 works across feeds and stories.</p>
              </>
            )}
          </div>
        )}

        <div className="sticky bottom-0 -mx-1 flex justify-end gap-2 border-t border-border bg-surface/95 px-1 py-3 backdrop-blur">
          <Button type="button" variant="outline" onClick={onClose}>
            Close
          </Button>
          <Button type="submit" loading={save.isPending && !uploading}>
            {id ? "Save template" : "Create template"}
          </Button>
        </div>
      </form>
    </Sheet>
  );
}

function ImageThumb({ path, onRemove }: { path: string; onRemove: () => void }) {
  const url = useCreativeUrl(path);
  return (
    <div className="relative size-24 overflow-hidden rounded-xl border border-border bg-surface-muted">
      {url.data && (
        // eslint-disable-next-line @next/next/no-img-element -- short lived signed URL
        <img src={url.data} alt="" className="size-full object-cover" />
      )}
      <button
        type="button"
        onClick={onRemove}
        className="absolute right-1 top-1 rounded bg-black/60 p-1 text-white hover:bg-black/80"
        aria-label="Remove image"
      >
        <Trash2 className="size-3" aria-hidden />
      </button>
    </div>
  );
}

type Perf = {
  template_id: string;
  template_name: string;
  status: string;
  goal: string;
  campaigns: number;
  manufacturers: number;
  enough_data: boolean;
  spend_paise: number | null;
  conversations: number | null;
  qualified: number | null;
  orders: number | null;
  cost_per_conversation_paise: number | null;
  cost_per_qualified_paise: number | null;
  cost_per_order_paise: number | null;
};

/** Results per template, to retire weak ones. Aggregates only; under 3 campaigns shows no numbers. */
function TemplateResults({ templates }: { templates: AdTemplate[] }) {
  const supabase = getSupabaseBrowser();
  const [category, setCategory] = useState("");
  const [applied, setApplied] = useState("");
  const perf = useQuery({
    queryKey: qk.system("template-performance", { category: applied }),
    queryFn: async () =>
      (unwrap(await supabase.rpc("template_performance", { p_category: applied || undefined })) ?? []) as unknown as Perf[],
  });
  const archive = useRpc(
    async (t: AdTemplate) =>
      unwrap(await supabase.rpc("sysadmin_upsert_ad_template", { p_id: t.id, p_template: { ...t, status: "archived" } as unknown as Json })),
    { invalidate: [KEY, qk.system("template-performance", { category: applied })], success: (_d, t) => `${t.name} archived` },
  );
  const byId = new Map(templates.map((t) => [t.id, t]));
  const money = (v: number | null) => (v == null ? "–" : formatINR(v, { whole: true }));
  return (
    <section className="grid gap-3" aria-labelledby="tpl-results">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="tpl-results" className="font-display text-lg font-semibold">Results by template</h2>
          <p className="text-sm text-muted-foreground">
            Across all manufacturers, from campaigns that have spent. Numbers show once a template has 3 such campaigns. The shortlist
            favours templates that bring qualified leads cheaply.
          </p>
        </div>
        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            setApplied(category.trim());
          }}
        >
          <Field label="Category" htmlFor="perf-cat">
            <Input id="perf-cat" placeholder="All categories" value={category} onChange={(e) => setCategory(e.target.value)} className="w-48" />
          </Field>
          <Button type="submit" variant="outline">Show</Button>
        </form>
      </div>
      <Card className="overflow-hidden p-0">
        <Table className="min-w-[860px]">
          <THead>
            <TR>
              <TH className="min-w-52">Template</TH>
              <TH>Campaigns</TH>
              <TH className="text-right">Spend</TH>
              <TH className="text-right">Per conversation</TH>
              <TH className="text-right">Per qualified lead</TH>
              <TH className="text-right">Per order</TH>
              <TH />
            </TR>
          </THead>
          <TBody>
            {(perf.data ?? []).map((r) => {
              const t = byId.get(r.template_id);
              return (
                <TR key={r.template_id}>
                  <TD>
                    <div className="font-medium">{r.template_name}</div>
                    <div className="text-xs text-muted-foreground">
                      {tr(`adGoal.${r.goal}`)} · <span className="capitalize">{r.status}</span>
                    </div>
                  </TD>
                  <TD className="tabular whitespace-nowrap">
                    {formatNumber(r.campaigns)}
                    {r.enough_data ? ` · ${r.manufacturers} brand${r.manufacturers === 1 ? "" : "s"}` : ""}
                  </TD>
                  {r.enough_data ? (
                    <>
                      <TD className="tabular text-right">{money(r.spend_paise)}</TD>
                      <TD className="tabular text-right">{money(r.cost_per_conversation_paise)}</TD>
                      <TD className="tabular text-right">{money(r.cost_per_qualified_paise)}</TD>
                      <TD className="tabular text-right">{money(r.cost_per_order_paise)}</TD>
                    </>
                  ) : (
                    <TD colSpan={4} className="text-right text-xs text-muted-foreground">
                      Not enough data yet ({r.campaigns} of 3 campaigns)
                    </TD>
                  )}
                  <TD className="text-right">
                    {t && r.status === "active" && (
                      <Button size="sm" variant="ghost" loading={archive.isPending && archive.variables?.id === t.id} onClick={() => archive.mutate(t)}>
                        Retire
                      </Button>
                    )}
                  </TD>
                </TR>
              );
            })}
          </TBody>
        </Table>
      </Card>
      {perf.error && <ErrorState error={perf.error} onRetry={() => perf.refetch()} />}
    </section>
  );
}
