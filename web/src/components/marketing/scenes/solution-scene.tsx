import { Fragment, type CSSProperties, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { BuildingsIcon, RobotIcon, StorefrontIcon } from "../icons";
import { Scene, SceneEyebrow, stagger } from "../scene";

/*
 * The tagline moment. Lines break where the thought breaks (on wider
 * screens; phones let it flow). Each word starts at 30% and lights up as the
 * scene's --enter passes the word's own threshold, in reading order (see
 * .tagline-word in globals.css). Reduced motion shows it lit.
 */
const LINES = ["You set the prices.", "Distrik finds the buyers,", "sells inside your rules,", "and brings back only", "the decisions that need you."];
const WORD_COUNT = LINES.join(" ").split(" ").length;
const TAGLINE = LINES.reduce<{ line: string; words: { word: string; i: number }[] }[]>((acc, line) => {
  const offset = acc.reduce((n, l) => n + l.words.length, 0);
  acc.push({ line, words: line.split(" ").map((word, wi) => ({ word, i: offset + wi })) });
  return acc;
}, []);

function Tagline() {
  return (
    <h2 id="solution-title" className="heading-4 max-w-[680px] text-balance text-foreground md:heading-3 xl:heading-2">
      {TAGLINE.map(({ line, words }, li) => (
        <Fragment key={line}>
          <span className="md:block">
            {words.map(({ word, i }, wi) => (
              <Fragment key={i}>
                <span className="tagline-word" style={{ "--w": (i / (WORD_COUNT - 1)).toFixed(3) } as CSSProperties}>
                  {word}
                </span>
                {wi < words.length - 1 ? " " : null}
              </Fragment>
            ))}
          </span>
          {li < TAGLINE.length - 1 ? " " : null}
        </Fragment>
      ))}
    </h2>
  );
}

/* --------------------------------------------------------------- diagram */

function Node({ icon, title, detail, strong, row }: { icon: ReactNode; title: string; detail: string; strong?: boolean; row?: boolean }) {
  return (
    <div
      className={cn(
        "flex rounded-2xl border p-4",
        row ? "flex-row items-center gap-4" : "flex-col gap-3 lg:p-6",
        strong ? "border-primary bg-primary text-primary-foreground" : "border-border bg-surface text-foreground",
      )}
    >
      <span
        className={cn(
          "flex size-10 items-center justify-center rounded-xl [&_svg]:size-5",
          strong ? "bg-white/10 text-white" : "bg-accent-soft text-accent",
        )}
        aria-hidden
      >
        {icon}
      </span>
      <div className="grid gap-1">
        <p className="title-3">{title}</p>
        <p className={cn("body-6", strong ? "text-white/70" : "text-muted-foreground")}>{detail}</p>
      </div>
    </div>
  );
}

/** One direction of travel between two nodes: a hairline, an arrowhead, moving dots and a label. */
function Track({ dir, label, offset = 0 }: { dir: "right" | "left"; label: string; offset?: number }) {
  return (
    <div className={cn("grid gap-2", dir === "left" && "text-right")}>
      <div className="flow-lane relative h-2">
        <span className="absolute inset-x-0 top-1/2 h-px bg-border" />
        <span
          className={cn(
            "absolute top-1/2 size-2 -translate-y-1/2 rotate-45 border-border",
            dir === "right" ? "right-0 border-t border-r" : "left-0 border-b border-l",
          )}
        />
        {[0, 1].map((k) => (
          <span
            key={k}
            data-dir={dir}
            className={cn("flow-dot absolute top-0 left-0 size-2 rounded-full", dir === "right" ? "bg-accent" : "bg-success")}
            style={{ "--delay": `${offset + k * 1400}ms` } as CSSProperties}
          />
        ))}
      </div>
      <p className="caption-5 text-pretty text-muted-foreground">{label}</p>
    </div>
  );
}

function Lane({ out, back, offset }: { out: string; back: string; offset: number }) {
  return (
    <div className="flex flex-col justify-center gap-6 px-2" aria-hidden>
      <Track dir="right" label={out} offset={offset} />
      <Track dir="left" label={back} offset={offset + 700} />
    </div>
  );
}

/** Phone connector between two nodes: a short rail with what goes down and what comes back. */
function MobileLink({ out, back }: { out: string; back: string }) {
  return (
    <li className="ml-9 grid gap-1 border-l border-border py-3 pl-6">
      <span className="caption-5 flex items-center gap-2 text-muted-foreground">
        <span className="size-2 rounded-full bg-accent" aria-hidden />
        <span className="sr-only">Out: </span>
        {out}
      </span>
      <span className="caption-5 flex items-center gap-2 text-muted-foreground">
        <span className="size-2 rounded-full bg-success" aria-hidden />
        <span className="sr-only">Back: </span>
        {back}
      </span>
    </li>
  );
}

function FlowDiagram() {
  return (
    <figure aria-labelledby="flow-caption">
      {/* Wide screens: three nodes joined by two lanes, outreach to the right and decisions back to the left. */}
      <div className="hidden grid-cols-[1fr_0.9fr_1fr_0.9fr_1fr] items-stretch md:grid">
        <Node icon={<BuildingsIcon />} title="Your company" detail="Products, price floors and the market you name" />
        <Lane out="Catalogue and rules" back="Approvals and orders to confirm" offset={0} />
        <Node strong icon={<RobotIcon />} title="Distrik AI" detail="Finds buyers, answers, quotes and follows up" />
        <Lane out="Answers, quotes, follow ups" back="Asks and purchase orders" offset={350} />
        <Node icon={<StorefrontIcon />} title="Distributors" detail="On WhatsApp, in their own language" />
      </div>
      {/* Phones: the same loop, read top to bottom, with what flows each way between the steps. */}
      <ol className="grid md:hidden">
        <li>
          <Node row icon={<BuildingsIcon />} title="Your company" detail="Products, price floors and the market you name" />
        </li>
        <MobileLink out="Catalogue and rules" back="Approvals and orders to confirm" />
        <li>
          <Node row strong icon={<RobotIcon />} title="Distrik AI" detail="Finds buyers, answers, quotes and follows up" />
        </li>
        <MobileLink out="Answers, quotes, follow ups" back="Asks and purchase orders" />
        <li>
          <Node row icon={<StorefrontIcon />} title="Distributors" detail="On WhatsApp, in their own language" />
        </li>
      </ol>
      <figcaption id="flow-caption" className="caption-2 mt-6 text-muted-foreground">
        Outreach flows out from Distrik. Only approvals and orders to confirm flow back to your team.
      </figcaption>
    </figure>
  );
}

/** Scene 3. How Distrik solves it: the tagline, then the loop that delivers it. */
export function SolutionScene() {
  return (
    <Scene id="solution" labelledBy="solution-title" className="mk-bg-glow">
      <div className="grid gap-12 lg:gap-16 short:gap-8">
        <div className="flex flex-col items-start gap-6 short:gap-4">
          <SceneEyebrow {...stagger(0)}>How Distrik solves it</SceneEyebrow>
          <Tagline />
        </div>
        <div {...stagger(2)}>
          <FlowDiagram />
        </div>
      </div>
    </Scene>
  );
}
