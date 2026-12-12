#!/usr/bin/env bash
# Verify a release ZIP on a disposable database, never uninstall on the reference site.
set -euo pipefail
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ZIP="${1:?usage: WP_PATH=reference scripts/test-release-install.sh package.zip previous-version}"
PREVIOUS="${2:?previous published version is required}"
SOURCE_WP="${WP_PATH:?WP_PATH must identify the reference WordPress}"
[[ -f "$SOURCE_WP/wp-config.php" && -f "$ZIP" ]] || exit 2
ZIP="$(cd "$(dirname "$ZIP")" && pwd)/$(basename "$ZIP")"
# macOS keeps /tmp behind the /private/tmp symlink; elsewhere /tmp is real.
TMP_ROOT=/private/tmp
[ -d "$TMP_ROOT" ] || TMP_ROOT=/tmp
RUN_DIR="$(mktemp -d "${TMP_ROOT}/faz-install-gate.XXXXXX")"
WP_DIR="$RUN_DIR/wordpress"
DB_NAME="faz_install_gate_$(date +%s)_${RANDOM}"
PORT="${FAZ_INSTALL_PORT:-10002}"
URL="http://127.0.0.1:${PORT}"
SERVER_PID=""
cleanup() {
    if [[ -n "$SERVER_PID" ]]; then
        kill "$SERVER_PID" >/dev/null 2>&1 || true
        wait "$SERVER_PID" >/dev/null 2>&1 || true
    fi
    # Under set -e a failing DROP (MySQL down, credentials rotated) would abort
    # cleanup here and leave a full WordPress copy behind on every such run.
    # Report it and still remove the directory: one failure must not accumulate.
    wp --path="$SOURCE_WP" db query "DROP DATABASE IF EXISTS \`${DB_NAME}\`" >/dev/null \
        || echo "cleanup: could not drop ${DB_NAME}; remove it by hand" >&2
    case "$RUN_DIR" in "${TMP_ROOT}"/faz-install-gate.*) rm -rf -- "$RUN_DIR" ;; esac
}
trap cleanup EXIT
if curl -fsS --max-time 1 "$URL/" >/dev/null 2>&1; then
    echo "Port $PORT is already serving a site; choose FAZ_INSTALL_PORT" >&2
    exit 2
fi
echo "Commit: $(git -C "$REPO" rev-parse HEAD)"
shasum -a 256 "$ZIP"
mkdir -p "$WP_DIR/wp-content/themes"
rsync -a --exclude=wp-content "$SOURCE_WP/" "$WP_DIR/"
rsync -a "$SOURCE_WP/wp-content/themes/" "$WP_DIR/wp-content/themes/"
wp --path="$SOURCE_WP" db query "CREATE DATABASE \`${DB_NAME}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci" >/dev/null
wp --path="$WP_DIR" config set DB_NAME "$DB_NAME" --quiet
for constant in MULTISITE SUBDOMAIN_INSTALL DOMAIN_CURRENT_SITE PATH_CURRENT_SITE SITE_ID_CURRENT_SITE BLOG_ID_CURRENT_SITE WP_HOME WP_SITEURL; do
    wp --path="$WP_DIR" config delete "$constant" --quiet >/dev/null 2>&1 || true
done
wp --path="$WP_DIR" config set WP_DEBUG true --raw --quiet
wp --path="$WP_DIR" config set WP_DEBUG_LOG true --raw --quiet
wp --path="$WP_DIR" config set WP_DEBUG_DISPLAY false --raw --quiet
install_core() {
    wp --path="$WP_DIR" core install --url="$URL" --title='FAZ install gate' --admin_user=admin --admin_password=admin --admin_email=admin@example.test --skip-email --quiet
    wp --path="$WP_DIR" option update permalink_structure '/%postname%/' --quiet
}
install_core
# WP-CLI cannot invalidate the separate HTTP process opcode cache after
# replacing plugin files. Test the deployed version immediately, without the
# built-in server serving old opcodes during opcache.revalidate_freq.
php -d opcache.enable=0 -S "127.0.0.1:${PORT}" -t "$WP_DIR" "$REPO/tests/e2e/fixtures/multisite-router.php" >"$RUN_DIR/server.log" 2>&1 &
SERVER_PID=$!
for _ in $(seq 1 40); do
    curl -fsS "$URL/wp-login.php" >/dev/null 2>&1 && break
    sleep 0.25
