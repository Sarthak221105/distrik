// ai-reply (PRD 9): one agent loop per queued AI turn. Claims the turn, loads
// the conversation, runs Claude with the fixed tool set (or the deterministic
// fallback agent when no API key is configured), validates every drafted
// reply against the prices returned by the pricing rules in this turn, and
// queues it through enqueue_outbound_message (consent gate, window, cap).
// Outside the 24 hour window only approved templates are used.

import { aiEnabled, aiModel, isRetryableAiError } from "../_shared/ai.ts";
import { describeError, runClaudeAgent, type Validation } from "../_shared/agent/claude_agent.ts";
import { loadTurnContext, pendingInboundText, type Turn, type TurnContext } from "../_shared/agent/context.ts";
import { cartReply, fallbackEvent, fallbackInbound, planStep } from "../_shared/agent/fallback_agent.ts";
import { detectIntents, detectLanguage, forcedEscalationReason, type Lang } from "../_shared/agent/intents.ts";
import { holdingMessage, phrase } from "../_shared/agent/phrases.ts";
import { pickTemplate, renderTemplate } from "../_shared/agent/templates.ts";
import { ToolExecutor } from "../_shared/agent/tools.ts";
import type { SupabaseClient } from "../_shared/deps.ts";
import { isAppCode } from "../_shared/http.ts";
import { errorMessage, type Logger } from "../_shared/log.ts";
import { formatRupees } from "../_shared/money.ts";
import { expandAllowed, validatePrices } from "../_shared/price_validator.ts";
import { rpc } from "../_shared/supabase.ts";
import { type JobContext, serveWorker } from "../_shared/worker.ts";

const SKIP_CODES = ["ai_paused", "consent_required", "opt_in_required", "window_closed", "template_not_approved", "empty_message", "followup_over"];

serveWorker<{ turn_id: string }>({
  name: "ai-reply",
  queue: "ai_turns",
  vt: 120,
  batch: 3,
  maxAttempts: 5,
  budgetMs: 90_000,
  async handle(job, jc) {
    if (!job?.turn_id) return;
    const turn = await rpc<Turn | null>(jc.svc, "claim_ai_turn", { p_turn: job.turn_id, p_max_attempts: 5 });
    if (!turn || !turn.id) {
      jc.log.info("turn_not_claimable", { turn_id: job.turn_id });
      return;
    }
    try {
      await runTurn(jc, turn);
    } catch (e) {
      await rpc(jc.svc, "finish_ai_turn", { p_turn: turn.id, p_status: "failed", p_error: errorMessage(e) }).catch(() => {});
      if (jc.readCt >= 5) await closeFollowup(jc.svc, turn, false, "failed").catch(() => {});
      throw e;
    }
  },
});

async function finish(svc: SupabaseClient, turn: Turn, status: "done" | "skipped" | "failed", error?: string) {
  await closeFollowup(svc, turn, status === "done" && !error, error);
  await rpc(svc, "finish_ai_turn", { p_turn: turn.id, p_status: status, p_error: error ?? null });
}

/** A follow-up is over once its turn is, sent or not: left open it would hold up the next step for good. */
async function closeFollowup(svc: SupabaseClient, turn: Turn, sent: boolean, why?: string) {
  if (turn.reason !== "followup" || !turn.context?.followup_id) return;
  await rpc(svc, "finish_followup", { p_followup: String(turn.context.followup_id), p_sent: sent, p_outcome: why ?? null });
}

function languageOf(ctx: TurnContext): Lang {
  // A filled form or a photo has no words: the language is the one they wrote in before.
  const text = pendingInboundText(ctx) || [...ctx.messages].reverse().find((m) => m.direction === "inbound" && m.body)?.body;
  return text ? detectLanguage(text) : "en";
}

function productName(ctx: TurnContext, id?: unknown): string {
  const p = ctx.products.find((x) => x.id === id) ??
    ctx.products.find((x) => x.id === ctx.negotiations[0]?.product_id) ??
    ctx.products.find((x) => ctx.campaignProductIds.includes(x.id)) ?? ctx.products[0];
  return p?.name ?? "";
}

