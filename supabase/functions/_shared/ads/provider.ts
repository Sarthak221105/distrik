// Ads providers. Phase 1 ships the sandbox (deterministic, no network) so the
// wallet, console and reports work locally. The Meta Marketing API provider
// arrives with meta-ads-manage and meta-insights-sync in phase 2.
//
// Selected by META_ADS_PROVIDER: sandbox (default) | meta.

import { config } from "../env.ts";

export interface AdCampaignSpec {
  adCampaignId: string;
  adAccountId: string;
  pageId: string;
  whatsappPhoneNumberId: string;
  name: string;
  city: string;
  radiusKm: number;
  dailyBudgetPaise: number;
  startsOn: string;
  endsOn: string | null;
  headline: string;
  body: string;
  imagePaths: string[];
  prefilledText: string;
}

export interface CreatedCampaign {
  metaCampaignId: string;
  metaAdsetId: string;
  ads: { metaAdId: string; label: string }[];
}

export interface DayInsight {
  day: string; // YYYY-MM-DD, Asia/Kolkata
  spendPaise: number;
  impressions: number;
  clicks: number;
  conversationsStarted: number;
  perAd: Record<string, { spend_paise: number; conversations: number }>;
}

export interface AdsProvider {
  readonly name: string;
  createCampaign(spec: AdCampaignSpec): Promise<CreatedCampaign>;
  updateBudget(metaCampaignId: string, dailyBudgetPaise: number): Promise<void>;
  pause(metaCampaignId: string): Promise<void>;
  resume(metaCampaignId: string): Promise<void>;
  campaignInsights(metaCampaignId: string, dailyBudgetPaise: number, days: string[]): Promise<DayInsight[]>;
  getAccountSpent(adAccountId: string): Promise<number>;
  setSpendCap(adAccountId: string, spendCapPaise: number): Promise<void>;
}

export class AdsProviderError extends Error {
  constructor(readonly code: string, message: string, readonly retryable = false) {
    super(message);
  }
}

/** Small deterministic hash so the sandbox returns the same numbers for the same campaign and day. */
function unit(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 10000) / 10000;
}

/** Local and staging: no network, deterministic spend between 60% and 120% of the daily budget. */
export class SandboxAds implements AdsProvider {
  readonly name = "sandbox";
  readonly calls: { op: string; args: unknown[] }[] = [];
  private spent = new Map<string, number>();
  private caps = new Map<string, number>();

  createCampaign(spec: AdCampaignSpec): Promise<CreatedCampaign> {
    this.calls.push({ op: "createCampaign", args: [spec.adCampaignId] });
    const short = spec.adCampaignId.replace(/-/g, "").slice(0, 10);
    return Promise.resolve({
      metaCampaignId: `sbx-cmp-${short}`,
      metaAdsetId: `sbx-set-${short}`,
      ads: [
        { metaAdId: `sbx-ad-${short}-a`, label: "Creative A" },
        { metaAdId: `sbx-ad-${short}-b`, label: "Creative B" },
      ],
    });
  }
  updateBudget(metaCampaignId: string, dailyBudgetPaise: number): Promise<void> {
    this.calls.push({ op: "updateBudget", args: [metaCampaignId, dailyBudgetPaise] });
    return Promise.resolve();
  }
  pause(metaCampaignId: string): Promise<void> {
    this.calls.push({ op: "pause", args: [metaCampaignId] });
    return Promise.resolve();
  }
  resume(metaCampaignId: string): Promise<void> {
    this.calls.push({ op: "resume", args: [metaCampaignId] });
    return Promise.resolve();
  }
  campaignInsights(metaCampaignId: string, dailyBudgetPaise: number, days: string[]): Promise<DayInsight[]> {
    return Promise.resolve(days.map((day) => {
      const r = unit(`${metaCampaignId}:${day}`);
      const spendPaise = Math.round(dailyBudgetPaise * (0.6 + 0.6 * r));
      const conversationsStarted = Math.max(0, Math.round(spendPaise / 4500 * (0.7 + 0.6 * unit(`c:${day}`))));
      const splitA = Math.round(spendPaise * (0.4 + 0.2 * unit(`a:${metaCampaignId}`)));
      const convA = Math.round(conversationsStarted * (splitA / Math.max(1, spendPaise)));
      return {
        day,
        spendPaise,
        impressions: Math.round(spendPaise / 100 * (55 + 30 * r)),
        clicks: Math.round(conversationsStarted * 1.6),
        conversationsStarted,
        perAd: {
          [`${metaCampaignId}-a`]: { spend_paise: splitA, conversations: convA },
          [`${metaCampaignId}-b`]: { spend_paise: spendPaise - splitA, conversations: conversationsStarted - convA },
        },
      };
    }));
  }
  getAccountSpent(adAccountId: string): Promise<number> {
    return Promise.resolve(this.spent.get(adAccountId) ?? 0);
  }
  setSpendCap(adAccountId: string, spendCapPaise: number): Promise<void> {
    this.calls.push({ op: "setSpendCap", args: [adAccountId, spendCapPaise] });
    this.caps.set(adAccountId, spendCapPaise);
    return Promise.resolve();
  }
  /** Test helper. */
  spendCapOf(adAccountId: string): number | undefined {
    return this.caps.get(adAccountId);
  }
}

export function getAdsProvider(): AdsProvider {
  const name = config.metaAdsProvider();
  if (name === "sandbox") return new SandboxAds();
  throw new AdsProviderError("provider_not_available",
    `META_ADS_PROVIDER=${name} is not available yet; the Marketing API provider ships in phase 2`);
}