done
kill -0 "$SERVER_PID"
# Visiting the old admin settles first-activation markers before the snapshot;
# visiting the new admin dispatches the actual upgrade migrations.
visit_admin() {
    curl -fsS -c "$RUN_DIR/admin-cookies.txt" "$URL/wp-login.php" >/dev/null
    curl -fsSL -c "$RUN_DIR/admin-cookies.txt" -b "$RUN_DIR/admin-cookies.txt" \
        --data-urlencode 'log=admin' --data-urlencode 'pwd=admin' \
        --data-urlencode 'testcookie=1' --data-urlencode "redirect_to=$URL/wp-admin/index.php" \
        "$URL/wp-login.php" > "$RUN_DIR/admin.html"
    grep -q 'id="wpbody-content"' "$RUN_DIR/admin.html"
}
verify_http() {
    curl -fsS "$URL/" > "$RUN_DIR/front.html"
    grep -q '_fazConfig' "$RUN_DIR/front.html"
    curl -fsS "$URL/wp-json/faz/v1/" > "$RUN_DIR/rest.json"
    if [[ -f "$WP_DIR/wp-content/debug.log" ]] && grep -qi 'Fatal error' "$WP_DIR/wp-content/debug.log"; then
        echo 'Fatal error found in isolated WordPress log' >&2
        exit 1
    fi
    echo 'HTTP: frontend + config and FAZ REST passed; no PHP fatal'
}
# shellcheck disable=SC2016 # PHP variables must reach wp eval literally.
wp --path="$WP_DIR" eval '
global $wpdb;
if ($wpdb->get_var("SHOW TABLES LIKE \"{$wpdb->prefix}faz_%\"") || $wpdb->get_var("SELECT option_name FROM {$wpdb->options} WHERE option_name LIKE \"faz_%\" LIMIT 1")) { throw new Exception("Not a clean install"); }
echo "CLEAN: no FAZ tables or options\n";
'
wp --path="$WP_DIR" plugin install "$ZIP" --activate --quiet
# shellcheck disable=SC2016 # PHP variables must reach wp eval literally.
wp --path="$WP_DIR" eval '
global $wpdb;
$tables = $wpdb->get_col("SHOW TABLES LIKE \"{$wpdb->prefix}faz_%\"");
$categories = (int)$wpdb->get_var("SELECT COUNT(*) FROM {$wpdb->prefix}faz_cookie_categories");
$banners = (int)$wpdb->get_var("SELECT COUNT(*) FROM {$wpdb->prefix}faz_banners");
if (count($tables)!==6 || $categories!==7 || $banners!==2) { throw new Exception("Fresh-install schema mismatch"); }
echo "INSTALL: ".FAZ_VERSION."; 6 tables, 7 categories, 2 banners\n";
'
VERSION="$(wp --path="$WP_DIR" plugin get faz-cookie-manager --field=version)"
verify_http
echo 'INSTALL PASSED'

