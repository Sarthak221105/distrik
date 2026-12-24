import "server-only";
import { cache } from "react";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import type { PublicCatalogue } from "@/lib/catalogue";

/** What the public may see. Always asked as a visitor, whoever is signed in; null when there is no approved catalogue. */
export const loadCatalogue = cache(async (slug: string): Promise<PublicCatalogue | null> => {
  if (!/^[a-z0-9-]{2,61}$/.test(slug)) return null;
  const supabase = createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await supabase.rpc("public_catalogue", { p_slug: slug });
  if (error) throw new Error("The catalogue could not be loaded");
  return data as unknown as PublicCatalogue | null;
});
