"use client";

import { useId, useState, type CSSProperties } from "react";
import { cn } from "@/lib/utils";
import { CheckCircleIcon, WarningCircleIcon, XCircleIcon } from "./icons";

// Illustrative rules for one product and quantity tier.
const MIN = 520;
const MAX = 600;
const HARD_MIN = 530;
const FLOOR = 558;
const pct = (v: number) => (v - MIN) / (MAX - MIN);

function verdict(ask: number) {
  if (ask >= FLOOR)
    return {
      tone: "success" as const,
      icon: CheckCircleIcon,
      label: "Quoted by Distrik",
      text: `At ₹${ask}, the ask is at or above your floor, so Distrik quotes it on its own.`,
    };
  if (ask >= HARD_MIN)
    return {
      tone: "warning" as const,
      icon: WarningCircleIcon,
      label: "Sent to you for approval",
      text: `₹${ask} is below your ₹${FLOOR} floor. Your sales head gets a one tap approval with the whole conversation.`,
    };
  return {
    tone: "danger" as const,
    icon: XCircleIcon,
    label: "Refused automatically",
    text: `₹${ask} is under your ₹${HARD_MIN} hard minimum. Distrik declines it, and nobody has to say no.`,
  };
}

const tones = {
  success: "bg-success-soft text-success",
  warning: "bg-warning-soft text-warning",
  danger: "bg-danger-soft text-danger",
};

/** Try a buyer's ask against example price rules and see what Distrik does. */
export function PriceChecker({ className }: { className?: string }) {
  const id = useId();
  const [ask, setAsk] = useState(540);
  const v = verdict(ask);

  return (
    <div className={cn("grid gap-6 rounded-3xl border border-white/10 bg-surface p-6 text-foreground lg:p-8", className)}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <label htmlFor={id} className="title-3 text-foreground">
          Try a buyer’s ask
        </label>
        <p className="caption-5 text-muted-foreground">Mustard oil 5 L · 100 jars · example rules</p>
      </div>

      <output htmlFor={id} aria-live="polite" className="grid gap-3">
        <span className="heading-3 tabular text-foreground">₹{ask}</span>
        <span className={cn("caption-3 inline-flex w-fit items-center gap-2 rounded-full px-3 py-1", tones[v.tone])}>
          <v.icon className="size-4" weight="fill" aria-hidden />
          {v.label}
        </span>
        <span className="body-6 min-h-16 text-pretty text-muted-foreground">{v.text}</span>
      </output>

      {/* Zones under a native range input, so keyboard, touch and screen readers all work. */}
      <div className="grid gap-2">
        <div className="relative h-8 rounded-xl has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-4 has-[:focus-visible]:outline-ring">
          <div className="absolute inset-x-0 top-1/2 flex h-2 -translate-y-1/2 overflow-hidden rounded-full" aria-hidden>
            <span className="h-full bg-danger/40" style={{ width: `${pct(HARD_MIN) * 100}%` }} />
            <span className="h-full bg-warning/50" style={{ width: `${(pct(FLOOR) - pct(HARD_MIN)) * 100}%` }} />
            <span className="h-full flex-1 bg-success/40" />
          </div>
          <div className="flow-lane pointer-events-none absolute inset-0" aria-hidden>
            <span
              className="absolute top-0 left-0 block h-8 w-1 rounded-full bg-foreground"
              style={{ translate: `calc(${pct(ask)} * 100cqw - 2px) 0` } as CSSProperties}
            />
          </div>
          <input
            id={id}
            type="range"
            min={MIN}
            max={MAX}
            step={1}
            value={ask}
            onChange={(e) => setAsk(Number(e.target.value))}
            aria-valuetext={`₹${ask}: ${v.label}`}
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
          />
        </div>
        <div className="caption-5 relative h-4 text-muted-foreground tabular" aria-hidden>
          <span className="absolute -translate-x-1/2" style={{ left: `${pct(HARD_MIN) * 100}%` }}>
            Hard min ₹{HARD_MIN}
          </span>
          <span className="absolute -translate-x-1/2" style={{ left: `${pct(FLOOR) * 100}%` }}>
            Floor ₹{FLOOR}
          </span>
        </div>
      </div>
    </div>
  );
}
