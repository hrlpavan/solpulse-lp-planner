import { planPool } from "../../src/core/planner.mjs";

export async function onRequestGet(context) {
  const url = new URL(context.request.url);
  const poolAddress = url.searchParams.get("pool");
  const positionUsd = Number(url.searchParams.get("positionUsd") || 1000);
  const rangeWidthPct = Number(url.searchParams.get("rangeWidthPct") ?? 20);
  const timeframe = url.searchParams.get("timeframe") || "hour";
  const limit = Number(url.searchParams.get("limit") || 168);
  const customFeeBps = url.searchParams.has("feeBps")
    ? Number(url.searchParams.get("feeBps"))
    : null;

  try {
    const data = await planPool(
      { poolAddress, positionUsd, rangeWidthPct, timeframe, limit, customFeeBps },
      context.env || {}
    );
    return new Response(JSON.stringify(data), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "public, max-age=30, s-maxage=90",
      },
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: err.message }), {
      status: 400,
      headers: { "Content-Type": "application/json; charset=utf-8" },
    });
  }
}

export async function onRequestPost(context) {
  try {
    const body = await context.request.json();
    const data = await planPool(
      {
        poolAddress: body.poolAddress,
        positionUsd: Number(body.positionUsd || 1000),
        rangeWidthPct: Number(body.rangeWidthPct ?? 20),
        timeframe: body.timeframe || "hour",
        limit: Number(body.limit || 168),
        customFeeBps: body.feeBps ?? null,
        providedCandles: body.candles || null,
      },
      context.env || {}
    );
    return new Response(JSON.stringify(data), {
      status: 200,
      headers: { "Content-Type": "application/json; charset=utf-8" },
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: err.message }), {
      status: 400,
      headers: { "Content-Type": "application/json; charset=utf-8" },
    });
  }
}
