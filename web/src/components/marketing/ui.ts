import { cn } from "@/lib/utils";

/*
 * Button styles for the marketing site, applied to <Link>, <a> or <button>.
 * Main buttons: 8px vertical and 12px horizontal padding, Button-md text.
 * Hover shifts the background, active presses to 98%, focus shows a ring.
 */
const base =
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-xl px-3 py-2 " +
  "transition-[background-color,border-color,color,transform] duration-300 ease-base " +
  "active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring " +
  "disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0";

const variants = {
  primary: "bg-primary text-primary-foreground hover:bg-[#1C1F27]",
  // The main call to action: orange gradient with a warm glow (globals.css).
  brand: "mk-brand-button",
  secondary: "border border-border bg-surface text-foreground hover:border-foreground/20 hover:bg-surface-muted",
  ghost: "text-muted-foreground hover:bg-surface-muted hover:text-foreground",
} as const;

const sizes = {
  md: "button-md",
  sm: "button-sm",
} as const;

export function mkButton({
  variant = "primary",
  size = "md",
  className,
}: { variant?: keyof typeof variants; size?: keyof typeof sizes; className?: string } = {}) {
  return cn(base, variants[variant], sizes[size], className);
}

/** Card surface: full border, flat background, 16px radius. */
export const mkCard = "rounded-2xl border border-border bg-surface";

/** Inline text link inside running copy. */
export const mkTextLink =
  "font-medium text-foreground underline decoration-border underline-offset-4 transition-colors duration-300 ease-base hover:decoration-foreground";
