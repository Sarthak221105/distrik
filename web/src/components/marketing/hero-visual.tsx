"use client";

import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from "react";
import Image from "next/image";
import { cn } from "@/lib/utils";
// Imported, not served from /public, so its URL carries a content hash and a re-render is never cached stale.
import poster from "./assets/hero-network.png";
import { ArrowUpRightIcon, CheckCircleIcon, ShoppingCartIcon, UserIcon } from "./icons";
import type { LabelKey } from "./network-scene";

/*
 * Hero visual: the distribution network over a model town, in 3D
 * (network-scene.ts and city.ts), with status cards over three shops and a
 * sales pipeline card in front.
 *
 * While three.js loads (when the browser is idle) a soft tile shaped
 * placeholder holds the space; then the live scene fades in and the city
 * rises around the network. Anyone who prefers reduced motion, has no WebGL,
 * a low memory device or Save-Data on gets a poster render of the finished
 * scene instead. Cards are real text; their resting places match the
 * poster, and the live scene nudges the shop cards to follow the camera.
 * The figures on the cards are illustrative.
 */

// Resting spots as a share of the square render (where the poster shows each anchor).
type Label = { key: LabelKey; title: string; detail: ReactNode; icon: ReactNode; tile: string; left: number; top: number };
const LABELS: Label[] = [
  {
    key: "found",
    title: "New distributor found",
    detail: <span className="caption-3 rounded-md bg-success-soft px-1.5 py-0.5 text-success">Fit score: 86</span>,
    icon: <UserIcon weight="fill" />,
    tile: "bg-accent-soft text-accent",
    left: 41.3,
    top: 33.4,
  },
  {
    key: "approval",
    title: "Needs your approval",
    detail: "₹540 ask, floor ₹558",
    icon: <ShoppingCartIcon weight="fill" />,
    tile: "bg-accent-soft text-accent",
    left: 25.2,
    top: 44,
  },
  {
    key: "order",
    title: "Order confirmed",
    detail: "Jain Agencies · 60 jars",
    icon: <CheckCircleIcon weight="fill" />,
    tile: "bg-success-soft text-success",
    left: 76.1,
    top: 49,
  },
];

// The sales pipeline: six months of orders, climbing with one dip, as a share of the chart.
const PIPELINE = [32, 44, 40, 56, 70, 88];
// Its top edge, in the same square coordinates as the labels.
const PIPELINE_TOP = 70;

// The scene is composed for a square. Phones show a 4:3 window of it and laptops a
// 6:5 window, each trimming 75% of the spare height from the top (CROP_FROM_TOP in
// network-scene.ts, object-[50%_75%] on the poster). A point at `top` in the square
// sits at this share of a box `ratio` times wider than tall.
const inBox = (top: number, ratio: number) => top * ratio - (ratio - 1) * 75;
/** CSS variables that place an element at `top` (square coordinates) in every box. */
const topVars = (top: number) => ({
  "--top": `${top}%`,
  "--top-phone": `${inBox(top, 4 / 3).toFixed(1)}%`,
  "--top-wide": `${inBox(top, 6 / 5).toFixed(1)}%`,
});

/**
 * Orders over six months: soft gradient bars, a smooth trend line through their
 * tops with a light wash under it, and a glowing point on the latest month.
 */
