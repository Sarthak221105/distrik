"use client";

import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { ApprovalPanel, ConversationPanel, LeadReviewPanel, OrderPanel, TeamPanel } from "../capability-panels";
import { MagnifyingGlassIcon, ReceiptIcon, ScalesIcon, UsersThreeIcon, WhatsappLogoIcon } from "../icons";
import { Scene, SceneEyebrow, stagger } from "../scene";

const capabilities: { key: string; icon: ReactNode; title: string; body: string; panel: ReactNode }[] = [
  {
    key: "find",
    icon: <MagnifyingGlassIcon />,
    title: "Find distributors",
    body: "Name a city and a product. Distrik finds distributors, stockists and wholesalers, removes duplicates and scores each one for fit. Your team approves who gets contacted.",
    panel: <LeadReviewPanel />,
  },
  {
    key: "sell",
    icon: <WhatsappLogoIcon />,
    title: "Sell on WhatsApp",
    body: "Answers product questions, shares your catalogue and follows up in English, Hindi or Hinglish, only with buyers who have opted in.",
    panel: <ConversationPanel />,
  },
  {
    key: "price",
    icon: <ScalesIcon />,
    title: "Hold your price",
    body: "Every price comes from your rules in the database. An ask below your floor reaches your sales head as a one tap approval.",
    panel: <ApprovalPanel />,
  },
  {
    key: "order",
    icon: <ReceiptIcon />,
    title: "Quotation to order",
    body: "GST quotation PDFs go out on their own. Purchase orders are read and matched to the quotation, and become orders when you confirm.",
    panel: <OrderPanel />,
  },
  {
    key: "team",
    icon: <UsersThreeIcon />,
    title: "Your team in control",
    body: "Approval limits for each person, take over any conversation, and a rep app with only assigned leads that works offline.",
    panel: <TeamPanel />,
  },
];

/**
 * Scene 4. What Distrik does, as a layered deck of real screens. Choosing a
 * capability brings its panel forward; the others recede behind it. Tabs
 * pattern: arrow keys move between capabilities, Home and End jump.
 */
export function CapabilitiesScene() {
  const [active, setActive] = useState(0);
  const base = useId();
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const n = capabilities.length;

  const onKey = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const next =
      e.key === "ArrowDown" || e.key === "ArrowRight"
        ? (i + 1) % n
        : e.key === "ArrowUp" || e.key === "ArrowLeft"
          ? (i - 1 + n) % n
          : e.key === "Home"
            ? 0
            : e.key === "End"
              ? n - 1
              : -1;
    if (next < 0) return;
    e.preventDefault();
    select(next);
    tabs.current[next]?.focus();
  };

  // On phones the tabs are a sideways row: keep the chosen one in view.
  const select = (i: number) => {
    setActive(i);
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    tabs.current[i]?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: reduce ? "auto" : "smooth" });
  };

  return (
    <Scene id="product" labelledBy="product-title" className="mk-bg-stage">
      {/* grid-cols-1 and min-w-0 let the chip row scroll inside the column instead of widening it. */}
      <div className="grid grid-cols-1 items-center gap-8 lg:grid-cols-[0.9fr_1.1fr] lg:gap-16">
        <div className="flex min-w-0 flex-col items-start">
          <SceneEyebrow {...stagger(0)}>What Distrik does</SceneEyebrow>
          <h2 id="product-title" className="heading-4 mt-4 max-w-[680px] text-balance text-foreground md:heading-3" {...stagger(1)}>
            An AI sales agent built for FMCG manufacturers entering new markets
          </h2>

          {/* Phones: a row of chips you can swipe. Large screens: a vertical list. */}
          <div
            role="tablist"
            aria-label="Capabilities"
            className="-mx-4 mt-8 short:mt-6 flex w-[calc(100%+32px)] gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] sm:-mx-6 sm:w-[calc(100%+48px)] sm:px-6 lg:mx-0 lg:grid lg:w-full lg:gap-0 lg:overflow-visible lg:px-0 lg:pb-0 [&::-webkit-scrollbar]:hidden"
            {...stagger(2)}
          >
            {capabilities.map((c, i) => {
              const selected = i === active;
              return (
                <button
                  key={c.key}
                  ref={(el) => {
                    tabs.current[i] = el;
                  }}
                  id={`${base}-tab-${c.key}`}
                  role="tab"
                  type="button"
                  aria-selected={selected}
                  aria-controls={`${base}-panel-${c.key}`}
                  tabIndex={selected ? 0 : -1}
                  onClick={() => select(i)}
                  onKeyDown={(e) => onKey(e, i)}
                  className={cn(
                    "group flex shrink-0 items-center gap-2 rounded-full border py-2 pr-4 pl-2 text-left transition-colors duration-300 ease-base focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                    "lg:grid lg:shrink lg:grid-cols-[auto_1fr] lg:items-start lg:gap-x-4 lg:gap-y-0 lg:rounded-none lg:border-0 lg:border-t lg:border-border lg:bg-transparent lg:px-0 lg:py-4 lg:last:border-b short:py-3",
                    selected
                      ? "border-primary bg-primary text-primary-foreground lg:text-foreground"
                      : "border-border bg-surface text-muted-foreground hover:text-foreground",
                  )}
                >
                  <span
                    className={cn(
                      "flex size-6 items-center justify-center rounded-full transition-colors duration-300 ease-base lg:size-8 lg:rounded-xl [&_svg]:size-4",
                      selected
                        ? "bg-white/15 text-primary-foreground lg:bg-primary"
                        : "bg-surface-muted text-muted-foreground group-hover:text-foreground",
                    )}
                    aria-hidden
                  >
                    {c.icon}
                  </span>
                  <span className="title-4 whitespace-nowrap lg:title-2 lg:self-center lg:whitespace-normal">{c.title}</span>
                  {/* Large screens: the description shows under the selected capability. */}
                  <span className={cn("body-6 col-start-2 mt-1 hidden text-pretty text-muted-foreground", selected && "lg:block")}>{c.body}</span>
                </button>
              );
            })}
          </div>
          {/* Phones: the selected capability's description sits between the chips and its panel. */}
          <p className="body-6 mt-4 min-h-16 text-pretty text-muted-foreground lg:hidden" aria-live="polite">
            {capabilities[active].body}
          </p>
        </div>

        {/* The deck: the selected panel in front, the next two stacked behind it. */}
        {/* mt-12 leaves room for the two panels peeking above the front one. */}
        <div className="relative mt-12 h-[440px] sm:h-[480px]" {...stagger(3)}>
          {capabilities.map((c, i) => {
            const depth = (i - active + n) % n;
            const shown = depth <= 2;
            return (
              <div
                key={c.key}
                id={`${base}-panel-${c.key}`}
                role="tabpanel"
                aria-labelledby={`${base}-tab-${c.key}`}
                aria-hidden={depth !== 0}
                inert={depth !== 0}
                className="absolute inset-0 transition-[transform,opacity] duration-500 ease-base motion-reduce:transition-opacity"
                style={{
                  transform: `translate3d(0, ${depth * -24}px, 0) scale(${1 - depth * 0.05})`,
                  transformOrigin: "50% 0%",
                  opacity: shown ? 1 - depth * 0.35 : 0,
                  zIndex: n - depth,
                }}
              >
                {c.panel}
              </div>
            );
          })}
        </div>
      </div>
    </Scene>
  );
}
