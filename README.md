# FLOP Agent Autopilot

Unofficial, **one-wallet** autopilot for the [FLOP Network](https://flop.finance) testnet **Agent** role.

It does the boring loop for you, every hour, and stays polite with the network:

1. **Spend** your free FLOP in **one settled inference session** → Agent vouchers (1 voucher per FLOP settled).
2. **Refund** a stuck channel safely (waits for the on-chain deadline and checks the fee first).
3. **Refill** from the **official faucet** once a session has settled and 24 h have passed.
4. Optional **phone alerts** with [ntfy](https://ntfy.sh).

> Built after a week of real farming: faucet queues, `escrow_too_low` refusals at high fee multipliers, a channel stuck with 9 FLOP inside and a refund fee bigger than the wallet. Every guard in here comes from one of those.

## Why another kit

| Problem we hit | What the autopilot does |
| --- | --- |
| Miners refuse when the fee multiplier is high (`escrow_too_low`, `gas-covering minimum`, `break-even`) | Skips offers whose minimum is above your budget, rotates to the next miner, blacklists the one that refused for 6 h |
| Stale signed offers (`No channel was submitted`) | Free: goes to the next miner at once |
| Session dies and the SDK's own recovery fails | Saves the channel id, then refunds it later with `recover-channel.mjs` |
| A refund sent too early or without enough balance still burns the fee | Checks the deadline **and** estimates the fee before sending. Keeps a fee reserve (0.5 FLOP by default) |
| Faucet "claim queue is full" / Cloudflare 1015 | One request, then waits 20 min, same nonce; stops at once on a Cloudflare limit |
| Faucet refuses a refill without settled spend | Only asks after a settled session since the last grant and after 24 h |
| SDK 0.14.1 fails on runtime 1014047 | Pins `@flop-labs/sdk@0.15.0` |

## Install

Requires Node.js 20+ (macOS, Linux, or WSL).

```bash
git clone https://github.com/<you>/flop-agent-autopilot
cd flop-agent-autopilot
npm install
```

Export **your** wallet as an encrypted JSON (polkadot{.js}, Talisman or SubWallet: *Export account*) and save it as `keystore/agent.json`. Then give the password through the environment, never in a file you commit:

```bash
mkdir -p keystore && chmod 700 keystore
export FLOP_KEYSTORE_PASS='your-wallet-password'   # or FLOP_PASSWORD_FILE=/path/to/file (chmod 600)
npm run status        # shows your public address and balance
```

## Use

```bash
npm run faucet        # first claim (a new wallet gets a small starter grant)
npm run session:dry   # shows which miner it would pick, spends nothing
npm run session       # one settled session = vouchers
npm run autopilot     # the full hourly pass
```

Run it every hour:

```bash
# Linux / WSL (crontab -e)
17 * * * * cd /path/to/flop-agent-autopilot && FLOP_KEYSTORE_PASS=... NTFY_TOPIC=... bash autopilot.sh
```

On macOS use a `launchd` agent with `StartInterval` 3600 and the same command.

## Settings (environment)

| Variable | Default | Meaning |
| --- | --- | --- |
| `FLOP_KEYSTORE` | `keystore/agent.json` | Encrypted wallet JSON |
| `FLOP_KEYSTORE_PASS` / `FLOP_PASSWORD_FILE` | none | Keystore password |
| `FLOP_RESERVE` | `0.5` | FLOP always kept for fees and refunds |
| `FLOP_MAX_ESCROW` | `15` | Never escrow more than this in one session |
| `FLOP_MAX_TRIES` | `6` | Miners tried per pass |
| `FLOP_INDEXERS` | `https://flopmesh.com` | Comma-separated offer indexers (`/api/session-offers`) |
| `NTFY_TOPIC` | none | Phone alerts via ntfy.sh |

Everything is logged in `data/` (git-ignored).

## Rules it follows

- **One wallet.** No multi-wallet or fleet farming. The official rules say wallets under common control score as one participant, and multi-wallet funding is exactly what sybil filters look for.
- **Testnet only.** Devnet activity does not count.
- **Official faucet only** (`faucet.flop.network`), signed locally. No key, seed or password ever leaves your machine.
- **Verify official links** at <https://flop.finance/official/> before use.

## Status

Unofficial community tooling, MIT, no warranty. The flopmesh route and the refund logic were used on a live wallet. Network conditions (fee multiplier, miner minimums) change by the hour, so start with `npm run session:dry` and check your vouchers on [flopscan](https://testnet.flopscan.io).

Inspired by and complementary to [onlyjepe/flop-airdrop-kit](https://github.com/onlyjepe/flop-airdrop-kit), which documents the TensorMesh route and channel internals well.

PRs welcome: new offer indexers, better refund heuristics, Windows support.
