#!/usr/bin/env bash
# Recompute values from the new NHL board when only a provider sync failed.
# Never advance state.fetchedAt, schedule.updatedAt or the waiver/cap readings.
set -euo pipefail
case "$1" in
  captains-dynasty) suffix=""; check=captains ;;
  slapshot) suffix=/slapshot; check=slapshot ;;
  *) exit 2 ;;
esac
dir="public/fantrax$suffix"
files=("$dir/schedule-20262027.json" "$dir/values.json" "$dir/pool.json" "src/data/fantrax$suffix/today.json")
backup=$(mktemp -d)
cp --parents "${files[@]}" "$backup"
if ! timeout 150 npx tsx scripts/fantrax-sync.ts --league "$1" --schedule-only; then
  echo "::warning::NHL calendar unavailable. Keeping original dates."
fi
if npx tsx scripts/fantrax-revalue.ts --league "$1" --daily &&
   npm run "check:league:$check" -- --scope snapshot; then
  echo "::notice::Revalued $1 using the latest NHL board. The roster and counters retain their source dates."
else
  for file in "${files[@]}"; do cp "$backup/$file" "$file"; done
  echo "::warning::Revaluation of $1 failed validation. Restored the previous values."
  echo "fallback=$1-revaluation " >> "$GITHUB_OUTPUT"
fi
