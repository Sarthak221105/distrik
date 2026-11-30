// Ad wallet arithmetic, in integer paise. Mirrors the SQL in
// 20261201000300_ad_wallet.sql so the console can show the same numbers the
// database will charge.

/** Meta may spend up to 75% above a daily budget on a single day. */
export const DAILY_OVERSPEND_FACTOR = 1.75;

/** Basis points of an amount, rounded half up (SQL round() on positive numerics). */
export function bpsOf(amountPaise: number, bps: number): number {
  return Math.round((amountPaise * bps) / 10000);
}

/** Management fee and GST on the fee for a day's total spend. */
export function chargesFor(spendPaise: number, feeBps = 1200, gstOnFeeBps = 1800) {
  const fee = bpsOf(spendPaise, feeBps);
  const gst = bpsOf(fee, gstOnFeeBps);
  return { spend: spendPaise, fee, gst, total: spendPaise + fee + gst };
}

/**
 * What a re-synced day adds to the wallet charge: the difference between the
 * charges for Meta's latest spend figure and what was already charged. It can
 * be negative when Meta revises spend down.
 */
export function revisionDelta(previousSpendPaise: number, latestSpendPaise: number, feeBps = 1200, gstOnFeeBps = 1800) {
  const before = chargesFor(previousSpendPaise, feeBps, gstOnFeeBps);
  const after = chargesFor(latestSpendPaise, feeBps, gstOnFeeBps);
  return {
    spend: after.spend - before.spend,
    fee: after.fee - before.fee,
    gst: after.gst - before.gst,
    total: after.total - before.total,
  };
}

/**
 * Meta's ad account spend_cap is a lifetime total, not a balance: the account
 * stops when amount_spent reaches it. Let it spend only what the wallet holds
 * above the low balance threshold.
 */
export function spendCapFor(amountSpentPaise: number, balancePaise: number, thresholdPaise: number): number {
  return amountSpentPaise + Math.max(0, balancePaise - thresholdPaise);
}

/**
 * How much more the wallet needs before running these daily budgets: the
 * balance above the threshold must cover one worst-case day (1.75 x budgets).
 * Returns 0 when the wallet is enough.
 */
export function budgetShortfall(
  runningDailyBudgetsPaise: number,
  extraDailyPaise: number,
  balancePaise: number,
  thresholdPaise: number,
): number {
  const needed = Math.ceil((runningDailyBudgetsPaise + Math.max(0, extraDailyPaise)) * DAILY_OVERSPEND_FACTOR);
  return Math.max(0, needed - (balancePaise - thresholdPaise));
}

/** Meta reports money as a decimal string in rupees ("123.45"); converts without float error. */
export function rupeeStringToPaise(v: string | number | null | undefined): number {
  if (v === null || v === undefined || v === "") return 0;
  const s = String(v).trim();
  const m = s.match(/^(-?)(\d+)(?:\.(\d+))?$/);
  if (!m) throw new Error(`Not a rupee amount: ${s}`);
  const frac = (m[3] ?? "").padEnd(3, "0");
  // Round half up on the third decimal.
  const paise = Number(m[2]) * 100 + Number(frac.slice(0, 2)) + (Number(frac[2]) >= 5 ? 1 : 0);
  return m[1] === "-" ? -paise : paise;
}

/** Paise as the rupee string Meta's write parameters take ("1234.50"). */
export function paiseToRupeeString(paise: number): string {
  const sign = paise < 0 ? "-" : "";
  const a = Math.abs(Math.round(paise));
  return `${sign}${Math.floor(a / 100)}.${String(a % 100).padStart(2, "0")}`;
}

/** Meta allows 10 spend cap changes per ad account per day. */
export const SPEND_CAP_MIN_INTERVAL_MS = 150 * 60_000;

/**
 * Whether to change the ad account's spend cap now. Stopping (the wallet can
 * no longer pay for more spend) always goes through; other changes only when
 * they are worth it and not more often than every two and a half hours, so a
 * day of hourly syncs stays under Meta's 10 changes.
 */
export function shouldUpdateSpendCap(input: {
  currentCapPaise: number | null;
  targetCapPaise: number;
  amountSpentPaise: number;
  dailyBudgetsPaise: number;
  lastSetAt: Date | null;
  now: Date;
}): { update: boolean; reason: string } {
  const { currentCapPaise: current, targetCapPaise: target, amountSpentPaise: spent } = input;
  if (current === null) return { update: true, reason: "no_cap" };
  if (current === target) return { update: false, reason: "same" };
  // The wallet is used up: stop delivery whatever the rate limit.
  if (target <= spent && current > spent) return { update: true, reason: "stop" };
  const tolerance = Math.max(50_000, Math.round(input.dailyBudgetsPaise * 0.25));
  if (Math.abs(target - current) < tolerance) return { update: false, reason: "within_tolerance" };
  const since = input.lastSetAt ? input.now.getTime() - input.lastSetAt.getTime() : Infinity;
  if (since < SPEND_CAP_MIN_INTERVAL_MS) return { update: false, reason: "rate_limited" };
  return { update: true, reason: target > current ? "raise" : "lower" };
}
