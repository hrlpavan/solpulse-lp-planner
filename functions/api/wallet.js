import { inspectWallet } from "../../src/core/planner.mjs";

export async function onRequestGet(context) {
  const url = new URL(context.request.url);
  const address = url.searchParams.get("address") || "";
  try {
    const data = await inspectWallet(address, context.env || {});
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
