// What a buyer may see of a product, in the shapes the three outputs need.
// Everything starts from catalogue_products() in the database, which names
// each public field; this type has no trade, floor or cost price to leak.

export interface PublicProduct {
  id: string;
  name: string;
  category: string | null;
  description: string | null;
  unit: string;
  pack_size: string | null;
  brand: string | null;
  mrp_paise: number;
  moq: number;
  in_stock: boolean;
  /** Path in the public bucket. */
  photo: string;
}

export interface Seller {
  entity_name: string;
  entity_type: string;
  entity_type_custom?: string | null;
  is_registered?: boolean;
  grievance: { name: string; email: string; mobile: string };
  care: { email: string; mobile: string };
}

export interface Loaded {
  settings: {
    manufacturer_id: string; slug: string; approved_at: string | null; pdf_hash: string | null; pdf_path: string | null;
    seller: Seller | null; seller_sent_at: string | null; wanted: boolean; state: string; sandbox: boolean; meta_catalogue_id: string | null;
  };
  maker: { name: string; city: string | null; whatsapp: string | null; phone_number_id: string | null };
  assets: { business_id: string | null; waba_id: string | null; token_ref: string | null } | null;
  products: PublicProduct[];
  /** What Meta was last given, by product id. */
  pushed: Record<string, { hash: string | null; state: string }>;
  photos: { product_id: string; source: string }[];
}

export const mrp = (paise: number) => "₹" + (paise / 100).toLocaleString("en-IN", { minimumFractionDigits: paise % 100 ? 2 : 0, maximumFractionDigits: 2 });

export const productLink = (app: string, slug: string, id?: string) => `${app}/c/${slug}${id ? `/${id}` : ""}`;

export const photoUrl = (base: string, path: string) => `${base}/storage/v1/object/public/catalogue-public/${path}`;

/** One entry for Meta's items_batch (fields read 2026-12-24, v27.0). The price is the MRP and nothing else. */
export function metaItem(p: PublicProduct, at: { app: string; storage: string; slug: string; maker: string }): Record<string, unknown> {
  const facts = [p.pack_size && `Pack size: ${p.pack_size}`, `Sold per ${p.unit}`, `Minimum order ${p.moq}`, `MRP ${mrp(p.mrp_paise)}`].filter(Boolean).join(". ");
  const title = `${p.name} (${p.unit})`;
  return {
    id: p.id,
    title: title.length <= 100 ? title : p.name.slice(0, 100),
    description: `${p.description ? `${p.description}\n` : ""}${facts}.`.slice(0, 5000),
    link: productLink(at.app, at.slug, p.id),
    image: [{ url: photoUrl(at.storage, p.photo) }],
    price: `${(p.mrp_paise / 100).toFixed(2)} INR`,
    availability: p.in_stock ? "in stock" : "out of stock",
    condition: "new",
    brand: (p.brand ?? at.maker).slice(0, 100),
  };
}

export async function hashOf(value: unknown): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(value)));
  return [...new Uint8Array(d)].slice(0, 12).map((b) => b.toString(16).padStart(2, "0")).join("");
}
