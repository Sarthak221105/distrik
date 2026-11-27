import type { CSSProperties, ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Scene, SceneEyebrow, stagger } from "../scene";

/* Small visuals for each symptom. They animate once, when the scene is first seen. */

function CallsVisual() {
  // Twelve attempts, one reply.
  return (
    <svg viewBox="0 0 160 64" className="h-16 w-40" aria-hidden>
      {Array.from({ length: 12 }).map((_, i) => {
        const x = 12 + (i % 6) * 27;
        const y = i < 6 ? 20 : 44;
        const replied = i === 11;
        return (
          <circle
            key={i}
            cx={x}
            cy={y}
            r={6}
            className={cn(
              "opacity-0 transition-opacity duration-500 ease-base in-data-[seen]:opacity-100",
              replied ? "fill-[#E8A487]" : "fill-none stroke-white/35",
            )}
            strokeWidth={1.5}
            style={{ transitionDelay: `${300 + i * 70}ms` } as CSSProperties}
          />
        );
      })}
    </svg>
  );
}

function PriceDriftVisual() {
  // A price line that steps down through the floor. A cover slides away to draw it.
  return (
    <div className="relative h-16 w-40 overflow-hidden" aria-hidden>
      <svg viewBox="0 0 160 64" className="absolute inset-0 h-full w-full">
        <line x1="0" y1="36" x2="160" y2="36" className="stroke-white/40" strokeWidth={1} strokeDasharray="4 4" />
        <polyline points="0,12 28,16 56,22 84,32 92,36" className="fill-none stroke-white/80" strokeWidth={2} />
        <polyline points="92,36 116,44 140,48 160,54" className="fill-none stroke-[#E8A487]" strokeWidth={2} />
        <text x="0" y="62" className="caption-5 fill-white/50">
          floor
        </text>
      </svg>
      <span className="absolute inset-0 bg-[#131209] transition-[translate] duration-1000 ease-base [transition-delay:400ms] motion-reduce:transition-none in-data-[seen]:translate-x-full" />
    </div>
  );
}

function PaperworkVisual() {
  // A neat stack that scatters.
  const docs = [
    { x: -44, y: -6, r: -14 },
    { x: -14, y: 10, r: 8 },
    { x: 18, y: -10, r: -6 },
    { x: 46, y: 6, r: 16 },
    { x: 2, y: -2, r: 3 },
  ];
  return (
    <div className="relative h-16 w-40" aria-hidden>
      {docs.map((d, i) => (
        <span
          key={i}
          className="absolute top-3 left-16 flex h-10 w-8 flex-col gap-1 rounded-sm border border-white/30 bg-[#1F1D14] p-1 transition-[translate,rotate] duration-700 ease-base motion-reduce:transition-none in-data-[seen]:translate-x-(--x) in-data-[seen]:translate-y-(--y) in-data-[seen]:rotate-(--r)"
          style={{ "--x": `${d.x}px`, "--y": `${d.y}px`, "--r": `${d.r}deg`, transitionDelay: `${400 + i * 60}ms` } as CSSProperties}
        >
          <span className="h-0.5 w-full rounded-full bg-white/30" />
          <span className="h-0.5 w-3/4 rounded-full bg-white/30" />
          <span className="h-0.5 w-1/2 rounded-full bg-white/30" />
        </span>
      ))}
    </div>
  );
}

const symptoms: { title: string; body: string; visual: ReactNode }[] = [
  { title: "Slow to reach", body: "Weeks of searching and cold calls before the first distributor replies.", visual: <CallsVisual /> },
  { title: "Prices drift", body: "Discounts agreed on calls slip below what the business can afford.", visual: <PriceDriftVisual /> },
  { title: "Paperwork everywhere", body: "Quotations and purchase orders spread across chats and spreadsheets.", visual: <PaperworkVisual /> },
];

/** Scene 2. Why Distrik exists: the real cost of opening a new city. */
export function ProblemScene() {
  return (
    <Scene id="problem" labelledBy="problem-title" tone="dark" className="bg-[#131209] text-white">
      <div className="grid items-center gap-12 lg:grid-cols-2 lg:gap-16">
        <div className="flex flex-col items-start gap-6">
          <SceneEyebrow tone="dark" {...stagger(0)}>
            Why Distrik exists
          </SceneEyebrow>
          <h2 id="problem-title" className="heading-4 max-w-[680px] text-balance text-white md:heading-3 xl:heading-2" {...stagger(1)}>
            Opening a new city should not mean hiring a new sales team
          </h2>
          <p className="body-3 max-w-[520px] text-pretty text-white/60 md:body-7" {...stagger(2)}>
            Expansion usually means more reps, more cold calls and more discounts agreed on the phone. Distrik takes that
            work on, inside rules you set.
          </p>
        </div>

        <ol className="grid">
          {symptoms.map((s, i) => (
            <li key={s.title} className="flex flex-col items-start gap-4 border-t border-white/10 py-6 last:border-b sm:flex-row sm:items-center sm:gap-6" {...stagger(3 + i)}>
              <div className="shrink-0">{s.visual}</div>
              <div className="grid gap-1">
                <h3 className="title-2 flex items-baseline gap-3 text-white">
                  <span className="caption-3 tabular text-[#E8A487]">{String(i + 1).padStart(2, "0")}</span>
                  {s.title}
                </h3>
                <p className="body-3 text-pretty text-white/60">{s.body}</p>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </Scene>
  );
}
