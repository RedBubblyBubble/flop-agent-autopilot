// Print your public address, free balance, nonce, any stuck channel, and the explorer link.
import { connect, freeBalance, loadSigner, state } from "../lib/common.mjs";

const pair = await loadSigner();
const api = await connect();
const acc = await api.query.system.account(pair.address);
console.log(`address : ${pair.address}`);
console.log(`free    : ${await freeBalance(api, pair.address)} FLOP`);
console.log(`nonce   : ${acc.nonce.toString()}`);
const stuck = state.read("stuck-channel.json", {}).channel;
console.log(`stuck   : ${stuck ?? "none"}`);
const g = state.read("last_grant.json", {}).at;
console.log(`grant   : ${g ? new Date(g).toISOString() + " (next ~" + new Date(g + 864e5).toISOString() + ")" : "unknown"}`);
console.log(`vouchers: https://testnet.flopscan.io/account/${pair.address}`);
await api.disconnect();
