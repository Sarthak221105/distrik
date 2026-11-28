import type { CSSProperties } from "react";
import { cn } from "@/lib/utils";
import { ArrowRightIcon } from "../icons";
import { Scene, SceneEyebrow, stagger } from "../scene";

const steps = [
  {
    who: "You, once",
    title: "Set up your product and rules",
    body: "Upload your catalogue and confirm the product details Distrik pulls from it. Then set a price floor, quantity tiers and a hard minimum for each product.",
  },
  {
    who: "Distrik, your team approves",
    title: "Name a market",
    body: "Tell Distrik where to sell, like distributors in Bhopal. It finds and scores buyers there, and your team approves who gets contacted.",
  },
  {
    who: "Distrik, you confirm",
    title: "Approve exceptions, confirm orders",
    body: "Distrik sells on WhatsApp, sends GST quotations and matches purchase orders. You step in for approvals and to confirm each order.",
  },
];

const stages = ["Discover", "Qualify", "Connect", "Negotiate", "Close"];

/** Scene 5. The workflow as a timeline: a rail fills in as the scene arrives, then each step lands. */
export function HowScene() {
  return (
    <Scene id="how-it-works" labelledBy="how-title" className="mk-bg-soft">
      <div className="flex flex-col">
        <div className="flex flex-col items-start gap-4">
          <SceneEyebrow {...stagger(0)}>How it works</SceneEyebrow>
          <h2 id="how-title" className="heading-4 max-w-[680px] text-balance text-foreground md:heading-3 xl:heading-2" {...stagger(1)}>
            Three steps from product to orders
          </h2>
          <p className="body-3 max-w-[560px] text-pretty text-muted-foreground md:body-7" {...stagger(2)}>
            You set things up once. After that, your team is needed at two points: approving exceptions and confirming orders.
          </p>
        </div>

        <ol className="relative mt-12 grid gap-8 md:grid-cols-3 md:gap-8 lg:mt-16 short:mt-8">
          {/* The rail behind the step markers, filled left to right (top to bottom on phones) on first view. */}
          <span className="absolute top-4 right-0 left-0 hidden h-px bg-border md:block" aria-hidden>
            <span className="block h-full origin-left scale-x-0 bg-foreground transition-[scale] duration-1000 ease-base [transition-delay:300ms] motion-reduce:transition-none in-data-[seen]:scale-x-100" />
          </span>
          <span className="absolute top-4 bottom-4 left-4 w-px bg-border md:hidden" aria-hidden>
            <span className="block h-full w-full origin-top scale-y-0 bg-foreground transition-[scale] duration-1000 ease-base [transition-delay:300ms] motion-reduce:transition-none in-data-[seen]:scale-y-100" />
          </span>
          {steps.map((s, i) => (
            <li key={s.title} className="relative grid grid-cols-[2rem_1fr] gap-x-4 gap-y-2 md:flex md:flex-col md:gap-4" {...stagger(3 + i)}>
              <span
                className={cn(
                  "caption-3 relative row-span-3 flex size-8 items-center justify-center rounded-full border border-foreground bg-surface tabular text-foreground",
                  "transition-[background-color,color] duration-500 ease-base in-data-[seen]:bg-foreground in-data-[seen]:text-background",
                )}
                style={{ transitionDelay: `${500 + i * 250}ms` } as CSSProperties}
              >
                {i + 1}
              </span>
              <p className="caption-3 col-start-2 self-center text-accent uppercase md:self-auto">{s.who}</p>
              <h3 className="heading-6 col-start-2 text-foreground">{s.title}</h3>
              <p className="body-3 col-start-2 max-w-[360px] text-pretty text-muted-foreground">{s.body}</p>
            </li>
          ))}
        </ol>

        <div className="mt-12 flex flex-col gap-4 border-t border-border pt-8 md:flex-row md:items-center md:justify-between lg:mt-16 short:mt-8 short:pt-6" {...stagger(6)}>
          <p className="caption-2 text-muted-foreground">Every deal moves through the same five stages, and none can be skipped.</p>
          <ol className="flex flex-wrap items-center gap-2" aria-label="Deal stages">
            {stages.map((stage, i) => (
              <li key={stage} className="flex items-center gap-2">
                <span className="title-4 inline-flex items-center gap-2 rounded-full border border-border bg-background px-3 py-1 text-foreground">
                  <span className="caption-3 tabular text-accent">{i + 1}</span>
                  {stage}
                </span>
                {i < stages.length - 1 && <ArrowRightIcon className="size-4 text-muted-foreground" aria-hidden />}
              </li>
            ))}
          </ol>
        </div>
      </div>
    </Scene>
  );
}
