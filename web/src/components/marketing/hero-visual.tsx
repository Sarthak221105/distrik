"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import Image from "next/image";
import { cn } from "@/lib/utils";
// Imported, not served from /public, so its URL carries a content hash and a re-render is never cached stale.
import poster from "./assets/hero-network.png";
import type { LabelKey } from "./network-scene";

/*
 * Hero visual: the distribution network over a model city, in 3D
 * (network-scene.ts and city.ts).
 *
 * While three.js loads (when the browser is idle) a soft tile shaped
 * placeholder holds the space; then the live scene fades in and the city
 * rises around the network. Anyone who prefers reduced motion, has no WebGL,
 * a low memory device or Save-Data on gets a poster render of the finished
 * scene instead. Labels are real text; their resting places match the
 * poster, and the live scene nudges them to follow the camera.
 */

// Resting spots as a share of the square render (where the poster shows each anchor).
const LABELS: { key: LabelKey; title: string; detail: string; dot: string; left: number; top: number }[] = [
  { key: "found", title: "New distributor found", detail: "Fit score 86", dot: "bg-accent", left: 38.6, top: 37.8 },
  { key: "approval", title: "Needs your approval", detail: "₹540 ask, floor ₹558", dot: "bg-warning", left: 25, top: 50 },
  { key: "order", title: "Order confirmed", detail: "Jain Agencies · 60 jars", dot: "bg-success", left: 75.8, top: 50.8 },
];

// Phones show a 4:3 window of the square that trims 75% of the spare height from
// the top (CROP_FROM_TOP in network-scene.ts, object-[50%_75%] on the poster).
// The same point, as a share of the 4:3 box: (top - 0.75 * 25%) / 75%.
const phoneTop = (top: number) => (top - 0.75 * 25) / 0.75;

function canRenderLive() {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return false;
  const nav = navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } };
  if (nav.connection?.saveData) return false;
  if (nav.deviceMemory !== undefined && nav.deviceMemory <= 2) return false;
  if ((nav.hardwareConcurrency ?? 4) <= 2) return false;
  try {
    const c = document.createElement("canvas");
    return Boolean(c.getContext("webgl2") ?? c.getContext("webgl"));
  } catch {
    return false;
  }
}

export function HeroVisual({ className }: { className?: string }) {
  const stageRef = useRef<HTMLDivElement>(null);
  const labelRefs = useRef<Partial<Record<LabelKey, HTMLElement>>>({});
  const [mode, setMode] = useState<"pending" | "live" | "fallback">("pending");
  const live = mode === "live";

  useEffect(() => {
    if (!canRenderLive()) {
      void Promise.resolve().then(() => setMode("fallback"));
      return;
    }
    const labels = labelRefs.current;
    let cancelled = false;
    let scene: { dispose: () => void } | null = null;

    const start = () => {
      import("./network-scene")
        .then(({ createNetworkScene }) => {
          const host = stageRef.current;
          if (cancelled || !host) return;
          scene = createNetworkScene({
            host,
            labels,
            quality: window.matchMedia("(min-width: 1024px)").matches ? "high" : "low",
            onReady: () => setMode("live"),
            onLost: () => setMode("fallback"),
          });
        })
        .catch(() => setMode("fallback"));
    };

    const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void };
    const idle = w.requestIdleCallback ? w.requestIdleCallback(start, { timeout: 1200 }) : window.setTimeout(start, 300);

    return () => {
      cancelled = true;
      if (w.cancelIdleCallback) w.cancelIdleCallback(idle);
      else window.clearTimeout(idle);
      scene?.dispose();
      for (const el of Object.values(labels)) if (el) el.style.transform = "";
    };
  }, []);

  return (
    // 4:3 on phones (most of the empty sky is cropped; labels shrink to one line), square from sm up.
    <figure className={cn("relative mx-auto aspect-[4/3] w-full sm:aspect-square", className)}>
      <div
        role="img"
        aria-label="Illustration of Distrik's distribution network over a model city, with blocks, glass towers, parks, a river and traffic. Distributors of different sizes stand around your company, with Distrik AI floating above it. Pulses travel out to approved distributors on WhatsApp and orders travel back. One distributor's ask waits for your approval, one order is confirmed, and a newly found distributor is being scored."
        className="absolute inset-0"
      >
        {/* Placeholder in the shape of the tile while the scene loads. */}
        <div
          data-hero-skeleton=""
          aria-hidden
          className={cn(
            "skeleton absolute top-[60%] left-1/2 aspect-square w-[60%] rounded-3xl transition-opacity duration-700 ease-base [transform:translate(-50%,-50%)_scaleY(0.58)_rotate(45deg)] sm:top-[62%]",
            mode !== "pending" && "opacity-0",
          )}
        />
        {mode === "fallback" && (
          <Image
            src={poster}
            alt=""
            fill
            loading="eager"
            sizes="(min-width: 1024px) 600px, 92vw"
            className="object-cover object-[50%_75%]"
          />
        )}
        <noscript>
          <style>{"[data-hero-skeleton]{display:none}"}</style>
          {/* eslint-disable-next-line @next/next/no-img-element -- shown only without JavaScript */}
          <img src={poster.src} alt="" className="absolute inset-0 h-full w-full object-cover object-[50%_75%]" />
        </noscript>
        <div
          ref={stageRef}
          className={cn("absolute inset-0 opacity-0 transition-opacity duration-700 ease-base", live && "opacity-100")}
        />
        {/* Labels wait for the city to stand before they appear. */}
        <div
          className={cn(
            "pointer-events-none absolute inset-0 opacity-0 transition-opacity duration-700 ease-base",
            live && "opacity-100 [transition-delay:1400ms]",
            mode === "fallback" && "opacity-100",
          )}
          aria-hidden
        >
          {LABELS.map((l) => (
            <div
              key={l.key}
              ref={(el) => {
                if (el) labelRefs.current[l.key] = el;
              }}
              data-label={l.key}
              className="absolute top-(--top-phone) sm:top-(--top)"
              style={{ left: `${l.left}%`, "--top": `${l.top}%`, "--top-phone": `${phoneTop(l.top).toFixed(1)}%` } as CSSProperties}
            >
              {/* Phones: a one line pill with the status. Larger screens add the detail line. */}
              <div className="flex -translate-x-1/2 -translate-y-full flex-col items-center">
                <div className="rounded-full border border-border bg-surface/90 px-2 py-1 shadow-sm backdrop-blur-sm sm:rounded-xl sm:px-3 sm:py-2">
                  <p className="caption-3 flex items-center gap-2 whitespace-nowrap text-foreground">
                    <span className={cn("size-2 rounded-full", l.dot)} />
                    {l.title}
                  </p>
                  <p className="caption-5 mt-0.5 hidden whitespace-nowrap text-muted-foreground sm:block">{l.detail}</p>
                </div>
                <span className="h-4 w-px bg-foreground/30 sm:h-6" />
                <span className="size-1.5 rounded-full bg-foreground" />
              </div>
            </div>
          ))}
        </div>
      </div>
    </figure>
  );
}
