"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";

type SceneMeta = { id: string; title: string };

// Full screen scenes on large landscape screens, also with reduced motion (globals.css
// then drops only the recede transition). Keep in step with the scene media queries there.
const SCENES_QUERY = "(min-width: 1024px) and (min-height: 640px) and (orientation: landscape)";

/**
 * Runs the landing page as a sequence of full screen scenes.
 *
 * Scrolling stays native: on large screens CSS snaps one scene at a time
 * (scroll-snap-stop: always), so wheels, trackpads, keyboards, anchor links
 * and find in page all behave as usual and nothing intercepts input. One
 * passive scroll listener, throttled through requestAnimationFrame, writes
 * each nearby scene's --enter and --exit, which CSS turns into the recede and
 * arrive transition. It also marks scenes as seen (for staggered reveals),
 * tells the nav whether it sits over a dark scene, and drives the progress dots.
 */
export function SceneDeck({ scenes, children }: { scenes: SceneMeta[]; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);

  useEffect(() => {
    const root = document.documentElement;
    const deck = ref.current;
    if (!deck) return;
    const els = Array.from(deck.querySelectorAll<HTMLElement>(":scope > [data-scene]"));
    const mq = window.matchMedia(SCENES_QUERY);
    const applyMode = () => {
      if (mq.matches) root.dataset.scenes = "";
      else delete root.dataset.scenes;
    };
    applyMode();

    let raf = 0;
    let current = -1;
    let tone = "";
    const last = new Map<HTMLElement, string>();

    function update() {
      raf = 0;
      const vh = window.innerHeight;
      let nextActive = 0;
      let nextTone = "light";
      els.forEach((el, i) => {
        const r = el.getBoundingClientRect();
        // Only scenes on or next to the screen need new values.
        if (r.bottom > -vh && r.top < vh * 2) {
          const enter = Math.min(1, Math.max(0, 1 - r.top / vh));
          const exit = Math.min(1, Math.max(0, (vh - r.bottom) / vh));
          const key = `${enter.toFixed(3)}|${exit.toFixed(3)}`;
          if (last.get(el) !== key) {
            last.set(el, key);
            el.style.setProperty("--enter", enter.toFixed(3));
            el.style.setProperty("--exit", exit.toFixed(3));
          }
          if (r.top < vh * 0.75 && !("seen" in el.dataset)) el.dataset.seen = "";
        }
        if (r.top <= vh * 0.5 && r.bottom > vh * 0.5) nextActive = i;
        // The nav floats over the top 64px of the screen.
        if (r.top <= 32 && r.bottom > 32) nextTone = el.dataset.tone ?? "light";
      });
      if (nextActive !== current) {
        if (current >= 0) delete els[current]?.dataset.active;
        els[nextActive].dataset.active = "";
        current = nextActive;
        setActive(nextActive);
      }
      if (nextTone !== tone) {
        tone = nextTone;
        root.dataset.navTone = nextTone;
      }
    }
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(update);
    };

    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll, { passive: true });
    mq.addEventListener("change", applyMode);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      mq.removeEventListener("change", applyMode);
      delete root.dataset.scenes;
      delete root.dataset.navTone;
    };
  }, []);

  const goTo = (id: string) => {
    const el = document.getElementById(id);
    if (!el) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
  };

  return (
    <>
      <div ref={ref}>{children}</div>
      <nav
        aria-label="Page sections"
        className="fixed top-1/2 right-6 z-30 hidden -translate-y-1/2 lg:block"
      >
        <ol
          className="grid gap-1 rounded-full border border-border/70 p-1"
          style={{
            backgroundColor: "var(--nav-surface)",
            backdropFilter: "blur(16px) saturate(180%)",
            WebkitBackdropFilter: "blur(16px) saturate(180%)",
          }}
        >
          {scenes.map((s, i) => {
            const isActive = i === active;
            return (
              <li key={s.id}>
                <button
                  type="button"
                  onClick={() => goTo(s.id)}
                  aria-label={`${s.title}${isActive ? " (current section)" : ""}`}
                  aria-current={isActive ? "step" : undefined}
                  className="group relative grid size-6 place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  <span
                    className={cn(
                      "block h-4 w-1.5 rounded-full transition-[scale,background-color] duration-500 ease-base",
                      isActive
                        ? "bg-foreground in-data-[nav-tone=dark]:bg-white"
                        : "scale-y-[0.375] bg-foreground/25 group-hover:bg-foreground/60 in-data-[nav-tone=dark]:bg-white/30 in-data-[nav-tone=dark]:group-hover:bg-white/70",
                    )}
                  />
                  <span className="caption-4 pointer-events-none absolute right-8 rounded-full bg-primary px-2 py-1 whitespace-nowrap text-primary-foreground opacity-0 transition-opacity duration-300 ease-base group-hover:opacity-100 group-focus-visible:opacity-100">
                    {s.title}
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      </nav>
    </>
  );
}
