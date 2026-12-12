/**
 * Default DEX fee tiers (fraction of volume paid to LPs) by Solana DEX ID.
 */
export const DEX_DEFAULT_FEE_TIER = {
  raydium: 0.0025,
  "raydium-clmm": 0.0025,
  orca: 0.003,
  "orca-whirlpools": 0.003,
  meteora: 0.0025,
  "meteora-dlmm": 0.002,
  pumpswap: 0.0025,
  fluxbeam: 0.003,
};

export function resolveFeeTier(dexId, customFeeBps = null) {
  if (Number.isFinite(customFeeBps) && customFeeBps > 0) {
    return customFeeBps / 10_000;
  }
  return DEX_DEFAULT_FEE_TIER[dexId] ?? 0.0025;
}

/**
 * Standard Constant-Product (CPMM) Impermanent Loss for price ratio r = P_end / P_start.
 * Returns a negative fraction (e.g. -0.0572 means -5.72% vs 50/50 HODL).
 */
export function computeCpmmImpermanentLoss(priceRatio) {
  if (!Number.isFinite(priceRatio) || priceRatio <= 0) return 0;
  return (2 * Math.sqrt(priceRatio)) / (1 + priceRatio) - 1;
}

/**
 * Concentrated Liquidity (CLMM) capital efficiency multiplier for a symmetric range
 * [P0 * (1 - w), P0 * (1 + w)] vs full-range CPMM.
 * Formula: 1 / (1 - sqrt(P_lower / P_upper))
 */
export function computeConcentrationMultiplier(rangeWidthPct) {
  if (!Number.isFinite(rangeWidthPct) || rangeWidthPct <= 0 || rangeWidthPct >= 99) {
    return 1;
  }
  const w = rangeWidthPct / 100;
  const ratio = (1 - w) / (1 + w);
  const denom = 1 - Math.sqrt(ratio);
  return denom > 0 ? Math.min(1 / denom, 25) : 1;
}

/**
 * Computes exact CPMM price impact for an entry/swap of `orderUsd` into a pool
 * with total liquidity `reserveUsd` (assuming 50/50 side depth = reserveUsd / 2).
 */
export function computeSlippageImpact(orderUsd, reserveUsd) {
  if (!Number.isFinite(orderUsd) || orderUsd <= 0) {
    return { impactPct: 0, riskTier: "LOW", sideDepthUsd: reserveUsd / 2 };
  }
  if (!Number.isFinite(reserveUsd) || reserveUsd <= 0) {
    return { impactPct: 100, riskTier: "CRITICAL", sideDepthUsd: 0 };
  }
  const sideDepthUsd = reserveUsd / 2;
  const impactFraction = orderUsd / (sideDepthUsd + orderUsd);
  const impactPct = impactFraction * 100;

  let riskTier = "LOW";
  if (impactPct >= 5) riskTier = "CRITICAL";
  else if (impactPct >= 2) riskTier = "HIGH";
  else if (impactPct >= 0.5) riskTier = "MODERATE";

  return {
    impactPct: Number(impactPct.toFixed(4)),
    sideDepthUsd: Number(sideDepthUsd.toFixed(2)),
    riskTier,
  };
}

/**
 * Backtests an LP position over historical OHLCV candles from CoinGecko.
 * Explicitly models:
 *  - Concentrated range bounds [lowerPrice, upperPrice] (or full-range if rangeWidthPct <= 0)
 *  - Out-of-range periods (0 fee accrual when candle close is outside range)
 *  - Fee yield scaled by concentration multiplier & pool share
 *  - Impermanent loss vs 50/50 HODL benchmark
 *  - Entry/exit slippage cost
 */
