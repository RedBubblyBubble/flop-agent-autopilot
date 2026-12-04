// Claim test FLOP from the OFFICIAL faucet (faucet.flop.network) with a locally signed agent claim.
// Polite by design: one request, then waits 20 min when the queue is full. Stops at once on a Cloudflare limit.
// Reuses the same nonce while a claim may still be in flight (503 / indexer unavailable), as the faucet asks.
//
// Usage: node scripts/faucet-claim.mjs [--max-wait-min 60]
import fs from "node:fs";
import path from "node:path";
import { GENESIS, DATA, loadSigner, logger, sleep, state } from "../lib/common.mjs";

const FAUCET = "https://faucet.flop.network";
const UA = { "User-Agent": "flop-agent-autopilot/1.0", Accept: "application/json" };
const log = logger("faucet.log");
const maxWaitMin = Number(process.argv[process.argv.indexOf("--max-wait-min") + 1] || 60);
const PEND = path.join(DATA, ".faucet_nonce");

const pair = await loadSigner();
const address = pair.address;

// 1. Make sure the faucet serves the testnet we expect.
const chain = await (await fetch(`${FAUCET}/chain`, { headers: UA, signal: AbortSignal.timeout(20000) })).text();
if (!chain.toLowerCase().includes(GENESIS.slice(2))) { log(`STOP faucet does not serve testnet genesis ${GENESIS.slice(0, 10)}`); process.exit(1); }

// 2. Reuse a pending nonce (< 20 h) or create one.
let nonce = fs.existsSync(PEND) ? fs.readFileSync(PEND, "utf8").trim() : "";
if (!/^\d+$/.test(nonce) || Date.now() - Number(nonce) > 20 * 3600e3) { nonce = String(Date.now()); fs.writeFileSync(PEND, nonce); }
const msg = `flop-faucet-agent/v1|${GENESIS}|${address}|${nonce}`;
const signature = "0x" + Buffer.from(pair.sign(new TextEncoder().encode(msg))).toString("hex");
const body = JSON.stringify({ address, nonce, signature });

const t0 = Date.now();
for (let i = 1; ; i++) {
  let code = 0, txt = "";
  try {
    const r = await fetch(`${FAUCET}/v1/testnet/agent-claims`, { method: "POST", headers: { ...UA, "Content-Type": "application/json" }, body, signal: AbortSignal.timeout(30000) });
    code = r.status; txt = await r.text();
  } catch (e) { txt = String(e); }
  log(`try ${i} nonce=${nonce} http=${code} ${txt.slice(0, 300)}`);

  if (code === 200) { fs.rmSync(PEND, { force: true }); state.write("last_grant.json", { at: Date.now() }); log("GRANTED"); break; }
  if (/error 1015|rate.?limit/i.test(txt)) { log("STOP Cloudflare rate limit: try again in an hour"); break; }
  if ([400, 401, 403, 409].includes(code)) { fs.rmSync(PEND, { force: true }); log("REFUSED (see reason above: often 'needs settled spend since last grant')"); break; }
  // 0 / 404 / 429 busy / 502 / 503 / 504: keep the SAME nonce and wait politely
  if ((Date.now() - t0) / 60000 + 20 > maxWaitMin) { log("still busy, nonce kept for next run"); break; }
  await sleep(20 * 60e3);
}
