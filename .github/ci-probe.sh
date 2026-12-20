#!/usr/bin/env bash
# Temporary CI diagnostics. Not part of the product.
#
# Question it answers: on the GitHub runner, why does pokemart-api sometimes fail to reach kyc-api within
# its 2000 ms KYC timeout, when the same stack answers in 2-6 ms on a developer machine?
#
# Every sample line is prefixed with a UTC timestamp so it can be lined up against the Playwright and
# container logs. The probe runs from INSIDE the pokemart-api container, so it measures the same network
# path and the same Node runtime that fetchKyc uses.
#
#   bash .github/ci-probe.sh once   one sample, then exit (baseline)
#   bash .github/ci-probe.sh        sample every 5 s until the job ends
set -u

PROBE_JS='
const dns = require("dns");
// How long does the runner take to say a name does not exist? `loki` is not running in this job.
const tl = Date.now();
dns.lookup("loki", (err) => console.log(`dns(loki)=${err ? err.code : "resolved"} ${Date.now() - tl}ms`));
const t0 = Date.now();
dns.lookup("kyc-api", (err, address) => {
  const dnsMs = Date.now() - t0;
  const t1 = Date.now();
  fetch("http://kyc-api:4005/health", { signal: AbortSignal.timeout(5000) })
    .then((r) => console.log(`dns=${err ? "ERR " + err.code : address} ${dnsMs}ms  GET /health=${r.status} ${Date.now() - t1}ms`))
    .catch((e) => console.log(`dns=${err ? "ERR " + err.code : address} ${dnsMs}ms  GET /health=ERR ${e.message} ${Date.now() - t1}ms`));
});
'

sample() {
  local now
  now=$(date -u +%H:%M:%S)
  echo "[$now] probe api->kyc: $(docker compose exec -T pokemart-api node -e "$PROBE_JS" 2>&1 | tr '\n' ' ')"
  echo "[$now] load: $(cut -d' ' -f1-3 /proc/loadavg)  mem(MB used/total): $(free -m | awk 'NR==2 {print $3 "/" $2}')"
}

stats() {
  echo "[$(date -u +%H:%M:%S)] docker stats:"
  docker stats --no-stream --format '  {{.Name}} cpu={{.CPUPerc}} mem={{.MemUsage}}' 2>&1
}

if [ "${1:-}" = "once" ]; then
  echo "runner: $(nproc) cpu, $(free -m | awk 'NR==2 {print $2}') MB ram, $(uname -r)"
  sample
  stats
  exit 0
fi

n=0
while true; do
  sample
  # docker stats is slower and noisier, so every third sample (about every 15 s).
  if [ $((n % 3)) -eq 0 ]; then stats; fi
  n=$((n + 1))
  sleep 5
done
