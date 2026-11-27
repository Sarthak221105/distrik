import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { CheckIcon, ChecksIcon, FilePdfIcon, RobotIcon, ShieldCheckIcon, WarningCircleIcon } from "./icons";

/*
 * Product illustrations built in JSX from the real Distrik flow (a buyer asks
 * on WhatsApp, the AI quotes inside the rules, an ask below the floor becomes
 * an approval). Each is one labelled image for assistive tech with nothing
 * focusable inside. Names and prices are an illustrative example, not
 * customer data.
 */

function Tag({ tone, children }: { tone: "warning" | "success" | "neutral" | "accent"; children: ReactNode }) {
  const tones = {
    warning: "bg-warning-soft text-warning",
    success: "bg-success-soft text-success",
    neutral: "bg-surface-muted text-muted-foreground",
    accent: "bg-accent-soft text-accent",
  } as const;
  return (
    <span className={cn("caption-4 inline-flex items-center gap-1 rounded-full px-2 py-0.5 whitespace-nowrap [&_svg]:size-3", tones[tone])}>
      {children}
    </span>
  );
}

function FakeButton({ tone = "outline", children }: { tone?: "success" | "outline" | "ghost"; children: ReactNode }) {
  const tones = {
    success: "bg-success text-white",
    outline: "border border-border bg-surface text-foreground",
    ghost: "text-muted-foreground",
  } as const;
  return <span className={cn("button-xsm inline-flex items-center gap-1 rounded-xl px-3 py-2 whitespace-nowrap", tones[tone])}>{children}</span>;
}

/* ------------------------------------------------------------------ chat */

function Bubble({ side, time, children }: { side: "buyer" | "ai"; time: string; children: ReactNode }) {
  const ai = side === "ai";
  return (
    <div className={cn("flex", ai ? "justify-end" : "justify-start")}>
      <div
        className={cn(
          "max-w-[85%] rounded-2xl px-3 py-2 text-foreground",
          ai ? "rounded-tr-sm bg-accent-soft" : "rounded-tl-sm border border-border bg-surface",
        )}
      >
        {ai && (
          <span className="caption-3 mb-1 flex items-center gap-1 text-accent">
            <RobotIcon className="size-3" aria-hidden /> Distrik AI
          </span>
        )}
        <span className="body-6 block">{children}</span>
        <span className="caption-5 mt-1 flex items-center justify-end gap-1 text-muted-foreground">
          {time}
          {ai && <ChecksIcon className="size-3 text-accent" aria-hidden />}
        </span>
      </div>
    </div>
  );
}

