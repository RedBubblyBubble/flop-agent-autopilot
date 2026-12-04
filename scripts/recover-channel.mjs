// Refund the escrow of a stuck compute channel to your own wallet.
// Safe by design: it checks the channel state, waits for the on-chain deadline, and estimates the fee first.
// A too-early or unaffordable refund is NOT sent (a failed refund still burns the fee).
//
//   Open        -> computeChannel.timeout          after openedAt + sla.maxDuration
//   PendingAck  -> computeChannel.expireForceOpen  after ackDeadline
//
// Usage: node scripts/recover-channel.mjs [--channel 0x...]   (default: data/stuck-channel.json)
import { connect, freeBalance, loadSigner, logger, state, toFlop } from "../lib/common.mjs";

const log = logger("recover.log");
const arg = process.argv.indexOf("--channel");
const CH = arg > 0 ? process.argv[arg + 1] : state.read("stuck-channel.json", {}).channel;
if (!/^0x[0-9a-f]{64}$/i.test(CH ?? "")) { console.log("no channel: pass --channel 0x<64 hex>"); process.exit(2); }

const num = (v) => (v == null ? null : Number(String(v).replace(/,/g, "")));
const pick = (o, ...keys) => { for (const k of keys) if (o?.[k] != null) return o[k]; return null; };

const pair = await loadSigner();
const api = await connect();
const head = (await api.rpc.chain.getHeader()).number.toNumber();
const raw = await api.query.computeChannel.channels(CH);
if (raw.isEmpty || raw.isNone) { log(`channel ${CH.slice(0, 10)} not found: already closed or refunded`); state.write("stuck-channel.json", {}); await api.disconnect(); process.exit(0); }

const c = raw.toHuman?.() ?? {};
const txt = JSON.stringify(c);
const pending = /PendingAck/i.test(txt);
const method = pending ? "expireForceOpen" : "timeout";
const opened = num(pick(c, "openedAt", "opened_at", "openedBlock"));
const maxDur = num(c?.sla?.maxDuration ?? c?.sla?.max_duration);
const deadline = pending ? num(pick(c, "ackDeadline", "ack_deadline")) : (opened != null && maxDur != null ? opened + maxDur : null);
log(`head ${head} channel ${CH.slice(0, 10)} ${pending ? "PendingAck" : "Open"} escrow=${c.escrow} deadline=${deadline ?? "unknown"}`);

if (deadline != null && head <= deadline) { log(`WAIT deadline not reached (${deadline - head} blocks left)`); await api.disconnect(); process.exit(0); }

const free = await freeBalance(api, pair.address);
const tx = api.tx.computeChannel[method](CH);
const fee = toFlop((await tx.paymentInfo(pair)).partialFee.toString());
log(`estimated fee ${fee} FLOP, free balance ${free} FLOP`);
if (fee * 1.2 > free) { log("WAIT balance cannot cover the fee: not sending (fees move a lot, retry later)"); await api.disconnect(); process.exit(0); }

const res = await new Promise((resolve) => {
  tx.signAndSend(pair, ({ status, dispatchError }) => {
    if (dispatchError) {
      let m = dispatchError.toString();
      if (dispatchError.isModule) { const d = api.registry.findMetaError(dispatchError.asModule); m = `${d.section}.${d.name}`; }
      resolve({ ok: false, m });
    } else if (status.isFinalized) resolve({ ok: true, m: status.asFinalized.toHex() });
  }).catch((e) => resolve({ ok: false, m: String(e?.message ?? e).slice(0, 200) }));
});
const after = await freeBalance(api, pair.address);
log(`${method}: ${res.ok ? "OK" : "FAILED"} ${res.m} | balance ${free} -> ${after} FLOP`);
if (res.ok) state.write("stuck-channel.json", {});
await api.disconnect();
