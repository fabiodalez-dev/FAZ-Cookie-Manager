#!/usr/bin/env bash
#
# publish-release-post.sh — publish the release write-up on fabiodalez.it.
#
# Every release gets an article in the FAZ category: what the release fixes,
# what I ran into on the way, and what I did about it. The changelog says
# WHAT changed; the article is where the reasoning lives, and it is the only
# artefact of a release a human actually reads.
#
# fabiodalez.it is no longer WordPress. Since December 2026 it is an EmDash
# site (Astro + SQLite) in ~/fdz-live on the same host, and the server process
# reads data/emdash.db on every request: a post written there is live at once,
# with no build. The writing is done by scripts/blog/emdash-release-post.mjs,
# copied into the site and run from its root, because it needs the site's own
# node_modules. This script is the local half: screenshot, upload, backup, run.
#
# Usage:
#   scripts/publish-release-post.sh --version=1.28.0 \
#       --content=/path/to/article.html \
#       [--title="…"] [--screenshot=/path/shot.png] [--status=publish|draft] \
#       [--dry-run]
#
# --content is REQUIRED and holds the article body as classic HTML (<h2>, <p>,
#   <blockquote>). It is written per release rather than generated, because
#   what I ran into cannot be derived from a diff: only whoever lived the
#   release knows which wrong turns were worth recording. It is converted to
#   EmDash's Portable Text on the server.
# --screenshot defaults to a fresh capture of the consent banner via
#   capture-release-screenshot.mjs. Passing --screenshot= (empty) skips the
#   image entirely; the post then has no featured image, which is a visible
#   regression on the blog and should be deliberate.
# --dry-run uploads to a temporary directory and runs the converter in preview
#   mode: it reports what would be created and writes nothing to the site.
#
# Publishing is idempotent per version: if a post whose slug is
# faz-cookie-manager-<version> exists (even in the trash), the server side
# refuses rather than creating a twin. Re-running after a failure is safe.
# Before writing, the database is backed up next to it as
# data/emdash.db.before-faz-<version>-<epoch ms>.sqlite, the site's convention.
#
set -euo pipefail

PLUGIN_SRC="${PLUGIN_SRC:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
SSH_HOST="${FAZ_BLOG_SSH_HOST:-fabiodalez.it}"
SITE_DIR="${FAZ_BLOG_SITE_DIR:-fdz-live}"            # relative to the remote home
NODE_BIN="${FAZ_BLOG_NODE_BIN:-\$HOME/.nvm/versions/node/v24.13.0/bin}"
SITE_URL="${FAZ_BLOG_URL:-https://fabiodalez.it}"

VERSION=""; CONTENT=""; TITLE=""; STATUS="publish"; DRY_RUN=false
SCREENSHOT="__auto__"

for arg in "$@"; do
    case "${arg}" in
        --version=*)    VERSION="${arg#--version=}" ;;
        --content=*)    CONTENT="${arg#--content=}" ;;
        --title=*)      TITLE="${arg#--title=}" ;;
        --screenshot=*) SCREENSHOT="${arg#--screenshot=}" ;;
        --status=*)     STATUS="${arg#--status=}" ;;
        --dry-run)      DRY_RUN=true ;;
        *) echo "ERROR: unknown argument '${arg}'" >&2; exit 1 ;;
    esac
done

red()   { printf '\033[31m%s\033[0m\n' "$*"; }
green() { printf '\033[32m%s\033[0m\n' "$*"; }
cyan()  { printf '\033[36m%s\033[0m\n' "$*"; }
die()   { red "FAIL: $*"; exit 1; }

