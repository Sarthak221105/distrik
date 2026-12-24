// The WhatsApp catalogue: a Meta catalogue per manufacturer, connected to
// their WhatsApp account and kept the same as our own list.
//
// Facts this relies on (Meta developer docs, read 2026-12-24, v27.0). NOT YET
// TESTED WITH A REAL ACCOUNT:
// - POST /{business}/owned_product_catalogs makes a catalogue. Catalogue terms
//   must have been accepted once in Business Manager.
// - POST /{waba}/product_catalogs connects it; one catalogue per account. If
//   another one is there we say so and leave it alone.
// - POST /{catalogue}/items_batch takes up to 5000 changes (under 3000
//   advised) and works on them later; validation_status names bad items.
// - `return_only_approved_products` on the products edge is what WhatsApp has
//   accepted. The name of WhatsApp's own key inside
//   capability_to_review_status is not in the docs, so it is not used.
// - POST /{phone}/business_compliance_info holds the seller details Indian
//   rules ask for. The docs do not say what happens without them, so they are
//   always sent before the catalogue is shown.
// - POST /{phone}/whatsapp_commerce_settings shows the catalogue and the cart.

import { graphCall } from "../ads/meta.ts";
import { AdsProviderError } from "../ads/provider.ts";
import { hashOf, type Loaded, metaItem, type Seller } from "./items.ts";

export interface MetaState { state: "approved" | "rejected" | "in_review"; reason: string | null }

export interface CatalogueApi {
  readonly name: string;
  findOrCreate(businessId: string, name: string): Promise<string>;
  connected(wabaId: string): Promise<string[]>;
  connect(wabaId: string, catalogueId: string): Promise<void>;
  sendSeller(phoneNumberId: string, seller: Seller): Promise<void>;
  show(phoneNumberId: string, visible: boolean): Promise<void>;
  items(catalogueId: string): Promise<Map<string, MetaState>>;
  /** Returns the reason for each item refused straight away. */
  push(catalogueId: string, upserts: Record<string, unknown>[], deletes: string[]): Promise<Map<string, string>>;
}

type Json = Record<string, unknown>;

export class MetaCatalogue implements CatalogueApi {
  readonly name = "meta";
  /** The business token owns the catalogue; the WhatsApp token owns the number. */
  constructor(private business: string, private whatsapp: string, private fetchFn: typeof fetch = fetch) {}

  private biz = (method: "GET" | "POST" | "DELETE", path: string, params: Json = {}) => graphCall(this.fetchFn, this.business, method, path, params);
  private wa = (method: "GET" | "POST" | "DELETE", path: string, params: Json = {}) => graphCall(this.fetchFn, this.whatsapp, method, path, params);

  private async all(path: string, params: Json): Promise<Json[]> {
    const out: Json[] = [];
    let after: string | undefined;
    for (let page = 0; page < 100; page++) {
      const r = await this.biz("GET", path, { ...params, ...(after ? { after } : {}) });
      out.push(...((r.data ?? []) as Json[]));
      const paging = r.paging as { next?: string; cursors?: { after?: string } } | undefined;
      after = paging?.next ? paging.cursors?.after : undefined;
      if (!after) return out;
    }
    throw new AdsProviderError("too_many_items", "Meta listed more products than expected");
  }

