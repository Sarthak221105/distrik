import type { Metadata } from "next";
import Link from "next/link";
import { Logo } from "@/components/marketing/logo";
import { mkButton } from "@/components/marketing/ui";

export const metadata: Metadata = {
  title: "Page not found",
  robots: { index: false },
};

/** Branded 404 for any unmatched route, with a way back. */
export default function NotFound() {
  return (
    <div className="font-marketing flex min-h-dvh flex-col bg-background px-4 py-6 text-foreground sm:px-6">
      <header className="mx-auto flex w-full max-w-[1200px]">
        <Logo />
      </header>
      <main id="main" className="mx-auto flex w-full max-w-[680px] flex-1 flex-col items-center justify-center gap-6 py-16 text-center">
        <p className="caption-3 rounded-full border border-border bg-surface px-3 py-1 text-muted-foreground">Error 404</p>
        <h1 className="hero-heading-gradient heading-3 pb-2 text-balance sm:heading-2">This page is not on the map</h1>
        <p className="body-3 max-w-[480px] text-pretty text-muted-foreground sm:body-7">
          The link may be old or mistyped. Head back to the homepage, or sign in to open your workspace.
        </p>
        <div className="flex flex-wrap justify-center gap-3">
          <Link href="/" className={mkButton()}>
            Back to the homepage
          </Link>
          <Link href="/login" className={mkButton({ variant: "secondary" })}>
            Sign in
          </Link>
        </div>
      </main>
    </div>
  );
}
