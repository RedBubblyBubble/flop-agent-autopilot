// Spend the wallet's free FLOP in ONE settled inference session (this is what earns Agent vouchers, 1 per FLOP).
// - reads live signed offers from community indexers (flopmesh by default)
// - skips offers whose minimum escrow is above what you can spend
// - rotates through miners: those that already settled for you first, then the rest
// - blacklists miners that refuse (6 h) or have stale offers (1 h); stops on unknown errors
// - keeps a fee reserve so a stuck channel can still be refunded
// - writes any stuck channel id to data/stuck-channel.json for recover-channel.mjs
//
// Usage: node scripts/session-auto.mjs [--dry-run]
import fs from "node:fs";
import path from "node:path";
import { DATA, connect, freeBalance, loadSigner, logger, state, toRaw } from "../lib/common.mjs";

const RESERVE = Number(process.env.FLOP_RESERVE ?? 0.5);       // FLOP kept for fees and refunds
const CAP = Number(process.env.FLOP_MAX_ESCROW ?? 15);          // never escrow more than this per session
const MAX_TRIES = Number(process.env.FLOP_MAX_TRIES ?? 6);
const INDEXERS = (process.env.FLOP_INDEXERS ?? "https://flopmesh.com").split(",").map((s) => s.trim().replace(/\/$/, ""));
const DRY = process.argv.includes("--dry-run");
const log = logger("sessions.log");
const CSV = path.join(DATA, "sessions.csv");

const pair = await loadSigner();
const api = await connect();
const { computeChannel } = await import("@flop-labs/sdk");

const bl = state.read("blacklist.json", {});
const ban = (m, h, why) => { bl[m] = { until: Date.now() + h * 3600e3, why }; state.write("blacklist.json", bl); };
const good = new Set(fs.existsSync(CSV) ? fs.readFileSync(CSV, "utf8").split("\n").filter((l) => l.endsWith(",OK")).map((l) => l.split(",")[1]) : []);
const tried = new Set();

async function offers() {
  const out = [];
  for (const idx of INDEXERS) {
    try {
      const j = await (await fetch(`${idx}/api/session-offers?limit=100`, { signal: AbortSignal.timeout(20000) })).json();
      for (const r of j.data ?? []) if (r.endpoint && r.model_slug && r.offer?.miner) out.push({ ...r, idx });
    } catch (e) { log(`indexer ${idx} unreachable: ${String(e).slice(0, 120)}`); }
  }
  return out;
}

let code = 0;
for (let t = 1; t <= MAX_TRIES; t++) {
  const free = await freeBalance(api, pair.address);
  let spend = Math.min(CAP, Math.floor((free - RESERVE) * 100) / 100);
  if (DRY && spend < 1) { log(`dry run: balance ${free} FLOP is low, previewing offers for ${CAP} FLOP`); spend = CAP; }
  if (spend < 1) { log(`balance ${free} FLOP: nothing to spend (reserve ${RESERVE})`); break; }
  const now = Date.now();
  const ok = (await offers()).filter((r) => r.routable !== false && r.capacity_fits !== false
    && !tried.has(r.offer.miner) && !(bl[r.offer.miner]?.until > now)
    && BigInt(r.offer.minEscrow) <= toRaw(spend.toFixed(2)));
  if (!ok.length) { log(`no usable offer for ${spend} FLOP (try ${t})`); break; }
  ok.sort((a, b) => (good.has(b.offer.miner) - good.has(a.offer.miner)) || Math.random() - 0.5);
  const o = ok[0]; tried.add(o.offer.miner);
  log(`try ${t}/${MAX_TRIES}: ${spend} FLOP -> ${o.offer.miner.slice(0, 8)} ${o.endpoint} ${o.model_slug}`);
  if (DRY) { log("dry run: stop here"); break; }
  try {
    const r = await computeChannel.runDirectSession({
      api, signer: pair, miner: o.offer.miner, endpoint: o.endpoint, model: o.model_slug,
      via: "offer", indexerUrl: o.idx, maxFlop: toRaw(spend.toFixed(2)), maxTokens: 16,
      prompt: "In one sentence, what is verifiable AI inference?",
    });
    const ch = typeof r.channelId === "string" ? r.channelId : "0x" + Buffer.from(r.channelId).toString("hex");
    log(`OK channel=${ch} settleTx=${r.settleTx}`);
    fs.appendFileSync(CSV, `${new Date().toISOString()},${o.offer.miner},${spend},${ch},${r.settleTx},OK\n`);
    code = 0; break;
  } catch (e) {
    const m = String(e?.message ?? e); code = 1;
    log(`ERROR ${m.slice(0, 400)}`);
    fs.appendFileSync(CSV, `${new Date().toISOString()},${o.offer.miner},${spend},,,ERROR\n`);
    const stuck = m.match(/recovery failed \(channel (0x[0-9a-f]{64})\)/i);
    if (stuck) { state.write("stuck-channel.json", { channel: stuck[1], at: Date.now() }); ban(o.offer.miner, 24, "stuck channel"); break; }
    if (/No channel was submitted/i.test(m)) { ban(o.offer.miner, 1, "stale offer"); continue; }   // free: next miner
    if (/escrow_too_low|escrow_below_minimum|break-even|gas-covering minimum|→ 402/i.test(m)) { ban(o.offer.miner, 6, "minimum above escrow"); continue; }
    ban(o.offer.miner, 12, m.slice(0, 80)); break;                                                   // unknown: stop, be careful
  }
}
await api.disconnect();
process.exit(code);
