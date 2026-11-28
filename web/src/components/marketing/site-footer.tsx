import Link from "next/link";
import { cn } from "@/lib/utils";
import { EnvelopeSimpleIcon, LinkedinLogoIcon, MapPinIcon } from "./icons";
import { Logo } from "./logo";
import { CONTAINER } from "./section-heading";
import { CONTACT_EMAIL, LINKEDIN_URL, policyLinks, productLinks } from "./links";

const footLink =
  "body-6 rounded-sm text-muted-foreground transition-colors duration-300 ease-base hover:text-foreground";

export function SiteFooter() {
  return (
    // scene-snap-end: on the landing page the footer is the last snap point after the scenes.
    // The brand site's footer: a cream card framed by the orange gradient, closing
    // on a giant wordmark that the card's bottom edge cuts off.
    <footer className="scene-snap-end relative bg-(image:--brand-gradient) px-2 pt-2">
      <div className="overflow-hidden rounded-t-[30px] bg-(--cream)">
        <div
          className={cn(
            CONTAINER,
            "grid gap-12 py-16 md:grid-cols-2 lg:grid-cols-[1.6fr_1fr_1fr_1fr] lg:gap-8",
          )}
        >
          <div className="grid content-start gap-4">
            <Logo className="w-fit" />
            <p className="body-6 max-w-xs text-pretty text-muted-foreground">
              An AI sales employee for Indian manufacturers. It finds buyers,
              sells on WhatsApp inside your rules and brings back only the
              decisions that need a person.
            </p>
            <p className="caption-4 inline-flex w-fit items-center gap-2 rounded-full border border-border bg-surface px-3 py-1 text-foreground">
              <MapPinIcon className="size-4 text-accent" aria-hidden />
              Data stays in India (Mumbai)
            </p>
          </div>

          <nav
            aria-labelledby="footer-product"
            className="grid content-start gap-4"
          >
            <h2 id="footer-product" className="title-4 text-foreground">
              Product
            </h2>
            <ul className="grid gap-3">
              {productLinks.map((l) => (
                <li key={l.href}>
                  <Link href={l.href} className={footLink}>
                    {l.label}
                  </Link>
                </li>
              ))}
              <li>
                <Link href="/#waitlist" className={footLink}>
                  Join the waitlist
                </Link>
              </li>
            </ul>
          </nav>

          <nav
            aria-labelledby="footer-policies"
            className="grid content-start gap-4"
          >
            <h2 id="footer-policies" className="title-4 text-foreground">
              Policies
            </h2>
            <ul className="grid gap-3">
              {policyLinks.map((l) => (
                <li key={l.href}>
                  <Link href={l.href} className={footLink}>
                    {l.label}
                  </Link>
                </li>
              ))}
              <li>
                <Link href="/policies" className={footLink}>
                  All policies
                </Link>
              </li>
            </ul>
          </nav>

          <div className="grid content-start gap-4">
            <h2 className="title-4 text-foreground">Contact</h2>
            <ul className="grid gap-3">
              <li>
                <a
                  href={`mailto:${CONTACT_EMAIL}`}
                  className={`${footLink} inline-flex items-center gap-2`}
                >
                  <EnvelopeSimpleIcon className="size-4" aria-hidden />
                  {CONTACT_EMAIL}
                </a>
              </li>
              <li>
                <a
                  href={LINKEDIN_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`${footLink} inline-flex items-center gap-2`}
                >
                  <LinkedinLogoIcon className="size-4" weight="fill" aria-hidden />
                  LinkedIn
                  <span className="sr-only"> (opens in a new tab)</span>
                </a>
              </li>
              <li>
                <Link href="/login" className={footLink}>
                  Sign in
                </Link>
              </li>
            </ul>
          </div>
        </div>
        <div className="border-t border-(--border-strong)">
          <div
            className={cn(
              CONTAINER,
              "caption-5 flex flex-col gap-2 py-6 text-muted-foreground sm:flex-row sm:items-center sm:justify-between",
            )}
          >
            <p>© {new Date().getFullYear()} Distrik. All rights reserved.</p>
            <p>Built for B2B selling in India.</p>
          </div>
        </div>
        {/* "Distrik" across the card in the brand gradient, with the corner mark. Decorative:
            the logo above already names the company. */}
        <div className="mk-wordmark" aria-hidden>
          <span className="mk-grad-text">Distrik</span>
          <svg viewBox="0 0 100 100" className="mk-wordmark-mark">
            <defs>
              <linearGradient id="footer-wordmark-mark" x1="0" y1="1" x2="1" y2="0">
                <stop offset="0" stopColor="#FF3A0A" />
                <stop offset="1" stopColor="#FF9A3C" />
              </linearGradient>
            </defs>
            <path d="M8 4h80a8 8 0 0 1 8 8v80c0 6-6 9-10 5L70 81V30H19L3 14c-4-4-1-10 5-10z" fill="url(#footer-wordmark-mark)" />
          </svg>
        </div>
      </div>
    </footer>
  );
}
