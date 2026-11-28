import type { CSSProperties, HTMLAttributes, ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * One full screen chapter of the landing page. The section carries the
 * background (so the next scene fully covers it), the inner wrapper carries
 * the recede and arrive transform that SceneDeck drives.
 */
export function Scene({
  id,
  labelledBy,
  label,
  tone = "light",
  className,
  innerClassName,
  children,
}: {
  id: string;
  labelledBy?: string;
  label?: string;
  tone?: "light" | "dark";
  /** Background and text colour for the whole scene. */
  className?: string;
  innerClassName?: string;
  children: ReactNode;
}) {
  return (
    <section
      id={id}
      data-scene=""
      data-tone={tone}
      aria-labelledby={labelledBy}
      aria-label={labelledBy ? undefined : label}
      // On phones the nav floats over the page, so anchor jumps stop 64px short of the scene.
      className={cn("scene flex scroll-mt-16 flex-col lg:scroll-mt-0", className)}
    >
      <div
        className={cn(
          // Phones stack scenes in a normal flow, so they get a tighter vertical rhythm.
          // Below 85rem (1360px) wide the extra right padding keeps content clear of the section dots.
          // The breakpoint is in rem so it sorts after lg (64rem) and wins.
          // Short laptop screens trim the top and bottom so each scene fits one screen.
          "scene-inner mx-auto flex w-full max-w-[1280px] flex-1 flex-col justify-center px-4 py-12 sm:px-6 sm:py-16 lg:px-8 lg:pt-24 lg:pr-20 lg:pb-12 min-[85rem]:pr-8 short:pt-20 short:pb-6",
          innerClassName,
        )}
      >
        {children}
      </div>
      {/* A second snap point at the scene's end: when a scene is taller than a short screen,
          paging shows its last part before moving on. Same position as the start otherwise. */}
      <span className="scene-end" aria-hidden />
    </section>
  );
}

/** Marks a child for the staggered reveal; `i` is its place in the order. */
export function stagger(i: number): { "data-stagger": ""; style: CSSProperties } {
  return { "data-stagger": "", style: { "--i": i } as CSSProperties };
}

/** Small label above a scene heading, for light or dark scenes. */
export function SceneEyebrow({
  children,
  tone = "light",
  className,
  ...rest
}: { tone?: "light" | "dark" } & HTMLAttributes<HTMLParagraphElement>) {
  return (
    <p {...rest} className={cn("caption-1 inline-flex items-center gap-2", tone === "dark" ? "text-[#E8A487]" : "text-accent", className)}>
      {/* Light scenes: the brand site's small gradient square. Dark scenes keep their own colour. */}
      <span
        className={cn(tone === "dark" ? "size-2 rounded-full bg-[#E8A487]" : "size-2 rounded-[2px] bg-(image:--brand-gradient)")}
        aria-hidden
      />
      {children}
    </p>
  );
}
