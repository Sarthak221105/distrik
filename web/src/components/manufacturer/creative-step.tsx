"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, Check, Clapperboard, Loader2, Sparkles, TriangleAlert, WandSparkles } from "lucide-react";
import { toast } from "sonner";
import { type AdCreative, CreativeBadges, CreativeMedia } from "@/components/domain/creatives";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { adImageBucket } from "@/hooks/use-ad-image";
import type { Tables } from "@/lib/database.types";
import { invokeFn } from "@/lib/edge";
import { RpcError, toAppError, unwrap } from "@/lib/errors";
import { signedUrl } from "@/lib/storage";
import { getSupabaseBrowser } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

export const MAX_PICKED = 4;
type Row = Tables<"ad_creatives">;
export type Words = { product_id: string | null; language: string; headline: string; offer: string | null };
export type Picked = { id: string; path: string | null; kind: AdCreative["kind"] };

const SCENE: Record<string, string> = {
  studio: "Plain", colour: "Brand colour", kirana: "Kirana shelf", bulk: "Bulk stock", festive: "Festive", kitchen: "Kitchen", cards: "Your range", push_in: "Slow zoom", pan: "Close-up, then the ad",
};
const letters = (s: string | null | undefined) => (s ?? "").replace(/[^\p{L}\p{N}]/gu, "");
const isStale = (r: Row) => Date.now() - new Date(r.created_at).getTime() > 10 * 60_000;
const asCreative = (r: Row): AdCreative => ({ ...(r as unknown as AdCreative), thumb: r.thumb_path });

