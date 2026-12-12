# SolPulse — Solana LP Position Planner & Execution Risk Terminal

**SolPulse** helps Solana liquidity providers (LPs) and traders model **Impermanent Loss (IL)**, **Concentrated Liquidity (CLMM) out-of-range risk**, **fee yield APR**, and **entry slippage** using real historical OHLCV candles before deploying capital.

Built for the **Long Tail: Trading & Financial Markets with CoinGecko Data** hackathon track.

---

## How CoinGecko API is Used
SolPulse uses CoinGecko's Solana onchain endpoints (supporting both `COINGECKO_PRO_API_KEY` via `pro-api.coingecko.com/api/v3/onchain` and public `api.geckoterminal.com/api/v2` fallback):
- **`/networks/solana/trending_pools`** & **`/search/pools?network=solana`** — Live pool discovery, TVL (`reserve_in_usd`), 24h volume, and DEX metadata.
- **`/networks/solana/pools/{pool_address}/ohlcv/{timeframe}`** — Real hourly and daily OHLCV candles for survivorship-bias-free LP backtesting, in-range percentage calculation, and max drawdown.
- **`/networks/solana/tokens/{token_address}/pools`** — Cross-DEX pool comparison (Raydium vs. Orca vs. Meteora) for the same token pair.
- **`/networks/solana/pools/{pool_address}/trades`** — Recent swap activity verification.

*Market and pool data powered by [CoinGecko API](https://www.coingecko.com/en/api).*

---

## How Solana is Used
- **Solana Mainnet RPC Verification (`src/core/solana.mjs`)**: Verifies every inspected pool account directly on Solana mainnet (`getAccountInfo`) to confirm its onchain program owner and links to Solscan.
- **Wallet Connect & Live Portfolio Inspection (`/api/wallet`)**: Connects Phantom/Solflare via `window.solana` (or any pasted Solana address) and queries `getBalance`, `getParsedTokenAccountsByOwner`, and `getSignaturesForAddress` on Solana mainnet.
- **Direct Execution Links**: Generates one-click deep links to Jupiter (`jup.ag`), Raydium, Orca, and Meteora for the selected pool.

---

## Setup & Run Locally

1. Clone the repository and enter the directory:
   ```bash
   cd solpulse-lp-planner
   ```
2. Copy `.env.example` to `.env` (optional — works out of the box without a key, or add `COINGECKO_PRO_API_KEY` for 500 RPM):
   ```bash
   cp .env.example .env
   ```
3. Run the test suite:
   ```bash
   npm test
   ```
4. Start the local server:
   ```bash
   npm start
   ```
   Open `http://127.0.0.1:4174` in your browser.

---

## Cloudflare Pages Deployment
This project includes `functions/api/pools.js`, `functions/api/plan.js`, and `functions/api/wallet.js` for zero-config Cloudflare Pages deployment (`Build output directory: public`).

## Screenshots
![SolPulse LP Planner](assets/01-lp-planner.png)
