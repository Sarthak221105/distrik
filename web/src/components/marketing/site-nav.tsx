"use client";

import { useEffect, useState, type CSSProperties } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown";
import { cn } from "@/lib/utils";
import { CaretDownIcon } from "./icons";
import { Logo } from "./logo";
import { policyLinks, productLinks } from "./links";
import { mkButton } from "./ui";

// Backdrop filters are set inline on purpose: they must survive class purging
// and always render the frosted surface (see the navbar history in git).
const barGlass: CSSProperties = {
  // --nav-surface is translucent white, or translucent ink over a dark scene (globals.css).
  backgroundColor: "var(--nav-surface)",
  backdropFilter: "blur(16px) saturate(180%)",
  WebkitBackdropFilter: "blur(16px) saturate(180%)",
};
const panelGlass: CSSProperties = {
  backgroundColor: "rgba(255, 250, 246, 0.97)",
  backdropFilter: "blur(24px) saturate(160%)",
  WebkitBackdropFilter: "blur(24px) saturate(160%)",
};

const sectionIds = productLinks.map((l) => l.href.split("#")[1]);

const navLinkBase = "title-4 rounded-xl px-3 py-2 transition-colors duration-300 ease-base";
const navTones = {
  light: {
    link: "text-muted-foreground hover:bg-surface-muted hover:text-foreground",
    active: "bg-surface-muted text-foreground",
    bar: "border-border/70",
    divider: "bg-border",
    cta: "",
    glyph: "bg-foreground",
    toggle: "hover:bg-surface-muted",
  },
  dark: {
    link: "text-white/70 hover:bg-white/10 hover:text-white",
    active: "bg-white/10 text-white",
    bar: "border-white/10",
    divider: "bg-white/15",
    cta: "bg-white text-black hover:bg-white/90",
    glyph: "bg-white",
    toggle: "hover:bg-white/10",
  },
} as const;

/** "dark" while the nav floats over a dark landing scene (SceneDeck sets data-nav-tone on <html>). */
function useNavTone() {
  const [tone, setTone] = useState<"light" | "dark">("light");
  useEffect(() => {
    const root = document.documentElement;
    const read = () => setTone(root.dataset.navTone === "dark" ? "dark" : "light");
    read();
    const mo = new MutationObserver(read);
    mo.observe(root, { attributes: true, attributeFilter: ["data-nav-tone"] });
    return () => mo.disconnect();
  }, []);
  return tone;
}

/** The landing section in the middle of the viewport, from IntersectionObserver. */
function useActiveSection(enabled: boolean) {
  const [active, setActive] = useState<string | null>(null);

  useEffect(() => {
    if (!enabled || typeof IntersectionObserver === "undefined") return;
    const visible = new Set<string>();
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) visible.add(e.target.id);
          else visible.delete(e.target.id);
        }
        setActive(sectionIds.find((id) => visible.has(id)) ?? null);
      },
      { rootMargin: "-40% 0px -55% 0px" },
    );
    for (const id of sectionIds) {
      const el = document.getElementById(id);
      if (el) io.observe(el);
    }
    return () => io.disconnect();
  }, [enabled]);

  return enabled ? active : null;
}

/** Two lines that turn into an X. Drawn by hand so the change is animated. */
function MenuGlyph({ open, color }: { open: boolean; color: string }) {
  const line = cn(
    "col-start-1 row-start-1 h-0.5 w-4 rounded-full transition-transform duration-500 ease-base motion-reduce:transition-none",
    color,
  );
  return (
    <span className="grid place-items-center" aria-hidden>
      <span className={cn(line, open ? "rotate-45" : "-translate-y-1")} />
      <span className={cn(line, open ? "-rotate-45" : "translate-y-1")} />
    </span>
  );
}