/** Ready-made images for the ad: made from the product's own photo, picked by the manufacturer. */
export function CreativeStep({
  draft,
  goal,
  hasPhoto,
  picked,
  onPick,
  onBack,
  onNext,
}: {
  draft: Words & Record<string, unknown>;
  goal: string;
  hasPhoto: boolean;
  picked: Picked[];
  onPick: (p: Picked[]) => void;
  onBack: () => void;
  onNext: () => void;
}) {
  const qc = useQueryClient();
  const [asking, setAsking] = useState<string | null>(null);
  const [video, setVideo] = useState<{ id: string; done: number } | null>(null);
  const [videoOk, setVideoOk] = useState(true);
  useEffect(() => {
    void import("@/lib/creative-video").then((m) => m.canMakeVideo()).then(setVideoOk);
  }, []);

  const key = ["ad-creatives", draft.product_id];
  const list = useQuery({
    queryKey: key,
    enabled: Boolean(draft.product_id),
    queryFn: async () =>
      (unwrap(await getSupabaseBrowser().from("ad_creatives").select("*").eq("product_id", draft.product_id!).order("created_at", { ascending: false }).limit(60)) ?? []) as Row[],
    refetchInterval: (q) => ((q.state.data ?? []).some((r) => r.status === "queued" && !isStale(r)) ? 2500 : false),
  });
  const allowance = useQuery({
    queryKey: ["ad-creatives", "allowance"],
    queryFn: async () => unwrap(await getSupabaseBrowser().rpc("creative_allowance")) as unknown as { left: number; limit: number },
  });

  // Only what this ad may use: its language and its offer.
  const rows = (list.data ?? []).filter((r) => {
    const w = r.words as { language?: string; offer?: string | null };
    return w.language === draft.language && (r.kind === "carousel" || letters(w.offer) === letters(draft.offer));
  });
  // Something that has waited this long is not coming; it must not block the step.
  const queued = rows.filter((r) => r.status === "queued" && !isStale(r)).length;
  const failed = rows.filter((r) => r.status === "failed" && r.batch_id === rows[0]?.batch_id);
  const ready = rows.filter((r) => r.status === "ready").slice(0, 24);
  const chosen = new Set(picked.map((p) => p.id));
  const stills = picked.filter((p) => p.kind === "still").length;

  const make = async (like?: string) => {
    setAsking(like ?? "all");
    try {
      await invokeFn("ad-creative", { action: "make", draft, goal, like });
      await qc.invalidateQueries({ queryKey: ["ad-creatives"] });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "The images could not be started");
    } finally {
      setAsking(null);
    }
  };
  const toggle = (r: Row) => {
    if (chosen.has(r.id)) return onPick(picked.filter((p) => p.id !== r.id));
    if (picked.length >= MAX_PICKED) return toast.error(`Pick up to ${MAX_PICKED}. Take one out first.`);
    onPick([...picked, { id: r.id, path: r.path, kind: r.kind as AdCreative["kind"] }]);
  };

  async function toVideo(r: Row, move: "push_in" | "pan") {
    setVideo({ id: r.id, done: 0 });
    try {
      const supabase = getSupabaseBrowser();
      const url = await signedUrl(adImageBucket(r.path!), r.path!, 600);
      if (!url) throw new Error("The image could not be opened");
      const { makeVideo, VIDEO_SECONDS } = await import("@/lib/creative-video");
      const blob = await makeVideo(await (await fetch(url)).blob(), move, (done) => setVideo({ id: r.id, done }));
      const path = `ads/${r.manufacturer_id}/made/${crypto.randomUUID()}.mp4`;
      const { error } = await supabase.storage.from("ad-creatives").upload(path, blob, { contentType: "video/mp4" });
      if (error) throw new RpcError(toAppError(error));
      unwrap(await supabase.rpc("save_creative_video", { p_still: r.id, p_path: path, p_seconds: VIDEO_SECONDS, p_move: move }));
      await qc.invalidateQueries({ queryKey: ["ad-creatives"] });
      toast.success("Video ready");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "The video could not be made");
    } finally {
      setVideo(null);
    }
  }

  const left = allowance.data?.left;
  return (
    <section className="grid gap-4" aria-labelledby="studio-images">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="max-w-2xl">
          <h2 id="studio-images" className="font-display text-lg font-semibold">Pick up to {MAX_PICKED} images to test</h2>
          <p className="text-sm text-muted-foreground">
            Made from your own product photo. The pack is never redrawn: only the background and layout around it change. Meta shows the ones buyers respond to more often.
          </p>
        </div>
        {hasPhoto && (
          <div className="grid justify-items-end gap-1">
            <Button variant={ready.length ? "outline" : "brand"} loading={asking === "all"} disabled={queued > 0 || left === 0} onClick={() => make()}>
              <WandSparkles aria-hidden /> {ready.length ? "Make more" : "Make my images"}
            </Button>
            {allowance.data && <span className="text-xs text-muted-foreground">{left} of {allowance.data.limit} left this month</span>}
          </div>
        )}
      </div>

      {!hasPhoto ? (
        <Card className="p-6 text-sm text-muted-foreground">
          This product has no photo yet. <Link href="/products" className="font-medium text-accent underline underline-offset-4">Add one</Link> to make images, or carry on with the image you chose.
        </Card>
      ) : (
        <>
          <p className="min-h-5 text-sm text-muted-foreground" role="status">
            {queued > 0 && <span className="inline-flex items-center gap-2"><Loader2 className="size-4 animate-spin" aria-hidden /> Making {queued} more. This takes up to a minute.</span>}
          </p>
          {failed.map((r) => (
            <p key={r.id} className="flex items-start gap-1.5 text-xs text-warning"><TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden /> One could not be made: {r.error}</p>
          ))}
          <ul className="grid grid-cols-2 items-start gap-4 md:grid-cols-3 xl:grid-cols-4">
            {ready.map((r) => {
              const c = asCreative(r), on = chosen.has(r.id);
              const old = r.kind !== "carousel" && letters((r.words as { headline?: string }).headline) !== letters(draft.headline);
              const note = c.checks?.find((k) => k.key === "plain_instead")?.detail;
              return (
                <li key={r.id}>
                  <Card className={cn("grid gap-2 p-2.5", on && "border-accent-bright ring-2 ring-accent-bright/40")}>
                    <CreativeMedia c={c} />
                    <CreativeBadges c={c} />
                    <span className="text-xs text-muted-foreground">{SCENE[r.scene] ?? r.scene}{old ? " · shows an earlier headline" : ""}</span>
                    {note && <span className="text-xs text-muted-foreground">{note}</span>}
                    <Button size="sm" variant={on ? "default" : "outline"} aria-pressed={on} onClick={() => toggle(r)}>
                      {on ? <><Check aria-hidden /> Picked</> : "Pick"}
                    </Button>
                    {r.kind === "still" && (
                      <Button size="sm" variant="ghost" loading={asking === r.id} disabled={queued > 0 || left === 0} onClick={() => make(r.id)}>
                        <Sparkles aria-hidden /> More like this
                      </Button>
                    )}
                    {r.kind === "still" && r.format === "9:16" && videoOk && (
                      video?.id === r.id ? (
                        <span className="py-1.5 text-center text-xs text-muted-foreground" role="status">Making the video… {Math.round(video.done * 100)}%</span>
                      ) : (
                        <span className="grid gap-1">
                          <Button size="sm" variant="ghost" disabled={Boolean(video) || left === 0} onClick={() => toVideo(r, "push_in")}><Clapperboard aria-hidden /> Zoom video</Button>
                          <Button size="sm" variant="ghost" disabled={Boolean(video) || left === 0} onClick={() => toVideo(r, "pan")}><Clapperboard aria-hidden /> Close-up video</Button>
                        </span>
                      )
                    )}
                  </Card>
                </li>
              );
            })}
          </ul>
          {!videoOk && ready.length > 0 && <p className="text-xs text-muted-foreground">This browser can&apos;t make videos. Open this page in Chrome or Edge to turn a tall image into one.</p>}
        </>
      )}

      {picked.length > 0 && stills === 0 && (
        <p className="text-sm text-warning" role="alert">Pick at least one image too. If Meta refuses a video or carousel, the image keeps your ad running.</p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="outline" onClick={onBack}><ArrowLeft aria-hidden /> Edit</Button>
        <Button variant="brand" disabled={queued > 0 || (picked.length > 0 && stills === 0)} onClick={onNext}>
          {picked.length ? `Use ${picked.length === 1 ? "this one" : `these ${picked.length}`}` : "Use my own image"} <ArrowRight aria-hidden />
        </Button>
      </div>
    </section>
  );
}