  async findOrCreate(businessId: string, name: string) {
    // Found by its exact name first: a create whose answer was lost must not leave two.
    const own = (await this.all(`${businessId}/owned_product_catalogs`, { fields: "id,name", limit: "100" })).find((c) => c.name === name);
    if (own) return String(own.id);
    const r = await this.biz("POST", `${businessId}/owned_product_catalogs`, { name, vertical: "commerce" });
    if (!r.id) throw new AdsProviderError("no_catalogue_id", "Meta returned no catalogue id");
    return String(r.id);
  }
  async connected(wabaId: string) {
    return ((await this.wa("GET", `${wabaId}/product_catalogs`)).data as { id: string }[] ?? []).map((c) => String(c.id));
  }
  async connect(wabaId: string, catalogueId: string) {
    await this.wa("POST", `${wabaId}/product_catalogs`, { catalog_id: catalogueId });
  }
  async sendSeller(phoneNumberId: string, s: Seller) {
    await this.wa("POST", `${phoneNumberId}/business_compliance_info`, {
      messaging_product: "whatsapp",
      entity_name: s.entity_name,
      entity_type: s.entity_type,
      // Meta takes these two only for the types named here.
      ...(s.entity_type === "OTHER" ? { entity_type_custom: s.entity_type_custom } : {}),
      ...(["OTHER", "PARTNERSHIP"].includes(s.entity_type) ? { is_registered: s.is_registered ?? true } : {}),
      grievance_officer_details: { name: s.grievance.name, email: s.grievance.email, mobile_number: s.grievance.mobile },
      customer_care_details: { email: s.care.email, mobile_number: s.care.mobile },
    });
  }
  async show(phoneNumberId: string, visible: boolean) {
    await this.wa("POST", `${phoneNumberId}/whatsapp_commerce_settings?is_catalog_visible=${visible}&is_cart_enabled=${visible}`);
  }
  async items(catalogueId: string) {
    const [all, approved] = await Promise.all([
      this.all(`${catalogueId}/products`, { fields: "retailer_id,review_status,errors", limit: "200" }),
      this.all(`${catalogueId}/products`, { fields: "retailer_id", limit: "200", return_only_approved_products: "true" }),
    ]);
    const ok = new Set(approved.map((x) => String(x.retailer_id)));
    return new Map(all.map((x): [string, MetaState] => {
      const id = String(x.retailer_id);
      const errors = (x.errors ?? []) as { title?: string; description?: string }[];
      const reason = errors.map((e) => [e.title, e.description].filter(Boolean).join(": ")).filter(Boolean).join(" ") || null;
      return [id, ok.has(id) ? { state: "approved", reason: null }
        : x.review_status === "rejected" ? { state: "rejected", reason: reason ?? "Meta gave no reason" } : { state: "in_review", reason }];
    }));
  }
  async push(catalogueId: string, upserts: Json[], deletes: string[]) {
    const requests = [...upserts.map((data) => ({ method: "UPDATE", data })), ...deletes.map((id) => ({ method: "DELETE", data: { id } }))];
    const bad = new Map<string, string>();
    for (let i = 0; i < requests.length; i += 1000) {
      const r = await this.biz("POST", `${catalogueId}/items_batch`, { item_type: "PRODUCT_ITEM", allow_upsert: true, requests: requests.slice(i, i + 1000) });
      for (const v of (r.validation_status ?? []) as { retailer_id?: string; errors?: { message?: string }[] }[]) {
        if (v.retailer_id && v.errors?.length) bad.set(v.retailer_id, v.errors.map((e) => e.message).filter(Boolean).join(" ") || "Meta did not accept it");
      }
    }
    return bad;
  }
}

/** Localhost and staging: accepts everything at once, and is labelled as a test wherever it shows. */
export class SandboxCatalogue implements CatalogueApi {
  readonly name = "sandbox";
  readonly calls: { op: string; args: unknown[] }[] = [];
  private held: Set<string>;
  constructor(pushed: string[] = []) {
    this.held = new Set(pushed);
  }
  private did<T>(op: string, args: unknown[], value: T): Promise<T> {
    this.calls.push({ op, args });
    return Promise.resolve(value);
  }
  findOrCreate(businessId: string, name: string) {
    return this.did("findOrCreate", [businessId, name], `sbx-cat-${name.slice(-8)}`);
  }
  connected = (wabaId: string) => this.did("connected", [wabaId], [] as string[]);
  connect = (wabaId: string, id: string) => this.did("connect", [wabaId, id], undefined);
  sendSeller = (phone: string, s: Seller) => this.did("sendSeller", [phone, s], undefined);
  show = (phone: string, visible: boolean) => this.did("show", [phone, visible], undefined);
  items = (_id: string) => Promise.resolve(new Map([...this.held].map((id): [string, MetaState] => [id, { state: "approved", reason: null }])));
  push(id: string, upserts: Json[], deletes: string[]) {
    for (const u of upserts) this.held.add(String(u.id));
    for (const d of deletes) this.held.delete(d);
    return this.did("push", [id, upserts, deletes], new Map<string, string>());
  }
}

