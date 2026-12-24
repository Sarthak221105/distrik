/** One product as buyers see it. Trade prices are never part of this. */
export type PublicProduct = {
  id: string;
  name: string;
  category: string | null;
  description: string | null;
  unit: string;
  pack_size: string | null;
  brand: string | null;
  mrp_paise: number;
  moq: number | null;
  in_stock: boolean;
  photo: string;
};

export type PublicCatalogue = { slug: string; name: string; city: string | null; whatsapp: string | null; products: PublicProduct[] };

export const cataloguePhoto = (path: string) => `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/catalogue-public/${path}`;

/** Opens the maker's own WhatsApp with a question typed in. It does not contain any opt-in wording. */
export function askLink(whatsapp: string | null, product?: string): string | null {
  const digits = (whatsapp ?? "").replace(/\D/g, "");
  if (digits.length < 10) return null;
  const text = product ? `Hi, I want to know about ${product}` : "Hi, I want to know about your products";
  return `https://wa.me/${digits.length === 10 ? `91${digits}` : digits}?text=${encodeURIComponent(text)}`;
}

/** Products by category, in the order the maker chose. */
export function byCategory(products: PublicProduct[]): { category: string; products: PublicProduct[] }[] {
  const groups = new Map<string, PublicProduct[]>();
  for (const p of products) {
    const key = p.category ?? "";
    groups.set(key, [...(groups.get(key) ?? []), p]);
  }
  return [...groups].map(([category, list]) => ({ category: category || (groups.size > 1 ? "Other products" : "Products"), products: list }));
}

export const packLine = (p: PublicProduct) => [p.pack_size, p.unit].filter(Boolean).join(" · ");