[[ "${VERSION}" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "--version=X.Y.Z required"
[[ "${STATUS}" == "publish" || "${STATUS}" == "draft" ]] || die "--status must be publish or draft"
[[ -n "${CONTENT}" ]] || die "--content=<file.html> required — see the header of this script for why it is not generated"
[[ -f "${CONTENT}" ]] || die "content file not found: ${CONTENT}"
[[ -s "${CONTENT}" ]] || die "content file is empty: ${CONTENT}"
WRITER="${PLUGIN_SRC}/scripts/blog/emdash-release-post.mjs"
[[ -f "${WRITER}" ]] || die "missing ${WRITER}"

SLUG="faz-cookie-manager-${VERSION//./-}"

# The login shell on the host prints nvm's help on every ssh command, so
# commands run under a non-login `bash -c` with an explicit PATH, and their
# output is read after a marker.
remote() {
    # shellcheck disable=SC2029 # the command is built here, from our own values
    ssh -o BatchMode=yes "${SSH_HOST}" "bash --noprofile --norc -c $(printf '%q' "export PATH=${NODE_BIN}:/usr/bin:/bin; cd \"\$HOME/${SITE_DIR}\" && echo __FAZ__ && $1")" \
        | sed -n '/^__FAZ__$/,$p' | sed '1d'
}

cyan "═══ Preflight ═══"
ssh -o BatchMode=yes -o ConnectTimeout=10 "${SSH_HOST}" true >/dev/null 2>&1 \
    || die "cannot reach ${SSH_HOST} over ssh"
CHECK="$(remote 'test -f data/emdash.db && test -d node_modules/emdash && node --version' 2>/dev/null || true)"
[[ "${CHECK}" == v* ]] || die "no EmDash site with node at ${SSH_HOST}:~/${SITE_DIR}"
green "  ✓ ${SSH_HOST}:~/${SITE_DIR} is an EmDash site (node ${CHECK})"

# ── Screenshot ───────────────────────────────────────────────────────────
SHOT=""
if [[ "${SCREENSHOT}" == "__auto__" ]]; then
    cyan "═══ Capturing the banner ═══"
    SHOT="$(mktemp -d)/faz-release-${VERSION}.png"
    node "${PLUGIN_SRC}/scripts/capture-release-screenshot.mjs" --out="${SHOT}" >/dev/null \
        || die "screenshot capture failed — is the local test site up on 127.0.0.1:9998?"
    green "  ✓ captured ${SHOT} ($(du -h "${SHOT}" | cut -f1))"
elif [[ -n "${SCREENSHOT}" ]]; then
    [[ -f "${SCREENSHOT}" ]] || die "screenshot not found: ${SCREENSHOT}"
    SHOT="${SCREENSHOT}"
    green "  ✓ using ${SHOT}"
else
    red "  ! no screenshot — the post will have no featured image"
fi

# ── Upload ───────────────────────────────────────────────────────────────
# mktemp on the far side, not a path built from the version and our PID: on a
# shared host that name is guessable and could be pre-created or symlinked.
REMOTE_TMP="$(remote 'mktemp -d /tmp/faz-release.XXXXXXXX' | tail -1)"
[[ "${REMOTE_TMP}" == /tmp/faz-release.* ]] || die "could not create a remote temporary directory"
# shellcheck disable=SC2064 # expand REMOTE_TMP now: the trap must survive the var going out of scope
trap "ssh -o BatchMode=yes '${SSH_HOST}' 'rm -rf ${REMOTE_TMP}' >/dev/null 2>&1 || true" EXIT

scp -q "${CONTENT}" "${SSH_HOST}:${REMOTE_TMP}/body.html"
scp -q "${WRITER}" "${SSH_HOST}:${SITE_DIR}/scripts/faz-release-post.mjs"
ARGS="--version=${VERSION} --html=${REMOTE_TMP}/body.html"
if [[ -n "${SHOT}" ]]; then
    scp -q "${SHOT}" "${SSH_HOST}:${REMOTE_TMP}/shot.png"
    ARGS+=" --image=${REMOTE_TMP}/shot.png"
fi
[[ -n "${TITLE}" ]] && ARGS+=" --title=$(printf '%q' "${TITLE}")"
[[ "${STATUS}" == "draft" ]] && ARGS+=" --draft"

if [[ "${DRY_RUN}" == "true" ]]; then
    cyan "═══ Dry run ═══"
    remote "node --no-warnings scripts/faz-release-post.mjs ${ARGS}" || die "preview failed"
    green "Nothing was published."
    exit 0
fi

# ── Backup, then write ───────────────────────────────────────────────────
cyan "═══ Creating the post ═══"
BACKUP="data/emdash.db.before-faz-${VERSION}-$(date +%s%3N).sqlite"
remote "sqlite3 data/emdash.db \".backup ${BACKUP}\" && test -s ${BACKUP}" >/dev/null \
    || die "could not back up the site database"
green "  ✓ database backed up to ~/${SITE_DIR}/${BACKUP}"
OUT="$(remote "node --no-warnings scripts/faz-release-post.mjs ${ARGS} --apply" 2>&1)" || { echo "${OUT}"; die "post creation failed"; }
echo "${OUT}" | sed 's/^/  /'
grep -q '^CREATED ' <<<"${OUT}" || die "the writer did not report a created post"

URL="${SITE_URL}/faz/${SLUG}/"
if [[ "${STATUS}" == "publish" ]]; then
    CODE="$(curl -s -o /dev/null -w '%{http_code}' "${URL}")"
    [[ "${CODE}" == "200" ]] || die "the post was created but ${URL} answers ${CODE}"
fi
green "════════════════════════════════════════════════════════════════════"
green "  ✓ ${STATUS} — ${URL}"
green "════════════════════════════════════════════════════════════════════"
