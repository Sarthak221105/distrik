"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { EmptyState, ErrorState, Skeleton } from "@/components/domain/states";
import { formatINR } from "@/lib/format";
import {
  amountFor,
  limitLabel,
  monthlyEquivalent,
  yearlySavingPct,
  DEFAULT_PLANS,
  type BillingCycle,
  type PublicPlan,
} from "@/lib/plans";
import { cn } from "@/lib/utils";
import { CheckIcon, MegaphoneIcon, TargetIcon, UsersThreeIcon } from "./icons";
import { mkButton } from "./ui";
import { usePublicStats } from "./use-public-stats";

export function signupHref(plan: Pick<PublicPlan, "code">, cycle: BillingCycle) {
  return `/signup?plan=${encodeURIComponent(plan.code)}&cycle=${cycle}`;
}

function plural(n: number | null | undefined, one: string, many: string) {
  return n === 1 ? one : many;
}

/** Plan limits as readable lines ("3 seats", "Unlimited active campaigns"). */
export function planLimitLines(plan: PublicPlan): { icon: ReactNode; label: string }[] {
  const { seats, active_campaigns, prospects_per_month } = plan.limits ?? {};
  const lines: { icon: ReactNode; label: string }[] = [];
  if (seats !== undefined) lines.push({ icon: <UsersThreeIcon aria-hidden />, label: limitLabel(seats, plural(seats, "team seat", "team seats")) });
  if (active_campaigns !== undefined)
    lines.push({
      icon: <MegaphoneIcon aria-hidden />,
      label: limitLabel(active_campaigns, plural(active_campaigns, "active campaign", "active campaigns")),
    });
  if (prospects_per_month !== undefined)
    lines.push({
      icon: <TargetIcon aria-hidden />,
      label: `${limitLabel(prospects_per_month, plural(prospects_per_month, "prospect", "prospects"))} a month`,
    });
  return lines;
}

/* ------------------------------------------------------------- toggle */

