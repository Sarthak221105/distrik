// Ad template placeholders and filling. Pure, no imports: the web app keeps a
// byte-identical copy at web/src/lib/ad-fill.ts for live previews, and
// tests/ad_creative.test.ts fails if the two drift apart.
//
// Placeholders: {product} {brand} {city} {offer} {price} {moq}. Text in square
// brackets is optional and is dropped when a placeholder inside it has no
// value: "Pehla order sirf {moq} se.[ Rate {price}.]". A placeholder outside
// brackets is required.

export const PLACEHOLDERS = ["product", "brand", "city", "offer", "price", "moq"] as const;
export type Placeholder = (typeof PLACEHOLDERS)[number];
export type Facts = Partial<Record<Placeholder, string | null>>;

export const LANGUAGES = ["en", "hi", "hinglish"] as const;
export type Lang = (typeof LANGUAGES)[number];

export const PLACEHOLDER_HELP: Record<Placeholder, string> = {
  product: "Product name",
  brand: "Company or brand name",
  city: "Target city",
  offer: "The manufacturer's offer, e.g. 5% off on the first order",
  price: "List price per unit from the catalogue",
  moq: "Minimum order quantity",
};

export interface TemplateCopy {
  headline: string;
  body: string;
  prefilled_text: string;
  quick_replies?: string[];
}

export interface TemplateLike extends TemplateCopy {
  languages: string[];
  /** "questions": up to three questions to tap replace the prefilled message. */
  greeting?: string;
  variants?: Partial<Record<string, TemplateCopy>> | null;
}

const TOKEN = /\{([^{}]*)\}/g;
const OPTIONAL = /\[([^[\]]*)\]/g;

function isPlaceholder(name: string): name is Placeholder {
  return (PLACEHOLDERS as readonly string[]).includes(name);
}

/** Placeholder names used in a text, known or not, in order of first use. */
export function placeholdersIn(text: string): string[] {
  const out: string[] = [];
  for (const m of (text ?? "").matchAll(TOKEN)) if (!out.includes(m[1])) out.push(m[1]);
  return out;
}

export function unknownPlaceholders(text: string): string[] {
  return placeholdersIn(text).filter((p) => !isPlaceholder(p));
}

/** Placeholders that must have a value: those outside square brackets. */
export function requiredPlaceholders(text: string): Placeholder[] {
  return placeholdersIn((text ?? "").replace(OPTIONAL, "")).filter(isPlaceholder);
}

function has(facts: Facts, name: string): boolean {
  return isPlaceholder(name) && typeof facts[name] === "string" && facts[name]!.trim().length > 0;
}

function tidy(text: string): string {
  return text
    .replace(/[ \t]{2,}/g, " ")
    .replace(/ +([.,!?;:।])/g, "$1")
    // "Shakti Foods's" reads as "Shakti Foods'".
    .replace(/(s)'s\b/g, "$1'")
    .replace(/ *\n */g, "\n")
    .trim();
}

/**
 * Fills one text. Optional segments with a missing value are dropped; a
 * missing required value is left as {name} and reported in `missing`.
 */
export function renderText(text: string, facts: Facts): { text: string; missing: Placeholder[] } {
  const missing: Placeholder[] = [];
  const kept = (text ?? "").replace(OPTIONAL, (_all, inner: string) =>
    placeholdersIn(inner).every((p) => has(facts, p)) ? inner : ""
  );
  const filled = kept.replace(TOKEN, (all, name: string) => {
    if (has(facts, name)) return facts[name as Placeholder]!.trim();
    if (isPlaceholder(name) && !missing.includes(name)) missing.push(name);
    return all;
  });
  return { text: tidy(filled), missing };
}

/** Languages a template can be shown in: its own plus any variant. */
export function languagesOf(t: TemplateLike): Lang[] {
  const all = [...(t.languages ?? []), ...Object.keys(t.variants ?? {})];
  const out = LANGUAGES.filter((l) => all.includes(l));
  return out.length ? out : ["en"];
}

/** The copy for a language: its variant when there is one, else the base copy. */
export function copyFor(t: TemplateLike, lang: string): TemplateCopy {
  const v = t.variants?.[lang];
  return v && v.headline && v.body && v.prefilled_text ? v : { headline: t.headline, body: t.body, prefilled_text: t.prefilled_text };
}

/**
 * The questions a buyer can tap, or none when the ad fills in a message.
 * Mirrors ad_questions() in the database.
 */
export function questionsFor(t: TemplateLike, lang: string): string[] {
  if (t.greeting !== "questions") return [];
  const own = t.variants?.[lang]?.quick_replies;
  return (own?.length ? own : t.quick_replies ?? []).slice(0, 3);
}

export interface FilledCopy extends TemplateCopy {
  missing: Placeholder[];
}

export function fillCopy(t: TemplateLike, lang: string, facts: Facts): FilledCopy {
  const c = copyFor(t, lang);
  const h = renderText(c.headline, facts);
  const b = renderText(c.body, facts);
  const p = renderText(c.prefilled_text, facts);
  const missing = [...new Set([...h.missing, ...b.missing, ...p.missing])];
  return { headline: h.text, body: b.text, prefilled_text: p.text, missing };
}

/** Rupees from paise for ad copy: ₹1,250 or ₹12.50. Indian digit grouping. */
export function rupees(paise: number): string {
  const r = paise / 100;
  const whole = Math.floor(r);
  const s = String(whole);
  const last3 = s.slice(-3);
  const rest = s.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",");
  const grouped = rest ? `${rest},${last3}` : last3;
  const frac = Math.round((r - whole) * 100);
  return `₹${grouped}${frac ? "." + String(frac).padStart(2, "0") : ""}`;
}

export interface ProductLike {
  name: string;
  unit?: string | null;
  distributor_price_paise?: number | null;
  moq?: number | null;
}

/** Facts for a product, the company and the city. Only catalogue values. */
export function factsFor(product: ProductLike | null, brand: string | null, city: string | null, offer?: string | null): Facts {
  const unit = (product?.unit ?? "unit").trim() || "unit";
  const moq = product?.moq ?? 1;
  return {
    product: product?.name ?? null,
    brand,
    city,
    offer: offer?.trim() || null,
    price: product?.distributor_price_paise ? `${rupees(product.distributor_price_paise)} per ${unit}` : null,
    moq: moq > 1 ? `${moq} ${unit}${/s$/.test(unit) ? "" : "s"}` : null,
  };
}
