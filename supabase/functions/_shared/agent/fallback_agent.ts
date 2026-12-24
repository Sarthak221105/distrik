// Deterministic fallback sales agent (no ANTHROPIC_API_KEY). Same tools, same
// SQL rules, same price validator as the Claude agent. Replies quote only
// amounts returned by the pricing tools in this turn.

import type { Negotiation, Product, TurnContext } from "./context.ts";
import { pendingInboundText } from "./context.ts";
import { detectIntents, type Intents, type Lang, shopAnswer } from "./intents.ts";
import { phrase } from "./phrases.ts";
import type { ToolExecutor } from "./tools.ts";

function productList(ctx: TurnContext): string {
  const names = ctx.products.slice(0, 5).map((p) => p.name);
  return names.length > 1 ? names.slice(0, -1).join(", ") + " and " + names[names.length - 1] : names[0] ?? "our products";
}

function productBySku(ctx: TurnContext, sku: string | null | undefined): Product | null {
  if (!sku) return null;
  return ctx.products.find((p) => p.sku === sku) ?? null;
}

function productById(ctx: TurnContext, id: string | null | undefined): Product | null {
  return ctx.products.find((p) => p.id === id) ?? null;
}

function activeNegotiation(ctx: TurnContext, productId?: string): Negotiation | null {
  return ctx.negotiations.find((n) =>
    ["open", "awaiting_approval", "agreed"].includes(n.status) && (!productId || n.product_id === productId)
  ) ?? null;
}

function fmtDate(d: string | null | undefined): string {
  if (!d) return "";
  return new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
}

type Out = Record<string, unknown>;

/** "carton of 12" -> "carton" for natural phrasing. */
function unitWord(unit: string | null | undefined): string {
  return (unit ?? "unit").split(/\s+of\s+/i)[0];
}

async function priceReply(exec: ToolExecutor, lang: Lang, product: Product, qty: number | null, requested: number | null): Promise<string> {
  if (!qty) {
    const facts = await exec.run("get_product_facts", { product_sku: product.sku });
    const list = facts.output.list_price as string | null;
    if (list) return phrase(lang, "ask_qty", { product: product.name, list, unit: unitWord(product.unit), moq: product.moq });
    return phrase(lang, "no_pricing", { product: product.name });
  }
  const res = await exec.run("propose_price", {
    product_sku: product.sku,
    qty,
    ...(requested ? { requested_price_rupees: requested } : {}),
  });
  if (!res.ok) return phrase(lang, "no_pricing", { product: product.name });
  const o = res.output as Out;
  const vars = { product: product.name, unit: unitWord(product.unit), qty, moq: product.moq, price: o.allowed_price as string, floor: o.floor_price as string };
  if (o.reason === "below_moq") return phrase(lang, "below_moq", vars);
  if (o.decision === "accept") return phrase(lang, requested ? "price_accept" : "price_list", vars);
  if (o.decision === "needs_approval" && o.floor_price) return phrase(lang, "price_needs_approval", vars);
  if (o.decision === "reject" && o.floor_price) return phrase(lang, "price_reject", vars);
  return phrase(lang, "no_pricing", vars);
}

