import { ChatsCircleIcon, DatabaseIcon, MapPinIcon, UsersThreeIcon } from "../icons";
import { PriceChecker } from "../price-checker";
import { Scene, SceneEyebrow, stagger } from "../scene";

const reasons = [
  {
    icon: DatabaseIcon,
    title: "Rules in the database, not in a prompt",
    body: "Pricing, consent and stage rules run as database functions, so neither an app bug nor a buyer’s message can get around them.",
  },
  {
    icon: UsersThreeIcon,
    title: "People decide every exception",
    body: "Asks below your floor, special terms and credit go to a person, within each person’s own approval limit.",
  },
  {
    icon: ChatsCircleIcon,
    title: "Consent first by design",
    body: "No message without an opt in, outside WhatsApp’s 24 hour window or past the daily cap. STOP works at once.",
  },
  {
    icon: MapPinIcon,
    title: "Your data, kept in India",
    body: "Hosted in Mumbai and isolated per company. Contacts can be erased on request under the DPDP Act, 2023.",
  },
];

/** Scene 6. What sets Distrik apart, with the price rules to try for yourself. */
export function WhyScene() {
  return (
    <Scene id="why-distrik" labelledBy="why-title" tone="dark" className="bg-[#131209] text-white">
      <div className="grid items-center gap-12 lg:grid-cols-2 lg:gap-16">
        <div className="flex flex-col items-start">
          <SceneEyebrow tone="dark" {...stagger(0)}>
            Why Distrik
          </SceneEyebrow>
          <h2 id="why-title" className="heading-4 mt-4 max-w-[680px] text-balance text-white md:heading-3 xl:heading-2" {...stagger(1)}>
            Rules your AI cannot break
          </h2>
          <p className="body-3 mt-4 max-w-[520px] text-pretty text-white/60 md:body-7" {...stagger(2)}>
            Not a CRM and not a lead list. An AI sales agent that works inside limits you set, and hands every exception to
            your team.
          </p>
          <ul className="mt-8 grid w-full gap-6 sm:grid-cols-2">
            {reasons.map((r, i) => (
              <li key={r.title} className="grid grid-cols-[auto_1fr] content-start gap-x-4 gap-y-1 sm:grid-cols-1 sm:gap-2" {...stagger(3 + i)}>
                <r.icon className="row-span-2 mt-0.5 size-6 text-[#E8A487] sm:row-span-1 sm:mt-0" aria-hidden />
                <h3 className="title-3 col-start-2 text-white sm:col-start-1">{r.title}</h3>
                <p className="body-6 col-start-2 text-pretty text-white/60 sm:col-start-1">{r.body}</p>
              </li>
            ))}
          </ul>
        </div>
        <div {...stagger(4)}>
          <PriceChecker />
          <p className="caption-5 mt-3 text-center text-white/50">Example prices. You set the real floor and hard minimum for each product and quantity.</p>
        </div>
      </div>
    </Scene>
  );
}
