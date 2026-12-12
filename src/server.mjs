import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getMarketOverview, planPool, inspectWallet } from "./core/planner.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, "../public");
const PORT = Number(process.env.PORT || 4174);

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};

function sendJson(res, status, data) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(data));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);

  try {
    if (url.pathname === "/api/pools") {
      const q = url.searchParams.get("q") || "";
      const data = await getMarketOverview(q, process.env);
      return sendJson(res, 200, data);
    }

    if (url.pathname === "/api/plan") {
      const poolAddress = url.searchParams.get("pool");
      const positionUsd = Number(url.searchParams.get("positionUsd") || 1000);
      const rangeWidthPct = Number(url.searchParams.get("rangeWidthPct") ?? 20);
      const timeframe = url.searchParams.get("timeframe") || "hour";
      const limit = Number(url.searchParams.get("limit") || 168);
      const customFeeBps = url.searchParams.has("feeBps")
        ? Number(url.searchParams.get("feeBps"))
        : null;
      const data = await planPool(
        { poolAddress, positionUsd, rangeWidthPct, timeframe, limit, customFeeBps },
        process.env
      );
      return sendJson(res, 200, data);
    }

    if (url.pathname === "/api/wallet") {
      const address = url.searchParams.get("address") || "";
      const data = await inspectWallet(address, process.env);
      return sendJson(res, 200, data);
    }

    // Serve static files from public/
    const relPath = url.pathname === "/" ? "index.html" : url.pathname.replace(/^\/+/, "");
    const filePath = path.join(PUBLIC_DIR, relPath);
    if (!filePath.startsWith(PUBLIC_DIR) || !fs.existsSync(filePath)) {
      res.writeHead(404, { "Content-Type": "text/plain" });
      return res.end("Not Found");
    }
    const ext = path.extname(filePath);
    res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
    fs.createReadStream(filePath).pipe(res);
  } catch (err) {
    return sendJson(res, 400, { error: err.message });
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`SolPulse LP Planner running at http://127.0.0.1:${PORT}`);
});
