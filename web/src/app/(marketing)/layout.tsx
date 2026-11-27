import type { ReactNode } from "react";
import { SiteNav } from "@/components/marketing/site-nav";
import { SiteFooter } from "@/components/marketing/site-footer";

// Public layout for the landing page, the policy pages and self-serve signup.
// Renders the one <main> landmark: pages inside it should not add another.
const baseCss = `
html { scroll-behavior: smooth; }
@media (prefers-reduced-motion: reduce) { html { scroll-behavior: auto; } }
`;

export default function MarketingLayout({ children }: { children: ReactNode }) {
  return (
    <div className="font-marketing flex min-h-dvh flex-col overflow-x-clip bg-background text-foreground">
      <style href="distrik-marketing-base" precedence="default">
        {baseCss}
      </style>
      <noscript>
        <style>{`[data-stagger],.tagline-word{opacity:1!important;translate:none!important}`}</style>
      </noscript>
      <a
        href="#main"
        className="button-sm sr-only z-50 rounded-xl bg-primary px-3 py-2 text-primary-foreground focus:not-sr-only focus:fixed focus:top-4 focus:left-4"
      >
        Skip to content
      </a>
      <SiteNav />
      <main id="main" tabIndex={-1} className="flex-1 outline-none">
        {children}
      </main>
      <SiteFooter />
    </div>
  );
}