export function SiteNav() {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const onHome = pathname === "/";
  const active = useActiveSection(onHome);
  const onPolicies = pathname.startsWith("/policies");
  // The open menu panel is always light, so the bar goes light with it.
  const tone = useNavTone();
  const t = navTones[tone === "dark" && !open ? "dark" : "light"];
  const navLink = cn(navLinkBase, t.link);
  const navLinkActive = t.active;

  useEffect(() => {
    if (!open) return;
    const root = document.documentElement;
    root.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    const wide = window.matchMedia("(min-width: 1024px)");
    const onWide = () => {
      if (wide.matches) setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    wide.addEventListener("change", onWide);
    return () => {
      root.style.overflow = "";
      window.removeEventListener("keydown", onKey);
      wide.removeEventListener("change", onWide);
    };
  }, [open]);

  // Unlock scrolling before the link navigates, so the jump to a section is not blocked.
  const close = () => {
    document.documentElement.style.overflow = "";
    setOpen(false);
  };

  // Mobile menu items arrive one after another: 60ms apart, whole sequence capped at 400ms.
  const panelItems = productLinks.length + 2;
  const step = Math.min(60, Math.floor(400 / (panelItems - 1)));
  const enter = (i: number): { className: string; style?: CSSProperties } => ({
    className: cn(
      "transition-[opacity,translate] duration-500 ease-base motion-reduce:translate-y-0",
      open ? "translate-y-0 opacity-100" : "translate-y-6 opacity-0",
    ),
    style: open ? { transitionDelay: `${i * step}ms` } : undefined,
  });

  return (
    // On the landing page the bar floats over full screen scenes and takes no space;
    // elsewhere it sits in the flow above the page.
    <header className={cn("pointer-events-none top-0 z-40 px-4 pt-3 sm:px-6", onHome ? "fixed inset-x-0" : "sticky")}>
      <nav
        aria-label="Main"
        style={barGlass}
        className={cn(
          "pointer-events-auto relative z-10 mx-auto flex w-full items-center gap-1 rounded-2xl border p-1 shadow-[0_8px_30px_-12px_rgba(120,50,10,0.18)] transition-[border-color] duration-500 ease-base lg:w-fit",
          t.bar,
        )}
      >
        <Logo className="rounded-xl px-2 py-2" variant={t === navTones.dark ? "white" : "dark"} />

        <ul className="ml-2 hidden items-center gap-1 lg:flex">
          {productLinks.map((l) => {
            const isActive = active === l.href.split("#")[1];
            return (
              <li key={l.href}>
                <Link href={l.href} aria-current={isActive ? "true" : undefined} className={cn(navLink, isActive && navLinkActive)}>
                  {l.label}
                </Link>
              </li>
            );
          })}
          <li>
            <DropdownMenu>
              <DropdownMenuTrigger
                className={cn(navLink, "inline-flex items-center gap-1", onPolicies && navLinkActive)}
              >
                Policies <CaretDownIcon className="size-4" aria-hidden />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="font-marketing min-w-56 rounded-2xl p-1 shadow-lg">
                {policyLinks.map((l) => (
                  <DropdownMenuItem key={l.href} asChild className="body-6 rounded-xl px-3 py-2">
                    <Link href={l.href} aria-current={pathname === l.href ? "page" : undefined}>
                      {l.label}
                    </Link>
                  </DropdownMenuItem>
                ))}
                <DropdownMenuSeparator />
                <DropdownMenuItem asChild className="body-6 rounded-xl px-3 py-2">
                  <Link href="/policies" aria-current={pathname === "/policies" ? "page" : undefined}>
                    All policies
                  </Link>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </li>
        </ul>

        <span className={cn("mx-2 hidden h-6 w-px lg:block", t.divider)} aria-hidden />

        <Link href="/login" className={cn(navLink, "ml-auto hidden lg:ml-0 lg:inline-flex")}>
          Sign in
        </Link>
        {/* Orange gradient over light scenes, white over dark ones. */}
        <Link
          href="/#waitlist"
          className={mkButton({ variant: tone === "dark" && !open ? "primary" : "brand", size: "sm", className: cn("ml-auto lg:ml-0", t.cta) })}
        >
          Join the waitlist
        </Link>

        <button
          type="button"
          className={cn("grid size-9 place-items-center rounded-xl transition-colors duration-300 ease-base active:scale-[0.98] lg:hidden", t.toggle)}
          aria-expanded={open}
          aria-controls="mobile-menu"
          aria-label={open ? "Close menu" : "Open menu"}
          onClick={() => (open ? close() : setOpen(true))}
        >
          <MenuGlyph open={open} color={t.glyph} />
        </button>
      </nav>

      {/* Full height mobile panel. Inert while closed so it stays out of tab order. */}
      <div
        id="mobile-menu"
        inert={!open}
        style={panelGlass}
        className={cn(
          "fixed inset-0 z-0 overflow-y-auto px-4 pt-24 pb-12 transition-opacity duration-500 ease-base sm:px-6 lg:hidden",
          open ? "pointer-events-auto opacity-100" : "pointer-events-none opacity-0",
        )}
      >
        <nav aria-label="Mobile" className="mx-auto grid max-w-md gap-8">
          <ul className="grid">
            {productLinks.map((l, i) => {
              const e = enter(i);
              return (
                <li key={l.href} className={e.className} style={e.style}>
                  <Link
                    href={l.href}
                    onClick={close}
                    className="heading-5 flex items-center justify-between border-b border-border py-4 text-foreground"
                  >
                    {l.label}
                  </Link>
                </li>
              );
            })}
          </ul>

          <div {...enter(productLinks.length)}>
            <p className="caption-3 text-muted-foreground uppercase">Policies</p>
            <ul className="mt-3 grid gap-1">
              {[...policyLinks, { href: "/policies", label: "All policies" }].map((l) => (
                <li key={l.href}>
                  <Link
                    href={l.href}
                    onClick={close}
                    aria-current={pathname === l.href ? "page" : undefined}
                    className="body-3 block py-2 text-muted-foreground transition-colors duration-300 ease-base hover:text-foreground aria-[current=page]:text-foreground"
                  >
                    {l.label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          <div {...enter(productLinks.length + 1)}>
            <div className="grid grid-cols-2 gap-3">
              <Link href="/login" onClick={close} className={mkButton({ variant: "secondary" })}>
                Sign in
              </Link>
              <Link href="/#waitlist" onClick={close} className={mkButton()}>
                Join the waitlist
              </Link>
            </div>
          </div>
        </nav>
      </div>
    </header>
  );
}
