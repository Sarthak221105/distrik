"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Menu, type LucideIcon } from "lucide-react";
import { useViewer } from "@/components/providers";
import { LogoMark } from "@/components/marketing/logo";
import { NotificationBell } from "@/components/shell/notification-bell";
import { SignOutButton } from "@/components/shell/sign-out-button";
import { Avatar } from "@/components/ui/misc";
import { Button } from "@/components/ui/button";
import { titleCase } from "@/lib/format";
import { cn } from "@/lib/utils";

export type NavItem = { href: string; label: string; icon: LucideIcon; badge?: ReactNode };

/** Desktop sidebar shell shared by the manufacturer app and the system admin console. */
export function AppShell({
  nav,
  title,
  subtitle,
  children,
  notificationsHref,
}: {
  nav: NavItem[];
  title: string;
  subtitle?: string | null;
  children: ReactNode;
  notificationsHref?: string;
}) {
  const pathname = usePathname();
  const viewer = useViewer();
  const [mobileOpen, setMobileOpen] = useState(false);

  const navList = (
    <nav aria-label="Main" className="grid gap-1">
      {nav.map((item) => {
        const Icon = item.icon;
        const active = pathname === item.href || pathname.startsWith(item.href + "/");
        return (
          <Link
            key={item.href}
            href={item.href}
            onClick={() => setMobileOpen(false)}
            aria-current={active ? "page" : undefined}
            className={cn(
              "relative flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm font-medium transition-[background-color,color,box-shadow] duration-200",
              active
                ? "bg-surface text-foreground shadow-warm ring-1 ring-border"
                : "text-foreground-2/80 hover:bg-surface/70 hover:text-foreground",
            )}
          >
            {active && <span aria-hidden className="brand-fill absolute inset-y-2 left-0 w-[3px] rounded-full" />}
            <Icon className={cn("size-4", active ? "text-accent" : "text-muted-foreground")} aria-hidden />
            <span className="flex-1">{item.label}</span>
            {item.badge}
          </Link>
        );
      })}
    </nav>
  );

  const current = nav.find((item) => pathname === item.href || pathname.startsWith(item.href + "/"));

  const brand = (
    <Link href={nav[0]?.href ?? "/"} className="mb-7 flex items-center gap-3 rounded-xl px-2 py-1">
      <span className="inline-flex size-10 items-center justify-center rounded-xl bg-surface shadow-warm ring-1 ring-border">
        <LogoMark className="size-6" />
      </span>
      <span className="grid min-w-0 leading-tight">
        <span className="truncate font-display text-[15px] font-semibold tracking-tight">{title}</span>
        {subtitle && <span className="truncate text-xs text-muted-foreground">{subtitle}</span>}
      </span>
    </Link>
  );

  const profile = (
    <div className="mt-4 flex items-center gap-3 rounded-2xl border border-border bg-surface p-3 shadow-warm">
      <Avatar name={viewer.fullName ?? viewer.email} className="size-9" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold">{viewer.fullName ?? viewer.email}</p>
        <p className="truncate text-xs text-muted-foreground">{titleCase(viewer.role)}</p>
      </div>
    </div>
  );

  return (
    <div className="app-canvas flex min-h-dvh">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-lg focus:bg-surface focus:px-3 focus:py-2 focus:shadow-warm"
      >
        Skip to content
      </a>
      <aside className="sticky top-0 hidden h-dvh w-64 shrink-0 flex-col border-r border-border bg-cream/70 px-3 py-5 backdrop-blur lg:flex">
        {brand}
        <div className="-mx-1 flex-1 overflow-y-auto px-1">{navList}</div>
        {profile}
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <button
            className="absolute inset-0 bg-[#0B0D12]/45 backdrop-blur-[2px]"
            aria-label="Close menu"
            onClick={() => setMobileOpen(false)}
          />
          <div className="absolute inset-y-0 left-0 flex w-72 flex-col overflow-y-auto bg-cream px-3 py-5 shadow-warm-lg">
            {brand}
            <div className="flex-1">{navList}</div>
            {profile}
          </div>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center gap-2 border-b border-border/80 bg-background/75 px-4 backdrop-blur-md lg:px-8">
          <Button variant="ghost" size="icon" className="lg:hidden" aria-label="Open menu" onClick={() => setMobileOpen(true)}>
            <Menu aria-hidden />
          </Button>
          <p className="flex items-center gap-2 text-sm font-semibold lg:hidden">
            <LogoMark className="size-5" />
            {title}
          </p>
          {current && (
            <p className="hidden items-center gap-2 text-sm text-muted-foreground lg:flex">
              <span>{title}</span>
              <span aria-hidden className="text-border-strong">/</span>
              <span className="font-medium text-foreground">{current.label}</span>
            </p>
          )}
          <div className="ml-auto flex items-center gap-1">
            <NotificationBell allHref={notificationsHref} />
            <SignOutButton variant="ghost" />
          </div>
        </header>
        <main id="main" className="mx-auto w-full max-w-7xl flex-1 px-4 py-8 lg:px-10">
          {children}
        </main>
      </div>
    </div>
  );
}
