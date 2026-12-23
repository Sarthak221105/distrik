"use client";

import { Images, TriangleAlert, Video } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { useAdImage } from "@/hooks/use-ad-image";
import { cn } from "@/lib/utils";

export type CreativeCheck = { key: string; ok: boolean; detail: string };
/** As stored on a campaign (ad_pick_creatives) and in ad_creatives. */
export type AdCreative = {
  id: string;
  kind: "still" | "carousel" | "video";
  path: string | null;
  thumb?: string | null;
  cards: { title: string; path?: string }[];
  ai_background: boolean;
  format: string;
  checks?: CreativeCheck[];
};

const RATIO: Record<string, string> = { "1:1": "aspect-square", "4:5": "aspect-[4/5]", "9:16": "aspect-[9/16]" };
const NAME = { still: "Image", carousel: "Carousel", video: "Video" } as const;

function Picture({ path, alt, className }: { path: string | null | undefined; alt: string; className?: string }) {
  const url = useAdImage(path);
  // eslint-disable-next-line @next/next/no-img-element -- short lived signed URL
  return url.data ? <img src={url.data} alt={alt} className={cn("size-full object-cover", className)} /> : <span className="block size-full animate-pulse bg-surface-muted" />;
}

function Clip({ path, poster }: { path: string | null; poster: string | null | undefined }) {
  const url = useAdImage(path), first = useAdImage(poster);
  return <video src={url.data ?? undefined} poster={first.data ?? undefined} controls muted loop playsInline preload="none" className="size-full bg-black object-cover" aria-label="Ad video" />;
}

/** The creative itself: an image, a playable video, or cards to swipe. */
export function CreativeMedia({ c, className }: { c: AdCreative; className?: string }) {
  if (c.kind === "carousel") {
    return (
      <div className={cn("flex snap-x gap-2 overflow-x-auto", className)} tabIndex={0} role="group" aria-label={`Carousel of ${c.cards.length} cards`}>
        {c.cards.map((card, i) => (
          <div key={i} className="aspect-square w-4/5 shrink-0 snap-start overflow-hidden rounded-lg">
            <Picture path={card.path} alt={card.title} />
          </div>
        ))}
      </div>
    );
  }
  return (
    <div className={cn("overflow-hidden rounded-lg", RATIO[c.format], className)}>
      {c.kind === "video" ? <Clip path={c.path} poster={c.thumb} /> : <Picture path={c.path} alt="Ad image" />}
    </div>
  );
}

export function CreativeBadges({ c }: { c: AdCreative }) {
  const Icon = c.kind === "video" ? Video : c.kind === "carousel" ? Images : null;
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      <Badge tone="neutral">
        {Icon && <Icon className="size-3" aria-hidden />} {NAME[c.kind]} {c.kind === "carousel" ? `· ${c.cards.length} cards` : c.format}
      </Badge>
      {c.ai_background && <Badge tone="info">AI background</Badge>}
    </span>
  );
}

/** Notes a person should act on: the background nobody could check. */
export function creativeWarnings(c: AdCreative): string[] {
  return (c.checks ?? []).filter((k) => !k.ok || (k.key === "scene_clean" && /not checked/i.test(k.detail))).map((k) => k.detail);
}

/** Every creative of one ad, side by side. */
export function CreativeStrip({ creatives }: { creatives: AdCreative[] | null | undefined }) {
  if (!creatives?.length) return null;
  return (
    <div className="grid gap-2">
      <p className="text-xs font-medium text-muted-foreground">
        {creatives.length === 1 ? "Creative" : `${creatives.length} creatives, tested against each other`}
      </p>
      <ul className="flex gap-3 overflow-x-auto pb-1">
        {creatives.map((c) => (
          <li key={c.id} className={cn("grid shrink-0 content-start gap-1.5", c.kind === "carousel" ? "w-56" : "w-36")}>
            <CreativeMedia c={c} />
            <CreativeBadges c={c} />
            {creativeWarnings(c).map((w) => (
              <span key={w} className="flex items-start gap-1 text-xs text-warning"><TriangleAlert className="mt-px size-3 shrink-0" aria-hidden /> {w}</span>
            ))}
          </li>
        ))}
      </ul>
    </div>
  );
}
