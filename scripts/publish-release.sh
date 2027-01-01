#!/usr/bin/env bash
#
# publish-release.sh — publish one version, in an order that cannot burn it.
#
# WHY THIS EXISTS
#
# The old flow was: git tag → GitHub release → SVN. That ordering is the bug.
# Pushing vX.Y.Z makes Packagist freeze the referenced commit immediately, and
# force-moving a published tag is refused — so any problem found after tagging
# but before wp.org went live cost a version number (1.19.1 → 1.19.2). Yet
# nothing downstream needs the git tag first: wp.org's tags/X.Y.Z is created by
# the same `svn ci`, and Packagist and the GitHub release are pure consumers.
#
# So the order is inverted here. The SVN commit is the moment the release
# becomes real; the git tag records that it happened. Everything before it is
# reversible, and a failure at any point costs a rerun, not a version.
#
# The GitHub release is created as a DRAFT and only published at the end.
# Draft assets are not publicly downloadable — which is what would have
# contained the 1.25.0 security-report leak instead of exposing it.
#
# RESUMABILITY
#
# Each completed step is appended to .release-state-X.Y.Z.json. Re-running the
# same command skips what is already done rather than repeating it, so an
# interruption between "SVN committed" and "tag pushed" resolves by re-running.
#
# Usage:
#   scripts/publish-release.sh --version=1.26.0
#   scripts/publish-release.sh --version=1.26.0 --dry-run   # phases A-B only
#
set -euo pipefail

PLUGIN_SRC="${PLUGIN_SRC:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
PROJECT_ROOT="${PROJECT_ROOT:-$(cd "${PLUGIN_SRC}/.." && pwd)}"
SLUG="faz-cookie-manager"

VERSION=""; DRY_RUN=false
for arg in "$@"; do
    case "$arg" in
        --version=*) VERSION="${arg#--version=}" ;;
        --dry-run)   DRY_RUN=true ;;
        -h|--help)   sed -n '3,30p' "$0"; exit 0 ;;
        *) echo "Unknown arg: $arg" >&2; exit 1 ;;
    esac
