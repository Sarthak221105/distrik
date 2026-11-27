import type { Metadata } from "next";
import Link from "next/link";
import { type FaqItem } from "@/components/marketing/faq";
import { CONTACT_EMAIL } from "@/components/marketing/links";
import { SceneDeck } from "@/components/marketing/scene-deck";
import { CapabilitiesScene } from "@/components/marketing/scenes/capabilities-scene";
import { FaqScene, FinalScene, PricingScene } from "@/components/marketing/scenes/closing-scenes";
import { HeroScene } from "@/components/marketing/scenes/hero-scene";
import { HowScene } from "@/components/marketing/scenes/how-scene";
import { ProblemScene } from "@/components/marketing/scenes/problem-scene";
import { SolutionScene } from "@/components/marketing/scenes/solution-scene";
import { WhyScene } from "@/components/marketing/scenes/why-scene";

const title = "Distrik · AI Sales Agent for FMCG Manufacturers";
const description =
  "From finding dealers to closing orders. Distrik finds distributors in your next city, sells to them on WhatsApp inside your price rules, sends GST quotations and brings back only the decisions that need your team.";

// Evergreen product page: indexed, with the FAQ in plain question and answer form.
export const metadata: Metadata = {
  title: { absolute: title },
  description,
  alternates: { canonical: "/" },
  openGraph: {
    type: "website",
    url: "/",
    siteName: "Distrik",
    title,
    description,
    locale: "en_IN",
  },
  twitter: { card: "summary_large_image", title, description },
};

