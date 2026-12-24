// The short form for buyers from ads: a WhatsApp Flow with one screen. Meta
// docs read 2026-12-24 (Flow JSON 7.3; flows are created on the WhatsApp
// business account and can't be edited once published, so a changed form needs a
// new name). Not yet tested with a real account.

import { GRAPH_VERSION, redactToken } from "../ads/meta.ts";
import { errorMessage } from "../log.ts";

export const LEAD_FORM_SCREEN = "SHOP";
const NAME = "distrik_lead_form_v1";

/** The ids are what prospects.type accepts. */
const TYPES = [["retailer", "Shop / retailer"], ["wholesaler", "Wholesaler"], ["distributor", "Distributor"], ["super_stockist", "Super stockist"], ["dealer", "Dealer"], ["modern_trade", "Supermarket"], ["other", "Other"]];
const NEEDS = ["Up to 10 cartons a month", "10 to 50 cartons a month", "50 to 200 cartons a month", "More than 200 cartons", "Not sure yet"];

/** Labels are at most 20 characters, options 30, the button 35. */
export function leadFormJson(): Record<string, unknown> {
  const fields = ["shop_name", "business_type", "area", "gstin", "monthly_volume"];
  return {
    version: "7.3",
    screens: [{
      id: LEAD_FORM_SCREEN, title: "About your shop", terminal: true, success: true, data: {},
      layout: {
        type: "SingleColumnLayout",
        children: [{
          type: "Form", name: "form",
          children: [
            { type: "TextInput", name: "shop_name", label: "Shop or firm name", "input-type": "text", required: true },
            { type: "Dropdown", name: "business_type", label: "Type of business", required: true, "data-source": TYPES.map(([id, title]) => ({ id, title })) },
            { type: "TextInput", name: "area", label: "Area and city", "input-type": "text", required: true },
            { type: "Dropdown", name: "monthly_volume", label: "Monthly need", required: false, "data-source": NEEDS.map((t) => ({ id: t, title: t })) },
            { type: "TextInput", name: "gstin", label: "GSTIN (optional)", "input-type": "text", required: false, "helper-text": "15 letters and numbers. You can leave it empty." },
            { type: "Footer", label: "Send", "on-click-action": { name: "complete", payload: Object.fromEntries(fields.map((f) => [f, "${form." + f + "}"])) } },
          ],
        }],
      },
    }],
  };
}

/** The published form's id on this WhatsApp account; made when it isn't there yet. */
export async function ensureLeadForm(wabaId: string, token: string, fetchFn: typeof fetch = fetch): Promise<string> {
  const call = async (path: string, body?: Record<string, unknown>) => {
    const res = await fetchFn(`https://graph.facebook.com/${GRAPH_VERSION}/${path}`, {
      method: body ? "POST" : "GET",
      headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    // deno-lint-ignore no-explicit-any
    const j = await res.json().catch(() => null) as any;
    const why = j?.error?.error_user_msg ?? j?.error?.message ?? j?.validation_errors?.[0]?.message ?? (res.ok ? null : `HTTP ${res.status}`);
    if (why || !j) throw new Error(redactToken(`Meta refused the form: ${why ?? "no answer"}`, token));
    return j;
  };
  try {
    const waba = encodeURIComponent(wabaId);
    const found = ((await call(`${waba}/flows?fields=id,name,status&limit=200`)).data ?? []) as { id: string; name: string; status: string }[];
    const mine = found.filter((f) => f.name === NAME);
    const live = mine.find((f) => f.status === "PUBLISHED");
    if (live) return String(live.id);
    // Left behind by a run that stopped halfway.
    const draft = mine.find((f) => f.status === "DRAFT");
    if (draft) {
      await call(`${encodeURIComponent(draft.id)}/publish`, {});
      return String(draft.id);
    }
    const made = await call(`${waba}/flows`, { name: NAME, categories: ["LEAD_GENERATION"], flow_json: JSON.stringify(leadFormJson()), publish: true });
    if (!made.id) throw new Error("Meta refused the form: no id came back");
    return String(made.id);
  } catch (e) {
    throw new Error(redactToken(errorMessage(e), token));
  }
}
