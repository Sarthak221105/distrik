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
