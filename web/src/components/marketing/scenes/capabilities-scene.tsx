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
    setActive(next);
    tabs.current[next]?.focus();
  };

  return (
    <Scene id="product" labelledBy="product-title" className="bg-background">
      <div className="grid items-center gap-12 lg:grid-cols-[0.9fr_1.1fr] lg:gap-16">
        <div className="flex flex-col items-start">
          <SceneEyebrow {...stagger(0)}>What Distrik does</SceneEyebrow>
          <h2 id="product-title" className="heading-4 mt-4 max-w-[680px] text-balance text-foreground md:heading-3" {...stagger(1)}>
            An AI sales agent built for FMCG manufacturers entering new markets
          </h2>

          <div role="tablist" aria-label="Capabilities" aria-orientation="vertical" className="mt-8 grid w-full" {...stagger(2)}>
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
                  onClick={() => setActive(i)}
                  onKeyDown={(e) => onKey(e, i)}
                  className={cn(
                    "group grid grid-cols-[auto_1fr] items-start gap-x-4 border-t border-border py-4 text-left transition-colors duration-300 ease-base last:border-b focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                    selected ? "text-foreground" : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <span
                    className={cn(
                      "flex size-8 items-center justify-center rounded-xl transition-colors duration-300 ease-base [&_svg]:size-4",
                      selected ? "bg-primary text-primary-foreground" : "bg-surface-muted text-muted-foreground group-hover:text-foreground",
                    )}
                    aria-hidden
                  >
                    {c.icon}
                  </span>
                  <span className="title-2 self-center">{c.title}</span>
                  {/* The description shows for the selected capability only; it stays in the panel for the rest. */}
                  <span className={cn("body-6 col-start-2 mt-1 text-pretty text-muted-foreground", !selected && "hidden")}>{c.body}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* The deck: the selected panel in front, the next two stacked behind it. */}
        <div className="relative mt-12 h-[440px] sm:h-[480px] lg:mt-12" {...stagger(3)}>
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