/** First contact from an ad, QR code or expo: tell the agent where the buyer came from and what to learn. */
function arrivalNote(c: Record<string, unknown>, form: boolean): string {
  const clean = (v: unknown) => String(v ?? "").replace(/[\r\n"]+/g, " ").trim().slice(0, 160);
  const where = c.lead_source === "ctwa_ad"
    ? (c.ad_headline ? `a Click to WhatsApp ad titled "${clean(c.ad_headline)}"` : "a Click to WhatsApp ad")
    : `the manufacturer's ${clean(c.lead_source)} link${c.lead_source_label ? ` (${clean(c.lead_source_label)})` : ""}`;
  return `This buyer has just written for the first time, from ${where}. Welcome them, answer what they asked` + (form
    ? ". A short form that asks for their shop name, type of business, area, GSTIN and monthly need goes out right after your reply, so don't ask for these yourself."
    : ", and learn naturally over the conversation: shop or firm name, type of business, area, GSTIN and monthly volume (record each with log_qualification_field).");
}

/** What the short form still needs from the agent. */
function formNote(ctx: TurnContext): string {
  const a = ctx.arrival, x = ctx.trigger?.interactive;
  if (x?.kind === "form_reply") return "The buyer filled in the short form; the answers are saved already. Thank them briefly, don't ask for the same things again, and ask which product and quantity they need. ";
  if (a?.form_sent_at && !a.form_filled_at && !ctx.prospect.qualification.shop_name) {
    return "The buyer did not fill in the short form. Answer first, then ask for their shop name and area in the chat, unless you have asked already. ";
  }
  return "";
}

function eventDescription(ctx: TurnContext): string {
  const c = ctx.turn.context ?? {};
  switch (ctx.turn.reason) {
    case "inbound_message":
      if (ctx.cart?.status === "new") {
        return "The buyer sent a cart from the WhatsApp catalogue. It is a request, not an order. Call quote_cart, then tell them what happens next in one or two sentences.";
      }
      if (c.po_id) return "The buyer sent a purchase order document. Thank them and say the team will verify it against the quotation.";
      if (c.lead_source) return arrivalNote(c, ctx.arrival?.form_arm === "form" && !ctx.arrival.form_sent_at) + " Reply to the buyer's latest message(s). Use tools for any facts or prices.";
      return formNote(ctx) + "Reply to the buyer's latest message(s). Use tools for any facts or prices.";
    case "approval_decided": {
      const appr = ctx.approvals.find((a) => a.id === c.approval_id);
      const kind = appr?.kind ?? "request";
      if (c.decision === "approve") {
        return `The manufacturer APPROVED the buyer's ${kind} request.` +
          (kind === "price_below_floor" ? " The quotation is being generated and will be sent automatically. Share the good news." : " Share the good news and offer next steps.");
      }
      if (c.decision === "counter") {
        return `The manufacturer COUNTERED the buyer's price request at ${formatRupees(Number(c.counter_paise))} per unit. Call propose_price for the same product and quantity with that requested price, then offer it to the buyer.`;
      }
      const floor = appr?.permitted_paise ? ` Call propose_price with requested price ${formatRupees(appr.permitted_paise)} to confirm the best allowed price, then offer it.` : "";
      return `The manufacturer REJECTED the buyer's ${kind} request. Tell the buyer politely.${floor}`;
    }
    case "approval_expired":
      return `The price approval expired without a decision. Hold the last allowed offer: call propose_price with requested price ${formatRupees(Number(c.hold_price_paise ?? 0))} for the same product and quantity, then offer it.`;
    case "followup":
      return `The buyer has not replied. Send one short, friendly follow up (attempt ${c.attempt ?? 1}, reason: ${c.reason ?? "follow up"}).`;
    case "reorder_due":
      return `This customer's reorder of ${productName(ctx, c.product_id)} is due (last order ${c.last_order_date ?? "recently"}). Send a short reminder asking whether to book the next order and the quantity.`;
    case "outreach_opener":
      return "This is the first message to an opted in trade contact. Introduce the manufacturer briefly and offer the catalogue. Mention they can reply STOP to opt out.";
    default:
      return "Reply helpfully to the buyer.";
  }
}

async function runTurn(jc: JobContext, turn: Turn) {
  const { svc } = jc;
  const ctx = await loadTurnContext(svc, turn);
  const log = jc.log.child({ correlation_id: ctx.correlationId, turn_id: turn.id, conversation_id: ctx.conversation.id, reason: turn.reason });

  if (ctx.conversation.ai_paused) {
    log.info("turn_skipped", { why: "ai_paused" });
    return finish(svc, turn, "skipped", "ai_paused");
  }
  if (!["engaged", "opted_in"].includes(ctx.consent)) {
    log.info("turn_skipped", { why: "consent_" + ctx.consent });
    return finish(svc, turn, "skipped", "consent_" + ctx.consent);
  }

  // They wrote while this waited: their message gets an answer of its own.
  if (turn.reason === "followup" && ctx.conversation.last_inbound_at && ctx.conversation.last_inbound_at > turn.created_at) {
    log.info("turn_skipped", { why: "buyer_replied" });
    return finish(svc, turn, "skipped", "buyer_replied");
  }

  // Cancelled while it waited: they ordered, said stop, or a person wrote.
  if (turn.reason === "followup" && turn.context?.followup_id) {
    const { data: f } = await svc.from("followups").select("status").eq("id", String(turn.context.followup_id)).maybeSingle();
    if ((f as { status: string } | null)?.status === "cancelled") {
      log.info("turn_skipped", { why: "followup_over" });
      return finish(svc, turn, "skipped", "followup_over");
    }
  }

  // Several quick buyer messages: let the newest turn answer them all.
  if (turn.reason === "inbound_message" && turn.trigger_message_id) {
    const lastInbound = [...ctx.messages].reverse().find((m) => m.direction === "inbound");
    if (lastInbound && lastInbound.id !== turn.trigger_message_id) {
      const { data: later } = await svc.from("ai_turns").select("id").eq("trigger_message_id", lastInbound.id)
        .in("status", ["queued", "running"]).maybeSingle();
      if (later) {
        log.info("turn_skipped", { why: "superseded", by: (later as { id: string }).id });
        return finish(svc, turn, "skipped", "superseded_by_newer_message");
      }
    }
  }

  if (turn.reason === "reorder_due") {
    const since = new Date(Date.now() - 20 * 3600_000).toISOString();
    const { data: recent } = await svc.from("ai_turns").select("id").eq("conversation_id", ctx.conversation.id)
      .eq("reason", "reorder_due").eq("status", "done").gte("completed_at", since).limit(1);
    if (recent?.length) {
      log.info("turn_skipped", { why: "reorder_already_reminded" });
      return finish(svc, turn, "skipped", "reorder_reminder_already_sent");
    }
    const { data: rp } = await svc.from("reorder_predictions").select("last_order_date")
      .eq("prospect_id", ctx.prospect.id).eq("product_id", String(turn.context?.product_id ?? "")).maybeSingle();
    if (rp) ctx.turn.context = { ...ctx.turn.context, last_order_date: (rp as { last_order_date: string }).last_order_date };
  }

  const useClaude = aiEnabled();
  const model = useClaude ? aiModel(ctx.prompt.model) : "fallback-rules-v1";
  const exec = new ToolExecutor(svc, ctx, log, { model, promptVersion: ctx.prompt.version });
  const lang = languageOf(ctx);

  const validate = (text: string): Validation => {
    const allowedSet = expandAllowed(exec.allowedPrices, exec.qtys);
    const r = validatePrices(text, allowedSet, [...ctx.products.map((p) => p.name), ...(ctx.cart?.lines ?? []).map((l) => l.name), ...exec.cartNames]);
    return {
      ok: r.ok,
      violations: r.violations.map((v) => v.raw),
      allowed: [...exec.allowedPrices].map((p) => formatRupees(p)),
    };
  };
  const onBlocked = async (draft: string, v: Validation, attempt: number) => {
    log.warn("validator_block", { attempt, violations: v.violations.length });
    await exec.logAction("validator_block", { draft, attempt }, { violations: v.violations, allowed: v.allowed }, "price_validator", "blocked");
  };

  // A decision about a cart: the database has already quoted or closed it, even if nobody may write now.
  let cart: { id: string; accept: boolean } | null = null;
  if (["approval_decided", "approval_expired"].includes(turn.reason) && turn.context?.approval_id) {
    const { data } = await svc.from("human_approvals").select("context").eq("id", String(turn.context.approval_id)).maybeSingle();
    const asked = (data as { context?: { cart_id?: string; accept_minimums?: boolean } } | null)?.context;
    if (asked?.cart_id) {
      cart = { id: asked.cart_id, accept: asked.accept_minimums === true };
      const { data: c } = await svc.from("buyer_carts").select("quotation_id").eq("id", cart.id).maybeSingle();
      turn.context.quotation_id ??= (c as { quotation_id: string | null } | null)?.quotation_id ?? null;
    }
  }

  /** A step of the plan after an ad. Fixed words, whichever agent runs: an offer can't slip in. */
  const step = turn.reason === "followup" && turn.context?.step ? String(turn.context.step) : null;
  let reply: string | null = null;
  let template: { id: string; params: string[] } | null = null;
  let path: "claude" | "fallback" | "template" | "guardrail" = useClaude ? "claude" : "fallback";

  if (!ctx.windowOpen) {
    // Outside the session window: approved templates only, no free text.
    if (turn.reason === "inbound_message") return finish(svc, turn, "skipped", "window_closed");
    if (step === "rate_list" || step === "first_order") return finish(svc, turn, "skipped", "window_closed");
    const purpose = step ? (step === "last_message" ? "followup_last" : "followup_reminder") : ({ followup: "followup", approval_decided: "approval_update", approval_expired: "approval_update", reorder_due: "reorder", outreach_opener: "outreach_opener" } as Record<string, string>)[turn.reason] ?? "followup";
    const tpl = pickTemplate(ctx.templates, purpose, lang, ctx.manufacturer.id);
    if (!tpl) {
      log.warn("no_template", { purpose });
      await exec.logAction("reply", { reason: turn.reason, purpose }, {}, "template_required", "skipped:no_approved_template");
      return finish(svc, turn, "skipped", `no approved template for ${purpose}`);
    }
    let quotationNumber = "";
    if (turn.context?.quotation_id) {
      const { data } = await svc.from("quotations").select("number").eq("id", String(turn.context.quotation_id)).maybeSingle();
      quotationNumber = (data as { number?: string } | null)?.number ?? "";
    }
    const lastDate = turn.context?.last_order_date
      ? new Date(String(turn.context.last_order_date)).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })
      : "";
    const rendered = renderTemplate(tpl, {
      name: ctx.contactName ?? ctx.prospect.name,
      manufacturer: ctx.manufacturer.name,
      product: productName(ctx, turn.context?.product_id),
      quotation_number: quotationNumber,
      date: lastDate,
      qty: String(ctx.negotiations[0]?.qty ?? ""),
    });
    reply = rendered.body;
    template = { id: tpl.id, params: rendered.params };
    path = "template";
  } else {
    // Forced escalation guardrail runs before any model or rule: complaints,
    // legal, contract terms, credit beyond policy.
    if (turn.reason === "inbound_message") {
      const intents = detectIntents(pendingInboundText(ctx), ctx.products);
      if (intents.obstacle || intents.saidNo) await exec.run("record_lost_reason", { reason: intents.obstacle ?? "other", said_no: intents.saidNo });
      const maxDays = Number((ctx.manufacturer.settings as Record<string, unknown>)?.max_credit_days ?? 45);
      const reason = forcedEscalationReason(intents, maxDays);
      if (reason) {
        exec.escalation = { reason, source: "forced_escalation" };
        reply = holdingMessage(lang);
        path = "guardrail";
      }
    }

    // The product from the ad comes first, as a card, whatever the buyer wrote.
    if (!reply && turn.reason === "inbound_message" && turn.context?.lead_source === "ctwa_ad" && !ctx.cart) {
      const p = ctx.products.find((x) => x.id === ctx.campaignProductIds[0]);
      if (p && ctx.cards.some((x) => x.id === p.id)) await exec.run("send_products", { product_skus: [p.sku] });
    }

    if (!reply && step) {
      reply = await planStep(ctx, exec, lang, step);
      path = "fallback";
      if (!reply) return finish(svc, turn, "skipped", "nothing_to_say");
    }

    // The owner decided about a cart: say so.
    if (!reply && cart) {
      reply = turn.context?.decision === "approve" ? await cartReply(exec, lang, cart.accept, cart.id, true) : phrase(lang, "approval_other_rejected");
      path = "fallback";
    }

    if (!reply && useClaude) {
      try {
        const out = await runClaudeAgent({ ctx, exec, log, lang, event: eventDescription(ctx) + (exec.productsSent.length ? ` The product from the ad (${exec.productsSent[0]}) was just shown as a card; refer to it, don't send it again.` : ""), validate, onBlocked });
        if (out.reply) reply = out.reply;
        else if (out.failedValidation) {
          exec.escalation = { reason: "Price validator blocked two drafted replies", source: "price_validator" };
          reply = holdingMessage(lang);
        } else if (out.refused) {
          exec.escalation = { reason: "Model declined to answer; needs a person", source: "model_refusal" };
          reply = holdingMessage(lang);
        } else if (exec.escalation) {
          reply = holdingMessage(lang);
        }
      } catch (e) {
        if (isRetryableAiError(e) && jc.readCt < 3) throw e;
        log.error("model_error_fallback", { error: describeError(e) });
        await exec.logAction("model_error", {}, { error: describeError(e) }, null, "fallback");
        exec.meta.model = "fallback-rules-v1";
        path = "fallback";
      }
    }

    if (!reply && path === "fallback") {
      reply = turn.reason === "inbound_message" ? await fallbackInbound(ctx, exec, lang) : await fallbackEvent(ctx, exec, lang);
      if (exec.escalation && reply) reply = holdingMessage(lang);
    }
  }

  if (!reply) {
    log.info("no_reply", { path });
    await exec.applyEscalation();
    return finish(svc, turn, "done", "no_reply");
  }

  // Final validation for every path (the Claude path validated already; this is cheap and catches templates too).
  let v = validate(reply);
  if (!v.ok) {
    await onBlocked(reply, v, path === "claude" ? 3 : 1);
    exec.escalation = exec.escalation ?? { reason: "Price validator blocked the drafted reply", source: "price_validator" };
    reply = holdingMessage(lang);
    template = null;
    v = validate(reply);
  }

  const actionId = crypto.randomUUID();
  try {
    const messageId = await rpc<string>(svc, "enqueue_outbound_message", {
      p_conversation: ctx.conversation.id,
      p_body: reply,
      p_template: template?.id ?? null,
      p_actor: "ai",
      p_template_params: template ? template.params : null,
      p_idempotency_key: `turn:${turn.id}:reply`,
      p_turn: turn.id,
      p_ai_action: actionId,
    });
    await exec.logAction("reply", {
      correlation_id: ctx.correlationId,
      reason: turn.reason,
      path,
      language: lang,
      template: Boolean(template),
    }, {
      message_id: messageId,
      validated: true,
      amounts: validatePrices(reply, []).amounts.map((a) => a.raw),
      tools: exec.calls.map((c) => c.name),
    }, "price_validator", "sent", { id: actionId });
    log.info("reply_queued", { message_id: messageId, path, language: lang, tools: exec.calls.length });
  } catch (e) {
    if (isAppCode(e, ...SKIP_CODES)) {
      const code = (e as { code?: string }).code ?? "blocked";
      await exec.logAction("reply", { reason: turn.reason, path }, { error: errorMessage(e) }, "enqueue_outbound_message", "blocked:" + code, { id: actionId });
      await exec.applyEscalation().catch(() => {});
      log.info("turn_skipped", { why: code });
      return finish(svc, turn, "skipped", code);
    }
    if (isAppCode(e, "daily_cap_reached")) {
      await exec.logAction("reply", { reason: turn.reason }, { error: errorMessage(e) }, "daily_outbound_cap", "blocked:daily_cap_reached", { id: actionId });
      return finish(svc, turn, "failed", "daily_cap_reached");
    }
    throw e;
  }

  await exec.applyEscalation();
  await sendForm(svc, ctx, exec, lang, path === "guardrail", log);
  await finish(svc, turn, "done");
}

/** The short form goes out once, right after the first answer to a buyer from an ad who is on that side of the test. */
async function sendForm(svc: SupabaseClient, ctx: TurnContext, exec: ToolExecutor, lang: Lang, held: boolean, log: Logger) {
  const a = ctx.arrival, q = ctx.prospect.qualification;
  if (ctx.turn.reason !== "inbound_message" || a?.form_arm !== "form" || a.form_sent_at || held || exec.escalation || ctx.cart || q.shop_name || !ctx.windowOpen) return;
  try {
    const id = await rpc<string | null>(svc, "enqueue_lead_form", { p_arrival: a.id, p_body: phrase(lang, "form_invite"), p_button: phrase(lang, "form_button"), p_turn: ctx.turn.id });
    log.info("form_queued", { sent: Boolean(id) });
  } catch (e) {
    // The answer has gone out; without the form the agent asks in the chat.
    log.warn("form_not_sent", { error: errorMessage(e) });
  }
}

export type { Logger };
