// Shared helpers: config, signer from an encrypted keystore, API connection, logging.
// The keystore password is read from an env var or a file. It is never printed.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Keyring } from "@polkadot/keyring";
import { cryptoWaitReady } from "@polkadot/util-crypto";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const GENESIS = "0x918abd58fb16306b30ef3886514cfaebffecb4de43e82b6f8ec4795c43cfd800"; // FLOP testnet
export const RPC = process.env.FLOP_RPC ?? "wss://testnet.flop.network";
export const DATA = path.join(ROOT, "data");
fs.mkdirSync(DATA, { recursive: true });

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const toRaw = (s) => { const [i, f = ""] = String(s).split("."); return BigInt(i) * 10n ** 18n + BigInt((f + "0".repeat(18)).slice(0, 18)); };
export const toFlop = (raw) => Number(BigInt(raw) / 10n ** 14n) / 1e4;

export function logger(file) {
  const p = path.join(DATA, file);
  return (m) => { const l = `${new Date().toISOString()} ${m}`; console.log(l); fs.appendFileSync(p, l + "\n"); };
}

export async function loadSigner() {
  await cryptoWaitReady();
  const ks = process.env.FLOP_KEYSTORE ?? path.join(ROOT, "keystore", "agent.json");
  if (!fs.existsSync(ks)) throw new Error(`keystore not found: ${ks} (export your wallet as JSON, see README)`);
  const pw = process.env.FLOP_KEYSTORE_PASS
    ?? (process.env.FLOP_PASSWORD_FILE ? fs.readFileSync(process.env.FLOP_PASSWORD_FILE, "utf8").trim() : null);
  if (!pw) throw new Error("set FLOP_KEYSTORE_PASS or FLOP_PASSWORD_FILE");
  const json = JSON.parse(fs.readFileSync(ks, "utf8"));
  const pair = new Keyring({ ss58Format: 42 }).addFromJson(json);
  pair.decodePkcs8(pw);
  return pair;
}

export async function connect() {
  const { connectFlopApi } = await import("@flop-labs/sdk");
  return connectFlopApi(RPC, undefined, { expectedGenesisHash: GENESIS, timeoutMs: 30000 });
}

export async function freeBalance(api, address) {
  return toFlop((await api.query.system.account(address)).data.free.toString());
}

// Simple JSON state file (blacklist, last grant, stuck channel...)
export const state = {
  read(name, dflt) { try { return JSON.parse(fs.readFileSync(path.join(DATA, name), "utf8")); } catch { return dflt; } },
  write(name, v) { fs.writeFileSync(path.join(DATA, name), JSON.stringify(v, null, 1)); },
};
