"use client";

import { useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import Link from "next/link";
import type { BillingCycle } from "@/lib/plans";
import { cn } from "@/lib/utils";
import { ArrowRightIcon, CheckIcon } from "./icons";
import { CONTACT_EMAIL } from "./links";
import { mkButton } from "./ui";

/*
 * Pricing as published on the Distrik brand site (Distrik-landing, the
 * pricing section and its script): one Growth plan, billed monthly or
 * yearly in INR or USD, and a Custom plan for manufacturers in many cities.
 * Yearly saves 20%. The currency starts from the visitor's time zone (INR in
 * India, USD elsewhere) and either toggle can change it. Switching the billing
 * period counts the price up or down; switching currency jumps.
 */

type Currency = "inr" | "usd";

const PRICES: Record<Currency, { monthly: number; yearly: number; symbol: string; locale: string; label: string }> = {
  inr: { monthly: 9999, yearly: 7999, symbol: "₹", locale: "en-IN", label: "₹ INR" },
  usd: { monthly: 199, yearly: 159, symbol: "$", locale: "en-US", label: "$ USD" },
};
const YEARLY_SAVING = "20%";

const growthFeatures = [
  "One city, one category",
  "Verified, scored dealer graph",
  "AI WhatsApp agents",
  "Hindi, Hinglish and English",
  "GST-correct quotes",
  "Price-floor guardrails",
  "Approval queue and dashboard",
  "Weekly reports, founder support",
];

const customFeatures = [
  "Multiple cities and categories",
  "Distributor and retailer tiers",
  "Custom pricing logic and approvals",
  "Volume pricing",
  "Dedicated success manager",
];

/** Self-serve signup with the plan and billing period chosen. */
export function signupHref(plan: { code: string }, cycle: BillingCycle) {
  return `/signup?plan=${encodeURIComponent(plan.code)}&cycle=${cycle}`;
}

const customMailto = `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent("Distrik Custom plan")}`;

/* ----------------------------------------------------------- currency */

// The time zone never changes during a visit, so there is nothing to subscribe to.
const subscribeNever = () => () => {};
const currencyFromTimeZone = (): Currency => {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "";
  return !tz || /Kolkata|Calcutta/.test(tz) ? "inr" : "usd";
};

/* ---------------------------------------------------------- count up */

const easeOut = (x: number) => 1 - (1 - x) ** 4;

/**
 * Counts from the previous value to the new one over 600ms when the billing
 * period changes. A new `group` (another currency) jumps straight to the value,
 * as does reduced motion.
 */
function useCountUp(value: number, group: string) {
  const [frame, setFrame] = useState<{ shown: number; to: number; group: string } | null>(null);
  const prev = useRef({ value, group });

  useEffect(() => {
    const from = prev.current;
    prev.current = { value, group };
    if (from.group !== group || from.value === value) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const start = performance.now();
    let raf = requestAnimationFrame(function step(now) {
      const k = Math.min(1, (now - start) / 600);
      setFrame(k < 1 ? { shown: from.value + (value - from.value) * easeOut(k), to: value, group } : null);
      if (k < 1) raf = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(raf);
  }, [value, group]);

  // A frame left over from an earlier target is ignored.
  return frame && frame.to === value && frame.group === group ? frame.shown : value;
}

/* ------------------------------------------------------------ toggles */

/**
 * Two option switch: radio buttons under the hood, with an ink pill that
 * slides to the chosen option. Both options get the same width so the pill
 * only ever moves.
 */
function Segmented<T extends string>({
  legend,
  value,
  options,
  onChange,
}: {
  legend: string;
  value: T;
  options: { value: T; label: ReactNode }[];
  onChange: (v: T) => void;
}) {
  const name = useId();
  const index = Math.max(0, options.findIndex((o) => o.value === value));
  return (
    <fieldset className="relative grid grid-cols-2 rounded-full border border-border bg-surface p-1 shadow-(--shadow-warm)">
      <legend className="sr-only">{legend}</legend>
      <span
        aria-hidden
        className="absolute inset-y-1 left-1 w-[calc(50%-4px)] rounded-full bg-primary transition-transform duration-500 ease-base motion-reduce:transition-none"
        style={{ transform: `translateX(${index * 100}%)` }}
      />
      {options.map((o) => {
        const checked = o.value === value;
        return (
          <label
            key={o.value}
            className={cn(
              "title-4 relative flex cursor-pointer items-center justify-center gap-2 rounded-full px-4 py-2 whitespace-nowrap transition-colors duration-300 ease-base",
              "has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring",
              checked ? "text-primary-foreground" : "text-muted-foreground hover:text-foreground",
            )}
          >
            <input type="radio" name={name} value={o.value} checked={checked} onChange={() => onChange(o.value)} className="sr-only" />
            {o.label}
          </label>
        );
      })}
    </fieldset>
  );
}

/* -------------------------------------------------------------- cards */

function Feature({ children, tone = "light" }: { children: ReactNode; tone?: "light" | "dark" }) {
  return (
    <li className={cn("body-3 flex items-start gap-3 short:body-6", tone === "dark" ? "text-white/85" : "text-(--foreground-2)")}>
      <CheckIcon className="mt-1 size-4 shrink-0 text-(--accent-2) short:mt-0.5" weight="bold" aria-hidden />
      <span>{children}</span>
    </li>
  );
}

/* ------------------------------------------------------------ section */

/** Billing and currency toggles, the Growth and Custom plans, and the pilot note. */
export function PricingPlans({ header, className }: { header?: ReactNode; className?: string }) {
  const [cycle, setCycle] = useState<BillingCycle>("monthly");
  const detected = useSyncExternalStore(subscribeNever, currencyFromTimeZone, () => "inr" as Currency);
  const [chosen, setCurrency] = useState<Currency>();
  const currency = chosen ?? detected;

  const p = PRICES[currency];
  const yearly = cycle === "yearly";
  const perMonth = yearly ? p.yearly : p.monthly;
  const fmt = (n: number) => Math.round(n).toLocaleString(p.locale);
  const shown = useCountUp(perMonth, currency);
  const billed = yearly ? `Billed ${p.symbol}${fmt(p.yearly * 12)} yearly` : "Billed monthly";
  const saving = `you save ${p.symbol}${fmt((p.monthly - p.yearly) * 12)}`;
  const titleId = useId();

  return (
    <div className={cn("grid gap-8 short:gap-6", className)}>
      <div className="flex flex-col items-start gap-6 lg:flex-row lg:items-end lg:justify-between">
        {header}
        <div className="flex flex-wrap gap-3">
          <Segmented
            legend="Billing period"
            value={cycle}
            onChange={setCycle}
            options={[
              { value: "monthly", label: "Monthly" },
              {
                value: "yearly",
                label: (
                  <>
                    Yearly
                    <span className="caption-3 rounded-full bg-(image:--brand-gradient) px-2 py-0.5 text-white">Save {YEARLY_SAVING}</span>
                  </>
                ),
              },
            ]}
          />
          <Segmented
            legend="Currency"
            value={currency}
            onChange={setCurrency}
            options={[
              { value: "inr", label: PRICES.inr.label },
              { value: "usd", label: PRICES.usd.label },
            ]}
          />
        </div>
      </div>

      <div className="grid gap-3 lg:grid-cols-[1.25fr_0.75fr]">
        {/* Growth: the plan most manufacturers start on. */}
        <article
          aria-labelledby={titleId}
          className="relative flex flex-col overflow-hidden rounded-[30px] border border-border bg-surface p-6 shadow-(--shadow-warm-lg) sm:p-8 lg:p-10 short:p-6"
        >
          <span
            aria-hidden
            className="pointer-events-none absolute -right-24 -bottom-24 size-64 rounded-full bg-[radial-gradient(circle,rgba(255,120,50,0.22),transparent_65%)]"
          />
          <div className="relative flex flex-wrap items-center justify-between gap-3">
            <h3 id={titleId} className="heading-5 text-foreground">
              Growth
            </h3>
            <span className="caption-3 rounded-full bg-(image:--brand-gradient) px-3 py-1 text-white">Most popular</span>
          </div>

          <div className="relative mt-10 short:mt-8" aria-hidden>
            {/* The monthly price, struck through, while yearly is chosen. */}
            <span
              className={cn(
                "title-2 absolute -top-7 left-0.5 text-[#B8ACA2] tabular line-through transition-[opacity,translate] duration-300 ease-base",
                yearly ? "translate-y-0 opacity-100" : "translate-y-1.5 opacity-0",
              )}
            >
              {p.symbol}
              {fmt(p.monthly)}
            </span>
            <p className="flex flex-wrap items-baseline gap-x-2">
              <span className="heading-3 text-foreground">{p.symbol}</span>
              <span className="text-[clamp(3.25rem,6vw,5rem)] leading-none font-semibold tracking-[-0.05em] text-foreground tabular">{fmt(shown)}</span>
              <span className="title-3 text-muted-foreground">/ month</span>
            </p>
          </div>
          <p className="body-6 relative mt-2 min-h-5 text-muted-foreground">
            {billed}
            {yearly && (
              <>
                {" · "}
                <b className="font-semibold text-accent">{saving}</b>
              </>
            )}
          </p>
          {/* What a screen reader hears when either toggle changes. */}
          <p className="sr-only" aria-live="polite">
            {`${p.symbol}${fmt(perMonth)} a month. ${billed}${yearly ? `, ${saving}` : ""}.`}
          </p>

          <ul className="relative mt-8 grid content-start gap-x-6 gap-y-4 sm:grid-cols-2 short:mt-6 short:gap-y-3" aria-label="Growth includes">
            {growthFeatures.map((f) => (
              <Feature key={f}>{f}</Feature>
            ))}
          </ul>

          {/* Buttons sit at the foot of the card, level with "Talk to us". */}
          <div className="relative mt-auto flex flex-wrap gap-3 pt-8 short:pt-6">
            <Link href={signupHref({ code: "growth" }, cycle)} className={mkButton({ variant: "brand", className: "flex-1" })}>
              Get started <ArrowRightIcon aria-hidden />
            </Link>
            <Link href="/login" className={mkButton({ variant: "secondary", className: "flex-1" })}>
              Log in
            </Link>
          </div>
        </article>

        {/* Custom: many cities and categories, priced with the team. */}
        <article aria-labelledby={`${titleId}-custom`} className="relative flex flex-col overflow-hidden rounded-[30px] bg-[#0B0D12] p-6 text-white sm:p-8 lg:p-10 short:p-6">
          <span
            aria-hidden
            className="pointer-events-none absolute -top-28 -right-28 size-80 rounded-full bg-[radial-gradient(circle,rgba(255,90,25,0.45),transparent_65%)]"
          />
          <h3 id={`${titleId}-custom`} className="heading-5 relative text-white">
            Custom
          </h3>
          <p className="relative mt-10 text-[clamp(2.75rem,4.5vw,3.75rem)] leading-none font-semibold tracking-[-0.05em] text-white short:mt-6 short:text-5xl">
            Custom
          </p>
          <p className="body-6 relative mt-2 text-[#A3A7B3]">Monthly or yearly, in INR or USD</p>
          <p className="body-6 relative mt-4 text-pretty text-[#A3A7B3] short:mt-2">
            For manufacturers running distribution across many cities, product lines and categories.
          </p>
          <ul className="relative mt-6 mb-8 grid content-start gap-3 short:mt-4 short:mb-6 short:gap-2" aria-label="Custom includes">
            {customFeatures.map((f) => (
              <Feature key={f} tone="dark">
                {f}
              </Feature>
            ))}
          </ul>
          <a
            href={customMailto}
            className={mkButton({
              variant: "secondary",
              className: "relative mt-auto border-white/25 bg-transparent text-white hover:border-white/40 hover:bg-white/10",
            })}
          >
            Talk to us
          </a>
        </article>
      </div>

      <ul className="caption-2 flex flex-wrap justify-between gap-x-6 gap-y-2 text-muted-foreground">
        <li className="inline-flex items-center gap-2">
          <CheckIcon className="size-4 shrink-0 text-(--accent-3)" weight="bold" aria-hidden />
          Every plan starts with a 3-week pilot in your city.
        </li>
        <li className="inline-flex items-center gap-2">
          <CheckIcon className="size-4 shrink-0 text-(--accent-3)" weight="bold" aria-hidden />
          Switch to yearly billing anytime and save {YEARLY_SAVING}.
        </li>
      </ul>
    </div>
  );
}
