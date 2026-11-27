import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Standard marketing container: 1200px max, 16 / 24 / 32px gutters. */
export const CONTAINER = "mx-auto w-full max-w-[1200px] px-4 sm:px-6 lg:px-8";

/** Standard horizontal container for marketing pages (policies, signup). */
export function Container({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn(CONTAINER, className)}>{children}</div>;
}
