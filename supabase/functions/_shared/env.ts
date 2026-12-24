// Environment access. Secrets exist only inside Edge Functions.

// Left over from setup, not a value: an unresolved config.toml reference, or
// the marker in a secrets file nobody filled in. Using one as a key would turn
// "not connected" into a confusing "refused".
const PLACEHOLDER = /^(env\([A-Z0-9_]+\)|PASTE_HERE)$/;

export function env(name: string, fallback = ""): string {
  try {
    const v = Deno.env.get(name)?.trim();
    return v === undefined || PLACEHOLDER.test(v) ? fallback : v;
  } catch {
    return fallback;
  }
}

function firstKey(jsonName: string): string {
  const raw = env(jsonName);
  if (!raw) return "";
  try {
    const parsed = JSON.parse(raw) as Record<string, string>;
    return parsed.default ?? Object.values(parsed)[0] ?? "";
  } catch {
    return "";
  }
}

export function supabaseUrl(): string {
  const url = env("SUPABASE_URL");
  if (!url) throw new Error("SUPABASE_URL is not set");
  return url.replace(/\/$/, "");
}

/** Service role credential: the legacy JWT or the new secret key, whichever the runtime provides. */
export function serviceKey(): string {
  const key = env("SUPABASE_SERVICE_ROLE_KEY") || firstKey("SUPABASE_SECRET_KEYS") || env("SUPABASE_SECRET_KEY");
  if (!key) throw new Error("No service role key (SUPABASE_SERVICE_ROLE_KEY or SUPABASE_SECRET_KEYS) is set");
  return key;
}

/** Public (anon / publishable) key, used for user scoped clients. */
export function anonKey(): string {
  const key = env("SUPABASE_ANON_KEY") || firstKey("SUPABASE_PUBLISHABLE_KEYS") || env("SUPABASE_PUBLISHABLE_KEY");
  if (!key) throw new Error("No anon key (SUPABASE_ANON_KEY or SUPABASE_PUBLISHABLE_KEYS) is set");
  return key;
}

/** True on a hosted Supabase project (production or a hosted staging project), false on localhost. */
export function isHosted(): boolean {
  return /^https:\/\/[a-z0-9]+\.supabase\.(co|in)$/i.test(env("SUPABASE_URL").replace(/\/$/, ""));
}

/**
 * A provider that was never chosen is the sandbox on localhost only. On a
 * hosted project it is the live one, which then reports "not connected":
 * made-up spend or deliveries must never look real. Setting "sandbox"
 * explicitly still works, and the console labels it.
 */
function provider(name: string, live: string): string {
  return env(name) || (isHosted() ? live : "sandbox");
}

export const config = {
  whatsappProvider: () => provider("WHATSAPP_PROVIDER", "meta_cloud"),
  whatsappAppSecret: () => env("WHATSAPP_APP_SECRET"),
  whatsappAccessToken: () => env("WHATSAPP_ACCESS_TOKEN"),
  whatsappVerifyToken: () => env("WHATSAPP_VERIFY_TOKEN"),
  workerSecret: () => env("WORKER_SECRET"),
  anthropicKey: () => env("ANTHROPIC_API_KEY"),
  aiModel: () => env("AI_MODEL") || "claude-sonnet-5-5",
  vapidPublic: () => env("VAPID_PUBLIC_KEY"),
  vapidPrivate: () => env("VAPID_PRIVATE_KEY"),
  vapidSubject: () => env("VAPID_SUBJECT", "mailto:ops@example.com"),
  resendKey: () => env("RESEND_API_KEY"),
  emailFrom: () => env("EMAIL_FROM", "AI Sales OS <noreply@example.com>"),
  appUrl: () => env("APP_URL", "http://localhost:3000").replace(/\/$/, ""),
  googlePlacesKey: () => env("GOOGLE_PLACES_API_KEY"),
  researchWebSearch: () => env("RESEARCH_WEB_SEARCH") === "true",
  /** Backgrounds and cut-outs: bria (needs BRIA_API_TOKEN), sandbox, or none (plain layouts, free). */
  creativeProvider: () => provider("CREATIVE_PROVIDER", "bria"),
  briaToken: () => env("BRIA_API_TOKEN"),
  /** Can backgrounds be made right now? */
  creativeReady: () => ["sandbox", env("BRIA_API_TOKEN") && "bria"].includes(provider("CREATIVE_PROVIDER", "bria")),
  /** sandbox (no network; the default on localhost) or meta (Marketing API). */
  metaAdsProvider: () => provider("META_ADS_PROVIDER", "meta"),
};
