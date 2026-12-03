#!/bin/bash
cd /mnt/r/Blockchain/RuleCast
PORT=3917; B=http://localhost:$PORT
TOK=$(head -c 24 /dev/urandom | base64 | tr -dc A-Za-z0-9)
start() {
  env GEMINI_API_KEY= DATA_DIR=/mnt/r/Blockchain/RuleCast/.scratch-test/data-gate "$@" setsid node node_modules/next/dist/bin/next start -p $PORT > .scratch-test/server.log 2>&1 &
  echo $! > .scratch-test/server.pid
  for i in $(seq 1 40); do curl -s -o /dev/null $B/api/markets && break; sleep 1; done
}
# kill only the process group we started
stop() { PID=$(cat .scratch-test/server.pid); kill -- -$PID 2>/dev/null || kill $PID 2>/dev/null; sleep 2; }
c() { echo -n "$1 => "; shift; curl -s -o .scratch-test/gate.out -w "%{http_code} " "$@"; head -c 150 .scratch-test/gate.out; echo; }
GOOD='{"spec":{"question":"q"}}'
OFF='{"spec":{"question":"Will X?","resolvesYesIf":"a","resolvesNoIf":"b","sourceUrl":"https://evil.example.com/x","deadline":4102444800}}'
J="content-type: application/json"
start ADMIN_TOKEN=$TOK
for ep in /api/markets /api/resolve/1; do
echo "== POST $ep"
c "no header" -X POST $B$ep -H "$J" -d "$GOOD"
c "wrong bearer" -X POST $B$ep -H "$J" -H "Authorization: Bearer nope" -d "$GOOD"
c "x-admin-token correct" -X POST $B$ep -H "$J" -H "x-admin-token: $TOK" -d "$GOOD"
c "Basic scheme" -X POST $B$ep -H "$J" -H "Authorization: Basic $TOK" -d "$GOOD"
c "lowercase bearer" -X POST $B$ep -H "$J" -H "Authorization: bearer $TOK" -d "$GOOD"
c "trailing ws" -X POST $B$ep -H "$J" -H "Authorization: Bearer $TOK " -d "$GOOD"
c "extra leading space" -X POST $B$ep -H "$J" -H "Authorization: Bearer  $TOK" -d "$GOOD"
c "correct bearer (invalid spec / unknown id)" -X POST $B$ep -H "$J" -H "Authorization: Bearer $TOK" -d "$GOOD"
done
c "resolve/abc correct" -X POST $B/api/resolve/abc -H "Authorization: Bearer $TOK"
c "resolve/99999 correct (expect 404)" -X POST $B/api/resolve/99999 -H "Authorization: Bearer $TOK"
c "markets off-allowlist spec, correct" -X POST $B/api/markets -H "$J" -H "Authorization: Bearer $TOK" -d "$OFF"
echo "== GET"
c "GET markets no hdr" $B/api/markets
c "GET markets w/ hdr" $B/api/markets -H "Authorization: Bearer $TOK"
echo "== draft rate limit (empty body)"
for i in 1 2 3 4 5 6 7; do c "draft $i" -X POST $B/api/draft -H "$J" -d "{}"; done
echo "== XFF spoof (limiter already exhausted for no-XFF key)"
for i in 1 2 3; do c "draft xff 9.9.9.$i" -X POST $B/api/draft -H "$J" -H "X-Forwarded-For: 9.9.9.$i" -d "{}"; done
stop
echo "== no ADMIN_TOKEN"
start ADMIN_TOKEN=
c "markets" -X POST $B/api/markets -H "$J" -H "Authorization: Bearer x" -d "$GOOD"
c "resolve" -X POST $B/api/resolve/1 -H "Authorization: Bearer x"
c "markets, empty bearer" -X POST $B/api/markets -H "$J" -H "Authorization: Bearer " -d "$GOOD"
stop
curl -s -o /dev/null -w "after stop: %{http_code}\n" $B/api/markets || echo "port closed"
ls .scratch-test/data-gate
