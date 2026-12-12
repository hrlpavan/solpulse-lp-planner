import {
  getTrendingSolanaPools,
  searchSolanaPools,
  getSolanaPool,
  getPoolOhlcv,
  getPoolTrades,
  getTokenTopPools,
} from "./coingecko.mjs";
import {
  resolveFeeTier,
  backtestLpPosition,
  computeSlippageImpact,
} from "./lpMath.mjs";
import {
  verifyPoolOnchain,
  buildExecutionLinks,
  getWalletSnapshot,
} from "./solana.mjs";

export async function getMarketOverview(query = "", env = {}) {
  const res = query && query.trim()
    ? await searchSolanaPools(query, env)
    : await getTrendingSolanaPools(env);

  const enriched = res.pools.slice(0, 15).map((pool) => {
    const feeTier = resolveFeeTier(pool.dex);
    const estDailyFees = pool.volume24hUsd * feeTier;
    const estApr = pool.reserveUsd > 0 ? (estDailyFees * 365 / pool.reserveUsd) * 100 : 0;
    const slippage1k = computeSlippageImpact(1000, pool.reserveUsd);
    return {
      ...pool,
      feeTierPct: Number((feeTier * 100).toFixed(3)),
      estDailyFeesUsd: Number(estDailyFees.toFixed(2)),
      estAnnualizedApr: Number(Math.min(estApr, 9999).toFixed(1)),
      slippage1kPct: slippage1k.impactPct,
      liquidityRisk: slippage1k.riskTier,
    };
  });

  return {
    timestamp: new Date().toISOString(),
    source: res.source,
    pools: enriched,
  };
}

export async function planPool({
  poolAddress,
  positionUsd = 1000,
  rangeWidthPct = 20,
  timeframe = "hour",
  limit = 168,
  customFeeBps = null,
  providedCandles = null,
} = {}, env = {}) {
  if (!poolAddress || !poolAddress.trim()) {
    throw new Error("poolAddress is required.");
  }

  const { source, pool } = await getSolanaPool(poolAddress, env);
  const feeTier = resolveFeeTier(pool.dex, customFeeBps);

  const [ohlcvRes, tradesRes, siblingRes, onchain] = await Promise.all([
    Array.isArray(providedCandles) && providedCandles.length >= 2
      ? Promise.resolve({ candles: providedCandles })
      : getPoolOhlcv(pool.address, timeframe, limit, env),
    getPoolTrades(pool.address, env).catch(() => ({ trades: [] })),
    pool.baseToken?.address
      ? getTokenTopPools(pool.baseToken.address, env).catch(() => ({ pools: [] }))
      : Promise.resolve({ pools: [] }),
    verifyPoolOnchain(pool.address, env),
  ]);

  const primaryBacktest = backtestLpPosition({
    candles: ohlcvRes.candles,
    positionUsd: Number(positionUsd) || 1000,
    reserveUsd: pool.reserveUsd,
    feeTier,
    rangeWidthPct: Number(rangeWidthPct),
  });

  // Compare 3 strategy presets on the exact same OHLCV history
  const presets = [5, 20, 0].map((w) => {
    const bt = backtestLpPosition({
      candles: ohlcvRes.candles,
      positionUsd: Number(positionUsd) || 1000,
      reserveUsd: pool.reserveUsd,
      feeTier,
      rangeWidthPct: w,
    });
    return {
      label: w === 0 ? "Full Range (CPMM)" : `Concentrated ±${w}%`,
      rangeWidthPct: w,
      ...bt.summary,
    };
  });

  // Compare sibling pools on other Solana DEXes (Raydium vs Orca vs Meteora)
  const comparisons = (siblingRes.pools || [])
    .slice(0, 6)
    .map((sp) => {
      const spFee = resolveFeeTier(sp.dex);
      const spApr = sp.reserveUsd > 0 ? ((sp.volume24hUsd * spFee * 365) / sp.reserveUsd) * 100 : 0;
      const slip = computeSlippageImpact(Number(positionUsd) || 1000, sp.reserveUsd);
      return {
        address: sp.address,
        name: sp.name,
        dex: sp.dex,
        reserveUsd: sp.reserveUsd,
        volume24hUsd: sp.volume24hUsd,
        feeTierPct: Number((spFee * 100).toFixed(3)),
        estAnnualizedApr: Number(Math.min(spApr, 9999).toFixed(1)),
        slippagePct: slip.impactPct,
        riskTier: slip.riskTier,
        isSelected: sp.address === pool.address,
      };
    });

  return {
    timestamp: new Date().toISOString(),
    source,
    pool,
    onchain,
    links: buildExecutionLinks(pool),
    backtest: primaryBacktest,
    strategyPresets: presets,
    poolComparisons: comparisons,
    recentTrades: (tradesRes.trades || []).slice(0, 10),
  };
}

export async function inspectWallet(walletAddress, env = {}) {
  return getWalletSnapshot(walletAddress, env);
}
