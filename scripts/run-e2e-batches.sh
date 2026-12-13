#!/bin/bash
# Run the E2E suite in batches, resetting the site between each.
#
# The whole suite does not complete reliably as one concurrent pass: many specs
# intentionally mutate the same WordPress options and custom tables. Parallel
# workers therefore race even inside a freshly reset batch and create moving
# reds that pass in isolation. Batching limits process lifetime; one worker is
# the safe default that makes each database mutation serial and comparable.
set -u

# Resolve the repo from this script's own location so the runner is portable.
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WP="${WP_PATH:-/Users/fabio/Sites/faz-test}"
BASE_URL="${WP_BASE_URL:-http://127.0.0.1:9998}"
TMP_ROOT=/private/tmp
[ -d "$TMP_ROOT" ] || TMP_ROOT=/tmp
OUT="${E2E_BATCH_OUT:-$TMP_ROOT/faz-e2e-batch}"
BATCH_SIZE="${BATCH_SIZE:-1}"
E2E_WORKERS="${E2E_WORKERS:-1}"
if [ "$E2E_WORKERS" != "1" ]; then
  echo 'Single-site E2E batches share a WordPress database; E2E_WORKERS must be 1.' >&2
  exit 2
fi
mkdir -p "$OUT"
# One run per output directory. Two invocations sharing it would overwrite each
# other's commit.txt and batch reports, and the evidence could then pair one
# run's reports with the other's commit. Taken before anything is written here.
# The lock is a symlink whose target is the holder's pid: `ln -s` creates it in
# one step, owner included, so no other run can find it without its owner.
# A lock whose holder has died is taken over, so a killed run does not wedge it.
LOCK="$OUT/.run-lock-pid"
if [ -e "$LOCK" ] && [ ! -L "$LOCK" ]; then
  echo "$LOCK is not a lock link; remove it before running." >&2
  exit 2
fi
if ! ln -s "$$" "$LOCK" 2>/dev/null; then
  holder="$(readlink "$LOCK" 2>/dev/null)"
  if [ -n "$holder" ] && kill -0 "$holder" 2>/dev/null; then
    echo "Another E2E batch run (pid $holder) is using $OUT; set E2E_BATCH_OUT to a separate directory." >&2
    exit 2
  fi
  # Remove the dead holder's link only if it is still that one, then create
  # ours; a run that loses the race to `ln -s` stops instead of taking over.
  [ "$(readlink "$LOCK" 2>/dev/null)" = "$holder" ] && rm -f "$LOCK"
  ln -s "$$" "$LOCK" 2>/dev/null || { echo "Another E2E batch run took the lock on $OUT." >&2; exit 2; }
fi
# Released only while it is still this run's: a run whose lock was taken
# over must not delete the lock of the run that took it.
trap '[ "$(readlink "$LOCK" 2>/dev/null)" = "$$" ] && rm -f "$LOCK"' EXIT
# Lets the unit test check the lock without starting a run.
if [ "${FAZ_E2E_LOCK_ONLY:-}" = "1" ]; then
  echo "locked by $$"
  exit 0
fi
# A resumed run must not combine green batches from different candidates.
COMMIT="$(git -C "$REPO" rev-parse HEAD)"
if ! CANDIDATE_STATUS="$(git -C "$REPO" status --porcelain --untracked-files=all)" || [ -n "$CANDIDATE_STATUS" ]; then
  echo 'Commit the candidate before collecting release E2E evidence.' >&2
  exit 2
fi
if [ "${START_BATCH:-1}" = "1" ]; then
  printf '%s\n' "$COMMIT" > "$OUT/commit.txt"
elif [ "$(cat "$OUT/commit.txt" 2>/dev/null)" != "$COMMIT" ]; then
  echo 'Cannot resume E2E batches from a different commit.' >&2
  exit 2
fi

rm -f "$OUT/evidence.json"
# Lifecycle and compliance specs re-deploy their source tree. In release mode
# their source must remain the verified archive, never the development checkout.
if [ -n "${FAZ_E2E_PACKAGE:-}" ]; then
  PACKAGE_SOURCE="$(mktemp -d "$OUT/package-source.XXXXXX")" || exit 2
  python3 - "$FAZ_E2E_PACKAGE" "$PACKAGE_SOURCE" <<'PYSOURCE' || exit 2
import stat
import sys
import zipfile
from pathlib import PurePosixPath
with zipfile.ZipFile(sys.argv[1]) as archive:
    for entry in archive.infolist():
        parts = PurePosixPath(entry.filename).parts
        if not parts or parts[0] != 'faz-cookie-manager' or '..' in parts or stat.S_ISLNK(entry.external_attr >> 16):
            raise ValueError('unsafe release ZIP member')
    archive.extractall(sys.argv[2])
PYSOURCE
  export FAZ_PLUGIN_SOURCE_PATH="$PACKAGE_SOURCE/faz-cookie-manager/"
  # Compare the ZIP with the INSTALLED plugin, not with the copy just extracted
  # from that same ZIP — that comparison can only ever come back empty. The
  # drift list is the answer here, so an empty one is the only one that may
  # continue: the site must already run the package under test.
  PACKAGE_DRIFT="$(python3 "$REPO/scripts/check-package-deploy.py" "$FAZ_E2E_PACKAGE" \
    "${FAZ_E2E_BUILD_MANIFEST:?Release package manifest is required}" "$REPO" \
    "$WP/wp-content/plugins/faz-cookie-manager/")" || exit 2
  if [ "$PACKAGE_DRIFT" != "[]" ]; then
    echo "The installed plugin is not the package under test:" >&2
    echo "$PACKAGE_DRIFT" >&2
    echo "Install it first: wp --path=$WP plugin install $FAZ_E2E_PACKAGE --force" >&2
    exit 2
  fi
