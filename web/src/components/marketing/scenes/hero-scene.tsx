import type { CSSProperties } from "react";
import Link from "next/link";
import { HeroVisual } from "../hero-visual";
import { ArrowRightIcon, MapPinIcon, ShieldCheckIcon, TranslateIcon } from "../icons";
import { Scene } from "../scene";
import { WaitlistCount } from "../waitlist-count";
import { WaitlistForm } from "../waitlist-form";

const enter = (ms: number) => ({ "--d": `${ms}ms` }) as CSSProperties;

const facts = [
  { icon: ShieldCheckIcon, label: "Prices checked by database rules" },
  { icon: TranslateIcon, label: "English, Hindi and Hinglish" },
  { icon: MapPinIcon, label: "Data stored in India" },
];

/**
 * Scene 1. What Distrik does and the one action, beside the network in 3D.
 *
 * Three parts on one grid. Phones read them top to bottom (headline, the
 * city full bleed, then the pitch and the form), so the visual is in the
 * first screen. Large screens put the city in the right column across every
 * row and centre the text beside it.
 */
export function HeroScene() {
  return (
    <Scene id="hero" labelledBy="hero-title" className="bg-background" innerClassName="pt-24 lg:pt-24">
      <div className="grid lg:grid-cols-[1.05fr_1fr] lg:grid-rows-[1fr_auto_auto_1fr] lg:gap-x-12">
        <div className="flex flex-col items-start lg:col-start-1 lg:row-start-2">
          <p className="mk-enter caption-1 inline-flex items-center gap-2 rounded-full border border-border bg-surface px-3 py-1 text-muted-foreground" style={enter(0)}>
            <span className="size-2 rounded-full bg-accent" aria-hidden />
            AI sales agent for Indian FMCG manufacturers
            <span className="hidden text-border sm:inline" aria-hidden>
              |
            </span>
            <span className="hidden text-foreground sm:inline">Early access</span>
          </p>

          {/* Breaks where the thought breaks: the start of the journey, then its end. */}
          <h1
            id="hero-title"
            className="mk-enter hero-heading-gradient heading-3 mt-6 max-w-[680px] pb-2 text-balance sm:heading-2 xl:heading-1"
            style={enter(60)}
          >
            From finding dealers <br className="hidden sm:block" />
            to closing orders.
          </h1>
        </div>

        <div className="mk-enter -mx-4 mt-4 flex justify-center sm:mx-0 sm:mt-8 lg:col-start-2 lg:row-span-4 lg:row-start-1 lg:mt-0 lg:items-center" style={enter(200)}>
          <HeroVisual className="max-w-[min(100%,640px,72svh)]" />
        </div>

        <div className="flex flex-col items-start lg:col-start-1 lg:row-start-3">
          <p className="mk-enter body-3 mt-4 max-w-[560px] text-pretty text-muted-foreground sm:body-7" style={enter(120)}>
            Opening a new city usually means hiring reps and making cold calls. Distrik finds the distributors there, sells
            to them on WhatsApp inside your price rules, and brings back only the decisions that need your team.
          </p>

          <div className="mk-enter mt-6 flex w-full max-w-[480px] flex-col gap-3 sm:mt-8" style={enter(180)}>
            <WaitlistForm variant="inline" />
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <WaitlistCount />
              <Link
                href="/#pricing"
                className="caption-1 inline-flex items-center gap-1 text-foreground underline decoration-border underline-offset-4 transition-colors duration-300 ease-base hover:decoration-foreground"
              >
                Or choose a plan <ArrowRightIcon className="size-4" aria-hidden />
              </Link>
            </div>
          </div>

          <ul className="mk-enter caption-1 mt-6 flex flex-wrap gap-x-6 gap-y-2 text-muted-foreground sm:mt-8" style={enter(240)}>
            {facts.map((f) => (
              <li key={f.label} className="inline-flex items-center gap-2">
                <f.icon className="size-4 text-accent" aria-hidden />
                {f.label}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </Scene>
  );
}