done
[[ "${VERSION}" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "ERROR: --version=X.Y.Z required" >&2; exit 1; }

STATE="${PLUGIN_SRC}/.release-state-${VERSION}.json"
TAG="v${VERSION}"

red()   { printf '\033[31m%s\033[0m\n' "$*"; }
green() { printf '\033[32m%s\033[0m\n' "$*"; }
cyan()  { printf '\033[36m%s\033[0m\n' "$*"; }
bold()  { printf '\033[1m%s\033[0m\n' "$*"; }

release_state() {
    python3 "${PLUGIN_SRC}/scripts/release-state.py" "$@" --state "${STATE}" \
        --commit "${head_sha}" --project-root "${PROJECT_ROOT}" --version "${VERSION}"
}
done_step() { release_state check "$1"; }
mark_step() { release_state mark "$1"; }
die()        { red "FAIL: $*"; exit 1; }

# ═══════════════════════════ Phase A — preflight ═══════════════════════════
# Read-only and all-or-nothing. Nothing below this point should ever discover
# a problem that could have been found here.
cyan "═══ A. Preflight ═══"

branch="$(git -C "${PLUGIN_SRC}" rev-parse --abbrev-ref HEAD)"
[[ "${branch}" == "main" ]] || die "on branch ${branch}, expected main"
[[ -z "$(git -C "${PLUGIN_SRC}" status --porcelain)" ]] || die "working tree is dirty"

git -C "${PLUGIN_SRC}" fetch origin --quiet
head_sha="$(git -C "${PLUGIN_SRC}" rev-parse HEAD)"
[[ "${head_sha}" == "$(git -C "${PLUGIN_SRC}" rev-parse origin/main)" ]] \
    || die "HEAD is not pushed to origin/main"
green "  ✓ clean main, pushed (${head_sha:0:7})"

bash "${PLUGIN_SRC}/scripts/bump-version.sh" "${VERSION}" --check >/dev/null 2>&1 \
    || { bash "${PLUGIN_SRC}/scripts/bump-version.sh" "${VERSION}" --check; die "version/changelog checks failed"; }
green "  ✓ version consistent in 4 places; changelog entries present and under the cap"

# CI is a gate here, not advice. A red Plugin Check means wp.org review will
# reject what I am about to publish.
command -v gh >/dev/null 2>&1 || die "gh is required to verify CI"
release_state validate || die "release state validation failed"
# Require every expected check; an empty/partial response is not a green gate.
# For reruns, only the newest result for each name is authoritative.
# shellcheck disable=SC2016 # jq variables belong to jq, not the shell.
concl="$(gh api "repos/{owner}/{repo}/commits/${head_sha}/check-runs?per_page=100" \
    --jq '.check_runs | group_by(.name) | map(max_by(.id)) as $checks | ["Plugin Check (wp.org shape)", "Analyze (javascript-typescript)", "Quality", "Consent intent (chromium)", "Consent intent (firefox)", "Consent intent (webkit)"] | all(. as $name | any($checks[]; .name == $name and .status == "completed" and .conclusion == "success"))')" \
    || die "cannot read CI status; refusing publication"
[[ "${concl}" == "true" ]] || die "required CI checks are missing, pending or unsuccessful"
green "  ✓ all required CI checks passed on this commit"
EVIDENCE="${PROJECT_ROOT}/${SLUG}-${VERSION}-evidence.json"
python3 "${PLUGIN_SRC}/scripts/verify-release-evidence.py" "${EVIDENCE}" "${head_sha}" "${VERSION}" "${PROJECT_ROOT}" \
    || die "local release gates are incomplete or stale"


# Nothing may already exist under this version. Discovering a half-published
# version mid-flight is the state this script exists to prevent.
if git -C "${PLUGIN_SRC}" rev-parse "${TAG}" >/dev/null 2>&1 && ! done_step svn_committed; then
    die "tag ${TAG} already exists but SVN was not committed by this run — resolve by hand"
fi
if svn ls "https://plugins.svn.wordpress.org/${SLUG}/tags/${VERSION}" >/dev/null 2>&1 && ! done_step svn_committed; then
    die "wp.org already has tags/${VERSION}"
fi
green "  ✓ ${VERSION} is unpublished"

if [[ "${DRY_RUN}" == "true" ]]; then
    cyan "Dry run: stopping before any build or publish."
    exit 0
fi

# ═══════════════════ Phase B — build + draft release ═══════════════════════
# Reversible. Draft assets are private, so a leak here is not yet an incident.
cyan "═══ B. Build and stage a DRAFT release ═══"

if ! done_step built; then
    bash "${PLUGIN_SRC}/scripts/build-release.sh" --version="${VERSION}"
    mark_step built
fi
WPORG_ZIP="${PROJECT_ROOT}/${SLUG}-${VERSION}.zip"
FULL_ZIP="${PROJECT_ROOT}/${SLUG}-${VERSION}-full.zip"
CP_ZIP="${PROJECT_ROOT}/${SLUG}-v${VERSION}.zip"
for z in "${WPORG_ZIP}" "${FULL_ZIP}" "${CP_ZIP}"; do [[ -f "$z" ]] || die "missing build output: $z"; done
green "  ✓ three ZIPs built"
python3 "${PLUGIN_SRC}/scripts/verify-release-evidence.py" "${EVIDENCE}" "${head_sha}" "${VERSION}" "${PROJECT_ROOT}" \
    || die "rebuilt packages differ from the tested artifacts"

if ! done_step draft; then
    # Release notes come from this version's CHANGELOG.md section only. Passing
    # the whole file (as release.md once suggested) ships the entire history as
    # the release notes for every version.
    # Literal prefix match, NOT a dynamic regex. `awk -v v="## \\[1.28.0\\]"`
    # hands awk the STRING `## [1.28.0]`, and awk then compiles that as a regex
    # in which the brackets are a character class — so it matched nothing and
    # every release died here with "no CHANGELOG.md section". index() has no
    # regex semantics at all, so the version number cannot be re-interpreted.
    notes="$(awk -v hdr="## [${VERSION}]" 'index($0, hdr) == 1 {f=1; next} /^## \[/ {f=0} f' "${PLUGIN_SRC}/CHANGELOG.md")"
    [[ -n "${notes}" ]] || die "no CHANGELOG.md section for ${VERSION}"
    printf '%s\n' "${notes}" > "${PLUGIN_SRC}/.release-notes-${VERSION}.md"
    if draft_status="$(gh release view "${TAG}" --json isDraft --jq '.isDraft' 2>/dev/null)"; then
        [[ "${draft_status}" == "true" ]] || die "existing release is not a draft"
        gh release edit "${TAG}" --title "${TAG}" \
            --notes-file "${PLUGIN_SRC}/.release-notes-${VERSION}.md" --target "${head_sha}"
    else
        gh release create "${TAG}" --draft --title "${TAG}" \
            --notes-file "${PLUGIN_SRC}/.release-notes-${VERSION}.md" --target "${head_sha}"
    fi
    gh release upload "${TAG}" "${WPORG_ZIP}" "${FULL_ZIP}" "${CP_ZIP}" --clobber
    mark_step draft
fi
green "  ✓ draft release holds the three ZIPs (not publicly downloadable)"

# ═════════════════ Phase C/D — human gate on the SVN diff ══════════════════
# svn-release.sh keeps BOTH of its [y/N] gates. Every automated check above is
# an inventory check; the human is here for intent — "why does this release
# touch that file?" — which is the judgement that caught 1.20.0 and 1.25.0.
cyan "═══ C. SVN staging — review the diff, then confirm ═══"
bold "  The staging diff is the last line of defence. Read it."

if ! done_step svn_committed; then
    bash "${PLUGIN_SRC}/scripts/svn-release.sh" --version="${VERSION}"
    # A successful child exit alone does not prove a release was committed.
    svn ls "https://plugins.svn.wordpress.org/${SLUG}/tags/${VERSION}" >/dev/null 2>&1 \
        || die "SVN tag ${VERSION} is absent; refusing to record or publish the release"
    mark_step svn_committed
    green "  ✓ published to wordpress.org"
fi

# ═══════════════════ Phase E — irreversible, in order ══════════════════════
# The release is real now. The tag records that; it no longer risks anything.
cyan "═══ D. Record the release ═══"

if ! done_step tagged; then
    git -C "${PLUGIN_SRC}" tag -a "${TAG}" -m "${TAG}" 2>/dev/null || true
    git -C "${PLUGIN_SRC}" push origin "${TAG}"
    mark_step tagged
fi
green "  ✓ ${TAG} pushed (Packagist freezes it now — the release already exists)"

if ! done_step published; then
    gh release edit "${TAG}" --draft=false
    mark_step published
fi
green "  ✓ GitHub release published"

# ════════════════════ Phase F — post-publish verification ══════════════════
cyan "═══ E. Verify what the world sees ═══"

remote_tag_files="$(svn ls -R "https://plugins.svn.wordpress.org/${SLUG}/tags/${VERSION}" 2>/dev/null | grep -v '/$' | LC_ALL=C sort -u | wc -l | tr -d ' ')"
zip_files="$(unzip -Z1 "${WPORG_ZIP}" | sed "s#^${SLUG}/##" | grep -v '/$' | grep -v '^$' | LC_ALL=C sort -u | wc -l | tr -d ' ')"
if [[ "${remote_tag_files}" == "${zip_files}" ]]; then
    green "  ✓ wp.org tag matches the ZIP (${zip_files} files)"
else
    red "  ! wp.org tag has ${remote_tag_files} files, ZIP has ${zip_files} — investigate"
fi

cyan "  waiting for wp.org to serve ${VERSION} (up to 30 min)…"
for _ in $(seq 1 60); do
    live="$(curl -s "https://api.wordpress.org/plugins/info/1.0/${SLUG}.json" | sed -n 's/.*"version":"\([^"]*\)".*/\1/p' | head -1)"
    [[ "${live}" == "${VERSION}" ]] && break
    sleep 30
done
if [[ "${live:-}" == "${VERSION}" ]]; then
    green "  ✓ wp.org serves ${VERSION}"
else
    red "  ! wp.org still serves ${live:-unknown}"
fi

# ── F. The release write-up ──────────────────────────────────────────────
# Publishing the article is the maintainer's own blog tooling and does not
# live in this repository. When FAZ_RELEASE_POST_CMD (default
# ~/repos/faz-release-tools/publish-release-post.sh) is executable it is
# called with --version and --content; otherwise this step only says so.
# Deliberately AFTER the SVN commit, and never fatal: a blog post is not worth
# failing a published release over.
cyan "═══ F. Release write-up ═══"
# HOME can be unset (cron, a bare CI shell); under `set -u` that must not stop
# the script here, after the release is already public.
POST_CMD="${FAZ_RELEASE_POST_CMD:-${HOME:-}/repos/faz-release-tools/publish-release-post.sh}"
POST_PUBLISHED=false
POST_BODY="${PLUGIN_SRC}/docs/releases/${VERSION}.html"
[[ -f "${POST_BODY}" ]] || POST_BODY="${PLUGIN_SRC}/.release-post-${VERSION}.html"
if [[ ! -f "${POST_BODY}" ]]; then
    red "  ! no ${POST_BODY} — no article was published for ${VERSION}."
elif [[ ! -x "${POST_CMD}" ]]; then
    red "  ! no write-up publisher at ${POST_CMD} — skipped (set FAZ_RELEASE_POST_CMD)."
elif PLUGIN_SRC="${PLUGIN_SRC}" "${POST_CMD}" --version="${VERSION}" --content="${POST_BODY}"; then
    POST_PUBLISHED=true
    green "  ✓ write-up published; source retained"
else
    red "  ! the write-up did not publish — the release itself is fine."
    # Quoted, so the printed line can be pasted even when a path has spaces.
    red "    Retry: $(printf '%q ' "PLUGIN_SRC=${PLUGIN_SRC}" "${POST_CMD}" "--version=${VERSION}" "--content=${POST_BODY}")"
fi

rm -f "${PLUGIN_SRC}/.release-notes-${VERSION}.md"
echo
bold "Published ${VERSION}."
echo "Remaining manual steps — these are not automatable:"
# No credential rotation here, deliberately. svn commits through the macOS
# Keychain: no password in argv, in the environment or in any log, so nothing
# was exposed and there is nothing to rotate. release.md §6a has the evidence,
# and the only cases that still warrant a new Application Password are a real
# exposure or a new machine. Rotating on a calendar costs a re-authentication
# mid-publish and buys nothing.
# The command is automated but not self-contained: the config's globalSetup
# logs into the local test site and asserts its prerequisites before any
# browser opens, so nginx + the faz-test stack must be up, and the -c path is
# relative to the repo. Say both, rather than printing a line that fails at the
# login step with an error that looks like Playground's fault.
echo "  • Smoke-test in Playground — automated and headless, ~12s."
echo "    Needs the local e2e stack up (nginx on 127.0.0.1:9998), since globalSetup logs in first:"
echo "      cd ${PLUGIN_SRC} && RUN_PLAYGROUND_TEST=1 npx playwright test \\"
echo "        -c tests/e2e/playwright.config.ts tests/e2e/specs/playground-compat.spec.ts --retries=0"
echo "  • Eyeball https://wordpress.org/plugins/${SLUG}/ once the directory page updates."
if [[ "${POST_PUBLISHED}" == "true" ]]; then
    echo "  • Read the write-up back — it is public the moment it is created."
fi
echo
echo "State file kept at ${STATE} — delete it once you are satisfied."
