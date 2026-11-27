"use client";

import { Skeleton } from "@/components/domain/states";
import { formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import { usePublicStats } from "./use-public-stats";

/** "N manufacturers on the waitlist", live from publicApi.stats(). */
export function WaitlistCount({ className, tone = "light" }: { className?: string; tone?: "light" | "dark" }) {
  const muted = tone === "dark" ? "text-white/60" : "text-muted-foreground";
  const strong = tone === "dark" ? "text-white" : "text-foreground";
  const { data, isPending, isError } = usePublicStats();

  if (isPending) {
    return (
      <span className={cn("inline-flex items-center gap-2", className)}>
        <Skeleton className="h-5 w-56 rounded-full" />
        <span className="sr-only">Loading waitlist count</span>
      </span>
    );
  }
  // The counter is social proof, not essential: on failure, say nothing wrong.
  if (isError || !data) {
    return <span className={cn("caption-2", muted, className)}>Early access opens soon</span>;
  }

  const n = data.waitlist_count;
  return (
    <span className={cn("caption-2 inline-flex items-center gap-2", muted, className)} aria-live="polite">
      <span className="size-2 rounded-full bg-success" aria-hidden />
      {n > 0 ? (
        <span>
          <strong className={cn("tabular font-semibold", strong)}>{formatNumber(n)}</strong>{" "}
          {n === 1 ? "manufacturer" : "manufacturers"} on the waitlist
        </span>
      ) : (
        <span>Be the first manufacturer on the waitlist</span>
      )}
    </span>
  );
}