export function backtestLpPosition({
  candles = [],
  positionUsd = 1000,
  reserveUsd = 100_000,
  feeTier = 0.0025,
  rangeWidthPct = 20, // e.g. ±20% around entry price; 0 = full range CPMM
}) {
  if (!Array.isArray(candles) || candles.length < 2) {
    throw new Error("At least 2 OHLCV candles are required to run a backtest.");
  }

  const entryPrice = candles[0].close;
  const isFullRange = !Number.isFinite(rangeWidthPct) || rangeWidthPct <= 0 || rangeWidthPct >= 99;
  const lowerPrice = isFullRange ? 0 : entryPrice * (1 - rangeWidthPct / 100);
  const upperPrice = isFullRange ? Infinity : entryPrice * (1 + rangeWidthPct / 100);
  const concentrationBoost = isFullRange ? 1 : computeConcentrationMultiplier(rangeWidthPct);

  const safeReserve = Math.max(Number(reserveUsd) || 100_000, positionUsd * 2);
  const poolShare = positionUsd / (safeReserve + positionUsd);
  const slippage = computeSlippageImpact(positionUsd, safeReserve);
  const entryExitSlippageUsd = positionUsd * (slippage.impactPct / 100);

  let cumulativeFeesUsd = 0;
  let inRangeCandles = 0;
  let peakEquity = positionUsd;
  let maxDrawdownPct = 0;

  const series = [];

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const ratio = c.close / entryPrice;
    const inRange = isFullRange || (c.close >= lowerPrice && c.close <= upperPrice);
    if (inRange) inRangeCandles++;

    // Accrue fees only for candles after entry and while position is in range
    if (i > 0 && inRange && c.volumeUsd > 0) {
      const candleFees = c.volumeUsd * feeTier * poolShare * concentrationBoost;
      // Cap single-candle fee accrual at 5% of position to avoid outlier wash spikes
      cumulativeFeesUsd += Math.min(candleFees, positionUsd * 0.05);
    }

    // 50/50 HODL value
    const hodlValueUsd = positionUsd * 0.5 * (1 + ratio);

    // LP value before fees: CPMM IL amplified conservatively when concentrated
    const baseIl = computeCpmmImpermanentLoss(ratio);
    const effectiveIl = isFullRange
      ? baseIl
      : Math.max(-0.95, baseIl * Math.min(concentrationBoost, 3.5));

    const lpPrincipalUsd = hodlValueUsd * (1 + effectiveIl);
    const netLpEquityUsd = Math.max(0, lpPrincipalUsd + cumulativeFeesUsd - entryExitSlippageUsd);

    if (netLpEquityUsd > peakEquity) peakEquity = netLpEquityUsd;
    const dd = peakEquity > 0 ? ((peakEquity - netLpEquityUsd) / peakEquity) * 100 : 0;
    if (dd > maxDrawdownPct) maxDrawdownPct = dd;

    series.push({
      ts: c.ts,
      price: c.close,
      inRange,
      hodlUsd: Number(hodlValueUsd.toFixed(2)),
      lpEquityUsd: Number(netLpEquityUsd.toFixed(2)),
      cumulativeFeesUsd: Number(cumulativeFeesUsd.toFixed(2)),
      ilPct: Number((effectiveIl * 100).toFixed(2)),
    });
  }

  const last = series[series.length - 1];
  const firstTs = candles[0].ts;
  const lastTs = candles[candles.length - 1].ts;
  const durationDays = Math.max((lastTs - firstTs) / 86400, 1 / 24);

  const feeReturnPct = (cumulativeFeesUsd / positionUsd) * 100;
  const annualizedFeeApr = (feeReturnPct / durationDays) * 365;
  const netPnlUsd = last.lpEquityUsd - positionUsd;
  const netReturnPct = (netPnlUsd / positionUsd) * 100;
  const vsHodlUsd = last.lpEquityUsd - last.hodlUsd;
  const inRangePct = (inRangeCandles / candles.length) * 100;

  return {
    assumptions: {
      positionUsd,
      reserveUsd: safeReserve,
      feeTierPct: Number((feeTier * 100).toFixed(3)),
      rangeMode: isFullRange ? "FULL_RANGE_CPMM" : `CLMM_±${rangeWidthPct}%`,
      lowerPrice: isFullRange ? null : Number(lowerPrice.toPrecision(6)),
      upperPrice: isFullRange ? null : Number(upperPrice.toPrecision(6)),
      concentrationMultiplier: Number(concentrationBoost.toFixed(2)),
      entrySlippagePct: slippage.impactPct,
      entrySlippageUsd: Number(entryExitSlippageUsd.toFixed(2)),
      slippageRiskTier: slippage.riskTier,
    },
    summary: {
      durationDays: Number(durationDays.toFixed(2)),
      candleCount: candles.length,
      entryPrice: Number(entryPrice.toPrecision(6)),
      endPrice: Number(last.price.toPrecision(6)),
      priceChangePct: Number((((last.price - entryPrice) / entryPrice) * 100).toFixed(2)),
      inRangePct: Number(inRangePct.toFixed(1)),
      cumulativeFeesUsd: Number(cumulativeFeesUsd.toFixed(2)),
      feeReturnPct: Number(feeReturnPct.toFixed(2)),
      annualizedFeeApr: Number(annualizedFeeApr.toFixed(1)),
      finalIlPct: last.ilPct,
      hodlEndUsd: last.hodlUsd,
      lpEndUsd: last.lpEquityUsd,
      netPnlUsd: Number(netPnlUsd.toFixed(2)),
      netReturnPct: Number(netReturnPct.toFixed(2)),
      vsHodlUsd: Number(vsHodlUsd.toFixed(2)),
      maxDrawdownPct: Number(maxDrawdownPct.toFixed(2)),
    },
    series,
  };
}