# The migration this gate exercises is the one the NEW version introduces. A
# migration is one-time by design, so an older one — the legacy Functional
# sale/share reset of 1.31.0, checked here for that release — no longer runs
# when the previous version already applied it, and asserting on it would fail
# for the right reason. Update the seed and the assertion below each time a
# release adds a migration; unit tests keep covering the older ones.
#
# 1.33.0 adds no migration of its own, so the newest one this gate can still
# watch run is the Sourcebuster move of 1.32.0. Whether it runs depends entirely
# on where the upgrade starts from: a one-shot that the previous version already
# applied is correctly skipped, and asserting that it happens again fails for the
# right reason. So decide here, from $PREVIOUS, which of the two contracts to
# hold the upgrade to — the migration performing its move, or the one-shot
# staying done and leaving the rows alone. Asserting nothing in the second case
# would be worse than either: it is the case every existing 1.32.x install is in.
#
# The cookie text and Divi migrations also run once. Seed legacy text only
# when its marker is absent. The Divi probe starts in Uncategorized either
# way, so an already-applied migration has to leave that deliberate choice.
#
# 1.41.0 adds two more. Necessary_Review lists the necessary rows nothing
# confirms and must change none of them, and the disclosure refresh gained a
# second revision for the Turkish Necessary text, so a site that already ran the
# first one has to get it while a text the administrator wrote stays. The seed
# only fits a previous version older than 1.41.0: from there on both are done,
# and the assertion becomes "stays done".
if [ "$PREVIOUS" = "1.32.0" ] || [ "$(printf '%s\n' "$PREVIOUS" "1.32.0" | sort -V | head -1)" = "1.32.0" ]; then
    SOURCEBUSTER_ALREADY_APPLIED=1
else
    SOURCEBUSTER_ALREADY_APPLIED=0
fi
if [ "$SOURCEBUSTER_ALREADY_APPLIED" = "1" ]; then
    echo "UPGRADE: previous ${PREVIOUS} already applied the Sourcebuster one-shot; asserting it stays done and moves nothing"
else
    echo "UPGRADE: previous ${PREVIOUS} predates the Sourcebuster one-shot; asserting it runs and reports"
fi

