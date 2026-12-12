const GECKO_TERMINAL_BASE = "https://api.geckoterminal.com/api/v2";
const COINGECKO_PRO_BASE = "https://pro-api.coingecko.com/api/v3/onchain";

const cache = new Map();

function getCached(key) {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    cache.delete(key);
    return null;
  }
  return hit.value;
}

function setCached(key, value, ttlMs = 30_000) {
  cache.set(key, { value, expiresAt: Date.now() + ttlMs });
  return value;
}

async function fetchJson(url, headers = {}, retries = 2) {
  for (let attempt = 0; attempt <= retries; attempt++) {
    const res = await fetch(url, {
      headers: {
        Accept: "application/json",
        "User-Agent": "SolPulse-LP-Planner/1.0",
        ...headers,
      },
    });
    if (res.status === 429 && attempt < retries) {
      await new Promise((r) => setTimeout(r, 700 * (attempt + 1)));
      continue;
    }
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(`HTTP ${res.status} from ${url}: ${text.slice(0, 180)}`);
    }
    return res.json();
  }
}

async function fetchOnchain(path, env = {}, ttlMs = 30_000) {
  const proKey = env.COINGECKO_PRO_API_KEY || env.COINGECKO_API_KEY || "";
  const cacheKey = `${proKey ? "pro" : "pub"}:${path}`;
  const cached = getCached(cacheKey);
  if (cached) return cached;

  if (proKey) {
    try {
      const data = await fetchJson(`${COINGECKO_PRO_BASE}${path}`, {
        "x-cg-pro-api-key": proKey,
      });
      return setCached(cacheKey, { ...data, _source: "coingecko_pro" }, ttlMs);
    } catch {
      // Fall back to public GeckoTerminal endpoint if Pro key is invalid or rate-limited
    }
  }

  const data = await fetchJson(`${GECKO_TERMINAL_BASE}${path}`);
  return setCached(cacheKey, { ...data, _source: "geckoterminal_public" }, ttlMs);
}

export function normalizePool(raw, included = []) {
  const attrs = raw?.attributes || {};
  const rel = raw?.relationships || {};
  const dexId = rel?.dex?.data?.id || "unknown";
  const baseTokenId = rel?.base_token?.data?.id || "";
  const quoteTokenId = rel?.quote_token?.data?.id || "";

  const findToken = (id) => {
    const found = included.find((item) => item.id === id);
    return found
      ? {
          address: found.attributes?.address || id.replace("solana_", ""),
          symbol: found.attributes?.symbol || "",
          name: found.attributes?.name || "",
          imageUrl: found.attributes?.image_url || null,
        }
      : {
          address: id.replace("solana_", ""),
          symbol: "",
          name: "",
          imageUrl: null,
        };
  };

  const reserveUsd = Number(attrs.reserve_in_usd || 0);
  const volume24hUsd = Number(attrs.volume_usd?.h24 || 0);
  const volume1hUsd = Number(attrs.volume_usd?.h1 || 0);
  const priceChange24h = Number(attrs.price_change_percentage?.h24 || 0);

  return {
    id: raw?.id || "",
    address: attrs.address || "",
    name: attrs.name || "Unknown Pool",
    dex: dexId,
    createdAt: attrs.pool_created_at || null,
    basePriceUsd: Number(attrs.base_token_price_usd || 0),
    quotePriceUsd: Number(attrs.quote_token_price_usd || 0),
    basePerQuote: Number(attrs.base_token_price_quote_token || 0),
    reserveUsd,
    volume24hUsd,
    volume1hUsd,
    fdvUsd: Number(attrs.fdv_usd || 0),
    priceChange24h,
    tx24h: attrs.transactions?.h24 || null,
    baseToken: findToken(baseTokenId),
    quoteToken: findToken(quoteTokenId),
    sourceUrl: `https://www.geckoterminal.com/solana/pools/${attrs.address}`,
  };
}

export async function getTrendingSolanaPools(env = {}) {
  try {
    const res = await fetchOnchain(
      "/networks/solana/trending_pools?include=base_token,quote_token&page=1",
      env,
      45_000
    );
    const included = res.included || [];
    return {
      source: res._source,
      pools: (res.data || []).map((p) => normalizePool(p, included)),
    };
  } catch (err) {
    // Fallback if Cloudflare shared edge IP hits GeckoTerminal 429
    const ds = await fetchJson("https://api.dexscreener.com/latest/dex/tokens/So11111111111111111111111111111111111111112");
    const pairs = (ds?.pairs || []).filter((p) => p.chainId === "solana" && Number(p.liquidity?.usd || 0) > 10_000).slice(0, 15);
    if (!pairs.length) throw err;
    return {
      source: "dexscreener_edge_fallback",
      pools: pairs.map((pair) => ({
        id: `solana_${pair.pairAddress}`,
        address: pair.pairAddress,
        name: `${pair.baseToken?.symbol || "?"} / ${pair.quoteToken?.symbol || "?"}`,
        dex: pair.dexId || "solana",
        createdAt: pair.pairCreatedAt ? new Date(pair.pairCreatedAt).toISOString() : null,
        basePriceUsd: Number(pair.priceUsd || 0),
        quotePriceUsd: 0,
        basePerQuote: Number(pair.priceNative || 0),
        reserveUsd: Number(pair.liquidity?.usd || 0),
        volume24hUsd: Number(pair.volume?.h24 || 0),
        volume1hUsd: Number(pair.volume?.h1 || 0),
        fdvUsd: Number(pair.fdv || 0),
        priceChange24h: Number(pair.priceChange?.h24 || 0),
        tx24h: pair.txns?.h24 || null,
        baseToken: { address: pair.baseToken?.address || "", symbol: pair.baseToken?.symbol || "", name: pair.baseToken?.name || "", imageUrl: null },
        quoteToken: { address: pair.quoteToken?.address || "", symbol: pair.quoteToken?.symbol || "", name: pair.quoteToken?.name || "", imageUrl: null },
        sourceUrl: `https://www.geckoterminal.com/solana/pools/${pair.pairAddress}`,
      })),
    };
  }
}

