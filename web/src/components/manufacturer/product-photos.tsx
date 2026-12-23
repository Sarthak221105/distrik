"use client";

import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, Camera, CheckCircle2, ImagePlus, Loader2, PencilLine, ScanText, Trash2, TriangleAlert, XCircle } from "lucide-react";
import { toast } from "sonner";
import { useViewer } from "@/components/providers";
import { EnhancedPhoto, enhancedOf, originals } from "@/components/manufacturer/enhanced-photo";
import { safeFileName } from "@/components/manufacturer/files";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { useAdImage } from "@/hooks/use-ad-image";
import type { Tables } from "@/lib/database.types";
import { invokeFn } from "@/lib/edge";
import { RpcError, toAppError, unwrap } from "@/lib/errors";
import { MAX_PHOTOS, measure, photoError, photoWarning } from "@/lib/photo-check";
import { qk } from "@/lib/query-keys";
import { signedUrl } from "@/lib/storage";
import { getSupabaseBrowser } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

export type PhotoRead = { state: "reading" | "read" | "empty" | "failed" | "confirmed"; unsure?: string[]; problem?: string; retake?: string | null; pack_mrp_paise?: number | null };
type Product = Tables<"products">;

/** A product started from a photo that nobody has confirmed yet. */
export function photoDraft(p: Pick<Product, "photo_read"> | null | undefined): PhotoRead | null {
  const r = p?.photo_read as PhotoRead | null | undefined;
  return r && r.state !== "confirmed" ? r : null;
}

/** Looks at a photo in the browser: is it usable, is it clear, and a small copy for reading the pack. */
async function inspect(blob: Blob): Promise<{ error: string | null; warning: string | null; small: string | null }> {
  const early = photoError(blob);
  if (early) return { error: early, warning: null, small: null };
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(blob);
  } catch {
    return { error: "This file could not be opened as a photo", warning: null, small: null };
  }
  const error = photoError(blob, bmp);
  if (error) return { error, warning: null, small: null };
  const draw = (longest: number, byWidth = false) => {
    const scale = Math.min(1, longest / (byWidth ? bmp.width : Math.max(bmp.width, bmp.height)));
    const c = document.createElement("canvas");
    c.width = Math.round(bmp.width * scale);
    c.height = Math.round(bmp.height * scale);
    const x = c.getContext("2d", { willReadFrequently: byWidth })!;
    x.drawImage(bmp, 0, 0, c.width, c.height);
    return { c, x };
  };
  const { c, x } = draw(512, true);
  const rgba = x.getImageData(0, 0, c.width, c.height).data;
  const grey = new Uint8ClampedArray(c.width * c.height);
  for (let i = 0; i < grey.length; i++) grey[i] = 0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2];
  return { error: null, warning: photoWarning(measure(grey, c.width, c.height)), small: draw(1568).c.toDataURL("image/jpeg", 0.88).split(",")[1] };
}

const LONGEST = 2400; // more than twice what an ad shows, and light enough for the image worker

/** Very large phone photos are made smaller, the right way up. Others are kept as they are. */
async function fitForUpload(file: File): Promise<Blob> {
  const bmp = await createImageBitmap(file);
  const scale = LONGEST / Math.max(bmp.width, bmp.height);
  if (scale >= 1) return file;
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * scale);
  c.height = Math.round(bmp.height * scale);
  const x = c.getContext("2d")!;
  x.imageSmoothingQuality = "high";
  x.drawImage(bmp, 0, 0, c.width, c.height);
  return new Promise((resolve) => c.toBlob((b) => resolve(b ?? file), file.type, 0.93));
}

async function uploadPhoto(file: File, manufacturerId: string): Promise<string> {
  const path = `${manufacturerId}/products/${crypto.randomUUID()}-${safeFileName(file.name)}`;
  const { error } = await getSupabaseBrowser().storage.from("catalogues").upload(path, await fitForUpload(file), { contentType: file.type });
  if (error) throw new RpcError(toAppError(error));
  return path;
}

const readPack = (productId: string, image: string | null) =>
  invokeFn<{ state: PhotoRead["state"] }>("product-photo", { product_id: productId, image: image ?? undefined });

// ---------------------------------------------------------------------------
export function PhotoThumb({ path, alt, className }: { path: string | undefined; alt: string; className?: string }) {
  const url = useAdImage(path);
  return (
    <span className={cn("grid size-11 shrink-0 place-items-center overflow-hidden rounded-lg border border-border bg-surface-muted text-muted-foreground", className)}>
      {url.data ? (
        // eslint-disable-next-line @next/next/no-img-element -- short lived signed URL
        <img src={url.data} alt={alt} className="size-full object-cover" />
      ) : (
        <Camera className="size-4" aria-hidden />
      )}
    </span>
  );
}

