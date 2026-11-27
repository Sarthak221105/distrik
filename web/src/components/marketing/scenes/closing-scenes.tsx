import type { ReactNode } from "react";
import { FaqAccordion, type FaqItem } from "../faq";
import { CheckIcon } from "../icons";
import { CONTACT_EMAIL } from "../links";
import { PricingPlans } from "../pricing";
import { Scene, SceneEyebrow, stagger } from "../scene";
import { WaitlistCount } from "../waitlist-count";
import { WaitlistForm } from "../waitlist-form";

/** Scene 7. Plans, live from the plans table, leading into the existing signup flow. */
export function PricingScene() {
  return (
    <Scene id="pricing" labelledBy="pricing-title" className="bg-background" innerClassName="lg:pt-24 lg:pb-8">
      <div {...stagger(0)}>
        <PricingPlans
          compact
          header={
            <div className="flex flex-col items-start gap-4">
              <SceneEyebrow>Pricing</SceneEyebrow>
              <h2 id="pricing-title" className="heading-4 max-w-[680px] text-balance text-foreground md:heading-3">
                Plans for every stage of expansion
              </h2>
              <p className="body-3 max-w-[560px] text-pretty text-muted-foreground">
                One price per company, plus GST. Pick a plan by the size of your team and how many markets you want to run at
                once.
              </p>
            </div>
          }
        />
      </div>
    </Scene>
  );
}

/** Scene 8. The questions manufacturers ask, with the answers in plain text for search. */
export function FaqScene({ faqs }: { faqs: FaqItem[] }) {
  return (
    <Scene id="faq" labelledBy="faq-title" className="bg-surface">
      <div className="grid gap-8 lg:grid-cols-[1fr_1.6fr] lg:gap-16">
        <div className="flex flex-col items-start gap-4 lg:sticky lg:top-24 lg:self-start">
          <SceneEyebrow {...stagger(0)}>FAQ</SceneEyebrow>
          <h2 id="faq-title" className="heading-4 max-w-[680px] text-balance text-foreground md:heading-3" {...stagger(1)}>
            Questions manufacturers ask
          </h2>
          <p className="body-3 text-pretty text-muted-foreground" {...stagger(2)}>
            Something else on your mind? Write to{" "}
            <a
              href={`mailto:${CONTACT_EMAIL}`}
              className="font-medium text-foreground underline decoration-border underline-offset-4 transition-colors duration-300 ease-base hover:decoration-foreground"
            >
              {CONTACT_EMAIL}
            </a>
            .
          </p>
        </div>
        <div {...stagger(3)}>
          <FaqAccordion items={faqs} />
        </div>
      </div>
    </Scene>
  );
}

const reassurance: ReactNode[] = ["Free to join the waitlist", "No charge until your workspace is live", "Monthly plans cancel any time"];

/** Scene 9. The same action as the hero, with the full form. */
export function FinalScene() {
  return (
    <Scene id="waitlist" labelledBy="waitlist-title" tone="dark" className="bg-[#131209] text-white">
      <div className="grid items-center gap-12 lg:grid-cols-2 lg:gap-16">
        <div className="flex flex-col items-start gap-4">
          <SceneEyebrow tone="dark" {...stagger(0)}>
            Early access
          </SceneEyebrow>
          <h2 id="waitlist-title" className="heading-4 max-w-[680px] text-balance text-white md:heading-3 xl:heading-2" {...stagger(1)}>
            Sell in your next city without hiring a new sales team
          </h2>
          <p className="body-3 max-w-[520px] text-pretty text-white/60 md:body-7" {...stagger(2)}>
            We are onboarding FMCG manufacturers in small batches. Join the waitlist and we will email you when your spot
            opens.
          </p>
          <div {...stagger(3)}>
            <WaitlistCount tone="dark" className="mt-2" />
          </div>
          <ul className="mt-4 grid gap-2" {...stagger(4)}>
            {reassurance.map((r, i) => (
              <li key={i} className="body-5 flex items-center gap-2 text-white">
                <CheckIcon className="size-4 text-[#8FD19E]" aria-hidden />
                {r}
              </li>
            ))}
          </ul>
        </div>
        <div {...stagger(3)}>
          <WaitlistForm />
        </div>
      </div>
    </Scene>
  );
}
