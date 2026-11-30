import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";

/**
 * A headline number. The icon sits in a warm tile; "attention" cards carry the
 * brand gradient edge so the one number that needs action stands out, as the
 * landing page uses orange only for what matters.
 */
export function KpiCard({
  label,
  value,
  hint,
  icon,
  href,
  tone = "default",
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  icon?: ReactNode;
  href?: string;
  tone?: "default" | "attention";
}) {
  const body = (
    <Card
      className={cn(
        "relative flex h-full flex-col gap-3 overflow-hidden p-5 transition-[transform,box-shadow,border-color] duration-200 ease-base",
        href && "group-hover:-translate-y-0.5 group-hover:border-border-strong group-hover:shadow-warm-lg motion-reduce:group-hover:translate-y-0",
        tone === "attention" && "border-accent-bright/30 bg-gradient-to-br from-surface to-accent-soft/60",
      )}
    >
      {tone === "attention" && <span aria-hidden className="brand-fill absolute inset-x-0 top-0 h-1" />}
      <div className="flex items-start justify-between gap-3">
        <span className="text-[13px] font-medium text-muted-foreground">{label}</span>
        {icon && (
          <span
            className={cn(
              "inline-flex size-8 shrink-0 items-center justify-center rounded-lg [&_svg]:size-4",
              tone === "attention" ? "brand-fill shadow-sm" : "bg-surface-muted text-accent",
            )}
          >
            {icon}
          </span>
        )}
      </div>
      <div className="tabular font-display text-[28px] font-semibold leading-none tracking-tight">{value}</div>
      {(hint || href) && (
        <div className="mt-auto flex items-center justify-between gap-2 text-xs text-muted-foreground">
          <span>{hint}</span>
          {href && (
            <ArrowUpRight
              className="size-4 shrink-0 text-muted-foreground transition-colors group-hover:text-accent"
              aria-hidden
            />
          )}
        </div>
      )}
    </Card>
  );
  return href ? (
    <Link href={href} className="group block rounded-2xl focus-visible:outline-offset-4">
      {body}
    </Link>
  ) : (
    body
  );
}