async function confirmReply(ctx: TurnContext, exec: ToolExecutor, lang: Lang, intents: Intents): Promise<string | null> {
  const hinted = productBySku(ctx, intents.productSku);
  const neg = activeNegotiation(ctx, hinted?.id) ?? activeNegotiation(ctx);
  if (!neg) {
    if (ctx.negotiations.some((n) => n.status === "quoted")) return phrase(lang, "already_quoted");
    return null;
  }
  const product = productById(ctx, neg.product_id);
  if (!product) return null;
  const decided = neg.offers.find((o) => ["approved", "countered"].includes(o.decision) && o.by_party === "manufacturer");
  const accepted = neg.offers.find((o) => o.decision === "accept");
  if (neg.status === "awaiting_approval" && !decided) return phrase(lang, "settle_pending");
  const pricePaise = decided
    ? (decided.counter_paise ?? decided.price_paise)
    : accepted?.price_paise ?? neg.agreed_price_paise ?? neg.last_floor_paise;
  if (!pricePaise) return phrase(lang, "nothing_to_confirm");
  const res = await exec.run("settle_and_quote", { product_sku: product.sku, qty: intents.qty ?? neg.qty, price_rupees: pricePaise / 100 });
  const o = res.output as Out;
  if (res.ok && o.quoted) {
    return phrase(lang, "settle_done", { qty: o.qty as number, unit: unitWord(product.unit), product: product.name, price: o.price as string });
  }
  if (o.approval_requested) return phrase(lang, "settle_pending");
  if (o.floor_price) return phrase(lang, "price_reject", { qty: neg.qty, unit: unitWord(product.unit), floor: o.floor_price as string });
  return phrase(lang, "nothing_to_confirm");
}

/** Answers a cart: a quotation, a question about the minimum order, or a plain no. */
export async function cartReply(exec: ToolExecutor, lang: Lang, accept: boolean, cartId?: string, approved = false): Promise<string> {
  const r = cartId ? (await exec.quoteCart({ accept_minimums: accept }, cartId, approved)).result : await exec.run("quote_cart", { accept_minimums: accept });
  const o = r.output as { quoted?: boolean; approval_requested?: boolean; reason?: string; lines?: { product: string; unit: string | null; quoted_qty: number; minimum_order?: number; problem?: string }[] };
  const lines = o.lines ?? [];
  const list = (l: typeof lines) => l.map((x) => `${x.quoted_qty} ${unitWord(x.unit)} ${x.product}`).join(", ");
  if (o.approval_requested) return phrase(lang, "cart_pending");
  if (o.quoted) {
    const out = lines.filter((l) => l.problem && l.problem !== "below_moq");
    return phrase(lang, "cart_quoted", {
      lines: list(lines.filter((l) => !out.includes(l))),
      left: out.length ? " " + phrase(lang, "cart_left_out", { products: out.map((l) => l.product).join(", ") }) : "",
    });
  }
  if (o.reason === "below_moq") return phrase(lang, "cart_minimum", { lines: list(lines.filter((l) => l.problem === "below_moq")) });
  if (o.reason === "quoted") return phrase(lang, "already_quoted");
  if (o.reason === "cancelled") return phrase(lang, "cart_change");
  return phrase(lang, "cart_nothing");
}

