import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap ring-1 ring-inset [&_svg]:size-3",
  {
    variants: {
      tone: {
        neutral: "bg-surface-muted text-foreground-2 ring-border-strong/70",
        primary: "bg-primary-soft text-foreground ring-border-strong/70",
        success: "bg-success-soft text-success ring-success/15",
        warning: "bg-warning-soft text-warning ring-warning/15",
        danger: "bg-danger-soft text-danger ring-danger/15",
        info: "bg-info-soft text-info ring-info/15",
        accent: "bg-accent-soft text-accent ring-accent/15",
        ai: "bg-ai-soft text-ai ring-ai/15",
        outline: "bg-surface text-foreground ring-border-strong",
      },
    },
    defaultVariants: { tone: "neutral" },
  },
);

export type BadgeTone = NonNullable<VariantProps<typeof badgeVariants>["tone"]>;

export function Badge({
  className,
  tone,
  ...props
}: React.HTMLAttributes<HTMLSpanElement> & VariantProps<typeof badgeVariants>) {
  return <span className={cn(badgeVariants({ tone }), className)} {...props} />;
}
