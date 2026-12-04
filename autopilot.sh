#!/bin/bash
# One autopilot pass. Run it every hour (cron / launchd, see README). Never runs twice at once.
#   1. refund a stuck channel if it can be done safely
#   2. spend free FLOP in one settled session (vouchers)
#   3. claim the faucet refill once a session settled since the last grant and 24 h passed
# Optional phone alerts: export NTFY_TOPIC=<a long random topic name> (https://ntfy.sh)
cd "$(dirname "$0")" || exit 1
export PATH="/usr/local/bin:/opt/homebrew/bin:$PATH"
mkdir -p data
LOCK=data/.lock
if [ -f "$LOCK" ] && kill -0 "$(cat "$LOCK")" 2>/dev/null; then exit 0; fi
echo $$ > "$LOCK"; trap 'rm -f "$LOCK"' EXIT

notify() { echo "$(date '+%F %T') $1" >> data/autopilot.log
  [ -n "$NTFY_TOPIC" ] && curl -s -m 15 -H "Title: FLOP autopilot" -d "$1" "https://ntfy.sh/$NTFY_TOPIC" >/dev/null; }

# 1. stuck channel
if grep -q '"channel"' data/stuck-channel.json 2>/dev/null; then
  node scripts/recover-channel.mjs 2>>data/errors.log
  grep -q '"channel"' data/stuck-channel.json 2>/dev/null || notify "Stuck channel refunded"
fi

# 2. spend
before=$(grep -c ',OK$' data/sessions.csv 2>/dev/null || echo 0)
node scripts/session-auto.mjs 2>>data/errors.log
after=$(grep -c ',OK$' data/sessions.csv 2>/dev/null || echo 0)
[ "$after" -gt "$before" ] && notify "Session settled: vouchers earned"
grep -q '"channel"' data/stuck-channel.json 2>/dev/null && notify "A channel is stuck, autopilot will refund it when possible"

# 3. faucet refill (needs a settled session after the last grant, 24 h cooldown)
node -e '
const fs=require("fs");const g=(()=>{try{return JSON.parse(fs.readFileSync("data/last_grant.json")).at}catch{return 0}})();
const ok=(()=>{try{return fs.readFileSync("data/sessions.csv","utf8").split("\n").filter(l=>l.endsWith(",OK")).some(l=>Date.parse(l.split(",")[0])>g)}catch{return false}})();
process.exit(ok && Date.now()-g>864e5 ? 0 : 1)' \
  && node scripts/faucet-claim.mjs --max-wait-min 45 2>>data/errors.log \
  && tail -1 data/faucet.log | grep -q GRANTED && notify "Faucet refill granted"
exit 0
