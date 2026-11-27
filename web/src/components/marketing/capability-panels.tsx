import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { ArrowsClockwiseIcon, CheckIcon, ClockIcon, WarningCircleIcon, WifiSlashIcon } from "./icons";
import { ApprovalPreview, ChatPreview } from "./product-visuals";

/*
 * Product panels for the capabilities scene, one per capability. Built in JSX
 * from the real screens (Lead Review, conversations, approvals, quotations
 * and PO matching, the rep app). Names and numbers are illustrative.
 */

function PanelFrame({ title, right, children, className }: { title: string; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={cn("flex h-full flex-col overflow-hidden rounded-2xl border border-border bg-surface", className)}>
      <div className="flex items-center gap-2 border-b border-border px-4 py-3">
        <span className="flex gap-1" aria-hidden>
          <span className="size-2 rounded-full bg-border" />
          <span className="size-2 rounded-full bg-border" />
          <span className="size-2 rounded-full bg-border" />
        </span>
        <span className="caption-4 ml-2 truncate text-muted-foreground">{title}</span>
        {right && <span className="ml-auto">{right}</span>}
      </div>
      <div className="min-h-0 flex-1">{children}</div>
    </div>
  );
}

function Chip({ tone, children }: { tone: "warning" | "success" | "neutral" | "accent"; children: ReactNode }) {
  const tones = {
    warning: "bg-warning-soft text-warning",
    success: "bg-success-soft text-success",
    neutral: "bg-surface-muted text-muted-foreground",
    accent: "bg-accent-soft text-accent",
  } as const;
  return <span className={cn("caption-4 inline-flex items-center gap-1 rounded-full px-2 py-0.5 whitespace-nowrap [&_svg]:size-3", tones[tone])}>{children}</span>;
}

const leads = [
  { name: "Mehta Distributors", meta: "FMCG distributor · MP Nagar", fit: 86, flag: null },
  { name: "Shree Ganesh Traders", meta: "Wholesaler · Hamidia Road", fit: 78, flag: "Possible duplicate" },
  { name: "Jain Agencies", meta: "FMCG distributor · Kolar Road", fit: 74, flag: null },
  { name: "Narmada Supply Co.", meta: "Super stockist · Govindpura", fit: 69, flag: "Missing phone" },
] as const;

export function LeadReviewPanel() {
  return (
    <PanelFrame title="Lead Review · FMCG distributors, Bhopal" right={<Chip tone="accent">Scored</Chip>}>
      <div className="flex gap-2 border-b border-border px-4 py-3">
        <Chip tone="neutral">Pending 47</Chip>
        <Chip tone="warning">Needs review 9</Chip>
        <Chip tone="success">Approved 18</Chip>
      </div>
      <ul className="divide-y divide-border">
        {leads.map((l) => (
          <li key={l.name} className="flex items-center gap-4 px-4 py-3">
            <div className="min-w-0 flex-1">
              <p className="body-5 truncate text-foreground">{l.name}</p>
              <p className="caption-5 truncate text-muted-foreground">{l.meta}</p>
              {l.flag && (
                <span className="mt-1 inline-flex">
                  <Chip tone="warning">
                    <WarningCircleIcon aria-hidden /> {l.flag}
                  </Chip>
                </span>
              )}
            </div>
            <div className="hidden w-24 shrink-0 sm:block">
              <p className="caption-4 tabular text-right text-foreground">Fit {l.fit}</p>
              <span className="mt-1 block h-1 overflow-hidden rounded-full bg-surface-muted">
                <span className="block h-full origin-left rounded-full bg-accent" style={{ transform: `scaleX(${l.fit / 100})` }} />
              </span>
            </div>
            <span className="button-xsm shrink-0 rounded-xl bg-primary px-3 py-2 text-primary-foreground">Approve</span>
          </li>
        ))}
      </ul>
    </PanelFrame>
  );
}

export function ConversationPanel() {
  return (
    <PanelFrame title="Conversations" right={<Chip tone="success">Opted in</Chip>}>
      <ChatPreview className="h-full" />
    </PanelFrame>
  );
}

