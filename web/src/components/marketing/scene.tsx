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
          "scene-inner mx-auto flex w-full max-w-[1280px] flex-1 flex-col justify-center px-4 py-12 sm:px-6 sm:py-16 lg:px-8 lg:pt-24 lg:pb-12",
          innerClassName,
        )}
      >
        {children}
      </div>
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
      <span className={cn("size-2 rounded-full", tone === "dark" ? "bg-[#E8A487]" : "bg-accent")} aria-hidden />
      {children}
    </p>
  );
}