# Start the upgrade on a second clean database state, so no new-version
# migration markers can leak into the previous-version installation.
wp --path="$WP_DIR" db reset --yes --quiet
install_core
wp --path="$WP_DIR" plugin install faz-cookie-manager --version="$PREVIOUS" --force --activate --quiet
visit_admin
# shellcheck disable=SC2016 # PHP variables must reach wp eval literally.
wp --path="$WP_DIR" eval '
global $wpdb;
$wpdb->insert($wpdb->prefix."faz_cookies", array("name"=>"faz_upgrade_probe","slug"=>"faz-upgrade-probe","domain"=>"probe.test","category"=>1,"type"=>"HTTP","discovered"=>1));
if (!$wpdb->insert_id) { throw new Exception("Probe insert failed"); }
update_option("faz_audit_keep", array("value"=>"must survive"));
$wpdb->query("UPDATE {$wpdb->prefix}faz_cookie_categories SET sell_personal_data=1, share_personal_data=1, date_modified=\"2026-09-01 00:00:00\" WHERE slug=\"functional\"");
$analytics = (int)$wpdb->get_var("SELECT category_id FROM {$wpdb->prefix}faz_cookie_categories WHERE slug=\"analytics\"");
if (!$analytics) { throw new Exception("No analytics category to seed"); }
$wpdb->insert($wpdb->prefix."faz_cookies", array("name"=>"sbjs_current","slug"=>"sbjs-current","domain"=>"probe.test","category"=>$analytics,"type"=>"HTTP","discovered"=>1,"date_created"=>"2026-09-01 00:00:00","date_modified"=>"2026-09-01 00:00:00"));
$wpdb->insert($wpdb->prefix."faz_cookies", array("name"=>"sbjs_udata","slug"=>"sbjs-udata","domain"=>"probe.test","category"=>$analytics,"type"=>"HTTP","discovered"=>1,"date_created"=>"2026-09-01 00:00:00","date_modified"=>"2026-09-02 10:00:00"));
$q = chr(39);
$description = "It".$q."s C:\\temp";
$duration = "a visitor".$q."s session";
if (!get_option("faz_cookie_text_unslashed_done")) {
    $description = addslashes($description);
    $duration = addslashes($duration);
}
$wpdb->insert($wpdb->prefix."faz_cookies", array("name"=>"faz_unslash_probe","slug"=>"faz-unslash-probe","domain"=>"probe.test","category"=>$analytics,"type"=>"HTTP","discovered"=>1,"description"=>wp_json_encode(array("en"=>$description)),"duration"=>wp_json_encode(array("en"=>$duration))));
if (!$wpdb->insert_id) { throw new Exception("Unslash probe insert failed"); }
$uncategorized = (int)$wpdb->get_var("SELECT category_id FROM {$wpdb->prefix}faz_cookie_categories WHERE slug=\"uncategorized\"");
$functional = (int)$wpdb->get_var("SELECT category_id FROM {$wpdb->prefix}faz_cookie_categories WHERE slug=\"functional\"");
if (!$uncategorized || !$functional) { throw new Exception("No uncategorized/functional category to seed"); }
$wpdb->insert($wpdb->prefix."faz_cookies", array("name"=>"et-saved-post-42-bb","slug"=>"et-saved-post-42-bb","domain"=>"probe.test","category"=>$uncategorized,"type"=>"HTTP","discovered"=>1));
$wpdb->insert($wpdb->prefix."faz_cookies", array("name"=>"et-editing-post-43","slug"=>"et-editing-post-43","domain"=>"probe.test","category"=>$functional,"type"=>"HTTP","discovered"=>1));
$necessary = $wpdb->get_row("SELECT category_id, description FROM {$wpdb->prefix}faz_cookie_categories WHERE slug=\"necessary\"", ARRAY_A);
if (!$necessary) { throw new Exception("No necessary category to seed"); }
$wpdb->insert($wpdb->prefix."faz_cookies", array("name"=>"faz_unconfirmed_necessary_probe","slug"=>"faz-unconfirmed-necessary-probe","domain"=>"probe.test","category"=>(int)$necessary["category_id"],"type"=>"HTTP","discovered"=>1));
if (!$wpdb->insert_id) { throw new Exception("Necessary review probe insert failed"); }
$texts = json_decode((string)$necessary["description"], true);
$texts = is_array($texts) ? $texts : array("en"=>(string)$necessary["description"]);
$texts["tr"] = "<p>Web sitesinin güvenli ve düzgün şekilde çalışması için zorunlu olan çerezlerdir. Bu çerezler, oturum yönetimi, güvenlik ve temel işlevlerin sağlanması amacıyla kullanılır. Bu çerezlerin işlevleri olmadan site düzgün çalışmayabilir.</p>";
$texts["it"] = "<p>Testo scritto dal gestore.</p>";
$wpdb->update($wpdb->prefix."faz_cookie_categories", array("description"=>wp_json_encode($texts)), array("category_id"=>(int)$necessary["category_id"]));
echo "UPGRADE: previous version ".FAZ_VERSION."; probe, intentional option, two Sourcebuster rows, a cookie text probe, two Divi editor rows, an unconfirmed necessary row and the stock Turkish Necessary text inserted\n";
'
wp --path="$WP_DIR" option list --search='faz_*' --field=option_name > "$RUN_DIR/options-before.txt"
DIVI_ALREADY_APPLIED="$(wp --path="$WP_DIR" eval 'echo (int) (bool) get_option("faz_move_divi_editor_internal_done");')"
REVIEW_ALREADY_APPLIED="$(wp --path="$WP_DIR" eval 'echo (int) (bool) get_option("faz_necessary_review_done");')"
DISCLOSURE_REVISION_BEFORE="$(wp --path="$WP_DIR" eval 'echo (int) get_option("faz_necessary_disclosure_text_done");')"
: > "$WP_DIR/wp-content/debug.log"
wp --path="$WP_DIR" plugin install "$ZIP" --force --quiet
visit_admin

