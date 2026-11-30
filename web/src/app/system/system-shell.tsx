"use client";

import type { ReactNode } from "react";
import { Activity, Building2, ClipboardList, Database, Link2, Megaphone, MessageSquareText, PlugZap, Wallet } from "lucide-react";
import { AppShell, type NavItem } from "@/components/shell/app-shell";
import { t } from "@/lib/i18n";

export function SystemShell({ children }: { children: ReactNode }) {
  const nav: NavItem[] = [
    { href: "/system/health", label: t("nav.health"), icon: Activity },
    { href: "/system/applications", label: t("nav.applications"), icon: ClipboardList },
    { href: "/system/tenants", label: t("nav.tenants"), icon: Building2 },
    { href: "/system/sources", label: t("nav.sources"), icon: Database },
    { href: "/system/templates", label: t("nav.templates"), icon: MessageSquareText },
    { href: "/system/meta", label: t("nav.meta"), icon: Link2 },
    { href: "/system/ads", label: t("nav.ads"), icon: Megaphone },
    { href: "/system/wallets", label: t("nav.wallets"), icon: Wallet },
    { href: "/system/integrations", label: t("nav.integrations"), icon: PlugZap },
  ];
  return (
    <AppShell nav={nav} title="Distrik system" subtitle="Platform maintenance">
      {children}
    </AppShell>
  );
}