fi
cd "$REPO" || exit 1
# The same mandatory consent gate as npm run test:e2e, once before any reset.
npm run test:consent || exit $?
# macOS ships bash 3.2, which has no mapfile; fill the array portably.
SPECS=()
while IFS= read -r line; do
  # This spec requires an actual subdirectory network and a /child base URL.
  # It is exercised by test:e2e:multisite, which creates that network from
  # scratch; running it against this single-site fixture is always invalid.
  case "$line" in
    *release-verify-multisite-scanner.spec.ts) continue ;;
  esac
  SPECS+=("$line")
done < <(find tests/e2e/specs -maxdepth 1 -type f -name '*.spec.ts' -print | LC_ALL=C sort)
TOTAL=${#SPECS[@]}
# No spec found means the glob, the path or the checkout is wrong — never that
# the suite passed. Without this the batch loop never runs and the evidence is
# written for zero tests.
if [ "$TOTAL" -eq 0 ]; then
  echo 'No single-site E2E specs found: refusing to record evidence for zero tests.' >&2
  exit 2
fi

# Each batch starts from cleared FAZ transients, scan bookkeeping and object
# cache. The runner's global setup does that clearing (FAZ_E2E_BATCH_RESET=1)
# once it holds the run lock: done here, before Playwright started, it wiped
# the site under any other run already using it.

SUMMARY="$OUT/summary.txt"
[ "${START_BATCH:-1}" = "1" ] && : > "$SUMMARY"

START_BATCH="${START_BATCH:-1}"
i=$(( (START_BATCH-1) * BATCH_SIZE ))
batch=$((START_BATCH-1))
overall_rc=0
while [ "$i" -lt "$TOTAL" ]; do
  batch=$((batch+1))
  slice=("${SPECS[@]:$i:$BATCH_SIZE}")
  log="$OUT/batch-$(printf '%02d' $batch).log"

  json="$OUT/batch-$(printf '%02d' "$batch").json"
  # A batch whose global setup dies (a WP-CLI call timing out while the
  # machine is loaded) has run no test at all: there is no result to keep or
  # to hide, so it gets exactly one more attempt. A batch that ran even one
  # test is never repeated — --retries=0 still holds for every assertion.
  for attempt in 1 2; do
    rm -f "$json"
    PLAYWRIGHT_JSON_OUTPUT_NAME="$json" FAZ_E2E_BATCH_RESET=1 \
    CI=1 WP_BASE_URL="$BASE_URL" WP_ADMIN_USER="${WP_ADMIN_USER:-admin}" WP_ADMIN_PASS="${WP_ADMIN_PASS:-admin}" \
      WP_PATH="$WP" \
      FAZ_PLUGIN_DEPLOY_PATH="$WP/wp-content/plugins/faz-cookie-manager/" \
      npx playwright test -c tests/e2e/playwright.config.ts "${slice[@]}" \
      --workers="$E2E_WORKERS" --retries=0 --reporter=line,json > "$log" 2>&1
    rc=$?
    [ "$rc" -eq 0 ] && break
    # Only a valid report that counts zero tests proves the batch never ran.
    # A missing or unreadable report (the process died before the reporter's
    # onEnd) is unknown, and an unknown batch is never repeated.
    ran=$(python3 -c 'import json,sys
try:
    with open(sys.argv[1]) as f:
        s=json.load(f)["stats"]
    counts=[s[k] for k in ("expected","unexpected","flaky","skipped")]
    if not all(type(n) is int and n >= 0 for n in counts):
        raise ValueError()
    print(sum(counts))
except (OSError,ValueError,KeyError,TypeError):
    print("unknown")' "$json")
    if [ "$ran" != "0" ] || [ "$attempt" -ne 1 ]; then break; fi
    mv "$log" "${log%.log}.setup-failed.log"
    echo "batch $(printf '%02d' "$batch"): setup failed before any test ran; one more attempt (first log: ${log%.log}.setup-failed.log)"
  done
	[ "$rc" -eq 0 ] || overall_rc=1

  # The line reporter's tail carries the counts. Removing ESC alone leaves CSI
  # fragments such as "[1A[2K" in front of the count, so strip those fragments
  # too before applying the anchored summary expression.
  tail=$(tr -cd '\11\12\15\40-\176' < "$log" | sed -E 's/\[[0-9;?]*[A-Za-z]//g' | grep -E '^[[:space:]]*[0-9]+ (passed|failed|flaky|skipped|did not run)' | tr '\n' ' ')
  printf 'batch %02d (%2d spec) rc=%s | %s\n' "$batch" "${#slice[@]}" "$rc" "${tail:-no summary}" >> "$SUMMARY"
  printf 'batch %02d rc=%s | %s\n' "$batch" "$rc" "${tail:-no summary}"

  i=$((i+BATCH_SIZE))
done

echo "--- TOTALE ---"
cat "$SUMMARY"
python3 "$REPO/scripts/summarize-e2e.py" "$OUT" "$batch" || overall_rc=1
exit "$overall_rc"