# shellcheck disable=SC2016 # PHP variables must reach wp eval literally.
SOURCEBUSTER_ALREADY_APPLIED="$SOURCEBUSTER_ALREADY_APPLIED" DIVI_ALREADY_APPLIED="$DIVI_ALREADY_APPLIED" REVIEW_ALREADY_APPLIED="$REVIEW_ALREADY_APPLIED" DISCLOSURE_REVISION_BEFORE="$DISCLOSURE_REVISION_BEFORE" wp --path="$WP_DIR" eval '
global $wpdb;
$probe = (int)$wpdb->get_var("SELECT COUNT(*) FROM {$wpdb->prefix}faz_cookies WHERE slug=\"faz-upgrade-probe\"");
$cats = (int)$wpdb->get_var("SELECT COUNT(*) FROM {$wpdb->prefix}faz_cookie_categories");
$banners = (int)$wpdb->get_var("SELECT COUNT(*) FROM {$wpdb->prefix}faz_banners");
if ($probe!==1 || $cats!==7 || $banners!==2 || get_option("faz_audit_keep")!==array("value"=>"must survive")) { throw new Exception("Upgrade lost data"); }
$marketing = (int)$wpdb->get_var("SELECT category_id FROM {$wpdb->prefix}faz_cookie_categories WHERE slug=\"marketing\"");
$analytics = (int)$wpdb->get_var("SELECT category_id FROM {$wpdb->prefix}faz_cookie_categories WHERE slug=\"analytics\"");
$scanned = (int)$wpdb->get_var("SELECT category FROM {$wpdb->prefix}faz_cookies WHERE slug=\"sbjs-current\"");
$edited = (int)$wpdb->get_var("SELECT category FROM {$wpdb->prefix}faz_cookies WHERE slug=\"sbjs-udata\"");
$notice = get_option("faz_sourcebuster_marketing_notice");
$already = (int) getenv("SOURCEBUSTER_ALREADY_APPLIED");
if ($already) {
    // The previous version already ran the one-shot. The contract is that it
    // stays done and does NOT touch these rows again: a migration that re-ran
    // would silently reclassify cookies an administrator may have since moved
    // on purpose. This is the path every existing 1.32.x install takes.
    if (!get_option("faz_move_sourcebuster_marketing_done")) { throw new Exception("One-shot marker lost on upgrade"); }
    if ($scanned!==$analytics || $edited!==$analytics) { throw new Exception("An already-applied migration moved rows again"); }
} elseif ($scanned!==$marketing || $edited!==$analytics || !get_option("faz_move_sourcebuster_marketing_done") || !is_array($notice) || (int)$notice["moved"]<1 || (int)$notice["kept"]<1) {
    throw new Exception("Migration or notice missing");
}
$wpdb->query($wpdb->prepare("UPDATE {$wpdb->prefix}faz_cookies SET category=%d WHERE slug=\"sbjs-current\"", $analytics));
\FazCookie\Includes\Activator::move_sourcebuster_to_marketing();
if ((int)$wpdb->get_var("SELECT category FROM {$wpdb->prefix}faz_cookies WHERE slug=\"sbjs-current\"")!==$analytics) { throw new Exception("Migration ran twice"); }
$row = $wpdb->get_row("SELECT description, duration FROM {$wpdb->prefix}faz_cookies WHERE slug=\"faz-unslash-probe\"", ARRAY_A);
$desc = is_array($row) ? json_decode((string)$row["description"], true) : null;
$dur = is_array($row) ? json_decode((string)$row["duration"], true) : null;
$q = chr(39);
if (!get_option("faz_cookie_text_unslashed_done") || !is_array($desc) || ($desc["en"] ?? null) !== "It".$q."s C:\\temp" || !is_array($dur) || ($dur["en"] ?? null) !== "a visitor".$q."s session") { throw new Exception("Cookie text unslash missing: ".wp_json_encode($row)); }
\FazCookie\Includes\Activator::unslash_cookie_text();
if ((string)$wpdb->get_var("SELECT description FROM {$wpdb->prefix}faz_cookies WHERE slug=\"faz-unslash-probe\"") !== (string)$row["description"]) { throw new Exception("Cookie text unslash ran twice"); }
$internal = (int)$wpdb->get_var("SELECT category_id FROM {$wpdb->prefix}faz_cookie_categories WHERE slug=\"wordpress-internal\"");
$functional = (int)$wpdb->get_var("SELECT category_id FROM {$wpdb->prefix}faz_cookie_categories WHERE slug=\"functional\"");
$divi = (int)$wpdb->get_var("SELECT category FROM {$wpdb->prefix}faz_cookies WHERE slug=\"et-saved-post-42-bb\"");
$kept = (int)$wpdb->get_var("SELECT category FROM {$wpdb->prefix}faz_cookies WHERE slug=\"et-editing-post-43\"");
$expected_divi = (int) getenv("DIVI_ALREADY_APPLIED")
    ? (int)$wpdb->get_var("SELECT category_id FROM {$wpdb->prefix}faz_cookie_categories WHERE slug=\"uncategorized\"")
    : $internal;