export function ApprovalPanel() {
  return (
    <PanelFrame title="Approvals" right={<Chip tone="warning">1 waiting</Chip>}>
      <div className="grid gap-4 bg-surface-muted p-4">
        <ApprovalPreview />
        <div className="grid gap-2 rounded-xl border border-border bg-surface p-4">
          <p className="caption-3 text-muted-foreground uppercase">What the AI may do alone</p>
          <ul className="caption-5 grid gap-1 text-muted-foreground">
            <li className="flex items-center gap-2">
              <CheckIcon className="size-3 text-success" aria-hidden /> Quote at or above ₹558 for 100 jars
            </li>
            <li className="flex items-center gap-2">
              <ClockIcon className="size-3 text-warning" aria-hidden /> Ask you between ₹530 and ₹557
            </li>
            <li className="flex items-center gap-2">
              <WarningCircleIcon className="size-3 text-danger" aria-hidden /> Refuse anything under ₹530
            </li>
          </ul>
        </div>
      </div>
    </PanelFrame>
  );
}

const poRows = [
  // Non-breaking space keeps "5 L" together when the column is narrow.
  { label: "Item", quote: "Mustard oil 5\u00A0L", po: "Mustard oil 5\u00A0L" },
  { label: "Quantity", quote: "100 jars", po: "100 jars" },
  { label: "Rate", quote: "₹558", po: "₹558" },
  { label: "GST", quote: "5%", po: "5%" },
  { label: "Total", quote: "₹58,590", po: "₹58,590" },
];

export function OrderPanel() {
  return (
    <PanelFrame title="Quotations and POs · Mehta Distributors" right={<Chip tone="success">PO matched</Chip>}>
      <div className="grid gap-4 p-4">
        <div className="grid grid-cols-[1fr_1fr_1fr_auto] gap-x-4 gap-y-3">
          <span className="caption-3 text-muted-foreground uppercase">Field</span>
          <span className="caption-3 text-muted-foreground uppercase">Quotation</span>
          <span className="caption-3 text-muted-foreground uppercase">Their PO</span>
          {/* A real grid cell; an sr-only span on its own is absolutely positioned and would drop out of the grid. */}
          <span>
            <span className="sr-only">Match</span>
          </span>
          {poRows.map((r) => (
            <div key={r.label} className="contents">
              <span className="caption-4 text-muted-foreground">{r.label}</span>
              <span className="body-6 tabular text-foreground">{r.quote}</span>
              <span className="body-6 tabular text-foreground">{r.po}</span>
              <CheckIcon className="size-4 text-success" aria-hidden />
            </div>
          ))}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface-muted p-3">
          <p className="caption-5 text-muted-foreground">Every line matches the quotation. Ready for you to confirm.</p>
          <span className="button-xsm rounded-xl bg-primary px-3 py-2 text-primary-foreground">Confirm order</span>
        </div>
      </div>
    </PanelFrame>
  );
}

const today = [
  { title: "Mehta Distributors", detail: "Asked for a call back about MOQ", tag: <Chip tone="accent">Escalated</Chip> },
  { title: "Approval within your limit", detail: "Shree Ganesh Traders · ₹48,250 order", tag: <Chip tone="warning">Decide</Chip> },
  { title: "Jain Agencies", detail: "Usually reorders around now", tag: <Chip tone="success">Reorder due</Chip> },
];

export function TeamPanel() {
  return (
    <PanelFrame title="Rep app · Today" right={<Chip tone="neutral">Assigned leads only</Chip>}>
      <div className="grid gap-3 p-4">
        {today.map((t) => (
          <div key={t.title} className="flex items-start gap-3 rounded-xl border border-border p-3">
            <div className="min-w-0 flex-1">
              <p className="body-5 truncate text-foreground">{t.title}</p>
              <p className="caption-5 text-muted-foreground">{t.detail}</p>
            </div>
            {t.tag}
          </div>
        ))}
        <div className="caption-4 flex items-center gap-2 rounded-xl bg-surface-muted px-3 py-2 text-muted-foreground">
          <WifiSlashIcon className="size-4" aria-hidden />
          Offline. 2 updates will sync when you are back online.
          <ArrowsClockwiseIcon className="ml-auto size-4" aria-hidden />
        </div>
      </div>
    </PanelFrame>
  );
}