export async function searchSolanaPools(query, env = {}) {
  const q = encodeURIComponent(query.trim());
  const res = await fetchOnchain(
    `/search/pools?query=${q}&network=solana&include=base_token,quote_token&page=1`,
    env,
    30_000
  );
  const included = res.included || [];
  return {
    source: res._source,
    pools: (res.data || []).map((p) => normalizePool(p, included)),
  };
}

export async function getSolanaPool(poolAddress, env = {}) {
  const addr = encodeURIComponent(poolAddress.trim());
  try {
    const res = await fetchOnchain(
      `/networks/solana/pools/${addr}?include=base_token,quote_token`,
      env,
      30_000
    );
    return {
      source: res._source,
      pool: normalizePool(res.data, res.included || []),
    };
  } catch (err) {
    // Graceful fallback if Cloudflare shared edge IP hits GeckoTerminal 429
    const ds = await fetchJson(`https://api.dexscreener.com/latest/dex/pairs/solana/${addr}`);
    const pair = ds?.pair || ds?.pairs?.[0];
    if (!pair) throw err;
    return {
      source: "dexscreener_edge_fallback",
      pool: {
        id: `solana_${pair.pairAddress}`,
        address: pair.pairAddress,
        name: `${pair.baseToken?.symbol || "?"} / ${pair.quoteToken?.symbol || "?"}`,
        dex: pair.dexId || "solana",
        createdAt: pair.pairCreatedAt ? new Date(pair.pairCreatedAt).toISOString() : null,
        basePriceUsd: Number(pair.priceUsd || 0),
        quotePriceUsd: 0,
        basePerQuote: Number(pair.priceNative || 0),
        reserveUsd: Number(pair.liquidity?.usd || 0),
        volume24hUsd: Number(pair.volume?.h24 || 0),
        volume1hUsd: Number(pair.volume?.h1 || 0),
        fdvUsd: Number(pair.fdv || 0),
        priceChange24h: Number(pair.priceChange?.h24 || 0),
        tx24h: pair.txns?.h24 || null,
        baseToken: { address: pair.baseToken?.address || "", symbol: pair.baseToken?.symbol || "", name: pair.baseToken?.name || "", imageUrl: null },
        quoteToken: { address: pair.quoteToken?.address || "", symbol: pair.quoteToken?.symbol || "", name: pair.quoteToken?.name || "", imageUrl: null },
        sourceUrl: `https://www.geckoterminal.com/solana/pools/${pair.pairAddress}`,
      },
    };
  }
}

export async function getTokenTopPools(tokenAddress, env = {}) {
  const addr = encodeURIComponent(tokenAddress.trim());
  const res = await fetchOnchain(
    `/networks/solana/tokens/${addr}/pools?include=base_token,quote_token&page=1`,
    env,
    45_000
  );
  const included = res.included || [];
  return {
    source: res._source,
    pools: (res.data || []).map((p) => normalizePool(p, included)),
  };
}

export async function getPoolOhlcv(poolAddress, timeframe = "hour", limit = 168, env = {}) {
  const addr = encodeURIComponent(poolAddress.trim());
  const tf = ["minute", "hour", "day"].includes(timeframe) ? timeframe : "hour";
  const safeLimit = Math.min(Math.max(Number(limit) || 168, 2), 1000);
  const res = await fetchOnchain(
    `/networks/solana/pools/${addr}/ohlcv/${tf}?aggregate=1&limit=${safeLimit}&currency=usd`,
    env,
    60_000
  );
  const rawList = res?.data?.attributes?.ohlcv_list || [];
  // CoinGecko returns newest first; sort ascending by timestamp for backtesting
  const candles = rawList
    .map(([ts, open, high, low, close, volumeUsd]) => ({
      ts: Number(ts),
      open: Number(open),
      high: Number(high),
      low: Number(low),
      close: Number(close),
      volumeUsd: Number(volumeUsd || 0),
    }))
    .filter((c) => Number.isFinite(c.close) && c.close > 0)
    .sort((a, b) => a.ts - b.ts);

  return {
    source: res._source,
    timeframe: tf,
    candles,
  };
}

export async function getPoolTrades(poolAddress, env = {}) {
  const addr = encodeURIComponent(poolAddress.trim());
  const res = await fetchOnchain(`/networks/solana/pools/${addr}/trades`, env, 20_000);
  const trades = (res.data || []).map((t) => ({
    id: t.id,
    kind: t.attributes?.kind || "swap",
    volumeUsd: Number(t.attributes?.volume_in_usd || 0),
    priceFromUsd: Number(t.attributes?.price_from_in_usd || 0),
    priceToUsd: Number(t.attributes?.price_to_in_usd || 0),
    txHash: t.attributes?.tx_hash || "",
    blockTimestamp: t.attributes?.block_timestamp || null,
  }));
  return {
    source: res._source,
    trades,
  };
}
