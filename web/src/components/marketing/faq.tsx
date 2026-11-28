"use client";

import { useId, useState, useSyncExternalStore, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { PlusIcon } from "./icons";

/** `text` is the plain answer used for the FAQPage structured data. */
export type FaqItem = { q: string; a: ReactNode; text: string };

/**
 * Single open accordion. Closed answers stay in the document (hidden) so
 * search engines can read them; opening one fades it in with a short drop.
 */
// Laptop windows too short to show all questions with the first one open.
const SHORT_SCREEN = "(min-width: 1024px) and (max-height: 739px)";

function subscribeShort(onChange: () => void) {
  const mq = window.matchMedia(SHORT_SCREEN);
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
}
const isShort = () => window.matchMedia(SHORT_SCREEN).matches;

export function FaqAccordion({
  items,
  className,
}: {
  items: FaqItem[];
  className?: string;
}) {
  // undefined until the visitor opens or closes one. Until then the first answer is open,
  // except where it would push the list past the bottom of the screen.
  const [chosen, setOpen] = useState<number | null>();
  const short = useSyncExternalStore(subscribeShort, isShort, () => false);
  const open = chosen === undefined ? (short ? null : 0) : chosen;
  const base = useId();

  return (
    // The brand site's FAQ: white questions on a cream panel.
    <div
      className={cn(
        "grid gap-2 rounded-[30px] bg-(--cream) p-3 sm:p-4 lg:gap-1 lg:p-3 short:p-2",
        className,
      )}
    >
      {items.map((item, i) => {
        const isOpen = open === i;
        const btnId = `${base}-q${i}`;
        const panelId = `${base}-a${i}`;
        return (
          <div
            key={item.q}
            className="overflow-hidden rounded-[18px] bg-surface"
          >
            <h3>
              <button
                id={btnId}
                type="button"
                aria-expanded={isOpen}
                aria-controls={panelId}
                onClick={() => setOpen(isOpen ? null : i)}
                className="title-3 group flex w-full items-center gap-4 px-4 py-4 text-left text-foreground transition-colors duration-300 ease-base hover:bg-surface-muted/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring sm:px-6 lg:py-3 short:py-2"
              >
                <span className="flex-1 text-pretty">{item.q}</span>
                <span
                  className={cn(
                    "flex size-8 shrink-0 items-center justify-center rounded-full text-accent transition-[transform,background-color] duration-500 ease-base",
                    isOpen ? "rotate-45 bg-accent-soft" : "bg-surface-muted",
                  )}
                  aria-hidden
                >
                  <PlusIcon className="size-4" />
                </span>
              </button>
            </h3>
            <div
              id={panelId}
              role="region"
              aria-labelledby={btnId}
              hidden={!isOpen}
              className={cn(isOpen && "mk-drop")}
            >
              <div className="body-3 grid gap-3 px-4 pb-6 text-pretty text-muted-foreground sm:px-6 [&_a]:font-medium [&_a]:text-foreground [&_a]:underline [&_a]:decoration-border [&_a]:underline-offset-4 hover:[&_a]:decoration-foreground">
                {item.a}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
