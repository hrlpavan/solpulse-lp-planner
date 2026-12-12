const DEFAULT_RPC_URL = "https://api.mainnet-beta.solana.com";
const LAMPORTS_PER_SOL = 1_000_000_000;

async function rpcCall(method, params, env = {}) {
  const rpcUrl = env.SOLANA_RPC_URL || DEFAULT_RPC_URL;
  const res = await fetch(rpcUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method,
      params,
    }),
  });
  if (!res.ok) {
    throw new Error(`Solana RPC HTTP ${res.status}`);
  }
  const data = await res.json();
  if (data.error) {
    throw new Error(`Solana RPC error: ${data.error.message || JSON.stringify(data.error)}`);
  }
  return data.result;
}

export function isValidSolanaAddress(address) {
  return typeof address === "string" && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address.trim());
}

/**
 * Fetches onchain SOL balance, recent tx count, and SPL token accounts for a Solana wallet.
 */
export async function getWalletSnapshot(walletAddress, env = {}) {
  const addr = walletAddress.trim();
  if (!isValidSolanaAddress(addr)) {
    throw new Error("Invalid Solana wallet address.");
  }

  const [balRes, sigsRes, tokensRes] = await Promise.all([
    rpcCall("getBalance", [addr, { commitment: "confirmed" }], env),
    rpcCall("getSignaturesForAddress", [addr, { limit: 10 }], env),
    rpcCall(
      "getParsedTokenAccountsByOwner",
      [
        addr,
        { programId: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA" },
        { encoding: "jsonParsed" },
      ],
      env
    ),
  ]);

  const solBalance = Number(((balRes?.value || 0) / LAMPORTS_PER_SOL).toFixed(4));
  const tokenAccounts = (tokensRes?.value || [])
    .map((acc) => {
      const info = acc?.account?.data?.parsed?.info;
      const amount = Number(info?.tokenAmount?.uiAmount || 0);
      return {
        mint: info?.mint || "",
        amount,
        decimals: info?.tokenAmount?.decimals || 0,
      };
    })
    .filter((t) => t.amount > 0)
    .slice(0, 20);

  return {
    address: addr,
    solBalance,
    recentTxCount: Array.isArray(sigsRes) ? sigsRes.length : 0,
    latestSignature: sigsRes?.[0]?.signature || null,
    tokenAccounts,
    explorerUrl: `https://solscan.io/account/${addr}`,
  };
}

/**
 * Verifies a Solana pool account exists onchain and returns its owner program (e.g. Raydium, Orca, Meteora).
 */
export async function verifyPoolOnchain(poolAddress, env = {}) {
  const addr = poolAddress.trim();
  if (!isValidSolanaAddress(addr)) {
    return { verified: false, reason: "Invalid Solana address format" };
  }
  try {
    const info = await rpcCall("getAccountInfo", [addr, { encoding: "base64" }], env);
    if (!info?.value) {
      return { verified: false, reason: "Account not found on Solana mainnet" };
    }
    return {
      verified: true,
      ownerProgram: info.value.owner,
      lamports: info.value.lamports,
      executable: info.value.executable,
      explorerUrl: `https://solscan.io/account/${addr}`,
    };
  } catch (err) {
    return { verified: false, reason: err.message };
  }
}

export function buildExecutionLinks(pool) {
  const baseMint = pool?.baseToken?.address || "";
  const quoteMint = pool?.quoteToken?.address || "";
  const poolAddr = pool?.address || "";
  return {
    jupiterSwap: baseMint && quoteMint
      ? `https://jup.ag/swap/${quoteMint}-${baseMint}`
      : "https://jup.ag/",
    raydiumPool: `https://raydium.io/liquidity-pools/?token=${baseMint}`,
    orcaPools: `https://www.orca.so/pools?tokens=${baseMint}`,
    meteoraPool: `https://app.meteora.ag/dlmm/${poolAddr}`,
    solscanPool: `https://solscan.io/account/${poolAddr}`,
  };
}