if (!$expected_divi || $divi!==$expected_divi || $kept!==$functional || !get_option("faz_move_divi_editor_internal_done")) { throw new Exception("Divi editor migration state differs (expected=$expected_divi, actual=$divi, kept=$kept)"); }
$necessary = $wpdb->get_row("SELECT category_id, description FROM {$wpdb->prefix}faz_cookie_categories WHERE slug=\"necessary\"", ARRAY_A);
$review_row = $wpdb->get_row("SELECT cookie_id, category FROM {$wpdb->prefix}faz_cookies WHERE slug=\"faz-unconfirmed-necessary-probe\"", ARRAY_A);
if (!$necessary || !$review_row || (int)$review_row["category"] !== (int)$necessary["category_id"]) { throw new Exception("The necessary review changed the row it only has to list"); }
$review = get_option("faz_necessary_review", false);
$listed = is_array($review) && in_array((int)$review_row["cookie_id"], array_map("intval", wp_list_pluck((array)($review["items"] ?? array()), "id")), true);
if (!get_option("faz_necessary_review_done") || (!(int)getenv("REVIEW_ALREADY_APPLIED") && !$listed)) { throw new Exception("Necessary review list missing the probe: ".wp_json_encode($review)); }
$texts = json_decode((string)$necessary["description"], true);
$refreshed = is_array($texts) && false !== strpos((string)($texts["tr"] ?? ""), "rastgele bir onay kimliği");
$expect_refresh = (int)getenv("DISCLOSURE_REVISION_BEFORE") < \FazCookie\Includes\Activator::DISCLOSURE_TEXT_REVISION;
if ((int)get_option("faz_necessary_disclosure_text_done") !== \FazCookie\Includes\Activator::DISCLOSURE_TEXT_REVISION || $refreshed !== $expect_refresh || ($texts["it"] ?? null) !== "<p>Testo scritto dal gestore.</p>") { throw new Exception("Disclosure text revision differs: ".wp_json_encode($texts, JSON_UNESCAPED_UNICODE)); }
echo "UPGRADE: ".FAZ_VERSION."; probe, categories, banners and custom option preserved; Sourcebuster migration + notice + one-shot, cookie text unslash (once), Divi editor move, necessary review list and Turkish disclosure text passed\n";
'
[[ "$(wp --path="$WP_DIR" plugin get faz-cookie-manager --field=version)" == "$VERSION" ]]
wp --path="$WP_DIR" option list --search='faz_*' --field=option_name > "$RUN_DIR/options-after.txt"
python3 - "$RUN_DIR/options-before.txt" "$RUN_DIR/options-after.txt" <<'PYOPTIONS'
import sys
from pathlib import Path
before, after = (set(Path(p).read_text().splitlines()) for p in sys.argv[1:])
assert before <= after, f"Upgrade removed options: {sorted(before - after)}"
print('UPGRADE: all previous FAZ option names retained')
PYOPTIONS
verify_http
echo 'UPGRADE PASSED; reference database was not changed by this isolated gate'