export function ChatPreview({ className }: { className?: string }) {
  return (
    <div className={cn("flex flex-col", className)}>
      <div className="flex items-center gap-3 border-b border-border bg-surface px-4 py-3">
        <span className="caption-3 flex size-8 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">MD</span>
        <span className="min-w-0">
          <span className="body-4 block truncate text-foreground">Mehta Distributors</span>
          <span className="caption-5 block truncate text-muted-foreground">Bhopal · replies by Distrik AI</span>
        </span>
        <Tag tone="neutral">Hinglish</Tag>
      </div>
      <div className="grid flex-1 content-start gap-3 bg-surface-muted p-4">
        <span className="caption-4 mx-auto rounded-full bg-surface px-2 py-0.5 text-muted-foreground">Opted in · Today</span>
        <Bubble side="buyer" time="10:42">
          Rate kya hai 5L mustard oil ka? 100 jar chahiye
        </Bubble>
        <Bubble side="ai" time="10:42">
          Namaste. Kachi ghani mustard oil, 5 L jar: <strong className="font-semibold">₹575 per jar</strong> for 100 jars, plus 5% GST.
          Catalogue bhej raha hoon.
          <span className="caption-4 mt-2 flex items-center gap-2 rounded-xl bg-surface px-2 py-2">
            <FilePdfIcon className="size-4 text-danger" aria-hidden /> Catalogue 2026.pdf
          </span>
        </Bubble>
        <Bubble side="buyer" time="10:44">
          540 me de do
        </Bubble>
        <Bubble side="ai" time="10:44">
          100 jars par best rate <strong className="font-semibold">₹558</strong> hai. ₹540 ke liye team se check kar raha hoon.
        </Bubble>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------- approval */

/** Price scale ₹520 to ₹600: hard minimum ₹530, floor ₹558, buyer asks ₹540. */
export function GuardrailBar({ className }: { className?: string }) {
  const pct = (v: number) => ((v - 520) / 80) * 100;
  return (
    <div className={cn("grid gap-2", className)}>
      <div className="relative h-2 w-full rounded-full bg-surface-muted">
        <div className="absolute inset-y-0 left-0 rounded-l-full bg-danger/30" style={{ width: `${pct(530)}%` }} />
        <div className="absolute inset-y-0 bg-warning/40" style={{ left: `${pct(530)}%`, width: `${pct(558) - pct(530)}%` }} />
        <div className="absolute inset-y-0 right-0 rounded-r-full bg-success/35" style={{ left: `${pct(558)}%` }} />
        <div className="absolute -inset-y-1 w-1 rounded-full bg-foreground" style={{ left: `calc(${pct(540)}% - 2px)` }} />
      </div>
      <div className="caption-5 flex justify-between text-muted-foreground tabular">
        <span>
          Hard min <strong className="font-semibold text-foreground">₹530</strong>
        </span>
        <span>
          Ask <strong className="font-semibold text-warning">₹540</strong>
        </span>
        <span>
          Floor <strong className="font-semibold text-foreground">₹558</strong>
        </span>
      </div>
    </div>
  );
}

export function ApprovalPreview({ className }: { className?: string }) {
  return (
    <div className={cn("grid gap-3 rounded-xl border border-border bg-surface p-4", className)}>
      <div className="flex flex-wrap items-center gap-2">
        <Tag tone="warning">
          <WarningCircleIcon aria-hidden /> Needs approval
        </Tag>
        <span className="caption-5 ml-auto text-muted-foreground">2 min ago</span>
      </div>
      <div>
        <p className="body-4 text-foreground">Mehta Distributors asks ₹540 a jar</p>
        <p className="caption-5 text-muted-foreground">Mustard oil 5 L · 100 jars · ₹54,000 + GST</p>
      </div>
      <GuardrailBar />
      <p className="caption-4 text-warning">Below the floor, above the hard minimum. A person decides.</p>
      <div className="flex flex-wrap gap-2">
        <FakeButton tone="success">
          <CheckIcon className="size-3" aria-hidden /> Approve ₹540
        </FakeButton>
        <FakeButton>Counter ₹550</FakeButton>
        <FakeButton tone="ghost">Decline</FakeButton>
      </div>
    </div>
  );
}

function QuotationPreview({ className }: { className?: string }) {
  return (
    <div className={cn("grid gap-3 rounded-xl border border-border bg-surface p-4", className)}>
      <div className="flex items-center gap-2">
        <Tag tone="success">
          <CheckIcon aria-hidden /> Quotation sent
        </Tag>
        <span className="caption-5 ml-auto text-muted-foreground">QT 0418</span>
      </div>
      <div className="flex items-baseline justify-between gap-3">
        <p className="min-w-0">
          <span className="body-4 block text-foreground">Jain Agencies</span>
          <span className="caption-5 block text-muted-foreground">60 jars at ₹575</span>
        </p>
        <p className="body-4 tabular text-foreground">₹34,500</p>
      </div>
      <ul className="caption-5 grid gap-1 text-muted-foreground">
        <li className="flex items-center gap-2">
          <ShieldCheckIcon className="size-3 text-success" aria-hidden /> Price checked against your rules
        </li>
        <li className="flex items-center gap-2">
          <ShieldCheckIcon className="size-3 text-success" aria-hidden /> CGST and SGST added, amount in words
        </li>
      </ul>
    </div>
  );
}

/** Hero shot: the conversation beside the approval and quotation it leads to. */
export function HeroProductPreview({ className }: { className?: string }) {
  return (
    <figure className={cn("w-full", className)}>
      {/* Outer 24px radius, 8px gap: inner radius 16px. */}
      <div
        role="img"
        aria-label="Illustration of Distrik at work. A Bhopal distributor asks on WhatsApp, in Hinglish, for the rate of 100 jars of 5 litre mustard oil. The Distrik AI quotes ₹575 a jar and shares the catalogue. The buyer asks for ₹540; the AI offers ₹558, the lowest price it may give on its own, and sends the ₹540 ask to the owner as an approval. Beside it, a GST quotation for another distributor has been sent."
        className="rounded-3xl border border-border bg-surface p-2 text-left"
      >
        <div className="overflow-hidden rounded-2xl border border-border bg-background">
          <div className="flex items-center gap-2 border-b border-border bg-surface px-4 py-3">
            <span className="flex gap-1" aria-hidden>
              <span className="size-2 rounded-full bg-border" />
              <span className="size-2 rounded-full bg-border" />
              <span className="size-2 rounded-full bg-border" />
            </span>
            <span className="caption-4 ml-2 truncate text-muted-foreground">Distrik · Conversations</span>
            <span className="ml-auto">
              <Tag tone="accent">Price rules on</Tag>
            </span>
          </div>
          <div className="grid lg:grid-cols-[1.2fr_1fr]">
            <ChatPreview className="border-border lg:border-r" />
            <div className="grid content-start gap-4 border-t border-border p-4 lg:border-t-0">
              <p className="caption-3 text-muted-foreground uppercase">Your approvals</p>
              <ApprovalPreview />
              <QuotationPreview className="hidden sm:grid" />
            </div>
          </div>
        </div>
      </div>
      <figcaption className="caption-5 mt-3 text-center text-muted-foreground">
        Sample conversation. Names and prices are illustrative.
      </figcaption>
    </figure>
  );
}