const faqs: FaqItem[] = [
  {
    q: "What is Distrik?",
    text: "Distrik is an AI sales agent for FMCG manufacturers in India. It finds distributors in the cities you choose, talks to them on WhatsApp, negotiates inside your price rules, sends GST quotations and brings qualified orders to your sales team.",
    a: (
      <p>
        Distrik is an AI sales agent for FMCG manufacturers in India. It finds distributors in the cities you choose, talks
        to them on WhatsApp, negotiates inside your price rules, sends GST quotations and brings qualified orders to your
        sales team.
      </p>
    ),
  },
  {
    q: "Who is Distrik for?",
    text: "FMCG manufacturers that sell through distributors, stockists, wholesalers and retailers in India, and want to open new cities or regions without a matching increase in their sales team.",
    a: (
      <p>
        FMCG manufacturers that sell through distributors, stockists, wholesalers and retailers in India, and want to open
        new cities or regions without a matching increase in their sales team.
      </p>
    ),
  },
  {
    q: "How does Distrik find distributors?",
    text: "You name a product and a market. Distrik gathers prospects from approved data sources, cleans and deduplicates them, and scores each one for fit, such as category match, area covered and brands carried. Your team reviews the list, and only approved prospects are ever contacted.",
    a: (
      <p>
        You name a product and a market. Distrik gathers prospects from approved data sources, cleans and deduplicates them,
        and scores each one for fit, such as category match, area covered and brands carried. Your team reviews the list,
        and only approved prospects are ever contacted.
      </p>
    ),
  },
  {
    q: "Can the AI quote below my approved price?",
    text: "Never. Every price the AI quotes is checked against your rules in the database, not left to an AI prompt. At or above your floor price, it quotes on its own. Below your floor but above your hard minimum, it sends a one tap approval to your sales head. Below your hard minimum, the request is refused automatically.",
    a: (
      <p>
        Never. Every price the AI quotes is checked against your rules in the database, not left to an AI prompt. At or
        above your floor price, it quotes on its own. Below your floor but above your hard minimum, it sends a one tap
        approval to your sales head. Below your hard minimum, the request is refused automatically.
      </p>
    ),
  },
  {
    q: "How do you handle WhatsApp consent and DPDP?",
    text: "Distrik is consent first. It messages only buyers who have engaged or opted in, uses Meta approved templates outside WhatsApp's 24 hour window, and honours STOP opt outs immediately. Data is stored in India, and a contact's data can be erased on request under the Digital Personal Data Protection Act, 2023.",
    a: (
      <p>
        Distrik is consent first. It messages only buyers who have engaged or opted in, uses Meta approved templates
        outside WhatsApp’s 24 hour window, and honours STOP opt outs immediately. Data is stored in India, and a
        contact’s data can be erased on request under the Digital Personal Data Protection Act, 2023.
      </p>
    ),
  },
  {
    q: "Which languages does the AI speak?",
    text: "The AI talks to each distributor in their preferred language: English, Hindi or Hinglish.",
    a: <p>The AI talks to each distributor in their preferred language: English, Hindi or Hinglish.</p>,
  },
  {
    q: "Does Distrik make phone calls?",
    text: "AI voice calling is in development and will arrive in a later release. Today Distrik sells on WhatsApp, and your reps can call buyers from the rep app and log each call.",
    a: (
      <p>
        AI voice calling is in development and will arrive in a later release. Today Distrik sells on WhatsApp, and your
        reps can call buyers from the rep app and log each call.
      </p>
    ),
  },
  {
    q: "Can my sales team manage and override the AI?",
    text: "Yes. Sales heads review discovered leads, approve commercial exceptions within their approval limit, and can take over any conversation. Field reps get their assigned leads in a dedicated app that also works offline.",
    a: (
      <p>
        Yes. Sales heads review discovered leads, approve commercial exceptions within their approval limit, and can take
        over any conversation. Field reps get their assigned leads in a dedicated app that also works offline.
      </p>
    ),
  },
  {
    q: "How does payment work right now?",
    text: "Online payment is coming soon. Today you choose a plan and submit your company details to join the waitlist with your reserved plan. When your spot opens, we activate your workspace and email you an activation link. You are not charged before then. Plans are billed monthly, or yearly at a 20% discount, plus GST.",
    a: (
      <>
        <p>
          Online payment is coming soon. Today you choose a plan and submit your company details to join the waitlist with
          your reserved plan.
        </p>
        <p>
          When your spot opens, we activate your workspace and email you an activation link. You are not charged before
          then. Plans are billed monthly, or yearly at a 20% discount, plus GST.
        </p>
      </>
    ),
  },
  {
    q: "Can I cancel my subscription?",
    text: `Yes. Monthly subscriptions can be cancelled at any time and stay active until the end of the billing period. Yearly subscriptions follow our cancellation and refunds policy. For questions, write to ${CONTACT_EMAIL}.`,
    a: (
      <p>
        Yes. Monthly subscriptions can be cancelled at any time and stay active until the end of the billing period.
        Yearly subscriptions follow our <Link href="/policies/refunds">cancellation and refunds policy</Link>. For
        questions, write to <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>.
      </p>
    ),
  },
];

const faqSchema = {
  "@context": "https://schema.org",
  "@type": "FAQPage",
  mainEntity: faqs.map((f) => ({
    "@type": "Question",
    name: f.q,
    acceptedAnswer: { "@type": "Answer", text: f.text },
  })),
};

// One idea per screen, in story order. Titles label the progress dots.
const scenes = [
  { id: "hero", title: "Distrik" },
  { id: "problem", title: "Why Distrik exists" },
  { id: "solution", title: "How it solves it" },
  { id: "product", title: "What it does" },
  { id: "how-it-works", title: "How it works" },
  { id: "why-distrik", title: "Why Distrik" },
  { id: "pricing", title: "Pricing" },
  { id: "faq", title: "FAQ" },
  { id: "waitlist", title: "Join the waitlist" },
];

export default function LandingPage() {
  return (
    <>
      <script
        type="application/ld+json"
        // Escaped so no answer text can close the script tag.
        dangerouslySetInnerHTML={{ __html: JSON.stringify(faqSchema).replace(/</g, "\\u003c") }}
      />
      <SceneDeck scenes={scenes}>
        <HeroScene />
        <ProblemScene />
        <SolutionScene />
        <CapabilitiesScene />
        <HowScene />
        <WhyScene />
        <PricingScene />
        <FaqScene faqs={faqs} />
        <FinalScene />
      </SceneDeck>
    </>
  );
}
