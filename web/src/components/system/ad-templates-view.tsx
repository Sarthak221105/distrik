"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ImagePlus, LayoutTemplate, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { EmptyState, ErrorState, LoadingSkeleton, PageHeader } from "@/components/domain/states";
import { AdPreview } from "@/components/domain/ads";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Sheet } from "@/components/ui/dialog";
import { Field, Input, NativeSelect, Textarea } from "@/components/ui/input";
import { getSupabaseBrowser } from "@/lib/supabase/client";
import { unwrap } from "@/lib/errors";
import { qk } from "@/lib/query-keys";
import { formatDate } from "@/lib/format";
import { useRpc } from "@/hooks/use-rpc";

const KEY = qk.system("ad-templates");
const BUCKET = "ad-creatives";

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
};

const STATUS_TONE: Record<string, BadgeTone> = { draft: "neutral", active: "success", archived: "outline" };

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
  return (
    <div className="grid gap-6">
      <PageHeader
        back={
          <Link href="/system/ads" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:underline">
            <ArrowLeft className="size-3" aria-hidden /> Ads
          </Link>
        }
        title="Ad templates"
        description="Tested Click to WhatsApp ads. Each has a headline, copy, images and the message WhatsApp fills in for the buyer, which must include the line asking for rates and offers."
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
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {list.data!.map((t) => (
            <TemplateCard key={t.id} t={t} onEdit={() => setEditing(t)} />
          ))}
        </div>
      )}
      {editing && <TemplateEditor key={editing === "new" ? "new" : editing.id} template={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function TemplateCard({ t, onEdit }: { t: AdTemplate; onEdit: () => void }) {
  const img = useCreativeUrl(t.image_paths[0]);
  return (
    <Card className="flex flex-col overflow-hidden">
      {img.data ? (
        // eslint-disable-next-line @next/next/no-img-element -- short lived signed URL
        <img src={img.data} alt="" className="aspect-[2/1] w-full object-cover" />
      ) : (
        <div className="grid aspect-[2/1] place-items-center bg-surface-muted text-xs text-muted-foreground">No image</div>
      )}
      <div className="grid flex-1 gap-1 p-4">
        <div className="flex items-center justify-between gap-2">
          <span className="font-medium">{t.name}</span>
          <Badge tone={STATUS_TONE[t.status] ?? "neutral"} className="capitalize">{t.status}</Badge>
        </div>
        <p className="text-sm">{t.headline}</p>
        <p className="line-clamp-2 text-xs text-muted-foreground">“{t.prefilled_text}”</p>
        <p className="text-xs text-muted-foreground">
          {t.image_paths.length} image{t.image_paths.length === 1 ? "" : "s"} · {t.languages.join(", ")} · updated {formatDate(t.updated_at)}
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

function TemplateEditor({ template, onClose }: { template: AdTemplate | null; onClose: () => void }) {
  const supabase = getSupabaseBrowser();
  const qc = useQueryClient();
  const [id, setId] = useState<string | null>(template?.id ?? null);
  const [v, setV] = useState({
    name: template?.name ?? "",
    headline: template?.headline ?? "",
    body: template?.body ?? "",
    prefilled_text: template?.prefilled_text ?? "Hi, please send me distributor rates and offers",
    consent_phrase: template?.consent_phrase ?? "send me distributor rates and offers",
    languages: (template?.languages ?? ["en"]).join(", "),
    status: template?.status ?? "draft",
  });
  const [images, setImages] = useState<string[]>(template?.image_paths ?? []);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [uploading, setUploading] = useState(false);
  const preview = useCreativeUrl(images[0]);
  const set = (k: keyof typeof v, val: string) => setV((s) => ({ ...s, [k]: val }));
  const phraseOk = v.consent_phrase.trim().length > 0 && v.prefilled_text.toLowerCase().includes(v.consent_phrase.trim().toLowerCase());

  const payload = (paths: string[]) => ({
    ...v,
    languages: v.languages.split(",").map((x) => x.trim()).filter(Boolean),
    image_paths: paths,
  });
  const save = useRpc(
    async (paths: string[]) => unwrap(await supabase.rpc("sysadmin_upsert_ad_template", { p_id: id as string, p_template: payload(paths) }) /* null creates */) as string,
    {
      invalidate: [KEY],
      success: () => (id ? "Template saved" : "Template created. You can add images now."),
      onSuccess: (newId) => setId(newId),
      onError: (e) => e.field && setErrors({ [e.field]: e.message }),
    },
  );

  const validate = () => {
    const next: Record<string, string> = {};
    if (!v.name.trim()) next.name = "Required";
    if (!v.headline.trim()) next.headline = "Required";
    else if (v.headline.length > 40) next.headline = "Keep it under 40 characters so it is not cut off";
    if (!v.body.trim()) next.body = "Required";
    if (!v.consent_phrase.trim()) next.consent_phrase = "Required";
    else if (!phraseOk) next.consent_phrase = "This line must appear in the prefilled message";
    if (v.status === "active" && images.length === 0 && id) next.status = "Add at least one image before making it active";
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

  return (
    <Sheet open onOpenChange={(o) => !o && onClose()} title={template ? `Edit ${template.name}` : "New ad template"} className="max-w-3xl">
      <AdPreview headline={v.headline || "Headline"} body={v.body || "Ad copy"} prefilledText={v.prefilled_text} imageUrl={preview.data} consentPhrase={phraseOk ? v.consent_phrase : null} />
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (validate()) save.mutate(images);
        }}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name" htmlFor="tpl-name" error={errors.name} hint="For the console, e.g. “Kirana distributor rates”">
            <Input id="tpl-name" value={v.name} onChange={(e) => set("name", e.target.value)} />
          </Field>
          <Field label="Status" htmlFor="tpl-status" error={errors.status} hint="Only active templates can be used for new campaigns">
            <NativeSelect id="tpl-status" value={v.status} onChange={(e) => set("status", e.target.value)}>
              <option value="draft">Draft</option>
              <option value="active">Active</option>
              <option value="archived">Archived</option>
            </NativeSelect>
          </Field>
        </div>
        <Field label="Headline" htmlFor="tpl-headline" error={errors.headline} hint={`${v.headline.length}/40`}>
          <Input id="tpl-headline" value={v.headline} onChange={(e) => set("headline", e.target.value)} />
        </Field>
        <Field label="Ad copy" htmlFor="tpl-body" error={errors.body}>
          <Textarea id="tpl-body" value={v.body} onChange={(e) => set("body", e.target.value)} />
        </Field>
        <Field label="Message WhatsApp fills in for the buyer" htmlFor="tpl-prefilled" error={errors.prefilled_text}>
          <Textarea id="tpl-prefilled" value={v.prefilled_text} onChange={(e) => set("prefilled_text", e.target.value)} />
        </Field>
        <Field
          label="Consent line"
          htmlFor="tpl-consent"
          error={errors.consent_phrase}
          hint="Words in the message that ask for offers. A buyer who sends them is opted in to offers; one who deletes them is not."
        >
          <Input id="tpl-consent" value={v.consent_phrase} onChange={(e) => set("consent_phrase", e.target.value)} aria-invalid={!phraseOk} />
        </Field>
        <Field label="Languages" htmlFor="tpl-langs" hint="Comma separated codes, e.g. en, hi">
          <Input id="tpl-langs" value={v.languages} onChange={(e) => set("languages", e.target.value)} />
        </Field>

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
                  <label className="grid size-24 cursor-pointer place-items-center rounded-md border border-dashed border-border text-xs text-muted-foreground hover:bg-surface-muted">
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

        <div className="flex justify-end gap-2">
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
    <div className="relative size-24 overflow-hidden rounded-md border border-border bg-surface-muted">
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