/** Up to six photos of one product. The first is the one ads use. Each change saves at once. */
export function ProductPhotos({ product, onChange }: { product: Product; onChange: (p: Product) => void }) {
  const viewer = useViewer();
  const qc = useQueryClient();
  const [paths, setPaths] = useState<string[]>(originals(product.image_paths));
  const [busy, setBusy] = useState<string | null>(null);
  const [notes, setNotes] = useState<string[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const draft = photoDraft(product);

  async function save(next: string[]) {
    const before = paths;
    setPaths(next);
    // An accepted clean version stays first while its photo is still the main one.
    const clean = enhancedOf(product);
    const all = clean?.state === "accepted" && next[0] === clean.source_path ? [clean.path, ...next] : next;
    const { data, error } = await getSupabaseBrowser().from("products").update({ image_paths: all }).eq("id", product.id).select("*").single();
    if (error) {
      setPaths(before);
      throw new RpcError(toAppError(error));
    }
    onChange(data);
    qc.invalidateQueries({ queryKey: qk.products() });
  }
  const attempt = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    try {
      await fn();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "That did not work");
    } finally {
      setBusy(null);
    }
  };
  const move = (i: number, by: number) => {
    const next = [...paths];
    [next[i], next[i + by]] = [next[i + by], next[i]];
    void attempt("Saving…", () => save(next));
  };

  async function add(files: FileList | null) {
    if (!files?.length || !viewer.manufacturerId) return;
    const list = Array.from(files).slice(0, MAX_PHOTOS - paths.length);
    const said: string[] = files.length > list.length ? [`Only ${MAX_PHOTOS} photos per product; the rest were left out.`] : [];
    await attempt("Uploading…", async () => {
      const added: string[] = [];
      for (const f of list) {
        const r = await inspect(f);
        if (r.error) said.push(`${f.name}: ${r.error}`);
        else {
          if (r.warning) said.push(`${f.name}: ${r.warning}`);
          added.push(await uploadPhoto(f, viewer.manufacturerId!));
        }
      }
      if (added.length) await save([...paths, ...added]);
    });
    setNotes(said);
    if (input.current) input.current.value = "";
  }

  const reread = () =>
    attempt("Reading the pack…", async () => {
      const url = await signedUrl("catalogues", paths[0]);
      const small = url ? (await inspect(await (await fetch(url)).blob())).small : null;
      await readPack(product.id, small);
      onChange(unwrap(await getSupabaseBrowser().from("products").select("*").eq("id", product.id).single())!);
      qc.invalidateQueries({ queryKey: qk.products() });
    });

  return (
    <section className="grid gap-2" aria-label="Photos">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-medium">Photos</h3>
        <span className="text-xs text-muted-foreground" aria-live="polite">{busy ?? `${paths.length} of ${MAX_PHOTOS}`}</span>
      </div>
      <ul className="flex flex-wrap gap-3">
        {paths.map((p, i) => (
          <li key={p} className="grid gap-1">
            <div className="relative">
              <PhotoThumb path={p} alt={`${product.name}, photo ${i + 1}`} className="size-24 rounded-xl" />
              {i === 0 && <span className="absolute left-1 top-1 rounded bg-foreground/80 px-1.5 py-0.5 text-[10px] font-medium text-background">Main</span>}
            </div>
            <div className="flex justify-between">
              <IconButton label={`Move photo ${i + 1} left`} disabled={i === 0 || !!busy} onClick={() => move(i, -1)}><ArrowLeft aria-hidden /></IconButton>
              <IconButton label={`Move photo ${i + 1} right`} disabled={i === paths.length - 1 || !!busy} onClick={() => move(i, 1)}><ArrowRight aria-hidden /></IconButton>
              <IconButton label={`Remove photo ${i + 1}`} disabled={!!busy} onClick={() => attempt("Saving…", () => save(paths.filter((x) => x !== p)))}><Trash2 aria-hidden /></IconButton>
            </div>
          </li>
        ))}
        {paths.length < MAX_PHOTOS && (
          <li>
            <label className="grid size-24 cursor-pointer place-items-center rounded-xl border border-dashed border-border text-xs text-muted-foreground hover:bg-surface-muted">
              <span className="grid place-items-center gap-1"><ImagePlus className="size-5" aria-hidden /> Add</span>
              <input ref={input} type="file" accept="image/jpeg,image/png" multiple className="sr-only" disabled={!!busy} onChange={(e) => add(e.target.files)} />
            </label>
          </li>
        )}
      </ul>
      {notes.map((n) => (
        <p key={n} className="flex items-start gap-1.5 text-xs text-warning"><TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden /> {n}</p>
      ))}
      {draft && paths.length > 0 && (
        <div>
          <Button type="button" size="sm" variant="outline" disabled={!!busy} onClick={reread}><ScanText aria-hidden /> Read the pack again</Button>
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        {paths.length === 0 ? "Add a photo to run ads for this product. " : "Ads use the main photo. "}JPG or PNG, at least 800 × 800, up to 8 MB.
      </p>
      <EnhancedPhoto product={product} onChange={onChange} />
    </section>
  );
}

function IconButton({ label, ...props }: { label: string } & React.ComponentProps<typeof Button>) {
  return <Button type="button" size="icon" variant="ghost" className="size-7 [&_svg]:size-3.5" aria-label={label} {...props} />;
}

// ---------------------------------------------------------------------------
type Item = { key: string; name: string; step: "working" | "done" | "failed"; text: string; warning?: string | null };

/** One product per photo: each is checked, uploaded and read, and stays a draft until confirmed. */
export function AddProductDialog({
  open,
  onOpenChange,
  onManual,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onManual: () => void;
  onCreated: (ids: string[]) => void;
}) {
  const viewer = useViewer();
  const qc = useQueryClient();
  const [items, setItems] = useState<Item[]>([]);
  const [created, setCreated] = useState<string[]>([]);
  const working = items.some((i) => i.step === "working");
  const set = (key: string, patch: Partial<Item>) => setItems((s) => s.map((i) => (i.key === key ? { ...i, ...patch } : i)));

  async function one(file: File, key: string): Promise<string | null> {
    try {
      const r = await inspect(file);
      if (r.error) {
        set(key, { step: "failed", text: r.error });
        return null;
      }
      set(key, { text: "Uploading…", warning: r.warning });
      const path = await uploadPhoto(file, viewer.manufacturerId!);
      const id = unwrap(await getSupabaseBrowser().rpc("create_product_from_photo", { p_path: path })) as string;
      set(key, { text: "Reading the pack…" });
      // A failed read never loses the product: the same form opens, empty.
      const state = await readPack(id, r.small).then((x) => x.state, () => "failed" as const);
      set(key, { step: "done", text: state === "read" ? "Read. Check the details." : "Added. Fill in the details." });
      return id;
    } catch (e) {
      set(key, { step: "failed", text: e instanceof Error ? e.message : "This photo could not be added" });
      return null;
    }
  }

  async function start(files: FileList | null) {
    if (!files?.length || !viewer.manufacturerId) return;
    const queue = Array.from(files).slice(0, 30).map((file) => ({ file, key: crypto.randomUUID() }));
    setItems(queue.map((q) => ({ key: q.key, name: q.file.name, step: "working", text: "Checking…" })));
    const ids: string[] = [];
    const rest = [...queue];
    await Promise.all(
      Array.from({ length: 3 }, async () => {
        for (let q = rest.shift(); q; q = rest.shift()) {
          const id = await one(q.file, q.key);
          if (id) ids.push(id);
        }
      }),
    );
    await qc.invalidateQueries({ queryKey: qk.products() });
    setCreated(ids);
    if (queue.length === 1 && ids.length === 1) finish(ids);
  }

  function finish(ids: string[]) {
    setItems([]);
    setCreated([]);
    onOpenChange(false);
    if (ids.length) onCreated(ids);
  }

  return (
    <Dialog open={open} onOpenChange={(o) => (o ? onOpenChange(true) : !working && finish([]))}>
      <DialogContent title="Add products" description="Take one photo of each pack, front side. We read the label; you confirm the details and add your trade price.">
        {items.length === 0 ? (
          <div className="grid gap-3">
            <label className="grid cursor-pointer justify-items-center gap-2 rounded-2xl border border-dashed border-accent-bright/50 bg-accent-soft/40 p-8 text-center transition-colors hover:bg-accent-soft focus-within:ring-2 focus-within:ring-ring">
              <Camera className="size-7 text-accent" aria-hidden />
              <span className="font-medium">Choose photos</span>
              <span className="text-xs text-muted-foreground">One photo makes one product. JPG or PNG, at least 800 × 800, up to 8 MB each.</span>
              <input type="file" accept="image/jpeg,image/png" multiple className="sr-only" onChange={(e) => start(e.target.files)} />
            </label>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                onOpenChange(false);
                onManual();
              }}
            >
              <PencilLine aria-hidden /> Type it in instead
            </Button>
          </div>
        ) : (
          <div className="grid gap-4">
            <ul className="grid max-h-80 gap-2 overflow-y-auto" aria-live="polite">
              {items.map((i) => (
                <li key={i.key} className="grid gap-1 rounded-xl border border-border px-3 py-2 text-sm">
                  <span className="flex items-center gap-2">
                    {i.step === "working" ? (
                      <Loader2 className="size-4 shrink-0 animate-spin text-accent" aria-hidden />
                    ) : i.step === "done" ? (
                      <CheckCircle2 className="size-4 shrink-0 text-success" aria-hidden />
                    ) : (
                      <XCircle className="size-4 shrink-0 text-danger" aria-hidden />
                    )}
                    <span className="min-w-0 flex-1 truncate">{i.name}</span>
                  </span>
                  <span className={cn("text-xs", i.step === "failed" ? "text-danger" : "text-muted-foreground")}>{i.text}</span>
                  {i.warning && <span className="text-xs text-warning">{i.warning}</span>}
                </li>
              ))}
            </ul>
            {!working && (
              <div className="flex flex-wrap justify-end gap-2">
                <Button type="button" variant="outline" onClick={() => setItems([])}>Add more photos</Button>
                <Button type="button" disabled={!created.length} onClick={() => finish(created)}>
                  Confirm {created.length} product{created.length === 1 ? "" : "s"}
                </Button>
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