function PipelineChart() {
  const id = useId();
  const base = 74;
  const ceil = 12;
  const bw = 20;
  const gap = 12;
  const x0 = 10;
  const pts = PIPELINE.map((v, i): [number, number] => [x0 + i * (bw + gap) + bw / 2, base - (v / 100) * (base - ceil)]);
  // Catmull-Rom through the bar tops, written as cubic Béziers.
  let line = `M${pts[0][0]} ${pts[0][1]}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[i + 2] ?? p2;
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    line += ` C${c1[0].toFixed(1)} ${c1[1].toFixed(1)} ${c2[0].toFixed(1)} ${c2[1].toFixed(1)} ${p2[0]} ${p2[1].toFixed(1)}`;
  }
  const last = pts[pts.length - 1];
  const area = `${line} L${last[0]} ${base} L${pts[0][0]} ${base} Z`;
  // A bar with rounded top corners.
  const bar = (x: number, y: number) => `M${x} ${base}V${y + 4}Q${x} ${y} ${x + 4} ${y}H${x + bw - 4}Q${x + bw} ${y} ${x + bw} ${y + 4}V${base}Z`;
  return (
    <svg viewBox="0 0 200 80" className="block h-auto w-full overflow-visible" aria-hidden>
      <defs>
        <linearGradient id={`${id}bar`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#FF9A3C" stopOpacity="0.55" />
          <stop offset="1" stopColor="#FF6A1F" stopOpacity="0.1" />
        </linearGradient>
        <linearGradient id={`${id}now`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#FF6A1F" />
          <stop offset="1" stopColor="#FF3A0A" stopOpacity="0.75" />
        </linearGradient>
        <linearGradient id={`${id}wash`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#FF5A1F" stopOpacity="0.2" />
          <stop offset="1" stopColor="#FF5A1F" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={`${id}line`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#FF9A3C" />
          <stop offset="1" stopColor="#FF3A0A" />
        </linearGradient>
      </defs>
      {[16, 45].map((y) => (
        <line key={y} x1="0" x2="200" y1={y} y2={y} stroke="#F0E3D8" strokeWidth="1" strokeDasharray="3 4" />
      ))}
      <line x1="0" x2="200" y1={base} y2={base} stroke="#E8D6C7" strokeWidth="1" />
      {pts.map(([x, y], i) => (
        <path key={x} d={bar(x - bw / 2, y)} fill={`url(#${id}${i === pts.length - 1 ? "now" : "bar"})`} />
      ))}
      <path d={area} fill={`url(#${id}wash)`} />
      <path d={line} fill="none" stroke={`url(#${id}line)`} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={last[0]} cy={last[1]} r="8" fill="#FF5A1F" opacity="0.18" />
      <circle cx={last[0]} cy={last[1]} r="4" fill="#FFFFFF" stroke="#FF3A0A" strokeWidth="2.4" />
    </svg>
  );
}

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
    // 4:3 on phones (most of the empty sky is cropped; labels shrink to one line), square on
    // tablets, and 6:5 on laptops, where the model gets more width than height.
    <figure className={cn("relative mx-auto aspect-[4/3] w-full sm:aspect-square lg:aspect-[6/5]", className)}>
      <div
        role="img"
        aria-label="Illustration of Distrik's distribution network over a model town, with lawns, trees, ring roads lit orange and light traffic. Distributors' shops stand around your company's warehouse, with map pins over the shops Distrik works with and Distrik AI floating above the warehouse. Pulses travel out to distributors on WhatsApp and orders travel back. Cards show a newly found distributor with a fit score of 86, an ask of 540 rupees that waits for your approval against a floor of 558, an order of 60 jars confirmed by Jain Agencies, and a sales pipeline with orders up 24% this month. The figures are examples."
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
            sizes="(min-width: 1024px) 720px, 92vw"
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
        {/* Cards wait for the town to stand before they appear. */}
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
              className="absolute top-(--top-phone) sm:top-(--top) lg:top-(--top-wide)"
              style={{ left: `${l.left}%`, ...topVars(l.top) } as CSSProperties}
            >
              {/* Sits just above its map pin. A full icon card with the detail where the visual is
                  roomy (tablets, and laptops from 1280px); a one line pill where it is narrow
                  (phones, and laptops from 1024 to 1279px). */}
              <div className="-translate-x-1/2 -translate-y-full pb-1">
                <div
                  className={cn(
                    "flex items-center gap-2 rounded-full border border-white/80 bg-white/95 py-1 pr-2.5 pl-1 shadow-(--shadow-warm) backdrop-blur-sm",
                    "sm:gap-3 sm:rounded-2xl sm:py-2 sm:pr-4 sm:pl-2 sm:shadow-(--shadow-warm-lg)",
                    "lg:gap-2 lg:rounded-full lg:py-1 lg:pr-2.5 lg:pl-1 lg:shadow-(--shadow-warm)",
                    "xl:gap-3 xl:rounded-2xl xl:py-2 xl:pr-4 xl:pl-2 xl:shadow-(--shadow-warm-lg)",
                  )}
                >
                  <span
                    className={cn(
                      "grid size-5 shrink-0 place-items-center rounded-full [&_svg]:size-3",
                      "sm:size-9 sm:rounded-xl sm:[&_svg]:size-5 lg:size-5 lg:rounded-full lg:[&_svg]:size-3 xl:size-9 xl:rounded-xl xl:[&_svg]:size-5",
                      l.tile,
                    )}
                  >
                    {l.icon}
                  </span>
                  <div className="grid justify-items-start gap-0.5">
                    <p className="caption-3 whitespace-nowrap text-foreground sm:body-4 lg:caption-3 xl:body-4">{l.title}</p>
                    <div className="caption-5 hidden whitespace-nowrap text-muted-foreground sm:block lg:hidden xl:block">{l.detail}</div>
                  </div>
                </div>
              </div>
            </div>
          ))}

          {/* Sales pipeline: a wide card that stays put in front of the platform. */}
          <div
            className="absolute top-(--top-phone) left-[33%] w-[64%] max-w-[380px] sm:top-(--top) sm:left-[40%] sm:w-[56%] lg:top-(--top-wide)"
            style={topVars(PIPELINE_TOP) as CSSProperties}
          >
            <div className="flex items-center gap-3 rounded-xl border border-white/80 bg-white/95 p-3 shadow-(--shadow-warm-lg) backdrop-blur-sm sm:gap-4 sm:p-4 lg:p-3 xl:p-4">
              <div className="grid shrink-0 gap-2 sm:gap-3">
                <p className="caption-3 text-foreground sm:body-4">Sales Pipeline</p>
                <div>
                  <p className="flex items-center gap-1 text-success">
                    <ArrowUpRightIcon weight="bold" className="size-3.5 sm:size-4" />
                    <span className="body-4 leading-none sm:heading-5">+24%</span>
                  </p>
                  <p className="caption-5 mt-1 whitespace-nowrap text-muted-foreground">orders this month</p>
                </div>
              </div>
              <div className="min-w-0 flex-1">
                <PipelineChart />
              </div>
            </div>
          </div>
        </div>
      </div>
    </figure>
  );
}
