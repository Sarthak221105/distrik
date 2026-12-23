"use client";

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Loader2, RefreshCw, WandSparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PhotoThumb } from "@/components/manufacturer/product-photos";
import { useRpc } from "@/hooks/use-rpc";
import type { Tables } from "@/lib/database.types";
import { unwrap } from "@/lib/errors";
import { qk } from "@/lib/query-keys";
import { getSupabaseBrowser } from "@/lib/supabase/client";

type Product = Tables<"products">;
type Enhanced = { source_path: string; path: string; method: "cutout" | "framed"; state: "proposed" | "accepted" | "declined" };

export const isEnhanced = (path: string) => path.split("/")[2] === "enhanced";
export const originals = (paths: string[]) => paths.filter((p) => !isEnhanced(p));

/** The enhanced version of the current main photo; null while it is being made. */
export function enhancedOf(p: Pick<Product, "enhanced" | "image_paths">): Enhanced | null {
  const e = p.enhanced as Enhanced | null;
  return e?.path && e.source_path === originals(p.image_paths)[0] ? e : null;
}

/** Before and after of the main photo. The manufacturer decides. */
export function EnhancedPhoto({ product, onChange }: { product: Product; onChange: (p: Product) => void }) {
  const supabase = getSupabaseBrowser();
  const main = originals(product.image_paths)[0];
  const e = enhancedOf(product);
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    if (e || !main) return;
    const id = setTimeout(() => setWaited(true), 90_000);
    return () => clearTimeout(id);
  }, [e, main]);

  const load = async () => unwrap(await supabase.from("products").select("*").eq("id", product.id).single())!;
  const poll = useQuery({ queryKey: [...qk.products(), product.id, "enhanced", main], enabled: Boolean(main) && !e && !waited, refetchInterval: 3000, queryFn: load });
  useEffect(() => {
    if (poll.data && !e && enhancedOf(poll.data)) onChange(poll.data);
  }, [poll.data, e, onChange]);

  const done = { invalidate: [qk.products()], onSuccess: async () => onChange(await load()) };
  const decide = useRpc(async (use: boolean) => unwrap(await supabase.rpc("decide_enhanced_photo", { p_product: product.id, p_use: use })), {
    ...done, success: (_, use) => (use ? "Ads and your catalogue now use the clean photo" : "Your own photo stays"),
  });
  const again = useRpc(async () => unwrap(await supabase.rpc("request_enhance", { p_product: product.id })), { success: "Trying again. It takes up to a minute." });

  if (!main) return null;
  return (
    <section className="grid gap-3 rounded-2xl border border-border p-3" aria-label="Clean photo">
      <h3 className="flex items-center gap-1.5 text-sm font-medium"><WandSparkles className="size-4 text-accent" aria-hidden /> Clean photo for ads and your catalogue</h3>
      {!e ? (
        <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground" role="status">
          {waited ? "It is taking longer than usual." : <><Loader2 className="size-4 animate-spin" aria-hidden /> Cleaning up the main photo…</>}
          {waited && <Button type="button" size="sm" variant="outline" loading={again.isPending} onClick={() => { setWaited(false); again.mutate(); }}>Try again</Button>}
        </div>
      ) : (
        <>
          <div className="flex flex-wrap gap-4">
            {[["Before", main], ["After", e.path]].map(([label, path]) => (
              <figure key={label} className="grid gap-1">
                <PhotoThumb path={path} alt={`${product.name}, ${label.toLowerCase()}`} className="size-36 rounded-xl" />
                <figcaption className="text-center text-xs text-muted-foreground">{label}</figcaption>
              </figure>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">
            {e.method === "cutout"
              ? "The background was removed. The pack itself comes straight from your photo and is never redrawn."
              : "The background could not be removed safely, so your photo was framed as it is. A photo on a plain table or wall gives a cleaner result."}
          </p>
          <div className="flex flex-wrap gap-2">
            {e.state !== "accepted" && <Button type="button" size="sm" loading={decide.isPending && decide.variables === true} onClick={() => decide.mutate(true)}>Use this</Button>}
            {e.state !== "declined" && <Button type="button" size="sm" variant="outline" loading={decide.isPending && decide.variables === false} onClick={() => decide.mutate(false)}>Keep original</Button>}
            <Button type="button" size="sm" variant="ghost" loading={again.isPending} onClick={() => again.mutate()}><RefreshCw aria-hidden /> Make again</Button>
          </div>
        </>
      )}
    </section>
  );
}

/** One tap for many products. */
export function EnhancedBanner({ products }: { products: Product[] }) {
  const n = products.filter((p) => enhancedOf(p)?.state === "proposed").length;
  const all = useRpc(async () => unwrap(await getSupabaseBrowser().rpc("accept_all_enhanced_photos")), {
    invalidate: [qk.products()], success: (count) => `${count} clean photo${count === 1 ? "" : "s"} in use`,
  });
  if (!n) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-accent-soft px-4 py-3 text-sm">
      <span>{n} product{n === 1 ? " has" : "s have"} a clean photo ready. Open a product to compare it with yours.</span>
      <Button size="sm" loading={all.isPending} onClick={() => all.mutate()}>Use all {n}</Button>
    </div>
  );
}