export function BillingCycleToggle({
  value,
  onChange,
  savingPct,
  className,
}: {
  value: BillingCycle;
  onChange: (cycle: BillingCycle) => void;
  savingPct: number;
  className?: string;
}) {
  const name = useId();
  const options: { value: BillingCycle; label: string }[] = [
    { value: "monthly", label: "Monthly" },
    { value: "yearly", label: "Yearly" },
  ];
  return (
    <fieldset className={cn("inline-flex flex-wrap items-center justify-center gap-3", className)}>
      <legend className="sr-only">Billing cycle</legend>
      <div className="inline-flex rounded-full border border-border bg-surface p-1">
        {options.map((o) => {
          const checked = value === o.value;
          return (
            <label
              key={o.value}
              className={cn(
                "title-4 relative cursor-pointer rounded-full px-4 py-2 transition-colors duration-300 ease-base has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring",
                checked ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              <input
                type="radio"
                name={name}
                value={o.value}
                checked={checked}
                onChange={() => onChange(o.value)}
                className="sr-only"
              />
              {o.label}
            </label>
          );
        })}
      </div>
      {savingPct > 0 && <span className="caption-3 rounded-full bg-accent-soft px-2 py-1 text-accent">Save {savingPct}% yearly</span>}
    </fieldset>
  );
}

/* --------------------------------------------------------------- card */

export function PlanPrice({ plan, cycle, size = "lg" }: { plan: PublicPlan; cycle: BillingCycle; size?: "lg" | "sm" }) {
  const perMonth = monthlyEquivalent(plan, cycle);
  const showStrike = cycle === "yearly" && plan.monthly_price_paise > perMonth;
  return (
    <div className="grid gap-1">
      <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        {showStrike && (
          <span className={cn("tabular text-muted-foreground line-through", size === "lg" ? "body-3" : "body-6")}>
            <span className="sr-only">Was </span>
            {formatINR(plan.monthly_price_paise, { whole: true })}
          </span>
        )}
        <span className={cn("tabular text-foreground", size === "lg" ? "heading-3" : "heading-5")}>
          {formatINR(perMonth, { whole: true })}
        </span>
        <span className="caption-1 text-muted-foreground">/ month + GST</span>
      </p>
      <p className="caption-5 tabular text-muted-foreground">
        {cycle === "yearly" ? `Billed ${formatINR(amountFor(plan, "yearly"), { whole: true })} yearly + GST` : "Billed monthly · cancel any time"}
      </p>
    </div>
  );
}

export function PlanCard({
  plan,
  cycle,
  href,
  ctaLabel,
  selected,
  compact,
  className,
}: {
  plan: PublicPlan;
  cycle: BillingCycle;
  /** Defaults to /signup?plan=<code>&cycle=<cycle>. Pass null to hide the button. */
  href?: string | null;
  ctaLabel?: string;
  selected?: boolean;
  /** Tighter padding and gaps, so three plans fit one screen. */
  compact?: boolean;
  className?: string;
}) {
  const featured = plan.is_featured;
  const titleId = useId();
  const link = href === undefined ? signupHref(plan, cycle) : href;
  return (
    <article
      aria-labelledby={titleId}
      className={cn(
        "relative flex h-full flex-col rounded-2xl border bg-surface p-6",
        compact ? "gap-4" : "gap-6 lg:p-8",
        featured ? "border-foreground" : "border-border",
        selected && "outline-2 outline-offset-2 outline-primary",
        className,
      )}
    >
      <div className="grid gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <h3 id={titleId} className="heading-6 text-foreground">
            {plan.name}
          </h3>
          {featured && <span className="caption-3 rounded-full bg-primary px-2 py-0.5 text-primary-foreground">Most popular</span>}
        </div>
        {plan.tagline && <p className="body-6 text-muted-foreground">{plan.tagline}</p>}
      </div>

      <PlanPrice plan={plan} cycle={cycle} />

      {link && (
        <Link href={link} className={mkButton({ variant: featured ? "primary" : "secondary", className: "w-full" })}>
          {ctaLabel ?? `Choose ${plan.name}`}
          <span className="sr-only"> ({cycle === "yearly" ? "billed yearly" : "billed monthly"})</span>
        </Link>
      )}

      <div className={cn("grid border-t border-border", compact ? "gap-3 pt-4" : "gap-4 pt-6")}>
        <ul className={cn("grid", compact ? "gap-2" : "gap-3")} aria-label={`${plan.name} limits`}>
          {planLimitLines(plan).map((l) => (
            <li key={l.label} className="body-5 flex items-center gap-3 text-foreground [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-accent">
              {l.icon}
              {l.label}
            </li>
          ))}
        </ul>
        {plan.features.length > 0 && (
          <ul className={cn("grid", compact ? "gap-2" : "gap-3")} aria-label={`${plan.name} features`}>
            {plan.features.map((f) => (
              <li key={f} className="body-6 flex items-start gap-3 text-muted-foreground">
                <CheckIcon className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />
                <span>{f}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </article>
  );
}

/** Loading placeholder shaped like a plan card. */
export function PlanCardSkeleton() {
  return (
    <div className="flex flex-col gap-6 rounded-2xl border border-border bg-surface p-6 lg:p-8" aria-hidden>
      <div className="grid gap-2">
        <Skeleton className="h-6 w-24" />
        <Skeleton className="h-4 w-40" />
      </div>
      <Skeleton className="h-10 w-36" />
      <Skeleton className="h-10 w-full rounded-xl" />
      <div className="grid gap-3 border-t border-border pt-6">
        {Array.from({ length: 6 }).map((_, i) => (
          <Skeleton key={i} className="h-4 w-full" />
        ))}
      </div>
    </div>
  );
}

/** Compact one line plan summary, e.g. for the signup page. */
export function PlanSummary({
  plan,
  cycle,
  action,
  className,
}: {
  plan: PublicPlan;
  cycle: BillingCycle;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-wrap items-center gap-4 rounded-2xl border border-border bg-surface p-4", className)}>
      <div className="grid min-w-0 flex-1 gap-1">
        <p className="title-3 flex items-center gap-2 text-foreground">
          {plan.name}
          {plan.is_featured && <span className="caption-3 rounded-full bg-primary-soft px-2 py-0.5 text-primary">Most popular</span>}
        </p>
        <p className="caption-5 text-muted-foreground">{planLimitLines(plan).map((l) => l.label).join(" · ")}</p>
      </div>
      <PlanPrice plan={plan} cycle={cycle} size="sm" />
      {action}
    </div>
  );
}

/* ------------------------------------------------------------ section */

/**
 * Billing toggle plus the plan grid, fed by publicApi.stats() through
 * TanStack Query. Handles loading, empty and error states.
 */
export function PricingPlans({
  initialCycle = "monthly",
  showFootnote = true,
  header,
  compact,
  className,
}: {
  initialCycle?: BillingCycle;
  showFootnote?: boolean;
  /** Shown beside the billing toggle on wide screens (the toggle is centred without it). */
  header?: ReactNode;
  compact?: boolean;
  className?: string;
}) {
  const [cycle, setCycle] = useState<BillingCycle>(initialCycle);
  const { data, isPending, isError, error, refetch } = usePublicStats();
  const plans = data?.plans && data.plans.length > 0 ? data.plans : DEFAULT_PLANS;
  const saving = yearlySavingPct(plans);
  const featured = Math.max(0, plans.findIndex((p) => p.is_featured));
  // In compact mode, phones and tablets swipe through the plans instead of stacking them.
  const swipe = Boolean(compact) && plans.length > 1;
  const rowRef = useRef<HTMLDivElement>(null);
  const loading = isPending && !data;

  // Open the swipeable row on the most popular plan, centred, once the row is on the page.
  useEffect(() => {
    const row = rowRef.current;
    if (loading || !swipe || !row || row.scrollWidth <= row.clientWidth) return;
    const card = row.children[featured] as HTMLElement | undefined;
    if (card) row.scrollLeft = card.offsetLeft - (row.clientWidth - card.clientWidth) / 2;
  }, [loading, swipe, featured, plans.length]);

  return (
    <div className={cn("grid", compact ? "gap-6" : "gap-8", className)}>
      {header ? (
        <div className="flex flex-col items-start gap-6 lg:flex-row lg:items-end lg:justify-between">
          {header}
          <BillingCycleToggle value={cycle} onChange={setCycle} savingPct={saving} className="lg:justify-end" />
        </div>
      ) : (
        <div className="flex justify-center">
          <BillingCycleToggle value={cycle} onChange={setCycle} savingPct={saving} />
        </div>
      )}

      {loading ? (
        <div className="mx-auto grid w-full max-w-xl gap-4 lg:max-w-none lg:grid-cols-3 lg:gap-6" aria-busy="true">
          <span className="sr-only" role="status">
            Loading plans
          </span>
          <PlanCardSkeleton />
          <PlanCardSkeleton />
          <PlanCardSkeleton />
        </div>
      ) : plans.length > 0 ? (
        <div className="grid gap-3">
          <div
            ref={rowRef}
            className={cn(
              swipe
                ? "relative -mx-4 flex snap-x snap-mandatory items-stretch gap-4 overflow-x-auto px-4 pb-2 [scrollbar-width:none] sm:-mx-6 sm:px-6 lg:mx-auto lg:grid lg:w-full lg:snap-none lg:overflow-visible lg:px-0 lg:pb-0 lg:gap-6 [&::-webkit-scrollbar]:hidden"
                : "mx-auto grid w-full items-stretch gap-4 lg:gap-6",
              plans.length === 1 ? "max-w-md" : plans.length === 2 ? "max-w-3xl md:grid-cols-2" : swipe ? "lg:grid-cols-3" : "max-w-xl lg:max-w-none lg:grid-cols-3",
            )}
          >
            {plans.map((p) => (
              <PlanCard
                key={p.code}
                plan={p}
                cycle={cycle}
                compact={compact}
                className={swipe ? "w-[85%] shrink-0 snap-center sm:w-[60%] lg:w-auto lg:shrink" : undefined}
              />
            ))}
          </div>
          {swipe && <p className="caption-5 text-center text-muted-foreground lg:hidden">Swipe to compare plans</p>}
        </div>
      ) : isError ? (
        <ErrorState title="Could not load plans" error={error} onRetry={() => void refetch()} className="mx-auto w-full max-w-xl rounded-2xl" />
      ) : (
        <EmptyState
          title="Plans are being finalised"
          description="Join the waitlist and we will email you as soon as plans open."
          action={
            <Link href="/#waitlist" className={mkButton()}>
              Join the waitlist
            </Link>
          }
          className="mx-auto w-full max-w-xl rounded-2xl bg-surface"
        />
      )}

      {showFootnote && (
        <p className="caption-2 mx-auto max-w-[680px] text-center text-pretty text-muted-foreground">
          Prices in INR, plus GST. Online payment is coming soon: choose a plan to join the waitlist, and we will activate
          your workspace and email you a sign in link. You are not charged before then.
        </p>
      )}
    </div>
  );
}