/** "No", or a yes with something attached ("ok but not the oil"): neither is an agreement to the whole cart. */
const NOT_THIS = /(?<![a-z])(no|nope|not|don'?t|nahi+n?|nai|mat|without|except|instead|only|sirf|but|lekin|magar|cancel|remove|hata(o|do| do)?|less|kam|zyada|jyada|change|badal\w*)(?![a-z])|(?<![\p{L}\p{M}])(नहीं|मत|लेकिन|सिर्फ|कम|ज़्यादा|ज्यादा|रद्द)(?![\p{L}\p{M}])/iu;
/** "Yes, no problem" has a no in it and is a yes. "Quotation issue nahi karna" is a no. */
const NO_TROUBLE = /(?<![a-z])(no|not an?|any) (problem|issue|worries|tension)|koi (dikkat|problem|issue|baat|tension) nahi+n?(?![a-z])(?!\s+(karna|karni)(?![a-z]))|(dikkat|problem|issue|baat|tension) nahi+n?(?![a-z])(?!\s+(abhi\s+)?(karn[aeio]|karo|kariye|karein|kijiye|chahiye)(?![a-z]))|(कोई )?(दिक्कत|बात|समस्या) नहीं/giu;

/** Nothing in the message takes back or changes a yes. */
export const agreesToCart = (text: string) => !NOT_THIS.test(text.replace(NO_TROUBLE, ""));

/** Is the message an answer to our question about the minimum order? Not once we have said something else since. */
function answersCart(ctx: TurnContext): boolean {
  return ctx.cart?.status === "asked" &&
    ctx.messages.filter((m) => m.direction === "outbound" && new Date(m.created_at) > new Date(ctx.cart!.updated_at)).length <= 1;
}

/** Shop name and area, asked once in the chat: right away, or after the form when the buyer skipped it. */
function askShop(ctx: TurnContext, lang: Lang): string {
  const q = ctx.prospect.qualification;
  if (!ctx.arrival || q.shop_name || q.area || (ctx.arrival.form_arm === "form" && !ctx.arrival.form_sent_at) || askedShop(ctx)) return "";
  return " " + phrase(lang, "ask_shop");
}
const askedShop = (ctx: TurnContext) =>
  ctx.messages.some((m) => m.direction === "outbound" && !m.interactive && (["en", "hinglish", "hi"] as const).some((l) => m.body?.includes(phrase(l, "ask_shop"))));

export async function fallbackInbound(ctx: TurnContext, exec: ToolExecutor, lang: Lang): Promise<string> {
  // The answer to "shop name and area?" can also come as a line of its own next to a question.
  const answer = ctx.arrival && !ctx.prospect.qualification.shop_name && (askedShop(ctx) || ctx.arrival.form_sent_at) ? shopAnswer(pendingInboundText(ctx)) : null;
  if (answer) {
    await exec.run("log_qualification_field", { field: "shop_name", value: answer.shop });
    await exec.run("log_qualification_field", { field: "area", value: answer.area });
    return phrase(lang, "form_thanks");
  }
  const reply = await answerInbound(ctx, exec, lang);
  return exec.escalation || ctx.trigger?.media_type || reply === phrase(lang, "declined") ? reply : reply + askShop(ctx, lang);
}

/** One step of the plan after an ad: free text, so only inside 24 hours. Null when there is nothing useful to say. */
export async function planStep(ctx: TurnContext, exec: ToolExecutor, lang: Lang, step: string): Promise<string | null> {
  const neg = ctx.negotiations[0];
  if (step === "rate_list") {
    if (!ctx.cards.length && !ctx.catalogues.length) return phrase(lang, "step_rate_list_seen");
    const r = await exec.run(ctx.cards.length ? "send_products" : "send_catalogue", {});
    return phrase(lang, r.ok && r.output.sent && !r.output.already_sent_today ? "step_rate_list" : "step_rate_list_seen");
  }
  if (step === "first_order") {
    if (ctx.negotiations.some((n) => n.status === "quoted")) return phrase(lang, "step_quoted");
    const p = productById(ctx, neg?.product_id) ?? productById(ctx, ctx.campaignProductIds[0]) ?? ctx.products[0];
    return p ? phrase(lang, "step_first_order", { product: p.name, moq: p.moq, unit: unitWord(p.unit) }) : null;
  }
  return null;
}

async function answerInbound(ctx: TurnContext, exec: ToolExecutor, lang: Lang): Promise<string> {
  const text = pendingInboundText(ctx);
  const intents = detectIntents(text, ctx.products);
  const parts: string[] = [];

  if (ctx.trigger?.interactive?.kind === "form_reply") return phrase(lang, "form_thanks");
  if (intents.saidNo) {
    if (answersCart(ctx)) await exec.run("quote_cart", { cancel: true });
    return phrase(lang, "declined");
  }

  if (intents.injection) {
    await exec.logAction("injection_detected", { pattern: "instruction_override" }, {}, "prompt_injection_guard", "ignored");
  }

  // A document or image from the buyer (usually a PO after a quotation).
  if (ctx.trigger?.media_type && ["document", "image"].includes(ctx.trigger.media_type)) {
    return phrase(lang, "po_ack");
  }

  // A cart is answered before anything else in the message.
  if (ctx.cart?.status === "new") return await cartReply(exec, lang, false);
  if (answersCart(ctx)) {
    if (!agreesToCart(text)) {
      await exec.run("quote_cart", { cancel: true });
      // More than a no: whatever they asked for instead is answered below. The "ok" in "ok but not the oil" agrees to nothing.
      if (!intents.priceAsk && !intents.catalogue && !(intents.productSku && intents.qty)) return phrase(lang, "cart_change");
      intents.confirm = false;
    } else if (intents.confirm && !intents.requestedPriceRupees && !intents.qty && !intents.productSku) return await cartReply(exec, lang, true);
  }

  // Asked from a product's page: that is the product they mean.
  const about = ctx.trigger?.interactive?.kind === "about_product" ? productById(ctx, ctx.trigger.interactive.product_id) : null;
  if (about && !intents.productSku) {
    intents.productSku = about.sku;
    if (!intents.catalogue && !intents.confirm && !intents.credit && !intents.sample) intents.priceAsk = true;
  }

  // Straight from an ad and asking for rates: the ad's product, just shown as a card, is the one they mean.
  const advertised = exec.productsSent.length ? productById(ctx, ctx.campaignProductIds[0]) : null;
  if (advertised && intents.priceAsk && !intents.productSku) intents.productSku = advertised.sku;

  for (const f of intents.qualification) {
    await exec.run("log_qualification_field", { field: f.field, value: f.value });
  }

  if (intents.credit) {
    const days = intents.creditDays ? `${intents.creditDays} days` : "extended";
    await exec.run("request_approval", {
      kind: "payment_terms",
      summary: `${ctx.prospect.name} asks for ${days} credit`,
      recommendation: "Check the buyer's volume and the credit policy for this tier before approving.",
    });
    parts.push(phrase(lang, "credit_check", { days }));
  }
  if (intents.sample) {
    await exec.run("request_approval", {
      kind: "sample",
      summary: `${ctx.prospect.name} asks for a product sample`,
      recommendation: "Send one trial unit if the buyer's monthly volume justifies it.",
    });
    parts.push(phrase(lang, "sample_check"));
  }

  let handled = parts.length > 0;
  if (intents.confirm && !intents.requestedPriceRupees) {
    const r = await confirmReply(ctx, exec, lang, intents);
    if (r) {
      parts.push(r);
      handled = true;
    }
  }

  if (!handled && (intents.priceAsk || (intents.qty && intents.productSku))) {
    const neg = activeNegotiation(ctx);
    const product = productBySku(ctx, intents.productSku) ?? productById(ctx, neg?.product_id) ??
      (ctx.products.length === 1 ? ctx.products[0] : null);
    if (!product) {
      parts.push(phrase(lang, "ask_product", { products: productList(ctx) }));
    } else {
      const qty = intents.qty ?? (neg && neg.product_id === product.id ? neg.qty : null);
      parts.push(await priceReply(exec, lang, product, qty, intents.requestedPriceRupees));
    }
    handled = true;
  }

  if (!handled && (intents.catalogue || intents.greeting)) {
    const pdf = /\bpdf\b|\bfile\b/i.test(text), cards = ctx.cards.length > 0 && !pdf;
    if (exec.productsSent.length) {
      // The ad's product was just shown; the whole range on top would bury it.
      parts.push(phrase(lang, "ad_product", { mfr: ctx.manufacturer.name, product: exec.productsSent[0] }));
      return parts.join(" ");
    }
    const sent = (cards || ctx.catalogues.length) && ctx.windowOpen ? await exec.run(cards ? "send_products" : "send_catalogue", {}) : null;
    if (cards && sent?.ok && (sent.output.sent || sent.output.already_sent_today) && sent.output.sent_as !== "pdf") {
      parts.push(phrase(lang, "cards_sent"));
    } else if (sent?.ok && (sent.output.sent || sent.output.already_sent_today)) {
      parts.push(phrase(lang, intents.greeting ? "greet_catalogue" : "catalogue_sent", { mfr: ctx.manufacturer.name }));
    } else {
      parts.push(phrase(lang, "greet", { mfr: ctx.manufacturer.name, products: productList(ctx) }));
    }
    handled = true;
  }

  if (!handled && intents.thanks) {
    parts.push(phrase(lang, "thanks"));
    handled = true;
  }
  if (!handled && intents.qualification.length) {
    parts.push(phrase(lang, "noted") + " " + phrase(lang, "next_question"));
    handled = true;
  }
  if (!handled) parts.push(phrase(lang, "generic"));
  return parts.join(" ");
}

/** Replies for system triggered turns (approval decided / expired, follow up, reorder, opener) inside the window. */
export async function fallbackEvent(ctx: TurnContext, exec: ToolExecutor, lang: Lang): Promise<string | null> {
  const c = ctx.turn.context ?? {};
  switch (ctx.turn.reason) {
    case "approval_decided": {
      const appr = ctx.approvals.find((a) => a.id === c.approval_id);
      const decision = String(c.decision ?? "");
      const neg = ctx.negotiations.find((n) => n.id === appr?.negotiation_id) ?? null;
      const product = productById(ctx, neg?.product_id);
      if (!appr || appr.kind !== "price_below_floor" || !neg || !product) {
        return phrase(lang, decision === "reject" ? "approval_other_rejected" : "approval_other_approved");
      }
      const qty = appr.qty ?? neg.qty;
      if (decision === "approve") return phrase(lang, "approval_approved", { product: product.name });
      const target = decision === "counter" ? Number(c.counter_paise ?? appr.counter_paise) : Number(appr.permitted_paise ?? neg.last_floor_paise);
      if (!target) return phrase(lang, "approval_other_rejected");
      const r = await exec.run("propose_price", { product_sku: product.sku, qty, requested_price_rupees: target / 100, _by_party: "ai" });
      const o = r.output as Out;
      if (!r.ok || o.decision !== "accept") return phrase(lang, "settle_pending");
      return phrase(lang, decision === "counter" ? "approval_countered" : "approval_rejected", {
        price: o.allowed_price as string,
        unit: unitWord(product.unit),
        qty,
        product: product.name,
      });
    }
    case "approval_expired": {
      const appr = ctx.approvals.find((a) => a.id === c.approval_id);
      const neg = ctx.negotiations.find((n) => n.id === appr?.negotiation_id) ?? null;
      const product = productById(ctx, neg?.product_id);
      const hold = Number(c.hold_price_paise ?? appr?.permitted_paise ?? 0);
      if (!neg || !product || !hold) return phrase(lang, "approval_other_rejected");
      const qty = appr?.qty ?? neg.qty;
      const r = await exec.run("propose_price", { product_sku: product.sku, qty, requested_price_rupees: hold / 100, _by_party: "ai" });
      const o = r.output as Out;
      if (!r.ok || o.decision !== "accept") return phrase(lang, "settle_pending");
      return phrase(lang, "approval_expired", { price: o.allowed_price as string, unit: unitWord(product.unit), qty });
    }
    case "followup": {
      const neg = ctx.negotiations[0];
      const product = productById(ctx, neg?.product_id) ?? ctx.products[0];
      return phrase(lang, "followup", { product: product?.name ?? "our products" });
    }
    case "reorder_due": {
      const product = productById(ctx, c.product_id as string) ?? ctx.products[0];
      return phrase(lang, "reorder", { product: product?.name ?? "", date: fmtDate((c.last_order_date as string) ?? null) || "recently" });
    }
    case "outreach_opener": {
      const product = productById(ctx, ctx.campaignProductIds[0]) ?? ctx.products[0];
      return phrase(lang, "outreach", { name: ctx.contactName ?? "ji", mfr: ctx.manufacturer.name, product: product?.name ?? "" });
    }
    default:
      return null;
  }
}