export interface SyncItem { id: string; hash: string | null; state: "none" | "in_review" | "approved" | "rejected"; reason: string | null }
export interface SyncResult { state: "off" | "waiting" | "connected" | "error"; reason: string | null; catalogueId: string | null; sellerSent: boolean; items: SyncItem[] }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Makes Meta match our list. Safe to run again at any point; a retryable failure is thrown, anything else is reported. */
export async function syncCatalogue(l: Loaded, api: CatalogueApi, at: { app: string; storage: string }): Promise<SyncResult> {
  const s = l.settings, sandbox = api.name === "sandbox";
  // Ids a test run made up mean nothing to Meta, and the other way round.
  const same = s.sandbox === sandbox;
  let catalogueId = same ? s.meta_catalogue_id : null, sellerSent = false;
  const pushed = same ? l.pushed : {};
  const done = (state: SyncResult["state"], reason: string | null, items: SyncItem[] = []): SyncResult => ({ state, reason, catalogueId, sellerSent, items });

  const phone = l.maker.phone_number_id, business = l.assets?.business_id ?? (sandbox ? "sandbox" : null), waba = l.assets?.waba_id ?? (sandbox ? "sandbox" : null);
  if (!s.wanted || !s.approved_at) {
    if (catalogueId && phone) await api.show(phone, false);
    return s.wanted ? done("waiting", "Waiting for you to approve the catalogue") : done("off", null);
  }
  const missing = [!phone && "WhatsApp number", !waba && "WhatsApp Business Account", !business && "Meta business"].filter(Boolean);
  if (missing.length) return done("waiting", `Not connected yet: ${missing.join(", ")}. Distrik sets this up.`);
  if (!s.seller) return done("waiting", "Your business details are needed first");

  try {
    if (!catalogueId) catalogueId = await api.findOrCreate(business!, `${l.maker.name.slice(0, 60)} · Distrik ${s.manufacturer_id.slice(0, 8)}`);
    const there = await api.connected(waba!);
    if (!there.includes(catalogueId)) {
      if (there.length) return done("error", "Another catalogue is already connected to this WhatsApp account. Disconnect it in Meta's Commerce Manager first.");
      await api.connect(waba!, catalogueId);
    }
    if (!same || !s.seller_sent_at) {
      await api.sendSeller(phone!, s.seller);
      sellerSent = true;
    }

    const wanted = await Promise.all(l.products.map(async (p) => {
      const item = metaItem(p, { ...at, slug: s.slug, maker: l.maker.name });
      return { id: p.id, item, hash: await hashOf(item) };
    }));
    const ids = new Set(wanted.map((w) => w.id));
    let held = await api.items(catalogueId);
    const upserts = wanted.filter((w) => !held.has(w.id) || pushed[w.id]?.hash !== w.hash);
    // Only entries of ours: something added by hand in Commerce Manager stays.
    const deletes = [...held.keys()].filter((id) => UUID.test(id) && !ids.has(id));
    let bad = new Map<string, string>();
    if (upserts.length || deletes.length) {
      bad = await api.push(catalogueId, upserts.map((w) => w.item), deletes);
      held = await api.items(catalogueId);
    }
    await api.show(phone!, true);
    return done("connected", null, [
      // A refused change has no hash: Meta still holds the old version, so it is sent again next time.
      ...wanted.map((w): SyncItem => {
        const m = held.get(w.id) ?? { state: "in_review" as const, reason: null };
        return bad.has(w.id) ? { id: w.id, hash: null, state: "rejected", reason: bad.get(w.id)! } : { id: w.id, hash: w.hash, ...m };
      }),
      ...Object.keys(l.pushed).filter((id) => !ids.has(id)).map((id): SyncItem => ({ id, hash: null, state: "none", reason: null })),
    ]);
  } catch (e) {
    if (!(e instanceof AdsProviderError) || e.retryable) throw Object.assign(e as Error, { catalogueId });
    if (e.code === "token_missing") return done("waiting", "Not connected yet: Meta token. Distrik sets this up.");
    return done("error", e.message);
  }
}
