"use client";

import { useId, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { PlusIcon } from "./icons";

/** `text` is the plain answer used for the FAQPage structured data. */
export type FaqItem = { q: string; a: ReactNode; text: string };

/**
 * Single open accordion. Closed answers stay in the document (hidden) so
 * search engines can read them; opening one fades it in with a short drop.
 */
export function FaqAccordion({ items, className }: { items: FaqItem[]; className?: string }) {
  const [open, setOpen] = useState<number | null>(0);
  const base = useId();

  return (
    <div className={cn("divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface", className)}>
      {items.map((item, i) => {
        const isOpen = open === i;
        const btnId = `${base}-q${i}`;
        const panelId = `${base}-a${i}`;
        return (
          <div key={item.q}>
            <h3>
              <button
                id={btnId}
                type="button"
                aria-expanded={isOpen}
                aria-controls={panelId}
                onClick={() => setOpen(isOpen ? null : i)}
                className="title-3 group flex w-full items-center gap-4 px-4 py-4 text-left text-foreground transition-colors duration-300 ease-base hover:bg-surface-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring sm:px-6"
              >
                <span className="flex-1 text-pretty">{item.q}</span>
                <span
                  className={cn(
                    "flex size-8 shrink-0 items-center justify-center rounded-full border transition-[transform,background-color,border-color,color] duration-500 ease-base",
                    isOpen ? "rotate-45 border-primary bg-primary text-primary-foreground" : "border-border text-foreground",
                  )}
                  aria-hidden
                >
                  <PlusIcon className="size-4" />
                </span>
              </button>
            </h3>
            <div id={panelId} role="region" aria-labelledby={btnId} hidden={!isOpen} className={cn(isOpen && "mk-drop")}>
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
