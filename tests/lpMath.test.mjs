import assert from "node:assert/strict";
import {
  computeCpmmImpermanentLoss,
  computeConcentrationMultiplier,
  computeSlippageImpact,
  backtestLpPosition,
} from "../src/core/lpMath.mjs";

// 1. CPMM IL sanity checks
assert.equal(computeCpmmImpermanentLoss(1), 0, "IL at 1x price ratio must be 0");
const il2x = computeCpmmImpermanentLoss(2);
assert.ok(Math.abs(il2x - -0.05719) < 0.001, `IL at 2x should be ~ -5.72%, got ${il2x}`);

// 2. CLMM concentration multiplier
assert.equal(computeConcentrationMultiplier(0), 1, "Full range has 1x multiplier");
const mult20 = computeConcentrationMultiplier(20);
assert.ok(mult20 > 4 && mult20 < 6, `±20% CLMM multiplier should be ~5.4x, got ${mult20}`);

// 3. Slippage impact & risk tiers
const lowSlip = computeSlippageImpact(500, 500_000);
assert.equal(lowSlip.riskTier, "LOW");
const critSlip = computeSlippageImpact(10_000, 100_000);
assert.equal(critSlip.riskTier, "CRITICAL");

// 4. Backtest with out-of-range detection
const candles = [
  { ts: 1000, open: 10, high: 10.5, low: 9.5, close: 10, volumeUsd: 50_000 },
  { ts: 4600, open: 10, high: 11, low: 9.8, close: 10.5, volumeUsd: 80_000 },
  { ts: 8200, open: 10.5, high: 15, low: 10.5, close: 15, volumeUsd: 120_000 }, // out of ±20% range (8..12)
  { ts: 11800, open: 15, high: 15, low: 11, close: 11, volumeUsd: 60_000 }, // back in range
];

const bt = backtestLpPosition({
  candles,
  positionUsd: 1000,
  reserveUsd: 200_000,
  feeTier: 0.0025,
  rangeWidthPct: 20,
});

assert.equal(bt.series.length, 4);
assert.equal(bt.series[2].inRange, false, "Candle at $15 must be out of ±20% range ($8-$12)");
assert.equal(bt.summary.inRangePct, 75, "3 of 4 candles should be in range");
assert.ok(bt.summary.cumulativeFeesUsd > 0, "Should accrue positive fees while in range");

console.log("All SolPulse LP Math tests passed.");
