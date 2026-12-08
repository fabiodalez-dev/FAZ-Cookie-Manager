<?php
/**
 * Fired during plugin activation
 *
 * @link       https://fabiodalez.it/
 * @since      3.0.0
 *
 * @package    FazCookie
 * @subpackage FazCookie/includes
 */

namespace FazCookie\Includes;

if ( ! defined( 'ABSPATH' ) ) { exit; }

use FazCookie\Admin\Modules\Banners\Includes\Banner;
use FazCookie\Admin\Modules\Banners\Includes\Controller;
use FazCookie\Admin\Modules\Cookies\Includes\Cookie_Controller;
use FazCookie\Admin\Modules\Cookies\Includes\Category_Controller;
use FazCookie\Admin\Modules\Consentlogs\Includes\Controller as ConsentLogs_Controller;
use FazCookie\Admin\Modules\Pageviews\Includes\Controller as Pageviews_Controller;
use FazCookie\Admin\Modules\Scanner\Includes\Controller as Scanner_Controller;
use FazCookie\Admin\Modules\Scanner\Includes\Cookie_Database;
use FazCookie\Admin\Modules\Settings\Includes\Settings;

/**
 * Fired during plugin activation.
 *
 * This class defines all code necessary to run during the plugin's activation.
 *
 * @since      3.0.0
 * @package    FazCookie
 * @subpackage FazCookie/includes
 * @author     Fabio D'Alessandro
 */
class Activator {

	/**
	 * Instance of the current class
	 *
	 * @var object
	 */
	private static $instance;
	/**
	 * Update DB callbacks.
	 *
	 * @var array
	 */
	private static $db_updates = array(
		'3.0.7' => array(
			'update_db_307',
		),
		'3.2.1' => array(
			'update_db_321',
		),
		'3.3.7' => array(
			'update_db_337',
		),
		'3.4.0' => array(
			'update_db_340',
		),
		'3.4.1' => array(
			'update_db_341',
		),
		'3.5.0' => array(
			'update_db_350',
		),
		'3.6.0' => array(
			'update_db_360',
		),
	);
	/**
	 * Return the current instance of the class
	 *
	 * @return object
	 */
	public static function get_instance() {
		if ( null === self::$instance ) {
			self::$instance = new self();
		}
		return self::$instance;
	}

	/**
	 * Activate the plugin
	 *
	 * @since 3.0.0
	 * @return void
	 */
	public static function init() {
		add_action( 'init', array( __CLASS__, 'check_version' ), 5 );
		// Independently versioned schema: also upgrade when testing a branch
		// whose release version has not been bumped yet.
		add_action( 'init', array( '\FazCookie\Frontend\Includes\Embed_Inventory', 'maybe_create_table' ), 6 );
		// Consolidate one-time migrations into a single admin_init callback
		// to avoid 7 separate get_option() calls on every admin page load.
		add_action( 'admin_init', array( __CLASS__, 'run_pending_migrations_on_admin_init' ) );
		// The triggers that do not need anyone in wp-admin: a one-off event
		// scheduled by every upgrade (install()), and the daily event, which
		// retries a step that declined. wp-cron runs on visitor traffic, so a
		// site whose admin nobody opens still migrates.
		add_action( self::MIGRATIONS_HOOK, array( __CLASS__, 'run_pending_migrations' ) );
		add_action( 'faz_daily_cleanup', array( __CLASS__, 'run_pending_migrations' ) );
		add_action( 'faz_daily_cleanup', array( __CLASS__, 'run_retention_cleanup' ) );
		// A pageview purge that stopped at its per-run cap resumes on this
		// one-off event (Pageviews Controller::cleanup_old_records()).
		add_action( 'faz_pageview_retention_continue', array( 'FazCookie\Admin\Modules\Pageviews\Includes\Controller', 'continue_retention' ) );
		// The same for the consent log (ConsentLogs Controller::cleanup_old_logs()).
		add_action( 'faz_consent_log_retention_continue', array( 'FazCookie\Admin\Modules\Consentlogs\Includes\Controller', 'continue_retention' ) );
		// A footer withdrawal link lives in a theme or block template, so it can
		// disappear with an edit the plugin never sees. Re-check it daily on the
		// existing cleanup event — a new scheduled event would be one more thing
		// to register, clear and reason about, for a check that is a no-op on
		// every install still using the floating widget.
		add_action( 'faz_daily_cleanup', array( 'FazCookie\Includes\Withdrawal_Path', 'cron_verify' ) );
		add_action( 'faz_weekly_gvl_update', array( 'FazCookie\Includes\Gvl', 'cron_update' ) );
		// One-off GVL download scheduled when TCF is enabled without a list
		// (Settings::maybe_bootstrap_gvl) — kept out of the settings request.
		add_action( 'faz_gvl_bootstrap', array( 'FazCookie\Admin\Modules\Settings\Includes\Settings', 'run_gvl_bootstrap' ) );
		add_action( 'faz_weekly_definitions_update', array( 'FazCookie\Includes\Cookie_Definitions', 'cron_update' ) );
		add_action( 'faz_after_update_settings', array( 'FazCookie\Includes\Cookie_Definitions', 'schedule_updates' ) );
		add_action( 'faz_scheduled_scan', array( __CLASS__, 'run_scheduled_scan' ) );
		add_action( self::GMT_BACKFILL_HOOK, array( __CLASS__, 'run_consent_log_gmt_backfill' ) );
		add_action( 'faz_after_update_settings', array( __CLASS__, 'reschedule_auto_scan' ) );
		// F009: keep the IAB unmatched-vendors transient fresh on every
		// cookie write path (create / update / delete) — not just update.
		// A new cookie can introduce an unmatched IAB vendor; a deleted
		// cookie can resolve one. Restricting the listener to "update"
		// only would leave the notice stale until the next edit on an
		// existing row, surprising the publisher.
		add_action( 'faz_after_update_cookie', array( __CLASS__, 'maybe_check_unmatched_vendors' ) );
		add_action( 'faz_after_create_cookie', array( __CLASS__, 'maybe_check_unmatched_vendors' ) );
		add_action( 'faz_after_delete_cookie', array( __CLASS__, 'maybe_check_unmatched_vendors' ) );
		add_filter( 'cron_schedules', array( __CLASS__, 'register_cron_schedules' ) );
		// Ensure recurring events exist, but keep wp_next_scheduled() (which
		// unserializes the whole cron option) off the frontend hot path: the
		// events are created on activation, and admin + cron requests are more
		// than frequent enough to self-heal a wiped cron option.
		if ( is_admin() || wp_doing_cron() || ( defined( 'WP_CLI' ) && WP_CLI ) ) {
			self::schedule_cleanup();
		}
	}

	/**
	 * Bump this only when adding/changing a migration in the sequence below.
	 */
	const MIGRATIONS_VERSION = '2026.12.02.1';

	/**
	 * Revision of refresh_necessary_disclosure_text(): the value its
	 * once-per-site marker holds. Bump it together with a new
	 * `description_revN` list in contents/legacy-stock-text.json (and with
	 * MIGRATIONS_VERSION, or the batch never calls the step again).
	 */
	const DISCLOSURE_TEXT_REVISION = 2;

	/**
	 * Continuation event of the created_at_gmt backfill on large tables.
	 */
	const GMT_BACKFILL_HOOK = 'faz_consent_log_gmt_backfill';

	/**
	 * Rows converted per backfill batch.
	 */
	const GMT_BACKFILL_BATCH = 500;

	/**
	 * One-off cron event that runs the migration batch after an upgrade.
	 */
	const MIGRATIONS_HOOK = 'faz_run_pending_migrations';

	/**
	 * admin_init entry point of the migration batch.
	 *
	 * admin_init also fires for anonymous admin-ajax.php and admin-post.php
	 * requests. While a step declined (the seed claim held by another request,
	 * a backfill event that could not be scheduled), each of them re-ran the
	 * batch's guard reads and the faz_clear_cache action in its `finally`,
	 * which purges caches site-wide. Visitors no longer drive the batch: a
	 * logged-in request does, and for sites nobody administers the cron
	 * events registered in init() do.
	 *
	 * @return void
	 */
	public static function run_pending_migrations_on_admin_init() {
		if ( ! is_user_logged_in() ) {
			return;
		}
		self::run_pending_migrations();
	}

	/**
	 * Schedule the migration batch to run on the next cron pass.
	 *
	 * @return void
	 */
	private static function schedule_pending_migrations() {
		if ( get_option( 'faz_migrations_version' ) === self::MIGRATIONS_VERSION ) {
			return;
		}
		if ( ! wp_next_scheduled( self::MIGRATIONS_HOOK ) ) {
			wp_schedule_single_event( time(), self::MIGRATIONS_HOOK );
		}
	}

	/**
	 * Run all pending one-time data migrations in a single admin_init callback.
	 *
	 * Checks a consolidated version flag first. When the flag matches
	 * MIGRATIONS_VERSION, all migrations have already completed and we skip
	 * everything with a single get_option() call. This replaces 7
	 * separate admin_init hooks that each performed their own DB lookup.
	 *
	 * @return void
	 */
	public static function run_pending_migrations() {
		if ( get_option( 'faz_migrations_version' ) === self::MIGRATIONS_VERSION ) {
			return;
		}
		// Steps that can decline to complete without failing the batch report it
		// here. A `return false` is NOT the same as a throw: every migration
		// after it still runs, and only the version marker is withheld, so the
		// declining step is retried on the next admin load instead of waiting
		// for the next release to bump MIGRATIONS_VERSION.
		$all_complete = true;
		try {
			self::ensure_uncategorized_category();
			self::ensure_wordpress_internal_category();
			self::rename_advertisement_to_marketing();
			self::fix_uncategorized_prior_consent();
			self::fix_banner_gdpr_defaults();
			self::fix_brand_logo_path();
			self::seed_default_whitelist();
			$all_complete = self::seed_own_consent_cookie() && $all_complete;
			self::add_recaptcha_gstatic_pattern();
			self::enable_gpc_on_ccpa_banners();
			self::ensure_share_personal_data_column();
			// Not held open by the backfill itself: the step reports false
			// until the LAST row is converted, 500 per call, and holding the
			// version marker back on that re-ran this whole batch — and the
			// faz_clear_cache below, a site-wide page-cache purge through the
			// cache adapters — on every admin_init, admin-ajax and its nopriv
			// requests included, for as long as the backfill lasted. What the
			// batch needs is the column (a failed ALTER still throws) and a
			// place for the rest of the rows to go: the GMT_BACKFILL_HOOK
			// event. The marker is withheld only while that event could not
			// be scheduled, since once it is written nothing would call the
			// backfill again; each such retry converts another batch, so the
			// re-entry ends at the latest when the last row is reached.
			$all_complete = self::consent_log_gmt_settled() && $all_complete;
			self::clear_necessary_optout_flags();
			self::normalize_legacy_functional_optout_flags();
			self::move_sourcebuster_to_marketing();
			$all_complete = self::move_divi_editor_cookies_to_internal() && $all_complete;
			self::reset_stale_per_cookie_consent();
			// Before refresh_necessary_disclosure_text(): that step compares the
			// stored wording with the shipped one, and a slashed apostrophe
			// ("visitor\'s") would never match.
			$all_complete = self::unslash_cookie_text() && $all_complete;
			$all_complete = self::refresh_necessary_disclosure_text() && $all_complete;
			self::demote_bulky_autoloaded_options();
			self::refresh_cookie_translation_caches();
			self::remove_dead_site_settings();
			self::preserve_geo_enforcement_on_upgrade();
			// Reads the catalogue and stores a list; changes no row.
			$all_complete = Necessary_Review::migrate() && $all_complete;
		} catch ( \Throwable $e ) {
			// Do not mark migrations complete — retry on next admin load.
			return;
		} finally {
			// In a `finally`, not after the try. The migrations above are plain
			// $wpdb writes under autocommit with no surrounding transaction, and
			// each sets its own completion flag — so they commit incrementally.
			// A throw in a LATER migration therefore leaves an EARLIER one
			// committed, and the old placement skipped the bust on exactly that
			// path: rename_advertisement_to_marketing() had already rewritten the
			// slug while faz_server_cookie_category_map_v2 kept answering
			// "advertisement" for up to an hour — the precise window this call
			// was added to close. The early return on the already-migrated fast
			// path sits BEFORE the try, so the no-op case is untouched; the cost
			// on a persistently failing install is four extra transient deletes
			// per admin load, which is strictly cheaper than a stale classifier
			// authorising the wrong deletions.
			do_action( 'faz_clear_cache' );
		}
		// Withheld when a step declined, so the batch is reconsidered on the next
		// admin load. Writing it regardless is what made an incomplete seed
		// permanent: the fast path above returns before the try, so a step that
		// never got to run was never called again until a release changed
		// MIGRATIONS_VERSION — while its own comments claimed the next migration
		// would retry it. The remaining migrations are individually flagged and
		// idempotent, so re-entering the batch costs their guard reads.
		if ( ! $all_complete ) {
			return;
		}
		update_option( 'faz_migrations_version', self::MIGRATIONS_VERSION, false );

		// Bust the frontend caches once, for the whole batch.
		//
		// CLI::define_public_hooks() registers the cache-bust closure on seven
		// hooks — faz_after_{update,create,delete}_cookie,
		// faz_after_{update,delete}_cookie_category, faz_after_update_settings
		// and faz_clear_cache — and every controller write path fires one of
		// them. Migrations are the one class of write that structurally cannot:
		// they reach the tables with direct $wpdb->update/delete calls, by
		// design, because they run before/around the controller layer.
		//
		// rename_advertisement_to_marketing() is the concrete case. It rewrites
		// the category slug and reassigns wp_faz_cookies.category without firing
		// any hook, so faz_server_cookie_category_map_v2 — the classifier that
		// authorises server-side cookie destruction, one-hour TTL — could keep
		// answering "advertisement" for up to an hour while the blocked-category
		// list already said "marketing", and the cookie was allowed through.
		//
		// Firing in the `finally` above rather than inside that one migration
		// covers every migration in the list and every migration added later,
		// without each author having to remember — and covers the partial-batch
		// case, which an after-the-try placement silently did not.
	}

	/**
	 * Remove legacy settings that were written on every install but never read.
	 *
	 * The live site URL always comes from WordPress and installation state comes
	 * from the plugin/database version options; keeping duplicate values in the
	 * public settings payload creates stale, misleading configuration.
	 *
	 * @return void
	 */
	private static function remove_dead_site_settings() {
		$settings = get_option( 'faz_settings', array() );
		if ( ! is_array( $settings ) || ! array_key_exists( 'site', $settings ) ) {
			return;
		}
		unset( $settings['site'] );
		if ( ! update_option( 'faz_settings', $settings, false ) ) {
			throw new \RuntimeException( 'FAZ: failed to remove legacy site settings; migration will retry.' );
		}
		if ( class_exists( '\\FazCookie\\Admin\\Modules\\Settings\\Includes\\Settings' ) ) {
			\FazCookie\Admin\Modules\Settings\Includes\Settings::clear_cache();
		}
	}

	/**
	 * Upgrade migration for the cookie-content translation fallback.
	 *
	 * Cookie/category controller caches contain prepared cookie arrays, so an
	 * existing persistent cache may still hold the pre-translation payload even
	 * though no database rewrite or schema change is required. Rotate those
	 * caches once on upgrade and remove the language-keyed policy fragments.
	 *
	 * @return void
	 */
	public static function refresh_cookie_translation_caches() {
		Cookie_Controller::get_instance()->delete_cache();
		Category_Controller::get_instance()->delete_cache();

		// Every language the POLICY can render, not just the selected ones.
		// Renderer::resolve_lang() picks from the shortcode `lang` attribute, the
		// page's default, or the WordPress locale — none of which is bound to
		// faz_selected_languages(). A key can therefore exist for a language that
		// is not selected (English being the common one), and clearing only the
		// selected set leaves it serving pre-translation rows.
		$languages = array( 'en' );
		if ( function_exists( 'faz_selected_languages' ) ) {
			$languages = array_merge( $languages, (array) faz_selected_languages() );
		}
		$generator = '\\FazCookie\\Admin\\Modules\\Cookie_Policy_Generator\\Includes\\Generator';
		if ( class_exists( $generator ) && method_exists( $generator, 'policy_languages' ) ) {
			$languages = array_merge( $languages, (array) $generator::policy_languages() );
		}
		$languages = array_unique( array_filter( $languages, 'is_string' ) );
		$renderer  = '\\FazCookie\\Admin\\Modules\\Cookie_Policy_Generator\\Includes\\Renderer';
		if ( class_exists( $renderer ) && method_exists( $renderer, 'delete_cookie_list_cache' ) ) {
			// The table cache is keyed by language AND jurisdiction; the renderer
			// owns the key, so it also owns the deletion.
			$renderer::delete_cookie_list_cache( $languages );
		}
		if ( function_exists( 'faz_clear_banner_template_cache' ) ) {
			faz_clear_banner_template_cache();
		}
	}

	/**
	 * One-time migration: stop autoloading bulky / admin-only options.
	 *
	 * `faz_banner_template` (and its per-language variants) stores the full
	 * rendered banner HTML+CSS per banner per language — tens to hundreds of
	 * KB that alloptions was pulling into memory on every request, including
	 * admin, AJAX, REST and cron where the banner never renders. The scanner
	 * bookkeeping options and the admin-notice dismissal map are only ever
	 * read in wp-admin. update_option() cannot flip the autoload flag of an
	 * existing row unless the value changes, so existing installs need this
	 * direct demotion (new writes already pass $autoload = false).
	 *
	 * @return void
	 */
	public static function demote_bulky_autoloaded_options() {
		global $wpdb;

		$exact = array(
			'faz_scan_history',
			'faz_scan_details',
			'faz_scan_counter',
			'faz_scan_max_pages',
			'faz_admin_notices',
			'faz_first_time_activated_plugin',
			'faz_uncategorized_consent_fixed',
			'faz_banner_gdpr_defaults_fixed',
		);

		$placeholders = implode( ',', array_fill( 0, count( $exact ), '%s' ) );
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- one-time migration; core offers no bulk autoload read API.
		$names = $wpdb->get_col(
			$wpdb->prepare(
				// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- $placeholders is a static list of %s markers.
				"SELECT option_name FROM {$wpdb->options}
				 WHERE ( option_name LIKE %s OR option_name IN ( {$placeholders} ) )
				   AND autoload NOT IN ( 'no', 'off', 'auto-off' )",
				array_merge( array( $wpdb->esc_like( 'faz_banner_template' ) . '%' ), $exact )
			)
		);

		if ( empty( $names ) ) {
			return;
		}

		if ( function_exists( 'wp_set_option_autoload_values' ) ) {
			// WP 6.4+: flips the flags and handles all option caches for us.
			$results = wp_set_option_autoload_values( array_fill_keys( $names, false ) );
			foreach ( $names as $name ) {
				if ( empty( $results[ $name ] ) ) {
					// Core reports each requested option independently. Treat even a
					// partial write as a failed migration so the consolidated version
					// flag is not advanced and the remaining rows are retried.
					throw new \RuntimeException( 'FAZ: failed to demote every autoloaded option; migration will retry.' );
				}
			}
			return;
		}

		$name_placeholders = implode( ',', array_fill( 0, count( $names ), '%s' ) );
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- pre-6.4 fallback; caches are invalidated below.
		$demoted = $wpdb->query(
			$wpdb->prepare(
				// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- $name_placeholders is a static list of %s markers.
				"UPDATE {$wpdb->options} SET autoload = 'no' WHERE option_name IN ( {$name_placeholders} )",
				$names
			)
		);
		// Throw rather than return quietly: run_pending_migrations() catches
		// Throwable and skips writing faz_migrations_version, so the demotion is
		// retried on the next admin load. Swallowing the error would mark the
		// migration done while the banner template stayed autoloaded on every
		// request — the exact cost this migration exists to remove — and nothing
		// would ever try again.
		if ( false === $demoted ) {
			throw new \RuntimeException( 'FAZ: failed to demote autoloaded options; migration will retry.' );
		}
		wp_cache_delete( 'alloptions', 'options' );
		foreach ( $names as $name ) {
			wp_cache_delete( $name, 'options' );
		}
	}

	/**
	 * Seed default whitelist patterns for existing installs.
	 *
	 * Only adds defaults when the whitelist is empty, so user customizations
	 * are never overwritten.
	 *
	 * @return void
	 */
	public static function seed_default_whitelist() {
		// One-time marker, like every sibling seeder. Without it the only guard
		// was "the list is currently empty", which is not the same question:
		// an admin who deliberately cleared the whitelist to harden the site is
		// indistinguishable from a fresh install, so every later bump of
		// MIGRATIONS_VERSION re-ran this and wrote the eleven defaults back over
		// their decision. The migration list re-runs on any version change, so
		// that was not hypothetical — this branch bumps it, and two other open
		// branches bump it again.
		//
		// The marker is written at the END, and only after the write is verified
		// (see below). A site that already has patterns therefore returns early
		// WITHOUT being marked: the next bump re-reads one option and returns
		// again, which costs nothing, while never leaving a marker that claims
		// work which did not happen.
		if ( get_option( 'faz_default_whitelist_seeded' ) ) {
			return;
		}
		$settings = get_option( 'faz_settings', false );
		if ( false === $settings ) {
			// Settings have not been created yet. The activation/settings lifecycle
			// owns that work; there is no existing whitelist to back-fill here.
			return;
		}
		if ( ! is_array( $settings ) ) {
			// Unreadable settings is a transient condition, not a decision. Throw
			// so run_pending_migrations() leaves faz_migrations_version alone and
			// the whole list retries on the next admin load.
			throw new \RuntimeException( 'FAZ: unable to read settings while seeding the whitelist; migration will retry.' );
		}
		$current = isset( $settings['script_blocking']['whitelist_patterns'] )
			? $settings['script_blocking']['whitelist_patterns']
			: null;

		if ( ! empty( $current ) ) {
			return;
		}

		// Taken from Settings::get_defaults() rather than restated here, because
		// the two lists had drifted apart in the direction that matters. This
		// function used to seed eleven patterns including fonts.googleapis.com,
		// cdn.jsdelivr.net, unpkg.com and maps.googleapis.com, while the shipped
		// defaults deliberately whitelist only the four CAPTCHA endpoints and
		// carry a comment explaining that CDN-hosted Google Fonts must stay
		// blocked (German courts have held that loading them without consent is
		// unlawful). A back-fill that quietly grants more than the product's own
		// default is a compliance regression, not a convenience — and because it
		// only fires when the whitelist is EMPTY, it fired precisely on the sites
		// whose owner had just cleared it.
		$defaults = array();
		if ( class_exists( '\FazCookie\Admin\Modules\Settings\Includes\Settings' ) ) {
			$shipped = ( new \FazCookie\Admin\Modules\Settings\Includes\Settings() )->get_defaults();
			if ( isset( $shipped['script_blocking']['whitelist_patterns'] ) && is_array( $shipped['script_blocking']['whitelist_patterns'] ) ) {
				$defaults = $shipped['script_blocking']['whitelist_patterns'];
			}
		}
		if ( empty( $defaults ) ) {
			// Settings unavailable in this context: write nothing rather than a
			// guessed list. An empty whitelist blocks more, which is the safe
			// direction, and the admin can add what their site needs.
			return;
		}

		if ( ! isset( $settings['script_blocking'] ) ) {
			$settings['script_blocking'] = array();
		}
		$settings['script_blocking']['whitelist_patterns'] = $defaults;
		update_option( 'faz_settings', $settings );
		// Drop the request-local settings cache: anything that read settings
		// earlier in this same request would otherwise keep serving the
		// pre-migration whitelist for the rest of it.
		\FazCookie\Admin\Modules\Settings\Includes\Settings::clear_cache();

		// Verify by reading back rather than trusting update_option()'s return:
		// it reports false BOTH when the write failed and when the value was
		// already identical, so the return value cannot distinguish the two.
		$saved = get_option( 'faz_settings' );
		if ( ! is_array( $saved ) || empty( $saved['script_blocking']['whitelist_patterns'] ) ) {
			throw new \RuntimeException( 'FAZ: failed to persist the default whitelist; migration will retry.' );
		}

		// Marker LAST, and only on success. Written first, a failed write left the
		// marker in place while run_pending_migrations() went on to record the new
		// version — so the seed was permanently skipped and a site could sit with
		// reCAPTCHA blocked until somebody noticed and fixed it by hand. A marker
		// is a record that the work happened; recording it before the work is a
		// claim, not a record.
		// Autoload NO: read once, during migrations, never on a front-end request.
		add_option( 'faz_default_whitelist_seeded', '1', '', false );
	}

	/**
	 * Declare the plugin's own consent cookie without waiting for a scan.
	 *
	 * `fazcookie-consent` is the one cookie this plugin certainly sets — it is
	 * how consent is remembered — and it is strictly necessary, so it belongs in
	 * every declaration regardless of what any scan finds.
	 *
	 * It was reaching the catalogue only by accident. The built-in cookie
	 * database carries a record for it, but that database only CATEGORISES what
	 * a scan observes; activation seeds banners, categories and the whitelist,
	 * and no cookies at all. So a fresh install declared nothing until someone
	 * scanned, and a scan only observes this cookie if it happens to catch it
	 * being set — which needs a visitor to consent during the crawl, or the
	 * administrator to have consented earlier so it already sits in their jar.
	 * On the site where this was found it was present for exactly that second
	 * reason. A Cookie Policy generator that can omit its own cookie is the one
	 * omission it has no excuse for.
	 *
	 * Seeded, never enforced: save_cookies() skips names that already exist, so
	 * an administrator who edited or recategorised the row keeps their version,
	 * and one who deleted it does not get it silently restored — the marker is
	 * written once and this never runs again.
	 *
	 * @return bool True when the row is seeded or already accounted for; false
	 *              when this attempt could not complete and must be retried.
	 *              run_pending_migrations() withholds faz_migrations_version on
	 *              false — see the note there for why the caller, and not a
	 *              thrown exception, owns that decision.
	 */
	/**
	 * Short-lived claim that makes the consent-cookie seed single-writer.
	 */
	const OWN_COOKIE_SEED_CLAIM = 'faz_own_cookie_seed_claim';

	private static function seed_own_consent_cookie() {
		// Same discipline as the sibling seeders: marker first as a guard,
		// written LAST and only on success, so a failed write is retried on the
		// next migration rather than being recorded as done.
		if ( get_option( 'faz_own_cookie_seeded' ) ) {
			return true;
		}

		// Claim the seed atomically. The completion marker above is written LAST
		// and on success only — deliberately, so a failed write retries — which
		// leaves the whole body a check-then-act: two requests arriving together
		// both saw no marker and no cookie, and both inserted. faz_cookies
		// indexes `name` but does not make it UNIQUE, so nothing downstream
		// rejected the duplicate; the admin just got the same row twice in the
		// declaration.
		//
		// add_option() is the atomic primitive available here: the options table
		// has a UNIQUE key on option_name, so exactly one caller can create this
		// row. The claim is separate from the completion marker so a crash costs
		// a retry, not a permanent skip — it is taken over once it is older than
		// the window below.
		$claim = get_option( self::OWN_COOKIE_SEED_CLAIM );
		if ( false !== $claim && ( time() - (int) $claim ) >= 60 ) {
			// Stale: the holder died mid-seed. The delete must be CONDITIONAL on
			// the value we read, or the recovery path reopens the very race it
			// exists to close: two requests see the same stale claim, the first
			// deletes and re-adds, and the second's unconditional delete then
			// removes that BRAND NEW claim — after which both add_option() calls
			// succeed and both seed. $wpdb->delete() with option_value in the
			// WHERE is the compare-and-delete this needs; only the request whose
			// read still matches gets a row, and only it goes on to add_option().
			global $wpdb;
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- compare-and-delete on the options table; delete_option() has no conditional form, and a read-then-delete is exactly the race being fixed.
			$won_takeover = $wpdb->delete(
				$wpdb->options,
				array(
					'option_name'  => self::OWN_COOKIE_SEED_CLAIM,
					'option_value' => (string) $claim,
				),
				array( '%s', '%s' )
			);
			if ( ! $won_takeover ) {
				// Someone else took it over first; they are seeding now.
				return false;
			}
			wp_cache_delete( self::OWN_COOKIE_SEED_CLAIM, 'options' );
			$claim = false;
		}
		if ( false !== $claim || ! add_option( self::OWN_COOKIE_SEED_CLAIM, time(), '', false ) ) {
			// Someone else holds it. Return FALSE, not true: this function's
			// result feeds $all_complete, and a true here lets THIS request write
			// faz_migrations_version while the holder may still fail — after
			// which nothing ever retries, because that version gate is what
			// decides whether the batch runs again. False costs one more pass
			// and cannot strand the seed.
			return false;
		}

		// The scanner classes live in the admin module tree, which is not
		// guaranteed to be loaded in every context this migration batch runs in.
		// Report the miss instead of returning quietly: the marker alone cannot
		// buy a retry, because run_pending_migrations() is gated on
		// faz_migrations_version and never calls this again once that is
		// written. Throwing would take the whole batch down with it, which is
		// the failure this codebase already learned once in
		// run_retention_cleanup(); a false return costs only the version marker.
		if ( ! class_exists( Cookie_Database::class ) || ! class_exists( Scanner_Controller::class ) ) {
			delete_option( self::OWN_COOKIE_SEED_CLAIM );
			return false;
		}

		$definition = Cookie_Database::lookup( 'fazcookie-consent' );
		if ( ! is_array( $definition ) ) {
			// The built-in record is the single source of truth for wording and
			// category; inventing a second copy here would let the two drift.
			// Retryable, not done: the catalogue may simply not be loaded yet.
			delete_option( self::OWN_COOKIE_SEED_CLAIM );
			return false;
		}

		try {
			// Wrapped, and the marker written only on success. save_cookies()
			// needs the category catalogue, which a partly-built install may not
			// have yet — and this is one step in a batch of migrations that all
			// share one try block upstream, so an exception escaping here aborts
			// every migration after it. That is the exact failure this codebase
			// already fixed once in run_retention_cleanup(); it must not be
			// reintroduced by a seeder that only adds a convenience.
			//
			// \wp_parse_url is fully qualified on purpose: an unqualified call
			// resolves inside FazCookie\Includes first, which is a fatal wherever
			// the plugin's own namespace has no such function loaded.
			Scanner_Controller::get_instance()->save_cookies(
				array(
					array(
						'name'        => 'fazcookie-consent',
						'category'    => isset( $definition['category'] ) ? $definition['category'] : 'necessary',
						'duration'    => isset( $definition['duration'] ) ? $definition['duration'] : '1 year',
						'description' => isset( $definition['description'] ) ? $definition['description'] : '',
						'domain'      => (string) \wp_parse_url( \home_url(), PHP_URL_HOST ),
					),
				)
			);
		} catch ( \Throwable $e ) {
			// Reported, not thrown. A cookie missing from the declaration for one
			// more admin load costs nothing; a batch that stops here costs every
			// migration behind it. The false return is what actually buys the
			// retry — before it, the version marker was written anyway and this
			// never ran again until the next release bumped MIGRATIONS_VERSION.
			delete_option( self::OWN_COOKIE_SEED_CLAIM );
			return false;
		}

		// A failed marker write is survivable — the seed re-runs — but it should
		// not be silent. Review asked for a RuntimeException here instead; that
		// would abort the shared migration sequence at this call and skip every
		// sibling after it, which is the bug d76d0fa was written to fix. Report
		// and return false: the caller withholds the version, so the retry
		// happens on the next admin load rather than the next release.
		if ( ! add_option( 'faz_own_cookie_seeded', '1', '', false )
			&& ! get_option( 'faz_own_cookie_seeded' ) ) {
			// phpcs:ignore WordPress.PHP.DevelopmentFunctions.error_log_error_log -- surfacing a silent migration failure, same as run_retention_cleanup().
			error_log( 'FAZ Cookie Manager: could not persist faz_own_cookie_seeded; the consent-cookie seed will re-run on the next admin load.' );
			delete_option( self::OWN_COOKIE_SEED_CLAIM );
			return false;
		}

		delete_option( self::OWN_COOKIE_SEED_CLAIM );
		return true;
	}

	/**
	 * Give existing installs the second half of the reCAPTCHA whitelist entry.
	 *
	 * A working reCAPTCHA needs two hosts: the API endpoint on www.google.com
	 * and the widget's own script on www.gstatic.com. Only the first was
	 * seeded before 1.17.2, so every install predating it allows the endpoint
	 * and blocks the script it loads — the CAPTCHA never renders, and the form
	 * behind it cannot be submitted. New installs get both from the shipped
	 * defaults; a stored whitelist is never revisited, so upgrading alone
	 * never fixed it.
	 *
	 * Add-only, and deliberately conditional on the site already whitelisting
	 * the reCAPTCHA endpoint: that is the evidence the site owner wants
	 * reCAPTCHA to work before consent. A site that removed the entry, or
	 * never had it, has expressed the opposite and is left alone.
	 *
	 * Guarded by its own option rather than by MIGRATIONS_VERSION, which is a
	 * consolidated flag: riding it would re-add the pattern at the next bump,
	 * overruling an admin who had since removed it on purpose. This runs once
	 * per site, ever.
	 *
	 * @return void
	 */
	public static function add_recaptcha_gstatic_pattern() {
		if ( 'done' === get_option( 'faz_recaptcha_gstatic_migrated' ) ) {
			return;
		}
		// Marked before the work, not after: a site whose settings row is
		// missing or malformed should not have this reconsidered on every
		// admin load for the rest of its life.
		update_option( 'faz_recaptcha_gstatic_migrated', 'done', false );

		$settings = get_option( 'faz_settings' );
		if ( ! is_array( $settings ) || ! isset( $settings['script_blocking']['whitelist_patterns'] ) ) {
			return;
		}
		$patterns = $settings['script_blocking']['whitelist_patterns'];
		if ( ! is_array( $patterns ) ) {
			return;
		}

		$wants_recaptcha = false;
		$has_gstatic     = false;
		foreach ( $patterns as $pattern ) {
			if ( ! is_string( $pattern ) ) {
				continue;
			}
			if ( false !== stripos( $pattern, 'google.com/recaptcha' ) ) {
				$wants_recaptcha = true;
			}
			// Matched loosely on purpose: an admin may have typed the host
			// without the trailing path, or with a scheme. Any existing
			// mention means the decision has already been made here.
			// phpcs:ignore PluginCheck.CodeAnalysis.Offloading.OffloadedContent -- Matching a third-party challenge URL in the consent whitelist; this string does not load a plugin asset.
			if ( false !== stripos( $pattern, 'gstatic.com/recaptcha' ) ) {
				$has_gstatic = true;
			}
		}

		if ( ! $wants_recaptcha || $has_gstatic ) {
			return;
		}

		// phpcs:ignore PluginCheck.CodeAnalysis.Offloading.OffloadedContent -- Matching a third-party challenge URL in the consent whitelist; this string does not load a plugin asset.
		$patterns[] = 'www.gstatic.com/recaptcha/';
		$settings['script_blocking']['whitelist_patterns'] = array_values( $patterns );
		update_option( 'faz_settings', $settings );
		// Same reason as seed_default_whitelist_patterns(): a stale
		// request-local cache would hide the appended pattern until the
		// next request.
		if ( class_exists( '\\FazCookie\\Admin\\Modules\\Settings\\Includes\\Settings' ) ) {
			\FazCookie\Admin\Modules\Settings\Includes\Settings::clear_cache();
		}
	}

	/**
	 * Register custom cron schedules (WordPress only provides hourly, twicedaily, daily).
	 *
	 * @param array $schedules Existing cron schedules.
	 * @return array
	 */
	public static function register_cron_schedules( $schedules ) {
		if ( ! isset( $schedules['weekly'] ) ) {
			$schedules['weekly'] = array(
				'interval' => 7 * DAY_IN_SECONDS,
				'display'  => __( 'Weekly', 'faz-cookie-manager' ),
			);
		}
		if ( ! isset( $schedules['faz_daily'] ) ) {
			$schedules['faz_daily'] = array(
				'interval' => DAY_IN_SECONDS,
				'display'  => __( 'Once Daily (FAZ)', 'faz-cookie-manager' ),
			);
		}
		if ( ! isset( $schedules['faz_weekly'] ) ) {
			$schedules['faz_weekly'] = array(
				'interval' => 7 * DAY_IN_SECONDS,
				'display'  => __( 'Once Weekly (FAZ)', 'faz-cookie-manager' ),
			);
		}
		if ( ! isset( $schedules['faz_monthly'] ) ) {
			$schedules['faz_monthly'] = array(
				'interval' => 30 * DAY_IN_SECONDS,
				'display'  => __( 'Once Monthly (FAZ)', 'faz-cookie-manager' ),
			);
		}
		return $schedules;
	}

	/**
	 * Schedule recurring cron events: daily retention cleanup and weekly GVL update.
	 */
	public static function schedule_cleanup() {
		if ( ! wp_next_scheduled( 'faz_daily_cleanup' ) ) {
			wp_schedule_event( time(), 'daily', 'faz_daily_cleanup' );
		}
		if ( ! wp_next_scheduled( 'faz_weekly_gvl_update' ) ) {
			wp_schedule_event( time(), 'weekly', 'faz_weekly_gvl_update' );
		}
		self::schedule_auto_scan();
		Cookie_Definitions::schedule_updates();
	}

	/**
	 * Schedule or unschedule automatic cookie scanning based on settings.
	 */
	public static function schedule_auto_scan() {
		$settings = get_option( 'faz_settings' );
		if ( ! empty( $settings['scanner']['auto_scan'] ) ) {
			$frequency = isset( $settings['scanner']['scan_frequency'] ) ? $settings['scanner']['scan_frequency'] : 'weekly';
			$schedule  = 'faz_' . $frequency;
			if ( ! wp_next_scheduled( 'faz_scheduled_scan' ) ) {
				wp_schedule_event( time() + HOUR_IN_SECONDS, $schedule, 'faz_scheduled_scan' );
			}
		}
	}

	/**
	 * Reschedule automatic scanning when settings are updated.
	 *
	 * Clears any existing schedule and re-registers if auto_scan is enabled.
	 */
	public static function reschedule_auto_scan() {
		$timestamp = wp_next_scheduled( 'faz_scheduled_scan' );
		if ( $timestamp ) {
			wp_unschedule_event( $timestamp, 'faz_scheduled_scan' );
		}

		$settings = get_option( 'faz_settings' );
		if ( ! empty( $settings['scanner']['auto_scan'] ) ) {
			$frequency = isset( $settings['scanner']['scan_frequency'] ) ? $settings['scanner']['scan_frequency'] : 'weekly';
			$schedule  = 'faz_' . $frequency;
			wp_schedule_event( time() + HOUR_IN_SECONDS, $schedule, 'faz_scheduled_scan' );
		}
	}

	/**
	 * Run consent log retention cleanup based on settings.
	 */
	public static function run_retention_cleanup() {
		$settings = get_option( 'faz_settings' );

		// Four independent jobs on one cron hook. They used to run as a bare
		// sequence, so ANY failure in the first cancelled the other three: a
		// site whose consent-log controller could not load — seen in the wild on
		// an install that shipped without that file — silently stopped purging
		// DSAR requests and pageviews too, for as long as the install stayed
		// broken. Each step is isolated now, so one failure costs one job.
		//
		// The two retention purges also REPORT when they cannot run. Storage
		// limitation is an obligation, and "the purge quietly stopped months
		// ago" must not look identical to "there was nothing to delete". The
		// housekeeping steps stay silent: an unreaped asset file is untidy, not
		// a compliance problem.

		$retention = isset( $settings['consent_logs']['retention'] ) ? (int) $settings['consent_logs']['retention'] : 12;
		if ( $retention > 0 ) {
			self::run_cleanup_step(
				'consent-log retention',
				true,
				static function () use ( $retention ) {
					ConsentLogs_Controller::get_instance()->cleanup_old_logs( $retention );
				}
			);
		}

		self::run_cleanup_step(
			'DSAR request retention',
			true,
			static function () use ( $settings ) {
				self::cleanup_old_dsar_requests( $settings );
			}
		);

		// Reap superseded content-hashed frontend assets (config-*.js /
		// banner-*.css). Every settings/banner change mints a new hash and
		// orphans the previous file, so without this the generated-assets
		// directory grows for the lifetime of the install.
		self::run_cleanup_step(
			'static asset reap',
			false,
			static function () {
				if ( class_exists( '\\FazCookie\\Frontend\\Frontend' ) ) {
					\FazCookie\Frontend\Frontend::cleanup_static_assets();
				}
			}
		);

		// The placeholder inventory exists to corroborate consent-log rows, so
		// it follows the consent-log window: once the row it could vouch for is
		// gone, keeping a record of which pages carry which embeds serves no
		// purpose. Housekeeping, not a compliance obligation — it stays silent.
		if ( $retention > 0 ) {
			self::run_cleanup_step(
				'embed inventory retention',
				false,
				static function () use ( $retention ) {
					if ( class_exists( '\\FazCookie\\Frontend\\Includes\\Embed_Inventory' ) ) {
						\FazCookie\Frontend\Includes\Embed_Inventory::prune( $retention );
					}
				}
			);
		}

		// Pageview analytics rows grow one-per-visit when tracking is enabled
		// and previously had NO purge wired up at all, so the table (and every
		// GROUP BY over it) grew without bound. 0 disables the purge.
		$pv_retention = isset( $settings['pageviews']['retention'] ) ? (int) $settings['pageviews']['retention'] : 6;
		$pv_retention = (int) apply_filters( 'faz_pageviews_retention_months', $pv_retention );
		if ( $pv_retention > 0 ) {
			self::run_cleanup_step(
				'pageview retention',
				false,
				static function () use ( $pv_retention ) {
					Pageviews_Controller::get_instance()->cleanup_old_records( $pv_retention );
				}
			);
		}
	}

	/**
	 * Run one daily-cleanup job without letting it take the others down.
	 *
	 * `Throwable` rather than `Exception` on purpose: the failure this was
	 * written for is an `Error` — a missing class on a partial install — which
	 * an `Exception` catch would not have caught.
	 *
	 * @param string   $label         Human-readable job name for the log line.
	 * @param bool     $is_compliance Whether skipping this job has a retention
	 *                                obligation behind it, and must be visible.
	 * @param callable $step          The job.
	 * @return bool True when the job completed.
	 */
	private static function run_cleanup_step( $label, $is_compliance, $step ) {
		try {
			call_user_func( $step );
			return true;
		} catch ( \Throwable $e ) {
			if ( $is_compliance ) {
				// Recorded in two places on purpose: the log is where an
				// administrator with shell access looks, and the option is what
				// a support request or a status screen can read without one.
				error_log( 'FAZ daily cleanup: "' . $label . '" did not run — ' . $e->getMessage() ); // phpcs:ignore WordPress.PHP.DevelopmentFunctions.error_log_error_log
				update_option(
					'faz_last_cleanup_issue',
					array(
						'step'    => (string) $label,
						'message' => (string) $e->getMessage(),
						'time'    => time(),
					),
					false
				);
			}
			return false;
		}
	}

	/**
	 * Purge DSAR (faz_dsar) form submissions older than the configured retention.
	 *
	 * DSAR posts store the requester's name, email and message in the clear, so
	 * keeping them indefinitely is a data-minimisation problem. Retention is in
	 * months: read from `faz_settings['dsar']['retention']`, defaulting to 24
	 * (long enough to evidence handling of the request, then purged). A value of
	 * 0 disables auto-purge. Filterable via `faz_dsar_retention_months`.
	 *
	 * @param array|false $settings The faz_settings option (passed to avoid a re-read).
	 * @return int Number of DSAR posts deleted.
	 */
	public static function cleanup_old_dsar_requests( $settings = false ) {
		if ( ! is_array( $settings ) ) {
			$settings = get_option( 'faz_settings' );
		}
		$default   = isset( $settings['dsar']['retention'] ) ? (int) $settings['dsar']['retention'] : 24;
		$retention = (int) apply_filters( 'faz_dsar_retention_months', $default );
		if ( $retention <= 0 || ! post_type_exists( 'faz_dsar' ) ) {
			return 0;
		}
		$cutoff  = gmdate( 'Y-m-d H:i:s', time() - ( $retention * MONTH_IN_SECONDS ) );
		$deleted = 0;
		// Oldest first, batch after batch, until the expired set is empty. One
		// newest-first batch of 200 a day fell behind a form that accepts 500
		// records a day, and what it left behind were the OLDEST records, the
		// ones furthest past the retention. 'any' also skips the trash, so a
		// record an administrator binned (name, email, message intact) was
		// never purged at all. The batch cap bounds one cron run; whatever is
		// left is picked up the next day, oldest first again.
		for ( $batch = 0; $batch < 25; $batch++ ) {
			$old_ids = get_posts(
				array(
					'post_type'        => 'faz_dsar',
					'post_status'      => array( 'any', 'trash' ),
					'posts_per_page'   => 200,
					'fields'           => 'ids',
					'no_found_rows'    => true,
					'orderby'          => 'date',
					'order'            => 'ASC',
					// phpcs:ignore WordPressVIPMinimum.Performance.WPQueryParams.SuppressFilters_suppress_filters -- intentional: this DSAR retention cleanup must find and delete EVERY expired faz_dsar record regardless of third-party query filters (e.g. multilingual language scoping), so filters are suppressed on this internal housekeeping query. Not a wp.org plugin_repo error (WordPressVIPMinimum only).
					'suppress_filters' => true,
					'date_query'       => array(
						array(
							'column' => 'post_date_gmt',
							'before' => $cutoff,
						),
					),
				)
			);
			$old_ids = (array) $old_ids;
			$removed = 0;
			foreach ( $old_ids as $post_id ) {
				if ( wp_delete_post( (int) $post_id, true ) ) {
					$removed++;
				}
			}
			$deleted += $removed;
			// A short batch is the last one. A batch where nothing could be
			// deleted would come back identical, so it ends the run too.
			if ( count( $old_ids ) < 200 || 0 === $removed ) {
				break;
			}
		}
		return $deleted;
	}

	/**
	 * Run scheduled cookie scan and notify admin if new cookies are found.
	 *
	 * Hooked to the faz_scheduled_scan cron event. Compares cookie count
	 * before and after the scan to determine how many new cookies were added.
	 */
	public static function run_scheduled_scan() {
		$settings = Settings::get_instance();
		if ( ! $settings->get( 'scanner', 'auto_scan' ) ) {
			return;
		}

		// Read through Settings so legacy/corrupt stored values are normalised to
		// the same [1, 2000] range as new saves and interactive scans.
		$max_pages = (int) $settings->get( 'scanner', 'max_pages' );

		// Count cookies before scan to detect newly added ones.
		$cookie_controller = Cookie_Controller::get_instance();
		$before            = $cookie_controller->get_item_from_db();
		$count_before      = is_array( $before ) ? count( $before ) : 0;

		// Run the scan.
		$scanner = Scanner_Controller::get_instance();
		$scanner->run_scan( $max_pages );

		// Count cookies after scan.
		$after       = $cookie_controller->get_item_from_db();
		$count_after = is_array( $after ) ? count( $after ) : 0;
		$new_count   = $count_after - $count_before;

		if ( $new_count > 0 ) {
			// Set admin notice transient.
			set_transient( 'faz_scan_new_cookies', $new_count, DAY_IN_SECONDS );

			// Send email to admin.
			$admin_email = get_option( 'admin_email' );
			$site_name   = get_bloginfo( 'name' );
			/* translators: 1: site name, 2: number of new cookies */
			$subject = sprintf( '[%s] %d new cookies detected', $site_name, $new_count );
			$message = sprintf(
				"The scheduled cookie scan on %s found %d new cookie(s).\n\n" .
				"Review them at: %s\n\n" .
				"— FAZ Cookie Manager",
				$site_name,
				$new_count,
				admin_url( 'admin.php?page=faz-cookie-manager-cookies' )
			);
			wp_mail( $admin_email, $subject, $message );
		}

		// Check for unmatched IAB vendors (only if IAB TCF is enabled).
		if ( $settings->get( 'iab', 'enabled' ) ) {
			$unmatched = self::detect_unmatched_vendors();
			if ( ! empty( $unmatched ) ) {
				set_transient( 'faz_unmatched_vendors', $unmatched, WEEK_IN_SECONDS );
			} else {
				delete_transient( 'faz_unmatched_vendors' );
			}
		}
	}

	/**
	 * Check the plugin version and run the updater is required.
	 *
	 * This check is done on all requests and runs if the versions do not match.
	 */
	public static function check_version() {
		self::repair_db_version_namespace();
		if ( ! defined( 'IFRAME_REQUEST' ) && version_compare( get_option( 'faz_version', '0.0.0' ), FAZ_VERSION, '<' ) ) {
			self::install_under_claim( array( __CLASS__, 'install' ) );
		}
	}

	/**
	 * Option holding the single-runner claim of the lazy upgrade.
	 */
	const INSTALL_CLAIM = 'faz_install_claim';

	/**
	 * Seconds after which an install claim is taken over.
	 *
	 * Also the back-off of an upgrade that keeps failing: the claim of a failed
	 * attempt is left in place, so the next attempt waits this long.
	 */
	const INSTALL_CLAIM_TTL = 300;

	/**
	 * Run the lazy upgrade in one request at a time.
	 *
	 * check_version() runs on `init` for every request, anonymous ones
	 * included, and until faz_version is bumped on the last line of install()
	 * every one of them saw an upgrade to do: after a release each concurrent
	 * request re-ran the whole install() (dbDelta probes, the migration chain,
	 * the cache rotations and the page-cache purge across every supported cache
	 * plugin). If a step kept throwing, faz_version was never bumped and every
	 * request repeated the full-site purge.
	 *
	 * The claim is inserted atomically on the unique option name, then
	 * taken over by age with a compare-and-delete. It is
	 * released on success only: after a throw or a fatal it stays until it is
	 * INSTALL_CLAIM_TTL old, so a failing step is retried once per window
	 * instead of on every request. A claim written for another plugin version
	 * is stale at once, so a fix released for a failing upgrade is not held
	 * back by the previous release's claim.
	 *
	 * Activation and wp_initialize_site call install() directly and are not
	 * gated: they are one-off, admin-driven, and must not be skipped.
	 *
	 * @param callable $installer The upgrade to run (install()).
	 * @return bool Whether this request ran it.
	 */
	private static function install_under_claim( $installer ) {
		global $wpdb;
		$claim = self::read_install_option( self::INSTALL_CLAIM );
		if ( null !== $claim && ! self::install_claim_is_stale( $claim ) ) {
			return false;
		}
		if ( null !== $claim ) {
			// Conditional on the value read, for the reason spelled out in
			// seed_own_consent_cookie(): two requests that read the same stale
			// claim must not both end up holding a new one.
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- compare-and-delete; delete_option() has no conditional form.
			$won_takeover = $wpdb->delete(
				$wpdb->options,
				array(
					'option_name'  => self::INSTALL_CLAIM,
					'option_value' => (string) $claim,
				),
				array( '%s', '%s' )
			);
			if ( ! $won_takeover ) {
				return false;
			}
		}
		$value = time() . ':' . FAZ_VERSION . ':' . wp_generate_uuid4();
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching,WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- the unique option name makes this insert atomic; add_option() uses an upsert.
		$inserted = $wpdb->query( $wpdb->prepare( "INSERT IGNORE INTO {$wpdb->options} (option_name, option_value, autoload) VALUES (%s, %s, 'no')", self::INSTALL_CLAIM, $value ) );
		if ( 1 !== $inserted ) {
			return false;
		}
		// faz_version is autoloaded, so this request's copy is the one it loaded
		// at the start. A request that finished the upgrade and released its
		// claim in between would otherwise be followed by a second full run.
		$version = self::read_install_option( 'faz_version' );
		if ( ! version_compare( $version ?: '0.0.0', FAZ_VERSION, '<' ) ) {
			self::release_install_claim( $value );
			return false;
		}
		// No finally: a throw keeps the claim, which is the back-off.
		call_user_func( $installer );
		self::release_install_claim( $value );
		return true;
	}

	/**
	 * Whether an install claim may be taken over.
	 *
	 * @param string $claim Stored claim, "<unix time>:<plugin version>[:<owner>]".
	 * @return bool
	 */
	private static function install_claim_is_stale( $claim ) {
		$parts = explode( ':', $claim, 3 );
		if ( ! isset( $parts[1] ) || FAZ_VERSION !== $parts[1] ) {
			return true;
		}
		return ( time() - (int) $parts[0] ) >= self::INSTALL_CLAIM_TTL;
	}

	/**
	 * Release the install claim, only if it is still the one this request wrote.
	 *
	 * @param string $value Claim value written by this request.
	 * @return void
	 */
	private static function release_install_claim( $value ) {
		global $wpdb;
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- compare-and-delete: a claim taken over meanwhile belongs to another request.
		$wpdb->delete(
			$wpdb->options,
			array(
				'option_name'  => self::INSTALL_CLAIM,
				'option_value' => (string) $value,
			),
			array( '%s', '%s' )
		);
	}

	/**
	 * Read upgrade coordination state directly from the options table.
	 *
	 * @param string $name Option name.
	 * @return string|null
	 */
	private static function read_install_option( $name ) {
		global $wpdb;
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- the request's autoloaded copy is exactly what may be stale here.
		$value = $wpdb->get_var(
			$wpdb->prepare(
				"SELECT option_value FROM {$wpdb->options} WHERE option_name = %s LIMIT 1",
				$name
			)
		);
		return is_string( $value ) ? $value : null;
	}

	/**
	 * Heal a DB-version option written in the PLUGIN's numbering space.
	 *
	 * update_db_version() used to store FAZ_VERSION, which the fork renumbered
	 * to 1.x while the migration keys stayed on the inherited 3.x scheme. Any
	 * value below the FIRST migration key can only have come from that write —
	 * a genuinely un-migrated install reads the '3.0.7' default because the
	 * option is absent, and every real key is >= 3.0.7.
	 *
	 * Such a site has already replayed the full chain on every single release
	 * bump, so its schema is at the latest revision by construction; the right
	 * repair is to close the gate, not to run the migrations one final time.
	 * Absent option, or a value already in the migration space, is untouched —
	 * so a fresh install and a genuinely-behind install both still migrate.
	 *
	 * @return void
	 */
	private static function repair_db_version_namespace() {
		$stored = get_option( 'faz_cookie_consent_db_version', null );
		if ( null === $stored || '' === $stored ) {
			return;
		}
		$keys = array_keys( self::$db_updates );
		if ( empty( $keys ) ) {
			return;
		}
		usort( $keys, 'version_compare' );
		$first = (string) reset( $keys );
		if ( version_compare( (string) $stored, $first, '<' ) ) {
			update_option( 'faz_cookie_consent_db_version', self::highest_db_update_version() );
		}
	}
	/**
	 * Install all the plugin
	 *
	 * @return void
	 */
	public static function install() {
		// FIRST, before anything can touch `faz_version`: record the version we
		// are upgrading FROM. Migrations run on admin_init, by which point
		// check_version() has already called install() and bumped `faz_version`
		// to FAZ_VERSION on the `init` hook of the same request — so a migration
		// reading `faz_version` can never tell an upgrade from a fresh install.
		// This is the discriminator; see capture_previous_version().
		self::capture_previous_version();
		self::check_for_upgrade();
		// Rotate the cookie/policy caches on the FRONTEND upgrade path too.
		//
		// run_pending_migrations() carries the same call, but it is hooked on
		// admin_init: a site whose admin nobody visits would keep serving the
		// pre-translation payloads until somebody logged in. That is not a
		// self-healing wait either — Base_Controller::set_object_cache() writes
		// with no expiry, so with a persistent object cache the stale list can
		// outlive the upgrade indefinitely. install() runs from check_version()
		// on `init`, so this fires on the first request after an upgrade
		// whatever kind of request it is. Clearing caches twice is harmless;
		// never clearing them is not.
		try {
			self::refresh_cookie_translation_caches();
		} catch ( \Throwable $e ) {
			// A cache rotation must never be able to block activation or a
			// front-end request. The admin_init migration retries it anyway.
			unset( $e );
		}
		// The fresh-install branch writes the FULL default settings over
		// faz_settings, so it must only ever run for a site that has none. The
		// first-install flag used to be a network-wide site transient: on
		// multisite, any other subsite whose install() ran inside its 30-minute
		// window (network activation, a new subsite, the lazy upgrade on init)
		// had its whole configuration reset to defaults. The per-site option
		// check is the invariant; the per-site flag below is the cause fix.
		if ( true === faz_first_time_install() && false === get_option( 'faz_settings', false ) ) {
			add_option( 'faz_first_time_activated_plugin', 'true', '', false );
			// Arm the guided setup wizard for genuine fresh installs ONLY. The
			// onboarding.completed flag defaults to true in Settings::get_defaults(),
			// so every UPGRADING install (whose stored option lacks the key) is
			// treated as already-onboarded and is never nagged. This explicit
			// write — reachable exclusively from the first-time-install branch —
			// is the single thing that flips it to false and surfaces the wizard
			// (activation redirect + Dashboard "Complete setup" card). Written
			// through Settings::update() so the full sanitised defaults land in
			// faz_settings; ensure_default_settings() below then no-ops because
			// the option now exists.
			$faz_settings                          = new \FazCookie\Admin\Modules\Settings\Includes\Settings();
			$faz_onboarding                        = $faz_settings->get_defaults();
			// Seed the wizard language from the SITE locale, not the activating
			// administrator's profile locale. Keep English selected as a fallback.
			if ( class_exists( '\\FazCookie\\Admin\\Modules\\Settings\\Includes\\Onboarding' )
				&& class_exists( '\\FazCookie\\Admin\\Modules\\Languages\\Includes\\Controller' ) ) {
				$faz_site_language = \FazCookie\Admin\Modules\Settings\Includes\Onboarding::site_language();
				$faz_languages     = array_values( \FazCookie\Admin\Modules\Languages\Includes\Controller::get_instance()->get_languages() );
				if ( in_array( $faz_site_language, $faz_languages, true ) ) {
					$faz_onboarding['languages']['default']  = $faz_site_language;
					$faz_onboarding['languages']['selected'] = array_values( array_unique( array( 'en', $faz_site_language ) ) );
				}
			}
			$faz_onboarding['onboarding']['completed'] = false;
			$faz_onboarding['onboarding']['dismissed'] = false;
			$faz_onboarding['onboarding']['law']       = '';
			$faz_settings->update( $faz_onboarding, false );
		}
		self::ensure_default_settings();
		// This method runs while activation has switched into each site's context.
		// Schedule here so network activation and wp_initialize_site both create
		// site-local cron rows, instead of only healing the currently loaded site.
		self::schedule_cleanup();
		self::install_all_tables();
		self::maybe_update_db();
		// Ensure required default categories always exist, even on re-activation
		// after a file-only delete (uninstall.php not called). These calls are
		// idempotent — they no-op when the category already exists.
		self::ensure_uncategorized_category();
		self::ensure_wordpress_internal_category();
		// Neutralise a stale pre-1.18.2 per_cookie_consent=true on upgrade. This
		// also runs in run_pending_migrations(), but that hook is admin_init-only;
		// install() runs from check_version() on the `init` hook (frontend too),
		// so the reset lands on the first request of ANY kind after the upgrade —
		// closing the window where a rarely-admined site would re-activate
		// per-cookie consent on the frontend before an admin ever loads wp-admin.
		self::reset_stale_per_cookie_consent();
		// Keep jurisdiction enforcement switched on for installs that predate the
		// Geo-Targeting UI gate. Same reasoning as the call above: the migration
		// runner is admin_init-only, and until an administrator happens to load
		// wp-admin every single visitor of a rarely-admined site would be served
		// with the 47-ruleset enforcement silently off. The method is idempotent
		// and returns early on anything unexpected, but a cache-purge failure
		// inside Settings::update() must never be able to abort an upgrade — the
		// admin_init runner retries it either way.
		try {
			self::preserve_geo_enforcement_on_upgrade();
		} catch ( \Throwable $e ) {
			unset( $e );
		}
		// Always clear the banner template cache on version upgrades so new
		// CSS rules, shortcodes, and template HTML take effect immediately.
		// Without this, users upgrading across multiple versions (e.g. 1.8 →
		// 1.11.x) keep a stale cached template that may lack CSS for new
		// elements like the inline SVG revisit icon.
		faz_clear_banner_template_cache();
		// Invalidate page caches so visitors immediately see the new
		// `_fazConfig`/banner-template payload — without this step the
		// cached HTML keeps embedding the previous version's localized
		// data and our fixes don't reach end-users until the cache
		// expires (or until they manually purge). See `purge_page_caches()`
		// for the matrix of supported cache plugins.
		self::purge_page_caches();
		// The migration batch is not run by visitors (see
		// run_pending_migrations_on_admin_init()): hand it to cron so an
		// upgrade migrates even where nobody opens wp-admin.
		self::schedule_pending_migrations();
		do_action( 'faz_after_activate', FAZ_VERSION );
		// Bump `faz_version` LAST so a fatal in any of the steps above
		// (table create, migration, purge) leaves the version flag at the
		// previous value — the next admin request will re-enter `install()`
		// via `check_version()` and retry the failed step instead of
		// silently skipping the migration forever.
		update_option( 'faz_version', FAZ_VERSION );
		self::update_db_version();
	}

	/**
	 * Value stored in `faz_previous_version` when install() ran with no
	 * `faz_version` to preserve — i.e. on a genuine first install.
	 *
	 * A deliberate non-version sentinel rather than '' or '0.0.0': the option
	 * being ABSENT and the option saying "this was a fresh install" are
	 * different facts, and both are load-bearing (see
	 * upgraded_from_pre_geo_gate()). An empty string cannot express the
	 * difference — get_option() returns the default for a missing row — and
	 * '0.0.0' would compare as "very old upgrade", the exact opposite meaning.
	 */
	const FRESH_INSTALL_MARKER = 'fresh-install';

	/**
	 * Record the version this request is upgrading FROM.
	 *
	 * Called at the very top of install(), before any step can write
	 * `faz_version` — that option is bumped on the LAST line of install(), so
	 * reading it here always yields the pre-upgrade value. Re-entrant by
	 * construction: if install() fatals midway, `faz_version` was never bumped,
	 * so the retry reads the same value and writes the same result.
	 *
	 * Not autoloaded: it is read by the upgrade path and by admin_init
	 * migrations, never on a front-end hot path.
	 *
	 * @return void
	 */
	private static function capture_previous_version() {
		$prior = get_option( 'faz_version', '' );
		update_option(
			'faz_previous_version',
			( is_string( $prior ) && '' !== $prior ) ? $prior : self::FRESH_INSTALL_MARKER,
			false
		);
	}

	/**
	 * First plugin version whose Geo-Targeting toggle also gates jurisdiction
	 * ruleset enforcement (Geo_Runtime::is_enabled()).
	 *
	 * 1.27.1 and everything before it enforced unconditionally, so any install
	 * arriving from a version BELOW this one had enforcement whether or not it
	 * had ever ticked Geo-Targeting. The constant only has to sit strictly above
	 * 1.27.1 and at or below the release that carries the gate, so it stays
	 * correct however the release is finally numbered (1.27.2, 1.28.0, …).
	 */
	const GEO_ENFORCEMENT_GATE_VERSION = '1.27.2';

	/**
	 * Whether this install arrived from a plugin version that enforced the
	 * jurisdiction rulesets unconditionally.
	 *
	 * Three cases, and the third is the one that matters:
	 *
	 *  - FRESH_INSTALL_MARKER — install() ran with no `faz_version` to preserve.
	 *    This is a first install of a gated build; there is no prior behaviour
	 *    to preserve, so it is left alone. (Whether a FRESH install should
	 *    default to enforcement on is a separate product decision.)
	 *  - a version string — compare it against the gate.
	 *  - ABSENT — the option is written by capture_previous_version(), which
	 *    ships WITH the gate. An install that has never run a build carrying it
	 *    is therefore, necessarily, an install that predates the gate. Absence
	 *    means "upgrade", and it cannot mean anything else: every fresh install
	 *    of a gated build runs install() from the activation hook, which writes
	 *    the marker before any admin_init can fire.
	 *
	 * @return bool
	 */
	private static function upgraded_from_pre_geo_gate() {
		$previous = get_option( 'faz_previous_version', '' );
		if ( ! is_string( $previous ) ) {
			$previous = '';
		}
		if ( self::FRESH_INSTALL_MARKER === $previous ) {
			return false;
		}
		if ( '' === $previous ) {
			return true;
		}
		return version_compare( $previous, self::GEO_ENFORCEMENT_GATE_VERSION, '<' );
	}

	/**
	 * Keep jurisdiction enforcement on for installs that predate the UI gate.
	 *
	 * Geo_Runtime::is_enabled() used to be `return true` — enforcement was
	 * unconditional, so EVERY install had it, including the (default) majority
	 * that never ticked Settings → Geolocation → Geo-Targeting. From the gate
	 * release onward that toggle also governs enforcement, so those installs
	 * would silently lose it on upgrade: with no ruleset resolved,
	 * Frontend::apply_blocked_categories() falls through to the banner's own
	 * `applicableLaw`, and a banner stored as `ccpa` (which is also how the
	 * combined "GDPR + US" banner is stored) blocks NOTHING before consent — for
	 * every visitor, EEA included. Under 1.27.1 an EEA visitor resolved a
	 * denied-until-action GDPR ruleset AND had the GDPR banner swapped in by
	 * load_banner(). Both disappear together.
	 *
	 * The fix is to promote the flag, which is display-neutral EXCEPT on installs
	 * that also stored `default_behavior = no_banner`: is_geo_banner_disabled()
	 * hides the banner only when geo_targeting is on AND the visitor is outside
	 * target_regions AND the behaviour is no_banner. While geo_targeting is off
	 * that stored behaviour is DORMANT — the method returns false at its first
	 * check without ever reading it — so normalising a dormant `no_banner` back
	 * to `show_banner` in the same write preserves observable behaviour exactly
	 * on both axes: enforcement stays on, and nobody starts losing the banner.
	 *
	 * A stored `false` carries no intent about enforcement either: under 1.27.x
	 * an administrator switching Geo-Targeting off was switching off geo-targeted
	 * banner DISPLAY, the only thing it controlled. They could not have been
	 * switching off enforcement, because enforcement was not switchable.
	 *
	 * Writes through Settings::update() rather than a bare update_option(), for
	 * the reason spelled out on Admin::ajax_disable_redundant_geo_routing():
	 * geo-targeting decides who sees the banner, so the write must fire
	 * faz_after_update_settings — the hook that purges the page caches and the
	 * banner template.
	 *
	 * @return void
	 */
	public static function preserve_geo_enforcement_on_upgrade() {
		// Own completion flag, deliberately independent of MIGRATIONS_VERSION.
		// A later batch bump must not re-promote the flag on a site whose
		// administrator has since read the notice and turned Geo-Targeting off
		// on purpose — by then the toggle DOES mean "no enforcement", and that
		// is a decision a migration has no business overriding.
		if ( get_option( 'faz_geo_enforcement_preserved' ) ) {
			return;
		}
		if ( ! self::upgraded_from_pre_geo_gate() ) {
			return;
		}

		// Read the RAW option, not Settings::get(): get() falls back to the
		// defaults when the option is missing, so a missing or corrupted
		// faz_settings would be silently materialised here — a migration
		// creating a settings row it was only supposed to amend.
		$stored = get_option( 'faz_settings', null );
		if ( ! is_array( $stored ) ) {
			return;
		}
		$geolocation = ( isset( $stored['geolocation'] ) && is_array( $stored['geolocation'] ) )
			? $stored['geolocation']
			: array();
		if ( ! empty( $geolocation['geo_targeting'] ) ) {
			// Already on: enforcement never went anywhere, and default_behavior
			// is live rather than dormant — normalising it here would be a real
			// display change, not a preservation.
			return;
		}
		if ( ! class_exists( '\FazCookie\Admin\Modules\Settings\Includes\Settings' ) ) {
			// Leave the flag unset so the admin_init runner retries once the
			// admin module is loadable.
			return;
		}

		$settings_obj = new \FazCookie\Admin\Modules\Settings\Includes\Settings();
		$settings     = $settings_obj->get();
		if ( ! is_array( $settings ) ) {
			return;
		}
		if ( ! isset( $settings['geolocation'] ) || ! is_array( $settings['geolocation'] ) ) {
			$settings['geolocation'] = array();
		}
		$settings['geolocation']['geo_targeting'] = true;
		if ( isset( $settings['geolocation']['default_behavior'] )
			&& 'no_banner' === $settings['geolocation']['default_behavior'] ) {
			$settings['geolocation']['default_behavior'] = 'show_banner';
		}
		$settings_obj->update( $settings );

		update_option( 'faz_geo_enforcement_preserved', '1', false );
		// Arms Admin::geo_enforcement_migration_notice(). Separate from the
		// completion flag above so dismissing the notice cannot re-arm the
		// migration.
		update_option( 'faz_geo_enforcement_notice', '1', false );
	}

	/**
	 * Seed default settings during the activation lifecycle on first installs.
	 *
	 * The Settings admin module also performs this work when it is loaded, but
	 * activation can run in contexts where that module is not instantiated
	 * first (for example WP-CLI or a deferred admin load). The activator owns
	 * the fresh-install contract, so it must leave faz_settings complete.
	 *
	 * @return void
	 */
	private static function ensure_default_settings() {
		if ( true !== faz_first_time_install() || false !== get_option( 'faz_settings', false ) ) {
			return;
		}

		$settings = new \FazCookie\Admin\Modules\Settings\Includes\Settings();
		$settings->update( $settings->get_defaults(), false );
	}

	/**
	 * Best-effort full-cache purge across the most common WordPress cache
	 * stacks. Called on every plugin version bump (and again on full
	 * activation) so visitors get a fresh HTML payload that embeds the
	 * up-to-date `_fazConfig` localize block.
	 *
	 * Each plugin is detected by a stable public symbol (action/filter
	 * /function) so this method never crashes if the cache plugin is
	 * absent. CDN edges (Cloudflare, Bunny, KeyCDN, etc.) are NOT touched
	 * here — those need API credentials we do not own; admins running a
	 * CDN should also purge it manually after a FAZ upgrade.
	 *
	 * @since 1.13.9
	 * @return void
	 */
	public static function purge_page_caches() {
		// Each best-effort purge call is wrapped in try/catch so a single
		// misbehaving cache plugin (corrupted state, partial install,
		// permissions issue) cannot abort the upgrade flow midway and
		// leave `faz_version` un-bumped. Throwables are logged via
		// `error_log` for forensics but do not propagate.
		$purgers = array(
			array( 'LiteSpeed Cache', function () {
				if ( defined( 'LSCWP_V' ) ) {
					do_action( 'litespeed_purge_all', 'FAZ Cookie Manager upgrade' );
				}
			} ),
			array( 'FlyingPress', function () {
				// The admin cache-service module is intentionally deferred on
				// ordinary frontend/Dashboard requests, so its faz_after_activate
				// listener is not guaranteed to exist during the first request
				// after an upgrade. Purge FlyingPress directly in this always-run
				// upgrade matrix so cached HTML cannot keep serving the previous
				// plugin version's banner/config payload.
				if ( is_callable( array( '\FlyingPress\Purge', 'purge_pages' ) ) ) {
					\FlyingPress\Purge::purge_pages();
				} elseif ( is_callable( array( '\FlyingPress\Purge', 'purge_everything' ) ) ) {
					\FlyingPress\Purge::purge_everything();
				}
			} ),
			array( 'WP Rocket', function () {
				if ( function_exists( 'rocket_clean_domain' ) ) {
					rocket_clean_domain();
				}
			} ),
			array( 'W3 Total Cache', function () {
				// Every W3TC cache, not just pages: an upgrade ships new JS/CSS
				// that its minify and CDN caches may hold. A save only needs the
				// page cache (see the W3_Total_Cache adapter).
				if ( function_exists( 'w3tc_flush_all' ) ) {
					w3tc_flush_all();
				}
			} ),
			array( 'WP Super Cache', function () {
				if ( function_exists( 'wp_cache_clear_cache' ) ) {
					wp_cache_clear_cache();
				}
			} ),
			array( 'Cache Enabler', function () {
				// Same API as the Cache_Enabler adapter: the 1.6.0+ action, and
				// the deprecated ce_clear_cache only for older builds.
				if ( has_action( 'cache_enabler_clear_complete_cache' ) ) {
					do_action( 'cache_enabler_clear_complete_cache' );
				} elseif ( has_action( 'ce_clear_cache' ) ) {
					do_action( 'ce_clear_cache' );
				}
			} ),
			array( 'SG Optimizer', function () {
				if ( function_exists( 'sg_cachepress_purge_cache' ) ) {
					sg_cachepress_purge_cache();
				}
			} ),
			array( 'Hummingbird', function () {
				if ( has_action( 'wphb_clear_page_cache' ) ) {
					do_action( 'wphb_clear_page_cache' );
				}
			} ),
			array( 'Breeze', function () {
				if ( class_exists( 'Breeze_PurgeCache' ) ) {
					\Breeze_PurgeCache::breeze_cache_flush();
				}
			} ),
			array( 'Autoptimize', function () {
				if ( class_exists( 'autoptimizeCache' ) && method_exists( 'autoptimizeCache', 'clearall' ) ) {
					\autoptimizeCache::clearall();
				}
			} ),
			array( 'WP-Optimize', function () {
				if ( class_exists( 'WP_Optimize' ) && function_exists( 'wpo_cache_flush' ) ) {
					wpo_cache_flush();
				}
			} ),
			array( 'Nginx Helper', function () {
				if ( has_action( 'rt_nginx_helper_purge_all' ) ) {
					do_action( 'rt_nginx_helper_purge_all' );
				}
			} ),
			array( 'Proxy Cache Purge', function () {
				// Not through the FAZ purge event the save adapter fires: this
				// runs on init priority 5, before VarnishPurger::init()
				// (priority 10) reads varnish_http_purge_events and hooks its
				// listeners, so that event reached nothing here. The plugin's
				// public execute_purge_no_id() needs neither: it queues the
				// full-site `/?vhp-regex` URL on the instance, and the shutdown
				// hook init() adds sends it — the same path as its own "Purge
				// cache" button. Called after init (an activation), shutdown is
				// already hooked and the result is the same.
				$purger = isset( $GLOBALS['purger'] ) ? $GLOBALS['purger'] : null;
				if ( $purger instanceof \VarnishPurger && is_callable( array( $purger, 'execute_purge_no_id' ) ) ) {
					$purger->execute_purge_no_id( 0 );
				}
			} ),
			array( 'Super Page Cache', function () {
				if ( has_action( 'swcfpc_purge_cache' ) ) {
					do_action( 'swcfpc_purge_cache' );
				}
			} ),
			array( 'Comet Cache', function () {
				if ( class_exists( '\\WebSharks\\CometCache\\Classes\\Plugin' ) ) {
					$comet = \WebSharks\CometCache\Classes\Plugin::class;
					if ( method_exists( $comet, 'wipeCache' ) ) {
						$comet::wipeCache();
					}
				}
			} ),
			array( 'Surge', function () {
				// Surge collects the flags to expire in a static and writes them
				// on its own shutdown hook; '/' is the whole site. common.php is
				// loaded by its advanced-cache drop-in, so the function exists on
				// every request Surge could have cached.
				if ( function_exists( 'Surge\\expire' ) ) {
					\Surge\expire( '/' );
				}
			} ),
			array( 'Jetpack Boost', function () {
				// The public action its page-cache module documents for
				// third-party plugins (pre-wordpress/boost-cache-actions.php).
				if ( has_action( 'jetpack_boost_clear_page_cache_all' ) ) {
					do_action( 'jetpack_boost_clear_page_cache_all' );
				}
			} ),
			array( 'Cachify', function () {
				if ( has_action( 'cachify_flush_cache' ) ) {
					do_action( 'cachify_flush_cache' );
				} elseif ( is_callable( array( '\\Cachify', 'flush_total_cache' ) ) ) {
					\Cachify::flush_total_cache( true );
				}
			} ),
			array( 'WP Object Cache', function () {
				// Generic WP object cache (Memcached, Redis via the drop-in).
				if ( function_exists( 'wp_cache_flush' ) ) {
					wp_cache_flush();
				}
			} ),
		);

		foreach ( $purgers as $entry ) {
			list( $label, $callable ) = $entry;
			try {
				$callable();
			} catch ( \Throwable $e ) {
				error_log( 'FAZ purge_page_caches: ' . $label . ' failed — ' . $e->getMessage() ); // phpcs:ignore WordPress.PHP.DevelopmentFunctions.error_log_error_log
			}
		}
	}

	/**
	 * Install all database tables at activation.
	 *
	 * @return void
	 */
	public static function install_all_tables() {
		// Core tables (banners, cookies, categories).
		$base_controllers = array(
			'FazCookie\Admin\Modules\Banners\Includes\Controller',
			'FazCookie\Admin\Modules\Cookies\Includes\Cookie_Controller',
			'FazCookie\Admin\Modules\Cookies\Includes\Category_Controller',
		);
		foreach ( $base_controllers as $controller_class ) {
			if ( class_exists( $controller_class ) ) {
				$controller = $controller_class::get_instance();
				$controller->install_tables();
			}
		}

		// Consent logs table (standalone controller).
		if ( class_exists( 'FazCookie\Admin\Modules\Consentlogs\Includes\Controller' ) ) {
			ConsentLogs_Controller::get_instance()->maybe_create_table();
		}

		// Pageviews table (standalone controller).
		if ( class_exists( 'FazCookie\Admin\Modules\Pageviews\Includes\Controller' ) ) {
			Pageviews_Controller::get_instance()->maybe_create_table();
		}

		// Placeholder inventory: which pages offer which blocked embed. Read
		// when auditing a GPC exception, so it has to exist before the first
		// one can be minted.
		if ( class_exists( 'FazCookie\Frontend\Includes\Embed_Inventory' ) ) {
			\FazCookie\Frontend\Includes\Embed_Inventory::maybe_create_table();
		}
	}

	/**
	 * Set a temporary flag during the first time installation.
	 *
	 * The transient name was renamed `_faz_first_time_install` →
	 * `faz_first_time_install` to satisfy the wp.org "Use Prefixes"
	 * guideline (a leading underscore counts as a 1-character prefix).
	 * Migrate the legacy name on the same call so installs upgrading
	 * mid-flight don't lose the flag.
	 *
	 * @return void
	 */
	public static function check_for_upgrade() {
		// 30 minutes is enough for the post-activation redirect flow to
		// run (admin lands on the welcome screen, dismisses the notice,
		// browses around). 30 SECONDS — the previous value — was a typo:
		// the flag would expire before the activation_redirect itself
		// fires on a slow-bootstrapping host.
		$ttl = 30 * MINUTE_IN_SECONDS;

		// Migration: copy legacy transient onto the new name and delete it.
		$legacy = get_site_transient( '_faz_first_time_install' );
		if ( false !== $legacy ) {
			set_site_transient( 'faz_first_time_install', $legacy, $ttl );
			delete_site_transient( '_faz_first_time_install' );
		}

		// Per SITE (set_transient), not per network: whether this is a first
		// install is a fact about this site's faz_settings. The site transient
		// above is only read for back-compat and expires on its own.
		if ( false === get_option( 'faz_settings', false ) ) {
			if ( false === get_transient( 'faz_first_time_install' ) ) {
				set_transient( 'faz_first_time_install', true, $ttl );
			}
		}
	}

	/**
	 * Update DB version to track changes to data structure.
	 *
	 * @param string $version Current version.
	 * @return void
	 */
	public static function update_db_version( $version = null ) {
		// The stored value is compared against the MIGRATION KEYS by
		// needs_db_update(), so it must live in their numbering space — not the
		// plugin's. Those two spaces were the same until the fork renumbered
		// the plugin to 1.x while the migration keys stayed on the inherited
		// 3.x scheme, at which point writing FAZ_VERSION here made
		// version_compare( '1.27.0', '3.6.0', '<' ) true forever: the gate
		// never closed, and every release bump replayed the entire migration
		// chain — Migration_V2 included — against live data on the first
		// front-end request. It also silently disabled the geo-migration
		// re-entry pin below, whose own comparison is against '3.6.0'.
		$target = is_null( $version ) ? self::highest_db_update_version() : $version;

		// If the v2 geo-routing migration didn't complete (status was
		// 'partial' / 'no_table'), pin the DB-version option below 3.6.0
		// so the next activator pass re-enters update_db_360() and
		// Migration_V2 picks up the residual columns listed in
		// `faz_geo_v2_migration_pending`. Without this, the updater
		// loop would advance past 3.6.0 and never retry the failed
		// columns on subsequent activates.
		$migration_complete = (bool) get_option( 'faz_geo_v2_migration_complete', true );
		if ( ! $migration_complete && version_compare( $target, '3.6.0', '>=' ) ) {
			$target = '3.5.0';
		}

		update_option( 'faz_cookie_consent_db_version', $target );
	}

	/**
	 * The highest declared migration version.
	 *
	 * Single source of truth for both the write (update_db_version) and the
	 * read (needs_db_update), so the two can no longer drift into different
	 * numbering spaces.
	 *
	 * @return string
	 */
	private static function highest_db_update_version() {
		$versions = array_keys( self::$db_updates );
		if ( empty( $versions ) ) {
			return '0.0.0';
		}
		usort( $versions, 'version_compare' );
		return (string) end( $versions );
	}

	/**
	 * Check if any database changes is required on the latest release
	 *
	 * @return boolean
	 */
	private static function needs_db_update() {
		$current_version = get_option( 'faz_cookie_consent_db_version', '3.0.7' ); // @since 3.0.7 introduced DB migrations
		$updates         = self::$db_updates;
		$update_versions = array_keys( $updates );
		usort( $update_versions, 'version_compare' );
		return ! is_null( $current_version ) && version_compare( $current_version, end( $update_versions ), '<' );
	}

	/**
	 * Update DB if required
	 *
	 * @return void
	 */
	public static function maybe_update_db() {
		if ( self::needs_db_update() ) {
			self::update();
		}
	}

	/**
	 * Run a update check during each release update.
	 *
	 * @return void
	 */
	private static function update() {
		$current_version = get_option( 'faz_cookie_consent_db_version', '3.0.7' );
		foreach ( self::$db_updates as $version => $callbacks ) {
			if ( version_compare( $current_version, $version, '<' ) ) {
				foreach ( $callbacks as $callback ) {
					self::$callback();
				}
			}
		}
	}

	/**
	 * Migrate existing banner contents to support new CCPA/GPC changes
	 *
	 * @return void
	 */
	public static function update_db_307() {
		$items = Controller::get_instance()->get_items();
		foreach ( $items as $item ) {
			$banner   = new Banner( $item->banner_id );
			$contents = $banner->get_contents();
			foreach ( $contents as $language => $content ) {
				$translation = $banner->get_translations( $language );
				$text        = isset( $translation['optoutPopup']['elements']['buttons']['elements']['confirm'] ) ? $translation['optoutPopup']['elements']['buttons']['elements']['confirm'] : 'Save My Preferences';
				$content['optoutPopup']['elements']['buttons']['elements']['confirm'] = $text;
				$contents[ $language ] = $content;
			}
			$banner->set_contents( $contents );
			$banner->save();
		}
	}

	public static function update_db_321() {
		$items = Controller::get_instance()->get_items();
		foreach ( $items as $item ) {
			$banner   = new Banner( $item->banner_id );
			$contents = $banner->get_contents();
			$settings = $banner->get_settings();
			if ( isset($contents['en']) ) {
				$translation = $banner->get_translations( 'en' );
				$text        = isset( $translation['optoutPopup']['elements']['gpcOption']['elements']['description'] ) ? $translation['optoutPopup']['elements']['gpcOption']['elements']['description'] : "<p>Your opt-out settings for this website have been respected since we detected a <b>Global Privacy Control</b> signal from your browser and, therefore, you cannot change this setting.</p>";
				$contents['en']['optoutPopup']['elements']['gpcOption']['elements']['description'] = $text;
			}
			if ( isset($settings['config']) ) {
				$settings['config']['preferenceCenter']['elements']['categories']['elements']['toggle']['status']=!$settings['config']['categoryPreview']['status'];
			}
			$banner->set_contents( $contents );
			$banner->set_settings( $settings );
			$banner->save();
		}
	}

	/**
	 * Fix MySQL schema compatibility for TEXT/LONGTEXT columns.
	 * Remove DEFAULT values from TEXT/LONGTEXT columns to prevent MySQL errors.
	 *
	 * @since 3.3.7
	 * @return void
	 */
	public static function update_db_337() {
		// Reset table version options to force schema update with corrected definitions
		delete_option( 'faz_banners_table_version' );
		delete_option( 'faz_cookie_table_version' );
		delete_option( 'faz_cookie_category_table_version' );

		// Reinstall tables with the corrected schema (without DEFAULT on TEXT/LONGTEXT columns)
		$controllers = array(
			'FazCookie\Admin\Modules\Banners\Includes\Controller',
			'FazCookie\Admin\Modules\Cookies\Includes\Cookie_Controller',
			'FazCookie\Admin\Modules\Cookies\Includes\Category_Controller',
		);

		foreach ( $controllers as $controller_class ) {
			if ( class_exists( $controller_class ) ) {
				$controller = $controller_class::get_instance();
				$controller->install_tables();
			}
		}
	}

	public static function update_db_340() {
		// Only run this migration for users who have migrated from legacy UI
		$migration_options = get_option( 'faz_migration_options', array() );
		$migration_status  = isset( $migration_options['status'] ) ? $migration_options['status'] : false;

		if ( ! $migration_status ) {
			return;
		}

		$items = Controller::get_instance()->get_items();
		foreach ( $items as $item ) {
			$banner   = new Banner( $item->banner_id );
			$settings = $banner->get_settings();
			$law      = $banner->get_law();

			// For CCPA banners, explicitly disable the accept button
			if ( 'ccpa' === $law ) {
				if ( isset( $settings['config']['notice']['elements']['buttons']['elements']['accept'] ) ) {
					$settings['config']['notice']['elements']['buttons']['elements']['accept']['status'] = false;
					$banner->set_settings( $settings );
					$banner->save();
				}
			} else {
				// For non-CCPA banners, enable the accept button if it's disabled
				if ( isset( $settings['config']['notice']['elements']['buttons']['elements']['accept']['status'] )
					&& false === $settings['config']['notice']['elements']['buttons']['elements']['accept']['status'] ) {
					$settings['config']['notice']['elements']['buttons']['elements']['accept']['status'] = true;
					$banner->set_settings( $settings );
					$banner->save();
				}
			}
		}
	}

	/**
	 * Force dbDelta to re-run on the banners table so new indexes are applied.
	 *
	 * @since 3.4.1
	 * @return void
	 */
	public static function update_db_341() {
		delete_option( 'faz_banners_table_version' );

		$controller_class = 'FazCookie\Admin\Modules\Banners\Includes\Controller';
		if ( class_exists( $controller_class ) ) {
			$controller_class::get_instance()->install_tables();
		}
	}

	/**
	 * Add target_countries (JSON array of ISO-3166 alpha-2 codes) and priority
	 * (int) columns to wp_faz_banners. Backfill existing rows with the
	 * "match-all" empty array (so the post-upgrade behaviour is identical to
	 * the single-banner mode) and ensure exactly one banner carries
	 * banner_default=1 (the fallback row used when no target matches).
	 *
	 * Idempotent: the column-add step uses dbDelta which no-ops if the columns
	 * already exist; the backfill step only touches rows whose target_countries
	 * is NULL or empty string (i.e. rows the column-add just introduced).
	 *
	 * @since 1.14.0
	 * @return void
	 */
	public static function update_db_350() {
		global $wpdb;

		// 1. Re-run install_tables so dbDelta picks up the new columns
		//    (`target_countries longtext`, `priority int(11)`).
		//    install() calls install_all_tables() BEFORE maybe_update_db(),
		//    which already set faz_banners_table_version = FAZ_VERSION. By
		//    the time this migration runs, install_tables()'s version-gate
		//    (`get_option(...) !== FAZ_VERSION`) is false and dbDelta never
		//    re-runs — the new columns would never be added. Mirror
		//    update_db_341() and clear the version option first so
		//    install_tables() actually invokes dbDelta.
		delete_option( 'faz_banners_table_version' );
		$controller_class = 'FazCookie\Admin\Modules\Banners\Includes\Controller';
		if ( class_exists( $controller_class ) ) {
			$controller_class::get_instance()->install_tables();
		}

		$table = $wpdb->prefix . 'faz_banners';

		// 1a. Safety net for MySQL 8.0 STRICT_TRANS_TABLES installs where
		//     dbDelta's `longtext NOT NULL` ADD COLUMN can refuse to
		//     materialise the new columns. Probe information_schema and
		//     issue an explicit ALTER + NULL-to-default backfill when
		//     dbDelta silently skipped them. Both columns are checked
		//     independently so a partial migration is detected.
		$schema = $wpdb->get_var( 'SELECT DATABASE()' );
		if ( $schema ) {
			$tc_exists = (int) $wpdb->get_var(
				$wpdb->prepare(
					'SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = %s AND TABLE_NAME = %s AND COLUMN_NAME = %s',
					$schema,
					$wpdb->prefix . 'faz_banners',
					'target_countries'
				)
			);
			if ( 0 === $tc_exists ) {
				// F002/F009 fix: match the canonical CREATE TABLE schema in
				// class-controller.php which declares this column NOT NULL
				// (longtext NOT NULL). The pre-fix safety-net added it as
				// NULL-able, producing a nullability drift between fresh
				// installs (NOT NULL) and upgraded installs (NULL-able).
				//
				// F106 fix (1.14.3): the pre-fix one-shot
				// `ALTER … ADD COLUMN longtext NOT NULL` (no DEFAULT)
				// failed on MySQL with sql_mode=STRICT_TRANS_TABLES
				// (default 5.7+) when the table was non-empty, because
				// existing rows had no value to populate the new
				// non-nullable column. Use a 3-step idempotent path:
				//   1. ADD COLUMN as NULL-able (always succeeds).
				//   2. UPDATE backfill any NULL with '[]'.
				//   3. ALTER COLUMN to NOT NULL (now safe — no NULLs).
				// `longtext NOT NULL DEFAULT '[]'` would be one-shot but
				// MySQL pre-8.0.13 doesn't support DEFAULT on longtext
				// at all — strict mode + portability beats elegance.
				// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared,WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching,PluginCheck.Security.DirectDB.UnescapedDBParameter -- one-shot DDL on the plugin's custom table; $table = $wpdb->prefix . 'faz_banners' (no user input), column type is a fixed literal.
				$wpdb->query( "ALTER TABLE `{$table}` ADD COLUMN `target_countries` longtext NULL" );
				// Backfill any NULL or empty-string rows with the
				// canonical empty-array value before tightening the
				// constraint. Skipped automatically when the table is
				// empty.
				// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared,WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching,PluginCheck.Security.DirectDB.UnescapedDBParameter
				$wpdb->query( "UPDATE `{$table}` SET `target_countries` = '[]' WHERE `target_countries` IS NULL OR `target_countries` = ''" );
				// Now lock down to NOT NULL — every row has a value.
				// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared,WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching,PluginCheck.Security.DirectDB.UnescapedDBParameter
				$wpdb->query( "ALTER TABLE `{$table}` MODIFY COLUMN `target_countries` longtext NOT NULL" );
			}
			$pr_exists = (int) $wpdb->get_var(
				$wpdb->prepare(
					'SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = %s AND TABLE_NAME = %s AND COLUMN_NAME = %s',
					$schema,
					$wpdb->prefix . 'faz_banners',
					'priority'
				)
			);
			if ( 0 === $pr_exists ) {
				// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared,WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- one-shot DDL; column type + default are fixed literals.
				$wpdb->query( "ALTER TABLE `{$table}` ADD COLUMN `priority` int(11) NOT NULL DEFAULT 0" );
				// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared,WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- one-shot DDL.
				$wpdb->query( "ALTER TABLE `{$table}` ADD INDEX `priority` (`priority`)" );
			}
		}

		// 2. Backfill target_countries on rows that the column-add introduced.
		//    Empty JSON array '[]' means "match every visitor" — preserves the
		//    pre-upgrade behaviour where the banner showed to everyone gated
		//    only by geo_targeting on/off.
		// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared,WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- table identifier is $wpdb->prefix + literal "faz_banners"; values are bound via %s placeholders.
		$wpdb->query(
			$wpdb->prepare(
				"UPDATE `{$table}` SET `target_countries` = %s WHERE `target_countries` IS NULL OR `target_countries` = %s",
				'[]',
				''
			)
		);

		// 3. Ensure exactly ONE banner is the fallback default.
		//    Cases handled:
		//      - 0 defaults → promote the first status=1 row (the currently
		//        active banner pre-upgrade); if there's no active banner
		//        either, promote the lowest banner_id so the selector still
		//        has something to serve.
		//      - >1 defaults → reset every default flag, then promote a
		//        single canonical row (same selection rule as above).
		//        Multiple defaults make the last-resort fallback non-
		//        deterministic, so this case must be flattened too.
		// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared,WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- table identifier is $wpdb->prefix + literal "faz_banners"; values are bound via %d placeholder.
		$has_default = (int) $wpdb->get_var(
			$wpdb->prepare(
				"SELECT COUNT(banner_id) FROM `{$table}` WHERE `banner_default` = %d",
				1
			)
		);
		if ( 1 !== $has_default ) {
			// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared,WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- table identifier is $wpdb->prefix + literal "faz_banners"; values are bound via %d placeholders.
			$fallback_id = (int) $wpdb->get_var(
				$wpdb->prepare(
					"SELECT banner_id FROM `{$table}` WHERE `status` = %d ORDER BY banner_id ASC LIMIT %d",
					1,
					1
				)
			);
			if ( $fallback_id <= 0 ) {
				// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared,WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- table identifier is $wpdb->prefix + literal "faz_banners"; value bound via %d placeholder.
				$fallback_id = (int) $wpdb->get_var(
					$wpdb->prepare(
						"SELECT banner_id FROM `{$table}` ORDER BY banner_id ASC LIMIT %d",
						1
					)
				);
			}
			if ( $fallback_id > 0 ) {
				// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared,WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- table identifier is $wpdb->prefix + literal "faz_banners"; value bound via %d placeholder.
				$wpdb->query(
					$wpdb->prepare(
						"UPDATE `{$table}` SET `banner_default` = %d WHERE `banner_default` <> %d",
						0,
						0
					)
				);
				// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- one-shot migration write to the custom faz_banners table; row identifier is the integer banner_id we just selected.
				$wpdb->update( $table, array( 'banner_default' => 1 ), array( 'banner_id' => $fallback_id ), array( '%d' ), array( '%d' ) );
			}
		}

		// F103 fix (1.14.3) + F303 fix (1.14.4): upgrade-path companion
		// to the `ENGINE=InnoDB` literals in get_schema(). dbDelta does
		// NOT migrate existing tables' storage engines — installs that
		// historically created these tables under a MyISAM default
		// would stay on MyISAM forever, defeating any START TRANSACTION
		// the controllers issue against them. MyISAM-on-InnoDB-host is
		// rare in 2026 but legacy AWS RDS parameter groups and
		// customised shared hosts still trip it.
		//
		// Tables that participate in transactional code paths:
		// - faz_banners: delete_item() wraps DELETE + promote_fallback
		// - faz_cookies + faz_cookie_categories: settings import in
		//   admin/modules/settings/api/class-api.php uses START
		//   TRANSACTION to wrap multi-row writes.
		$faz_innodb_tables = array(
			$wpdb->prefix . 'faz_banners',
			$wpdb->prefix . 'faz_cookies',
			$wpdb->prefix . 'faz_cookie_categories',
		);
		// R4-S004 fix (1.14.4): track per-table completion so a partial
		// failure (disk pressure, ROW_FORMAT incompatibility on legacy
		// MyISAM rows >8KB, lock-wait timeout on a busy table) doesn't
		// silently bump db_version past 1.14.3 and leave the failed
		// table stuck on MyISAM forever. We accumulate failures and
		// the caller (maybe_update_db) can compare the resulting
		// `faz_innodb_migration_pending` option on the next admin
		// load to detect incomplete migration and retry.
		$faz_innodb_failed = array();
		foreach ( $faz_innodb_tables as $faz_innodb_table ) {
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching
			$current_engine = $wpdb->get_var(
				$wpdb->prepare(
					"SELECT `ENGINE` FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = %s",
					$faz_innodb_table
				)
			);
			if ( $current_engine && 'InnoDB' !== $current_engine ) {
				// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared,WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching,PluginCheck.Security.DirectDB.UnescapedDBParameter
				$alter_result = $wpdb->query( "ALTER TABLE `{$faz_innodb_table}` ENGINE=InnoDB" );
				if ( false === $alter_result ) {
					$faz_innodb_failed[] = $faz_innodb_table;
				}
			}
		}
		if ( ! empty( $faz_innodb_failed ) ) {
			// Persist the failure list so a re-run of update_db_350 (on
			// next admin load, since maybe_update_db re-enters per
			// request) can target only the still-pending tables.
			// Storing as a non-autoloaded option keeps the hot path lean.
			update_option( 'faz_innodb_migration_pending', $faz_innodb_failed, false );
			if ( function_exists( 'error_log' ) ) {
				error_log( // phpcs:ignore WordPress.PHP.DevelopmentFunctions.error_log_error_log
					sprintf(
						'[FAZ Cookie Manager] InnoDB migration failed for: %s — settings-import transactions on these tables will be silent no-ops until the engine is converted.',
						implode( ', ', $faz_innodb_failed )
					)
				);
			}
		} else {
			// Clear any stale pending flag from prior partial runs.
			delete_option( 'faz_innodb_migration_pending' );
		}

		faz_clear_banner_template_cache();
	}

	/**
	 * Geo-routing v2 schema migration (spec 001 — task T015).
	 *
	 * Adds 7 NULL-default columns to wp_faz_consent_logs via online DDL.
	 * Delegated to \FazCookie\Includes\Migration_V2 (R4-S004 pattern):
	 *   - Probes MySQL version (5.7.6+ required for INPLACE, LOCK=NONE)
	 *   - Per-column ALTER with idempotent re-entry
	 *   - Persists `faz_geo_v2_migration_pending` on partial failure
	 *
	 * Constitution V Auditable Records: NULL on legacy rows is correct
	 * (pre-v2 visits had no geo context to capture).
	 *
	 * @since 1.15.0
	 * @return void
	 */
	public static function update_db_360() {
		$status = \FazCookie\Includes\Migration_V2::run();

		// Propagate non-success states so the updater pipeline can retry
		// instead of silently advancing past 3.6.0 with v2 still
		// half-applied. `faz_geo_v2_migration_complete` is consulted by
		// update_db_version() — when not true, the DB version option is
		// pinned to the previous milestone (3.5.0) so the next activator
		// invocation re-runs update_db_360() and Migration_V2::run() can
		// pick up where it left off (`faz_geo_v2_migration_pending`
		// already lists residual columns from the R4-S004 pattern).
		//
		// Notes:
		// - `ok`        → migration succeeded this run.
		// - `no_op`     → already complete on a previous run.
		// - `mysql_too_old` → admin explicitly opted out of v2 by virtue
		//                     of running below MIN_INNODB_VERSION; mark
		//                     complete so we don't loop the upgrader, but
		//                     leave `faz_geo_v2_disabled_reason` set so
		//                     consumer code knows to skip v2 columns.
		// - `partial`   → some columns added, others failed mid-ALTER;
		//                 keep the pipeline pinned at 3.5.0 so the next
		//                 activator run retries.
		// - `no_table`  → consent_logs table missing; downstream
		//                 install_all_tables() will create it, then the
		//                 next activator pass migrates.
		$complete = in_array( $status, array( 'ok', 'no_op', 'mysql_too_old' ), true );
		update_option( 'faz_geo_v2_migration_complete', $complete, false );

		if ( function_exists( 'error_log' ) && in_array( $status, array( 'mysql_too_old', 'partial', 'no_table' ), true ) ) {
			// phpcs:ignore WordPress.PHP.DevelopmentFunctions.error_log_error_log
			error_log( sprintf(
				'[FAZ Cookie Manager] geo-routing v2 migration status: %s. Check faz_geo_v2_migration_pending / faz_geo_v2_disabled_reason options for details.',
				$status
			) );
		}
	}

	/**
	 * Ensure the "uncategorized" cookie category exists.
	 */
	public static function ensure_uncategorized_category() {
		self::ensure_category_by_slug( 'uncategorized', array(
			'name'        => 'Uncategorized',
			'description' => 'Cookies that have not yet been categorized.',
		), false );
	}

	/**
	 * Fix uncategorized category to opt-out by default (GDPR compliance).
	 * Existing installs had prior_consent=1 (opt-in), which violates GDPR.
	 */
	public static function fix_uncategorized_prior_consent() {
		if ( get_option( 'faz_uncategorized_consent_fixed' ) ) {
			return;
		}
		global $wpdb;
		$table = $wpdb->prefix . 'faz_cookie_categories';
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- one-time SHOW TABLES probe in the activation/upgrade path; result is meaningful only at this moment and must not be cached.
		if ( $wpdb->get_var( $wpdb->prepare( "SHOW TABLES LIKE %s", $table ) ) === $table ) {
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- one-shot data migration write to the plugin's custom `faz_cookie_categories` table; runs only on activation and is invalidated by Cache::invalidate_cache_group when the controller next reads the row.
			$wpdb->update(
				$table,
				array( 'prior_consent' => 0 ),
				array( 'slug' => 'uncategorized' ),
				array( '%d' ),
				array( '%s' )
			);
		}
		update_option( 'faz_uncategorized_consent_fixed', 1, false );
	}

	/**
	 * One-time migration: enable readMore link and closeButton on the banner.
	 * GDPR requires a cookie policy link and a non-ambiguous way to dismiss.
	 */
	public static function fix_banner_gdpr_defaults() {
		if ( get_option( 'faz_banner_gdpr_defaults_fixed' ) ) {
			return;
		}
		global $wpdb;
		$table = $wpdb->prefix . 'faz_banners';
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- one-time SHOW TABLES probe in the activation/upgrade path.
		if ( $wpdb->get_var( $wpdb->prepare( "SHOW TABLES LIKE %s", $table ) ) !== $table ) {
			return;
		}
		// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared,WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- $table is $wpdb->prefix + literal "faz_banners" (escaped via esc_sql); one-time read inside the activation/upgrade migration runner — caching would defeat the purpose.
		$rows = $wpdb->get_results( "SELECT banner_id, settings FROM `" . esc_sql( $table ) . "`" );
		foreach ( $rows as $row ) {
			$settings = json_decode( $row->settings, true );
			if ( ! is_array( $settings ) ) {
				continue;
			}
			$changed = false;
			// Enable readMore link.
			if ( isset( $settings['config']['notice']['elements']['buttons']['elements']['readMore']['status'] )
				&& ! $settings['config']['notice']['elements']['buttons']['elements']['readMore']['status'] ) {
				$settings['config']['notice']['elements']['buttons']['elements']['readMore']['status'] = true;
				$changed = true;
			}
			// Enable close button.
			if ( isset( $settings['config']['notice']['elements']['closeButton']['status'] )
				&& ! $settings['config']['notice']['elements']['closeButton']['status'] ) {
				$settings['config']['notice']['elements']['closeButton']['status'] = true;
				$changed = true;
			}
			if ( $changed ) {
				// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- one-shot migration write to the custom faz_banners table; row identifier is the integer banner_id we just selected, value is JSON-encoded with `%s`. Cache is invalidated below by faz_clear_banner_template_cache().
				$wpdb->update(
					$table,
					array( 'settings' => wp_json_encode( $settings, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE ) ),
					array( 'banner_id' => $row->banner_id ),
					array( '%s' ),
					array( '%d' )
				);
			}
		}
		// Clear banner template cache (base + language variants) to force regeneration.
		faz_clear_banner_template_cache();
		update_option( 'faz_banner_gdpr_defaults_fixed', 1, false );
	}

	/**
	 * Fix the brand logo URL in banner settings after moving cookie.png
	 * from plugin root to frontend/images/.
	 *
	 * Replaces any stored URL ending in /faz-cookie-manager/cookie.png
	 * with /faz-cookie-manager/frontend/images/cookie.png.
	 * Idempotent — runs once, guarded by option flag.
	 */
	public static function fix_brand_logo_path() {
		if ( get_option( 'faz_brand_logo_path_fixed' ) ) {
			return;
		}
		global $wpdb;
		$table = $wpdb->prefix . 'faz_banners';
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- one-time SHOW TABLES probe in the activation/upgrade path.
		if ( $wpdb->get_var( $wpdb->prepare( "SHOW TABLES LIKE %s", $table ) ) !== $table ) {
			return;
		}
		// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared,WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- $table is $wpdb->prefix + literal "faz_banners" (escaped via esc_sql); one-time read inside an activation-only migration that rewrites a stored URL prefix.
		$rows = $wpdb->get_results( "SELECT banner_id, settings FROM `" . esc_sql( $table ) . "`" );
		$old_suffix = '/faz-cookie-manager/cookie.png';
		$new_suffix = '/faz-cookie-manager/frontend/images/cookie.png';
		foreach ( $rows as $row ) {
			$settings = json_decode( $row->settings, true );
			if ( ! is_array( $settings ) ) {
				continue;
			}
			$url = isset( $settings['config']['notice']['elements']['brandLogo']['meta']['url'] )
				? $settings['config']['notice']['elements']['brandLogo']['meta']['url']
				: '';
			if ( $url && false !== strpos( $url, $old_suffix ) ) {
				$settings['config']['notice']['elements']['brandLogo']['meta']['url'] = str_replace(
					$old_suffix,
					$new_suffix,
					$url
				);
				// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- one-shot migration write to the custom faz_banners table; banner_id comes from the SELECT just above. Cache invalidated by faz_clear_banner_template_cache() at the end of this function.
				$wpdb->update(
					$table,
					array( 'settings' => wp_json_encode( $settings, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE ) ),
					array( 'banner_id' => $row->banner_id ),
					array( '%s' ),
					array( '%d' )
				);
			}
		}
		// Clear banner template cache (base + language variants) to force regeneration with new URL.
		faz_clear_banner_template_cache();
		update_option( 'faz_brand_logo_path_fixed', 1, false );
	}

	/**
	 * Ensure the faz_cookie_categories.share_personal_data column exists.
	 *
	 * CPRA §1798.140(ah) distinguishes "sharing" (cross-context behavioural
	 * advertising) from a "sale". 1.17.2 adds a dedicated share_personal_data
	 * flag alongside sell_personal_data. dbDelta in install_tables() adds the
	 * column on the normal version-gated upgrade path, but this idempotent guard
	 * covers installs that were already on a 1.17.2 dev build (same table
	 * version, so dbDelta would not re-run) and any host where dbDelta skipped
	 * the ALTER. Existing rows get the schema default 1 (opt-out-able).
	 */
	public static function ensure_share_personal_data_column() {
		if ( get_option( 'faz_share_personal_data_column_added' ) ) {
			return;
		}
		global $wpdb;
		$table = $wpdb->prefix . 'faz_cookie_categories';
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- one-time SHOW TABLES probe in the activation/upgrade path.
		if ( $wpdb->get_var( $wpdb->prepare( 'SHOW TABLES LIKE %s', $table ) ) !== $table ) {
			return;
		}
		// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared,WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- $table is $wpdb->prefix + literal; SHOW COLUMNS probe, no user input.
		$has_column = $wpdb->get_var( "SHOW COLUMNS FROM `" . esc_sql( $table ) . "` LIKE 'share_personal_data'" );
		if ( ! $has_column ) {
			// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared,WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching,PluginCheck.Security.DirectDB.UnescapedDBParameter -- $table is $wpdb->prefix + literal "faz_cookie_categories"; the column definition is a fixed literal (no user input); one-shot DDL on the activation/upgrade path.
			$result = $wpdb->query( "ALTER TABLE `" . esc_sql( $table ) . "` ADD COLUMN `share_personal_data` int(11) NOT NULL DEFAULT 1 AFTER `sell_personal_data`" );
			if ( false === $result ) {
				// The ALTER failed: throw so run_pending_migrations() does not mark
				// the migration set complete and the column is retried on the next
				// admin load, instead of permanently flagging it as added.
				throw new \RuntimeException( 'FAZ: failed to add the share_personal_data column; migration will retry.' );
			}
		}
		Category_Controller::get_instance()->delete_cache();
		update_option( 'faz_share_personal_data_column_added', 1, false );
	}

	/**
	 * Add wp_faz_consent_logs.created_at_gmt and backfill it (1.34.2).
	 *
	 * created_at is the site's wall clock (current_time('mysql')): unambiguous
	 * inside the site, ambiguous once a record leaves it, and off by an hour
	 * around a DST change. The new column holds the same instant in UTC and is
	 * written on every insert from now on (Controller::log_consent()).
	 *
	 * Upgrade path, idempotent and SQLite-friendly, in the shape of
	 * ensure_share_personal_data_column(): SHOW COLUMNS decides, and the one
	 * ALTER adds a NULL-able column and nothing else, so no existing column and
	 * no existing value is touched. Fresh installs get the column from the
	 * CREATE TABLE in Controller::maybe_create_table().
	 *
	 * Backfill: the existing rows are converted in PHP (get_gmt_from_date(), so
	 * no database time-zone function is needed) in batches of
	 * GMT_BACKFILL_BATCH by ascending log_id, from a stored cursor. Only rows
	 * whose created_at_gmt is still NULL are read and written, and only that
	 * column is written. The conversion uses the site's CURRENT time zone,
	 * which is the only information an old row carries: a row written before
	 * the time-zone setting was changed is converted with the new one. The
	 * migration batch runs one batch; larger tables continue through a single
	 * self-rescheduling cron event, so no request does the whole table, and
	 * the batch does not wait for it (see run_pending_migrations()). Rows
	 * with an unparseable created_at keep NULL, and the readers fall back to
	 * the computed value for any row without one.
	 *
	 * @return bool True once the column exists and the backfill is complete.
	 */
	public static function ensure_consent_log_gmt_column() {
		if ( get_option( 'faz_consent_log_gmt_done' ) ) {
			return true;
		}
		global $wpdb;
		$table = $wpdb->prefix . 'faz_consent_logs';
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- one-time SHOW TABLES probe in the upgrade path.
		if ( $wpdb->get_var( $wpdb->prepare( 'SHOW TABLES LIKE %s', $table ) ) !== $table ) {
			// No table yet: Controller::maybe_create_table() creates it with the
			// column. Not marked done, so the flag below is set once it exists.
			return true;
		}
		if ( ! get_option( 'faz_consent_log_gmt_column_added' ) ) {
			// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared,WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- $table is $wpdb->prefix + literal; SHOW COLUMNS probe, no user input.
			$has_column = $wpdb->get_var( 'SHOW COLUMNS FROM `' . esc_sql( $table ) . "` LIKE 'created_at_gmt'" );
			if ( ! $has_column ) {
				// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared,WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching,PluginCheck.Security.DirectDB.UnescapedDBParameter,WordPress.DB.DirectDatabaseQuery.SchemaChange -- $table is $wpdb->prefix + literal "faz_consent_logs"; the column definition is a fixed literal; one-shot DDL on the upgrade path.
				$result = $wpdb->query( 'ALTER TABLE `' . esc_sql( $table ) . '` ADD COLUMN `created_at_gmt` datetime NULL DEFAULT NULL AFTER `created_at`' );
				if ( false === $result ) {
					throw new \RuntimeException( 'FAZ: failed to add the created_at_gmt column; migration will retry.' );
				}
			}
			update_option( 'faz_consent_log_gmt_column_added', 1, false );
		}
		if ( ! self::backfill_consent_log_gmt() ) {
			self::schedule_consent_log_gmt_backfill( 60 );
			return false;
		}
		update_option( 'faz_consent_log_gmt_done', 1, false );
		delete_option( 'faz_consent_log_gmt_cursor' );
		if ( function_exists( 'wp_clear_scheduled_hook' ) ) {
			wp_clear_scheduled_hook( self::GMT_BACKFILL_HOOK );
		}
		return true;
	}

	/**
	 * Whether the migration batch may record its version for the GMT step:
	 * the column exists, and the backfill is complete or its continuation
	 * event is scheduled.
	 *
	 * @return bool
	 */
	private static function consent_log_gmt_settled() {
		if ( self::ensure_consent_log_gmt_column() ) {
			return true;
		}
		return function_exists( 'wp_next_scheduled' ) && false !== wp_next_scheduled( self::GMT_BACKFILL_HOOK );
	}

	/**
	 * Schedule the backfill continuation unless one is already queued.
	 *
	 * Checked with wp_next_scheduled() afterwards rather than through the
	 * return value, which WordPress before 5.1 does not report.
	 *
	 * @param int $delay Seconds from now.
	 * @return bool Whether a continuation event is now scheduled.
	 */
	private static function schedule_consent_log_gmt_backfill( $delay ) {
		if ( ! function_exists( 'wp_next_scheduled' ) || ! function_exists( 'wp_schedule_single_event' ) ) {
			return false;
		}
		if ( ! wp_next_scheduled( self::GMT_BACKFILL_HOOK ) ) {
			wp_schedule_single_event( time() + (int) $delay, self::GMT_BACKFILL_HOOK );
		}
		return false !== wp_next_scheduled( self::GMT_BACKFILL_HOOK );
	}

	/**
	 * Convert one batch of rows without created_at_gmt.
	 *
	 * @return bool True when no row is left to convert.
	 */
	private static function backfill_consent_log_gmt() {
		global $wpdb;
		$table  = $wpdb->prefix . 'faz_consent_logs';
		$cursor = (int) get_option( 'faz_consent_log_gmt_cursor', 0 );
		// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared,WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching,PluginCheck.Security.DirectDB.UnescapedDBParameter -- $table is $wpdb->prefix + literal; bounds bound via prepare(%d); one-shot upgrade backfill.
		$rows = $wpdb->get_results( $wpdb->prepare( "SELECT log_id, created_at FROM {$table} WHERE log_id > %d AND created_at_gmt IS NULL ORDER BY log_id ASC LIMIT %d", $cursor, self::GMT_BACKFILL_BATCH ), ARRAY_A );
		if ( ! is_array( $rows ) ) {
			throw new \RuntimeException( 'FAZ: created_at_gmt backfill could not read the consent log; it will retry.' );
		}
		foreach ( $rows as $row ) {
			$cursor     = max( $cursor, (int) $row['log_id'] );
			$created_at = isset( $row['created_at'] ) ? trim( (string) $row['created_at'] ) : '';
			if ( '' === $created_at || 0 === strpos( $created_at, '0000-00-00' ) || false === strtotime( $created_at ) ) {
				continue;
			}
			$gmt = get_gmt_from_date( $created_at, 'Y-m-d H:i:s' );
			if ( ! is_string( $gmt ) || '' === $gmt ) {
				continue;
			}
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- one-shot upgrade backfill of the plugin's own table.
			$wpdb->update( $table, array( 'created_at_gmt' => $gmt ), array( 'log_id' => (int) $row['log_id'] ), array( '%s' ), array( '%d' ) );
		}
		update_option( 'faz_consent_log_gmt_cursor', $cursor, false );
		return count( $rows ) < self::GMT_BACKFILL_BATCH;
	}

	/**
	 * Cron continuation of the created_at_gmt backfill: a few batches per run,
	 * rescheduled by ensure_consent_log_gmt_column() until complete.
	 *
	 * @return void
	 */
	public static function run_consent_log_gmt_backfill() {
		try {
			for ( $i = 0; $i < 10; $i++ ) {
				if ( self::ensure_consent_log_gmt_column() ) {
					return;
				}
			}
		} catch ( \Throwable $e ) {
			// WordPress removes a single event before it runs the callback,
			// and the migration batch no longer re-enters this step once its
			// version is recorded: returning here without a new event ended
			// the backfill on the first failed read, with the rows it had not
			// reached left without created_at_gmt. Retried later, not at the
			// usual minute, so a database that keeps failing is not hit by a
			// read every minute.
			self::schedule_consent_log_gmt_backfill( 15 * 60 );
		}
	}

	/**
	 * Clear the CCPA opt-out flags on the always-exempt `necessary` category.
	 *
	 * sell_personal_data / share_personal_data both default to 1 at the schema
	 * level, so a seeded `necessary` row inherits sell/share = true even though
	 * strictly-necessary processing is never subject to a CPRA "Do Not Sell or
	 * Share" opt-out (and the admin editor hides those toggles for it). Left as
	 * 1/1 the row is serialized as `ccpaDoNotSell: true` to the frontend and
	 * carried through import/export, contradicting its always-exempt status.
	 * Normalise the stored row to 0/0 so every layer agrees. Idempotent — only
	 * writes when a value is actually non-zero. Runs after
	 * ensure_share_personal_data_column() so the column is guaranteed to exist.
	 */
	public static function clear_necessary_optout_flags() {
		global $wpdb;
		$table = $wpdb->prefix . 'faz_cookie_categories';
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- one-time SHOW TABLES probe in the activation/upgrade path.
		if ( $wpdb->get_var( $wpdb->prepare( 'SHOW TABLES LIKE %s', $table ) ) !== $table ) {
			return;
		}
		// Only `necessary` is normalised CATEGORICALLY here: strictly-necessary
		// cookies are never sold or shared under any configuration, so forcing
		// sell/share=0 on existing installs can't clobber a legitimate admin
		// choice. functional / wordpress-internal are seeded to 0 for NEW
		// installs (Category_Controller::load_default), but they are NOT
		// force-reset here — an admin may have deliberately flagged a
		// functional cookie as shared, and a migration must not silently
		// overwrite that explicit classification. The legacy functional row
		// that was never edited is handled separately, and narrowly, by
		// normalize_legacy_functional_optout_flags().
		// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared,WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- $table is $wpdb->prefix + literal "faz_cookie_categories" (escaped via esc_sql); slug bound via %s; one-shot idempotent migration write.
		$result = $wpdb->query(
			$wpdb->prepare(
				"UPDATE `" . esc_sql( $table ) . "` SET sell_personal_data = 0, share_personal_data = 0 WHERE slug = %s AND ( sell_personal_data <> 0 OR share_personal_data <> 0 )",
				'necessary'
			)
		);
		if ( false === $result ) {
			// Throw so run_pending_migrations() does not bump the version and the
			// normalisation is retried on the next admin load.
			throw new \RuntimeException( 'FAZ: failed to clear opt-out flags on the necessary category; migration will retry.' );
		}
		if ( $result > 0 ) {
			Category_Controller::get_instance()->delete_cache();
		}
	}

	/**
	 * Un-flag the Functional category as sold/shared on installs that never
	 * chose that flag.
	 *
	 * Installs created before 1.17.2 seeded every category from the schema
	 * default, sell_personal_data = share_personal_data = 1, so Functional was
	 * marked as sold and shared. Nobody decided that: 1.17.2 changed the seed
	 * for new installs to 0/0 and left existing rows alone.
	 *
	 * It became visible through Global Privacy Control. A visitor whose browser
	 * sends GPC (Brave by default, privacy-focused Firefox builds such as Zen
	 * and Waterfox) has every sale/share category switched off, so on those
	 * sites the Functional category — a map, a video player, a chat widget —
	 * was denied to them and could not be accepted. A Functional embed is not a
	 * "sale" (no consideration) nor "sharing" (no cross-context behavioural
	 * advertising, Cal. Civ. Code 1798.140(ah)).
	 *
	 * Two rules decide whether the value is the schema's or a person's.
	 *
	 * On a site with no Do-Not-Sell surface the flags cannot be a decision at
	 * all: until this release the Cookies screen HID the Sale / Sharing column
	 * exactly there, so nobody could set them, and `share_personal_data` was
	 * added to the schema later by an ALTER with DEFAULT 1 that stamped every
	 * existing row without touching its dates. Those rows are reset whatever
	 * their dates say — which is the reporter's population, a GDPR site whose
	 * Functional category had been flagged since before 1.17.2 and whose
	 * administrator had edited the row at some point for an unrelated reason.
	 *
	 * Where the column WAS visible (an active banner exposes the opt-out), the
	 * dates are the only evidence: Category_Controller::create_item() writes
	 * date_created and date_modified from the same value, and every save
	 * through the editor or the REST API goes through update_item(), which
	 * advances date_modified. So date_modified = date_created means the row was
	 * never saved. A row that was edited is left exactly as it is; the Cookies
	 * screen now explains the effect of the flag instead.
	 *
	 * It runs ONCE per install (`faz_normalize_legacy_functional_optout_done`).
	 * run_pending_migrations() replays the whole list on every future
	 * MIGRATIONS_VERSION bump, and a settings import inserts rows without their
	 * dates (both then read 0000-00-00), so without the marker a Functional 1/1
	 * an administrator deliberately imported would be reset by some later
	 * release that had nothing to do with it.
	 */
	public static function normalize_legacy_functional_optout_flags() {
		if ( get_option( 'faz_normalize_legacy_functional_optout_done' ) ) {
			return;
		}
		global $wpdb;
		$table = $wpdb->prefix . 'faz_cookie_categories';
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- one-time SHOW TABLES probe in the activation/upgrade path.
		if ( $wpdb->get_var( $wpdb->prepare( 'SHOW TABLES LIKE %s', $table ) ) !== $table ) {
			return; // No table yet: retried on the next run, marker not set.
		}
		$has_optout_surface = false;
		$banner_controller  = '\\FazCookie\\Admin\\Modules\\Banners\\Includes\\Controller';
		if ( class_exists( $banner_controller ) ) {
			$has_optout_surface = (bool) $banner_controller::get_instance()->has_do_not_sell_surface();
		}
		if ( $has_optout_surface ) {
			// The administrator could see and set the toggles: only an untouched
			// row is safe to reset.
			// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared,WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- $table is $wpdb->prefix + literal "faz_cookie_categories" (escaped via esc_sql); slug bound via %s; one-shot idempotent migration write.
			$result = $wpdb->query(
				$wpdb->prepare(
					"UPDATE `" . esc_sql( $table ) . "` SET sell_personal_data = 0, share_personal_data = 0 WHERE slug = %s AND sell_personal_data = 1 AND share_personal_data = 1 AND date_modified = date_created",
					'functional'
				)
			);
		} else {
			// No opt-out surface: the column was hidden, so whatever is stored
			// came from the schema. Either flag being set is enough to match.
			// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared,WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- $table is $wpdb->prefix + literal "faz_cookie_categories" (escaped via esc_sql); slug bound via %s; one-shot idempotent migration write.
			$result = $wpdb->query(
				$wpdb->prepare(
					"UPDATE `" . esc_sql( $table ) . "` SET sell_personal_data = 0, share_personal_data = 0 WHERE slug = %s AND ( sell_personal_data = 1 OR share_personal_data = 1 )",
					'functional'
				)
			);
		}
		if ( false === $result ) {
			// Throw so run_pending_migrations() does not bump the version and the
			// normalisation is retried on the next admin load.
			throw new \RuntimeException( 'FAZ: failed to normalise the legacy Functional opt-out flags; migration will retry.' );
		}
		if ( $result > 0 ) {
			Category_Controller::get_instance()->delete_cache();
			// Say it out loud. The change narrows what a Global Privacy Control
			// signal blocks for this site's visitors, and an administrator who
			// did want Functional treated as sharing must be able to find that
			// out without reading a changelog. Arms the one-time notice in
			// Admin::functional_optout_migration_notice().
			update_option( 'faz_functional_optout_notice', '1', false );
		}
		update_option( 'faz_normalize_legacy_functional_optout_done', 1, false );
	}

	/**
	 * Move the Sourcebuster cookies to Marketing where nobody chose otherwise.
	 *
	 * WooCommerce Order Attribution asks for the WP Consent API's `marketing`
	 * category, and since this release FAZ gates sourcebuster.js on Marketing
	 * too. The cookies it writes, `sbjs_*`, used to be classified as Analytics —
	 * the provider catalogue's old default and the Open Cookie Database's — and
	 * every site that scanned them kept that category in its own cookie list.
	 * The saved list is the first thing the runtime consults, so on those sites
	 * a visitor who accepted Marketing alone got the script, WooCommerce wrote
	 * the cookies, and FAZ's cookie cleanup deleted them again a moment later
	 * because Analytics had not been accepted. Measured: seven cookies written,
	 * gone within 200 ms. The script and its cookies must answer to one consent.
	 *
	 * A row is moved only when the scanner wrote it and nobody saved it since:
	 * Cookie_Controller::create_item() has written date_created and
	 * date_modified from the same real timestamp since 1.0.5, and every save
	 * through the editor or the REST API advances date_modified — the evidence
	 * normalize_legacy_functional_optout_flags() relies on too.
	 *
	 * Zero dates are NOT that evidence. The only writer that leaves them is the
	 * settings import, which copies each row's category from the file and no
	 * history with it, so an imported category may be another site's scan or
	 * an administrator's deliberate choice, and nothing here can tell which.
	 * Those rows are left alone, like a row an administrator saved, and both
	 * are counted so the notice can say what their category now means. The
	 * comparison is against a real date rather than the zero literal, which a
	 * MySQL server in strict mode may refuse.
	 *
	 * Once per install (`faz_move_sourcebuster_marketing_done`), for the reason
	 * the Functional migration gives: run_pending_migrations() replays the list
	 * on every later MIGRATIONS_VERSION bump, and without the marker a category
	 * set afterwards could be overruled by a release that had nothing to do
	 * with it.
	 */
	public static function move_sourcebuster_to_marketing() {
		if ( get_option( 'faz_move_sourcebuster_marketing_done' ) ) {
			return;
		}
		global $wpdb;
		$cookies    = $wpdb->prefix . 'faz_cookies';
		$categories = $wpdb->prefix . 'faz_cookie_categories';
		foreach ( array( $cookies, $categories ) as $table ) {
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- one-time SHOW TABLES probe in the activation/upgrade path.
			if ( $wpdb->get_var( $wpdb->prepare( 'SHOW TABLES LIKE %s', $table ) ) !== $table ) {
				return; // No table yet: retried on the next run, marker not set.
			}
		}
		// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared,WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- $categories is $wpdb->prefix + literal (escaped via esc_sql); slug bound via %s; one-shot migration read.
		$marketing = (int) $wpdb->get_var( $wpdb->prepare( 'SELECT category_id FROM `' . esc_sql( $categories ) . '` WHERE slug = %s', 'marketing' ) );
		// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared,WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- same table and justification as above.
		$analytics = (int) $wpdb->get_var( $wpdb->prepare( 'SELECT category_id FROM `' . esc_sql( $categories ) . '` WHERE slug = %s', 'analytics' ) );
		if ( $marketing <= 0 ) {
			// No Marketing category to move to: nothing this migration can do
			// here, now or later.
			update_option( 'faz_move_sourcebuster_marketing_done', 1, false );
			return;
		}
		$like  = $wpdb->esc_like( 'sbjs_' ) . '%';
		$moved = 0;
		if ( $analytics > 0 ) {
			// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared,WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- $cookies is $wpdb->prefix + literal (escaped via esc_sql); every value bound via prepare(); one-shot idempotent migration write.
			$moved = $wpdb->query(
				$wpdb->prepare(
					"UPDATE `" . esc_sql( $cookies ) . "` SET category = %d WHERE name LIKE %s AND category = %d AND discovered = 1 AND date_modified = date_created AND date_created > '1970-01-01 00:00:00'",
					$marketing,
					$like,
					$analytics
				)
			);
			if ( false === $moved ) {
				// Throw so run_pending_migrations() withholds the version marker
				// and the move is retried on the next admin load.
				throw new \RuntimeException( 'FAZ: failed to move the Sourcebuster cookies to Marketing; migration will retry.' );
			}
		}
		// Rows somebody saved or imported in another category. Left alone, and
		// counted so the notice can say that WooCommerce needs Marketing.
		// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared,WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- same table and justification as above.
		$kept = (int) $wpdb->get_var( $wpdb->prepare( 'SELECT COUNT(*) FROM `' . esc_sql( $cookies ) . '` WHERE name LIKE %s AND category <> %d', $like, $marketing ) );

		if ( $moved > 0 ) {
			Cookie_Controller::get_instance()->delete_cache();
		}
		if ( $moved > 0 || $kept > 0 ) {
			// Arms the one-time notice in Admin::sourcebuster_marketing_notice().
			update_option(
				'faz_sourcebuster_marketing_notice',
				array(
					'moved' => (int) $moved,
					'kept'  => $kept,
				),
				false
			);
		}
		update_option( 'faz_move_sourcebuster_marketing_done', 1, false );
	}

	/**
	 * Option used as a mutex by unslash_cookie_text().
	 */
	const TEXT_UNSLASH_LOCK = 'faz_cookie_text_unslash_lock';

	/**
	 * Seconds after which a held unslash lock is considered abandoned.
	 */
	const TEXT_UNSLASH_LOCK_TTL = 600;

	/**
	 * Strip the slashes the old setters wrote into the cookie and category text.
	 *
	 * Up to 1.39.0 Store::set_description(), Cookie::set_duration() and
	 * Cookie_Categories::set_name() sanitised with wp_filter_post_kses(), which
	 * returns addslashes()-ed output, so wp_faz_cookies.description/duration and
	 * wp_faz_cookie_categories.name/description hold "It\'s" for "It's". The
	 * getters hid it with a stripslashes() on read; [faz_cookie_table], the
	 * faz/cookie-table block, the cookie policy generator and the settings export
	 * read the columns directly and showed the backslash to visitors (wp.org
	 * support: "Extra slashes in cookie tables").
	 *
	 * What this writes is exactly what the getters already returned, so nothing an
	 * administrator sees in the admin or the banner changes: stripslashes() is the
	 * exact inverse of the addslashes() that produced the rows. The one row shape
	 * it cannot tell apart is a value written by a direct database path (an
	 * import, an older migration) that contains a literal backslash; that value
	 * loses it here — but the getters were already stripping it on every read, so
	 * it is the value the admin screen and the banner were showing anyway.
	 *
	 * stripslashes() is not idempotent, so the step must run exactly once:
	 *  - a completion flag (Store::TEXT_UNSLASHED_OPTION) gates it, written in
	 *    the same transaction as the rows and re-read once the lock is held;
	 *  - an INSERT IGNORE mutex in wp_options keeps two concurrent admin requests
	 *    (admin_init also fires on admin-ajax.php, heartbeat included) from both
	 *    stripping; a request that finds the lock held declines and retries;
	 *  - the rows are rewritten in one transaction, rolled back on any failure,
	 *    and each column is its own UPDATE, compare-and-set on the value that was
	 *    read, so a value an administrator re-saved (clean) in the meantime is
	 *    left alone and the other column of that row is still converted.
	 * The tables are InnoDB since update_db_350(), so the rollback is real.
	 *
	 * @return bool True when done (now or before); false when it declined (tables
	 *              missing, another request holds the lock) and must be retried.
	 * @throws \RuntimeException When the rows cannot be read or written.
	 */
	public static function unslash_cookie_text() {
		if ( ! Store::legacy_slashes_pending() ) {
			return true;
		}
		global $wpdb;
		$cookies    = $wpdb->prefix . 'faz_cookies';
		$categories = $wpdb->prefix . 'faz_cookie_categories';
		foreach ( array( $cookies, $categories ) as $table ) {
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- one-time SHOW TABLES probe in the upgrade path.
			if ( $wpdb->get_var( $wpdb->prepare( 'SHOW TABLES LIKE %s', $table ) ) !== $table ) {
				return false; // No table yet: retried on the next run, flag not set.
			}
		}
		if ( ! self::claim_text_unslash_lock() ) {
			return false; // Another request is doing it; the batch retries and finds the flag.
		}
		// The flag read above may be stale: another request can have finished,
		// and released the lock, between that read and this claim.
		try {
			$already_done = Store::text_unslashed_in_db();
		} catch ( \RuntimeException $e ) {
			self::release_text_unslash_lock();
			throw $e;
		}
		if ( $already_done ) {
			self::release_text_unslash_lock();
			self::forget_text_unslashed_option();
			return true;
		}
		// The flag can join the transaction only when the options table is
		// known to be transactional. On MyISAM a ROLLBACK would leave it set over rows that
		// went back to their slashed form, and every later run would skip them:
		// there it is written right after the COMMIT instead, which leaves only
		// a crash between the two statements uncovered.
		$flag_in_transaction = self::options_table_is_transactional();

		$targets = array(
			array(
				'table'   => $cookies,
				'id'      => 'cookie_id',
				'columns' => array( 'description', 'duration' ),
			),
			array(
				'table'   => $categories,
				'id'      => 'category_id',
				'columns' => array( 'name', 'description' ),
			),
		);

		$changed = false;
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- one-shot migration transaction.
		if ( false === $wpdb->query( 'START TRANSACTION' ) ) {
			// Without a transaction a failure half-way could not be rolled back,
			// and the retry would strip the rows already written a second time.
			self::release_text_unslash_lock();
			throw new \RuntimeException( 'FAZ: could not start the cookie text unslash transaction; migration will retry.' );
		}
		try {
			foreach ( $targets as $target ) {
				$table = esc_sql( $target['table'] );
				// phpcs:ignore WordPress.DB.PreparedSQL.NotPrepared,WordPress.DB.PreparedSQL.InterpolatedNotPrepared,WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- table is $wpdb->prefix + literal (escaped); column names are literals from $targets; no user input; one-shot migration read.
				$rows = $wpdb->get_results( 'SELECT `' . $target['id'] . '`, `' . implode( '`, `', $target['columns'] ) . '` FROM `' . $table . '`', ARRAY_A );
				// get_results() returns an empty array on a failed query too.
				if ( ! is_array( $rows ) || '' !== (string) $wpdb->last_error ) {
					throw new \RuntimeException( 'FAZ: could not read the cookie text to unslash; migration will retry.' );
				}
				foreach ( $rows as $row ) {
					// One UPDATE per column, each compare-and-set on its own value:
					// a row where another write changed one column meanwhile still
					// gets the other one converted, instead of keeping its slashes
					// after the flag says every row is clean.
					foreach ( $target['columns'] as $column ) {
						if ( ! isset( $row[ $column ] ) ) {
							continue;
						}
						$stored    = (string) $row[ $column ];
						$unslashed = Store::unslash_text_column( $stored );
						if ( $unslashed === $stored ) {
							continue;
						}
						// The comparison is binary: under the case- and accent-insensitive
						// collation the tables inherit, "= %s" also matches a value saved
						// meanwhile that differs only in case or accents, and the UPDATE
						// would overwrite it with the old text.
						// phpcs:ignore WordPress.DB.PreparedSQL.NotPrepared,WordPress.DB.PreparedSQL.InterpolatedNotPrepared,PluginCheck.Security.DirectDB.UnescapedDBParameter,WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- table/column names are literals (table escaped); every value bound via prepare(); one-shot migration write, caches busted below.
						$written = $wpdb->query( $wpdb->prepare( 'UPDATE `' . $table . '` SET `' . $column . '` = %s WHERE `' . $target['id'] . '` = %d AND CAST(`' . $column . '` AS BINARY) = CAST(%s AS BINARY)', $unslashed, (int) $row[ $target['id'] ], $stored ) );
						if ( false === $written ) {
							throw new \RuntimeException( 'FAZ: failed to unslash the cookie text; migration will retry.' );
						}
						$changed = $changed || $written > 0;
					}
				}
			}
			// The completion flag is written inside the same transaction as the
			// rows: written after the COMMIT, a request that died in between would
			// leave converted rows with no flag, and the next run would strip them
			// again.
			if ( $flag_in_transaction && ! self::write_text_unslashed_flag() ) {
				throw new \RuntimeException( 'FAZ: could not record the cookie text unslash; migration will retry.' );
			}
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- one-shot migration transaction.
			if ( false === $wpdb->query( 'COMMIT' ) ) {
				throw new \RuntimeException( 'FAZ: could not commit the unslashed cookie text; migration will retry.' );
			}
		} catch ( \Throwable $e ) {
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- one-shot migration transaction.
			$wpdb->query( 'ROLLBACK' );
			self::release_text_unslash_lock();
			throw $e instanceof \RuntimeException ? $e : new \RuntimeException( 'FAZ: unslashing the cookie text failed; migration will retry.', 0, $e );
		}
		if ( ! $flag_in_transaction && ! self::write_text_unslashed_flag() && ! self::write_text_unslashed_flag() ) {
			// The rows are committed and cannot be taken back; the write is tried
			// twice. The lock is left to expire rather than released, so no run
			// strips the rows again before then. Past it, this is the same
			// window as a crash between the COMMIT and the flag.
			self::forget_text_unslashed_option();
			throw new \RuntimeException( 'FAZ: the cookie text was unslashed but the flag could not be recorded.' );
		}

		self::forget_text_unslashed_option();
		self::release_text_unslash_lock();
		if ( $changed ) {
			self::refresh_cookie_translation_caches();
		}
		return true;
	}

	/**
	 * Take the unslash mutex: an atomic INSERT IGNORE of the lock option.
	 *
	 * add_option() is no use here: it writes with ON DUPLICATE KEY UPDATE, so two
	 * callers both "succeed". INSERT IGNORE inserts one row or none, which is the
	 * same primitive WP_Upgrader::create_lock() relies on. A lock older than
	 * TEXT_UNSLASH_LOCK_TTL is taken over with a compare-and-set on its timestamp.
	 *
	 * @return bool True when this request holds the lock.
	 */
	private static function claim_text_unslash_lock() {
		global $wpdb;
		$now = (string) time();
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- atomic mutex row; the options API cannot express "insert only if absent".
		$inserted = $wpdb->query( $wpdb->prepare( "INSERT IGNORE INTO `{$wpdb->options}` (`option_name`, `option_value`, `autoload`) VALUES (%s, %s, 'no')", self::TEXT_UNSLASH_LOCK, $now ) );
		if ( $inserted ) {
			return true;
		}
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- reads the mutex row written above; must bypass the options cache.
		$held = $wpdb->get_var( $wpdb->prepare( "SELECT `option_value` FROM `{$wpdb->options}` WHERE `option_name` = %s", self::TEXT_UNSLASH_LOCK ) );
		if ( null === $held || (int) $held > (int) $now - self::TEXT_UNSLASH_LOCK_TTL ) {
			return false;
		}
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- compare-and-set takeover of an abandoned mutex row.
		$taken = $wpdb->query( $wpdb->prepare( "UPDATE `{$wpdb->options}` SET `option_value` = %s WHERE `option_name` = %s AND `option_value` = %s", $now, self::TEXT_UNSLASH_LOCK, $held ) );
		return 1 === (int) $taken;
	}

	/**
	 * Write the completion flag behind the options API, which cannot join a
	 * transaction; the cached copies are dropped by the caller.
	 *
	 * Autoloaded: Store::legacy_slashes_pending() reads it on every request that
	 * renders a cookie or category, the frontend included.
	 *
	 * @return bool False when the write failed.
	 */
	private static function write_text_unslashed_flag() {
		global $wpdb;
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- the options API cannot join a transaction; the option cache is cleared after the COMMIT.
		return false !== $wpdb->query( $wpdb->prepare( "INSERT INTO `{$wpdb->options}` (`option_name`, `option_value`, `autoload`) VALUES (%s, '1', 'yes') ON DUPLICATE KEY UPDATE `option_value` = '1'", Store::TEXT_UNSLASHED_OPTION ) );
	}

	/**
	 * Whether a ROLLBACK undoes a write to the options table.
	 *
	 * WordPress does not pick the engine of its own tables, so a legacy host can
	 * still have wp_options on MyISAM. Only an engine read as InnoDB counts: one
	 * the probe cannot read is treated as MyISAM, so the flag goes after the
	 * COMMIT rather than into a transaction that may not take it back.
	 *
	 * @return bool
	 */
	private static function options_table_is_transactional() {
		global $wpdb;
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- one-time engine probe in the upgrade path.
		$engine = $wpdb->get_var( $wpdb->prepare( 'SELECT `ENGINE` FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = %s', $wpdb->options ) );
		return is_string( $engine ) && 0 === strcasecmp( $engine, 'InnoDB' );
	}

	/**
	 * Drop the cached copies of the completion flag, written behind the options
	 * API's back, so get_option() reads the committed value.
	 *
	 * @return void
	 */
	private static function forget_text_unslashed_option() {
		wp_cache_delete( Store::TEXT_UNSLASHED_OPTION, 'options' );
		wp_cache_delete( 'alloptions', 'options' );
		wp_cache_delete( 'notoptions', 'options' );
	}

	/**
	 * Release the unslash mutex.
	 *
	 * @return void
	 */
	private static function release_text_unslash_lock() {
		global $wpdb;
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- deletes the mutex row; never cached.
		$wpdb->query( $wpdb->prepare( "DELETE FROM `{$wpdb->options}` WHERE `option_name` = %s", self::TEXT_UNSLASH_LOCK ) );
	}

	/**
	 * File the Divi Builder editor cookies already in the list as internal.
	 *
	 * Until 1.39.0 a scan run from an editor's browser stored each
	 * `et-saved-post-{ID}-bb` (and the other editor cookies, see
	 * Frontend::DIVI_EDITOR_COOKIE_PREFIXES) under Uncategorized, one row per
	 * edited post. Visitors stopped seeing them as soon as the frontend
	 * learned the prefixes; this moves the stored rows too, so the admin list
	 * and the uncategorized warnings agree with what visitors see. Only rows
	 * still in Uncategorized are moved: a row someone put in a category on
	 * purpose stays where it is.
	 *
	 * @return bool Whether the migration is complete.
	 */
	public static function move_divi_editor_cookies_to_internal() {
		if ( get_option( 'faz_move_divi_editor_internal_done' ) ) {
			return true;
		}
		global $wpdb;
		$cookies    = $wpdb->prefix . 'faz_cookies';
		$categories = $wpdb->prefix . 'faz_cookie_categories';
		foreach ( array( $cookies, $categories ) as $table ) {
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- one-time SHOW TABLES probe in the activation/upgrade path.
			if ( $wpdb->get_var( $wpdb->prepare( 'SHOW TABLES LIKE %s', $table ) ) !== $table ) {
				return false;
			}
		}
		// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared,WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- $categories is $wpdb->prefix + literal (escaped via esc_sql); slug bound via %s; one-shot migration read.
		$internal = (int) $wpdb->get_var( $wpdb->prepare( 'SELECT category_id FROM `' . esc_sql( $categories ) . '` WHERE slug = %s', 'wordpress-internal' ) );
		// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared,WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- same table and justification as above.
		$uncategorized = (int) $wpdb->get_var( $wpdb->prepare( 'SELECT category_id FROM `' . esc_sql( $categories ) . '` WHERE slug = %s', 'uncategorized' ) );
		if ( $internal <= 0 || $uncategorized <= 0 ) {
			// The prerequisite category creation or lookup can fail temporarily.
			// With no editor cookie stored there is nothing to wait for: new
			// scans already file them as internal, so finish instead of holding
			// the whole migration batch back on every admin request.
			$pending = 0;
			foreach ( \FazCookie\Frontend\Frontend::DIVI_EDITOR_COOKIE_PREFIXES as $prefix ) {
				// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared,WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- $cookies is $wpdb->prefix + literal (escaped via esc_sql); value bound via prepare(); one-shot migration read.
				$count = $wpdb->get_var( $wpdb->prepare( 'SELECT COUNT(*) FROM `' . esc_sql( $cookies ) . '` WHERE name LIKE %s', $wpdb->esc_like( $prefix ) . '%' ) );
				if ( null === $count ) {
					// A failed COUNT is not zero rows: finishing here would set the
					// marker and strand an editor cookie in Uncategorized for good.
					return false;
				}
				$pending += (int) $count;
			}
			if ( 0 === $pending ) {
				return update_option( 'faz_move_divi_editor_internal_done', 1, false )
					|| (bool) get_option( 'faz_move_divi_editor_internal_done' );
			}
			return false;
		}
		$moved = 0;
		foreach ( \FazCookie\Frontend\Frontend::DIVI_EDITOR_COOKIE_PREFIXES as $prefix ) {
			// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared,WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- $cookies is $wpdb->prefix + literal (escaped via esc_sql); every value bound via prepare(); one-shot idempotent migration write.
			$n = $wpdb->query(
				$wpdb->prepare(
					'UPDATE `' . esc_sql( $cookies ) . '` SET category = %d WHERE name LIKE %s AND category = %d',
					$internal,
					$wpdb->esc_like( $prefix ) . '%',
					$uncategorized
				)
			);
			if ( false === $n ) {
				if ( $moved > 0 ) {
					Cookie_Controller::get_instance()->delete_cache();
				}
				// Throw so run_pending_migrations() withholds the version marker
				// and the move is retried on the next admin load.
				throw new \RuntimeException( 'FAZ: failed to move the Divi editor cookies to WordPress Internal; migration will retry.' );
			}
			$moved += (int) $n;
		}
		if ( $moved > 0 ) {
			Cookie_Controller::get_instance()->delete_cache();
		}
		return update_option( 'faz_move_divi_editor_internal_done', 1, false )
			|| (bool) get_option( 'faz_move_divi_editor_internal_done' );
	}

	/**
	 * Replace the stock "Necessary" and consent-cookie wording that denied the
	 * consent identifier.
	 *
	 * Until 1.34.2 the bundled Necessary category description ended with "These
	 * cookies do not store any personally identifiable data" (and its
	 * translations), and the fazcookie-consent description said only "Cookie
	 * consent preferences set by the visitor." That cookie carries a random
	 * consent identifier the consent log keys its record on, so both statements
	 * were inaccurate. The bundled files now say so; this carries the change to
	 * the rows an existing install already seeded, because the preference
	 * centre, the generated policy and [faz_cookie_table] all print the stored
	 * value.
	 *
	 * Only a language slot whose value is still a shipped wording (listed in
	 * contents/legacy-stock-text.json; compared with tags stripped and
	 * whitespace and case folded, so an editor round-trip still matches) is
	 * replaced, with the current bundled text for that slot's language — English
	 * when the language ships none. Anything else is an administrator's own
	 * words and stays. Once per site (`faz_necessary_disclosure_text_done`), so
	 * a later MIGRATIONS_VERSION bump cannot overrule someone who deliberately
	 * restores the old sentence; withheld while the tables are missing; a failed
	 * write throws so the batch withholds its version marker and retries.
	 *
	 * "Retried" has to be true, and until the return value it was not: a step
	 * that declined (helpers not loaded, tables missing) returned quietly, the
	 * batch wrote its version marker anyway, and the fast path in
	 * run_pending_migrations() never called this again until a release bumped
	 * MIGRATIONS_VERSION. It now reports the decline the way
	 * seed_own_consent_cookie() does, and the batch withholds the marker.
	 *
	 * Revision 2 (DISCLOSURE_TEXT_REVISION): the Turkish Necessary text arrived
	 * after the first pass, without the two sentences every other language
	 * carries (not used for advertising or tracking; the consent cookie stores
	 * a random identifier). The marker therefore holds the revision a site has
	 * applied instead of a plain 1, and a site that already ran revision 1 is
	 * offered only the wordings listed for the later revisions
	 * (`description_rev2` in legacy-stock-text.json): the earlier list was
	 * applied to it once and is not applied again, which is what "once per
	 * site" promised the administrator who restored an old sentence.
	 *
	 * @return bool True when the step is done (now or on an earlier run); false
	 *              when it declined and must be retried.
	 * @throws \RuntimeException When a row cannot be written.
	 */
	public static function refresh_necessary_disclosure_text() {
		$applied = (int) get_option( 'faz_necessary_disclosure_text_done' );
		if ( $applied >= self::DISCLOSURE_TEXT_REVISION ) {
			return true;
		}
		if ( ! function_exists( 'faz_read_json_file' ) ) {
			return false; // Utilities not loaded in this context: retried later.
		}
		global $wpdb;
		$cookies    = $wpdb->prefix . 'faz_cookies';
		$categories = $wpdb->prefix . 'faz_cookie_categories';
		foreach ( array( $cookies, $categories ) as $table ) {
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- one-time SHOW TABLES probe in the upgrade path.
			if ( $wpdb->get_var( $wpdb->prepare( 'SHOW TABLES LIKE %s', $table ) ) !== $table ) {
				return false; // No table yet: retried on the next run, marker not set.
			}
		}

		$contents = dirname( __DIR__ ) . '/admin/modules/cookies/includes/contents/';
		$legacy   = faz_read_json_file( $contents . 'legacy-stock-text.json' );
		$targets  = array(
			array(
				'table'   => $categories,
				'id'      => 'category_id',
				'column'  => 'slug',
				'key'     => 'necessary',
				'legacy'  => self::legacy_stock_wordings( $legacy['categories']['necessary'] ?? array(), $applied ),
				'catalog' => 'categories',
			),
			array(
				'table'   => $cookies,
				'id'      => 'cookie_id',
				'column'  => 'name',
				'key'     => 'fazcookie-consent',
				'legacy'  => self::legacy_stock_wordings( $legacy['cookies']['fazcookie-consent'] ?? array(), $applied ),
				'catalog' => 'cookies',
			),
		);

		$changed = array();
		foreach ( $targets as $target ) {
			$known = array_map( array( __CLASS__, 'fold_stock_text' ), $target['legacy'] );
			if ( empty( $known ) ) {
				continue;
			}
			$current = static function ( $lang ) use ( $contents, $target ) {
				$lang       = strtolower( (string) $lang );
				$candidates = array_unique( array( $lang, substr( $lang, 0, 2 ), 'en' ) );
				foreach ( $candidates as $code ) {
					if ( '' === $code || ! preg_match( '/^[a-z]{2}(-[a-z]{2})?$/', $code ) ) {
						continue;
					}
					$data = faz_read_json_file( $contents . $target['catalog'] . '/' . $code . '.json' );
					$text = $data[ $target['key'] ]['description'] ?? '';
					if ( is_string( $text ) && '' !== $text ) {
						return $text;
					}
				}
				return '';
			};
			// phpcs:ignore WordPress.DB.PreparedSQL.NotPrepared,WordPress.DB.PreparedSQL.InterpolatedNotPrepared,WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- table is $wpdb->prefix + literal (escaped via esc_sql); id/column names are literals from $targets above; value bound via %s; one-shot migration read.
			$rows = $wpdb->get_results( $wpdb->prepare( 'SELECT `' . $target['id'] . '`, description FROM `' . esc_sql( $target['table'] ) . '` WHERE ' . $target['column'] . ' = %s', $target['key'] ), ARRAY_A );
			foreach ( (array) $rows as $row ) {
				$stored  = (string) ( $row['description'] ?? '' );
				$decoded = ( '' !== $stored && '{' === $stored[0] ) ? json_decode( $stored, true ) : null;
				$slots   = is_array( $decoded ) ? $decoded : array( '' => $stored );
				$dirty   = false;
				foreach ( $slots as $lang => $value ) {
					if ( ! is_string( $value ) || ! in_array( self::fold_stock_text( $value ), $known, true ) ) {
						continue;
					}
					$replacement = $current( '' === $lang ? ( function_exists( 'faz_default_language' ) ? faz_default_language() : 'en' ) : $lang );
					if ( '' !== $replacement && $replacement !== $value ) {
						$slots[ $lang ] = $replacement;
						$dirty          = true;
					}
				}
				if ( ! $dirty ) {
					continue;
				}
				$new = is_array( $decoded ) ? wp_json_encode( $slots ) : $slots[''];
				// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- one-shot migration write to a plugin table; caches busted below.
				$written = $wpdb->update(
					$target['table'],
					array( 'description' => $new ),
					array( $target['id'] => (int) $row[ $target['id'] ] ),
					array( '%s' ),
					array( '%d' )
				);
				if ( false === $written ) {
					throw new \RuntimeException( 'FAZ: failed to refresh the Necessary disclosure text; migration will retry.' );
				}
				$changed[ $target['catalog'] ] = true;
			}
		}

		if ( ! empty( $changed['categories'] ) ) {
			Category_Controller::get_instance()->delete_cache();
		}
		if ( ! empty( $changed['cookies'] ) ) {
			Cookie_Controller::get_instance()->delete_cache();
		}
		// The merged bundled catalogues are object-cached for twelve hours, and
		// the bundled Necessary text itself changed in this release.
		foreach ( glob( $contents . 'categories/*.json' ) ?: array() as $file ) {
			wp_cache_delete( 'faz_category_contents_v2_' . basename( $file, '.json' ), 'faz_category_contents' );
		}
		wp_cache_delete( 'faz_category_contents_en', 'faz_category_contents' );
		update_option( 'faz_necessary_disclosure_text_done', self::DISCLOSURE_TEXT_REVISION, false );
		return true;
	}

	/**
	 * The legacy wordings a site has not been offered yet.
	 *
	 * `description` is what revision 1 read; `description_revN` is what
	 * revision N added. A site at revision 0 gets all of them, a site at
	 * revision 1 only the later lists.
	 *
	 * @param mixed $entry   One entry of legacy-stock-text.json.
	 * @param int   $applied Revision the site has already applied.
	 * @return array<int,string>
	 */
	private static function legacy_stock_wordings( $entry, $applied ) {
		$entry    = is_array( $entry ) ? $entry : array();
		$wordings = $applied < 1 ? (array) ( $entry['description'] ?? array() ) : array();
		for ( $rev = max( 2, $applied + 1 ); $rev <= self::DISCLOSURE_TEXT_REVISION; $rev++ ) {
			$wordings = array_merge( $wordings, (array) ( $entry[ 'description_rev' . $rev ] ?? array() ) );
		}
		return $wordings;
	}

	/**
	 * Fold a description for stock-text comparison: tags stripped, whitespace
	 * collapsed, case folded.
	 *
	 * @param mixed $text Stored or bundled description.
	 * @return string
	 */
	private static function fold_stock_text( $text ) {
		$plain = wp_strip_all_tags( (string) $text );
		return function_exists( 'mb_strtolower' )
			? mb_strtolower( trim( (string) preg_replace( '/\s+/u', ' ', $plain ) ), 'UTF-8' )
			: strtolower( trim( (string) preg_replace( '/\s+/u', ' ', $plain ) ) );
	}

	/**
	 * Make the per-cookie consent ungating (1.20.0) a surprise-free upgrade.
	 *
	 * Per-cookie consent was settable before 1.18.2, then hard-gated: 1.18.2
	 * through 1.19.x forced banner_control.per_cookie_consent to false on every
	 * write, so any stored `true` is necessarily a stale pre-gate value the
	 * runtime was masking. 1.20.0 removes that mask and drives the feature from
	 * the saved setting, so without this reset such installs would silently
	 * re-activate the nested per-cookie toggles on upgrade. Reset the stale flag
	 * to false so per-cookie consent starts OFF for everyone and must be
	 * re-enabled explicitly. Fresh installs already default to false, and no
	 * deliberate current `true` can exist at 1.20.0 (the write-gate prevented
	 * it), so this only ever clears a legacy value on that one upgrade.
	 *
	 * A one-time marker (`faz_reset_stale_per_cookie_consent_done`) makes the
	 * reset fire exactly once: install() calls this on every version upgrade,
	 * so without the marker a later release would re-clear a per_cookie_consent
	 * an admin intentionally re-enabled after 1.20.0.
	 *
	 * @return void
	 */
	public static function reset_stale_per_cookie_consent() {
		if ( get_option( 'faz_reset_stale_per_cookie_consent_done' ) ) {
			return; // Already neutralised once — never clobber a later intentional choice.
		}
		$settings = get_option( 'faz_settings' );
		if ( ! is_array( $settings ) || empty( $settings['banner_control'] ) || ! is_array( $settings['banner_control'] ) ) {
			update_option( 'faz_reset_stale_per_cookie_consent_done', 1, false );
			return;
		}
		if ( ! empty( $settings['banner_control']['per_cookie_consent'] ) ) {
			$settings['banner_control']['per_cookie_consent'] = false;
			update_option( 'faz_settings', $settings );
			// Without this, a frontend request that had already read settings
			// would keep honouring the stale per_cookie_consent=true for the
			// rest of this request — the exact window this reset exists to close.
			if ( class_exists( '\\FazCookie\\Admin\\Modules\\Settings\\Includes\\Settings' ) ) {
				\FazCookie\Admin\Modules\Settings\Includes\Settings::clear_cache();
			}
		}
		update_option( 'faz_reset_stale_per_cookie_consent_done', 1, false );
	}

	/**
	 * Enable "Respect Global Privacy Control" on existing CCPA banners.
	 *
	 * CPPA Reg. §7025 requires a business subject to CCPA/CPRA to treat a GPC
	 * signal as a valid opt-out of the sale/sharing of personal information,
	 * with NO admin opt-in required. The frontend now honours GPC (see
	 * script.js::_fazGpcActive / _fazApplyGpcOptOut and behaviours.respectGPC),
	 * and the default CCPA banner configs ship with respectGPC enabled — but
	 * banners created before this release stored respectGPC.status = false.
	 * Flip them on so existing CCPA installs become §7025-compliant on upgrade.
	 *
	 * Scoped to banners whose applicableLaw is 'ccpa' so opt-in (GDPR-family)
	 * banners are untouched. Idempotent — guarded by an option flag and a
	 * value check, so it never rewrites a banner that is already correct.
	 */
	public static function enable_gpc_on_ccpa_banners() {
		if ( get_option( 'faz_ccpa_gpc_migrated' ) ) {
			return;
		}
		global $wpdb;
		$table = $wpdb->prefix . 'faz_banners';
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- one-time SHOW TABLES probe in the activation/upgrade path.
		if ( $wpdb->get_var( $wpdb->prepare( "SHOW TABLES LIKE %s", $table ) ) !== $table ) {
			return;
		}
		// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared,WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- $table is $wpdb->prefix + literal "faz_banners" (escaped via esc_sql); one-time read inside the activation/upgrade migration runner.
		$rows = $wpdb->get_results( "SELECT banner_id, settings FROM `" . esc_sql( $table ) . "`" );
		$had_failures = false;
		foreach ( $rows as $row ) {
			$settings = json_decode( $row->settings, true );
			if ( ! is_array( $settings ) ) {
				continue;
			}
			// Only touch CCPA banners (opt-out paradigm).
			$law = isset( $settings['settings']['applicableLaw'] ) ? (string) $settings['settings']['applicableLaw'] : 'gdpr';
			if ( 'ccpa' !== $law ) {
				continue;
			}
			$current = isset( $settings['behaviours']['respectGPC']['status'] )
				? (bool) $settings['behaviours']['respectGPC']['status']
				: false;
			if ( true === $current ) {
				continue; // Already compliant.
			}
			if ( ! isset( $settings['behaviours'] ) || ! is_array( $settings['behaviours'] ) ) {
				$settings['behaviours'] = array();
			}
			$settings['behaviours']['respectGPC'] = array( 'status' => true );
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- one-shot migration write to the custom faz_banners table; banner_id comes from the SELECT above, value JSON-encoded with %s. Caches invalidated below.
			$result = $wpdb->update(
				$table,
				array( 'settings' => wp_json_encode( $settings, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE ) ),
				array( 'banner_id' => $row->banner_id ),
				array( '%s' ),
				array( '%d' )
			);
			if ( false === $result ) {
				// A write failed: stop and leave the migration flag unset so the
				// upgrade path retries on the next load. Already-updated rows are
				// re-skipped by the `true === $current` guard above (idempotent).
				$had_failures = true;
				break;
			}
		}
		// Invalidate the banner-controller item cache (epoch) and template cache
		// so any rows already updated above are served with the new respectGPC value.
		if ( class_exists( '\FazCookie\Admin\Modules\Banners\Includes\Controller' ) ) {
			\FazCookie\Admin\Modules\Banners\Includes\Controller::get_instance()->delete_cache();
		}
		faz_clear_banner_template_cache();
		// Only mark the migration complete when every CCPA banner was flipped
		// successfully; otherwise a transient DB failure would permanently leave
		// some CCPA banners non-compliant with CPPA Reg. §7025. Throw on failure
		// so run_pending_migrations() does not bump the migration version and the
		// flip is retried on the next admin load (already-flipped banners are
		// re-skipped by the `true === $current` guard above, so this is idempotent).
		if ( $had_failures ) {
			throw new \RuntimeException( 'FAZ: failed enabling respectGPC on one or more CCPA banners; migration will retry.' );
		}
		update_option( 'faz_ccpa_gpc_migrated', 1, false );
	}

	/**
	 * Ensure the "wordpress-internal" cookie category exists.
	 */
	public static function ensure_wordpress_internal_category() {
		self::ensure_category_by_slug( 'wordpress-internal', array(
			'name'        => 'WordPress Internal',
			'description' => 'Cookies set by WordPress core for logged-in administrators. Not shown to site visitors.',
		), false, false );
	}

	/**
	 * Rename the legacy "advertisement" category slug to "marketing".
	 * Idempotent — skips if "marketing" already exists or "advertisement" is gone.
	 */
	public static function rename_advertisement_to_marketing() {
		if ( get_option( 'faz_migrated_advert_to_marketing' ) ) {
			return; // Already completed.
		}

		global $wpdb;
		$table   = $wpdb->prefix . 'faz_cookie_categories';
		// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared,PluginCheck.Security.DirectDB.UnescapedDBParameter,WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- $table is $wpdb->prefix + literal "faz_cookie_categories" (no user input); slug is bound via prepare(%s); one-shot migration query.
		$old_id  = $wpdb->get_var( $wpdb->prepare( "SELECT category_id FROM {$table} WHERE slug = %s LIMIT 1", 'advertisement' ) );
		// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared,PluginCheck.Security.DirectDB.UnescapedDBParameter,WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- same as above.
		$new_id  = $wpdb->get_var( $wpdb->prepare( "SELECT category_id FROM {$table} WHERE slug = %s LIMIT 1", 'marketing' ) );

		// 1. Rename or merge category slug.
		if ( $old_id && ! $new_id ) {
			// Simple rename.
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- one-shot migration write; slug literal, table is plugin-prefix.
			$wpdb->update( $table, array( 'slug' => 'marketing' ), array( 'slug' => 'advertisement' ) );
		} elseif ( $old_id && $new_id ) {
			// Both exist — reassign cookies from old to new, then delete legacy row.
			$cookies_table = $wpdb->prefix . 'faz_cookies';
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- one-shot migration write; both old_id and new_id come from SELECTs above, $cookies_table is prefix+literal.
			$updated = $wpdb->update(
				$cookies_table,
				array( 'category' => (int) $new_id ),
				array( 'category' => (int) $old_id ),
				array( '%d' ),
				array( '%d' )
			);
			if ( false === $updated ) {
				// Update failed — abort to avoid orphaning cookies.
				return;
			}
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- one-shot migration delete; category_id from SELECT.
			$deleted = $wpdb->delete( $table, array( 'category_id' => (int) $old_id ), array( '%d' ) );
			if ( false === $deleted ) {
				return;
			}
		}

		// 2. Fix display name: rename "Advertisement" → "Marketing" in all languages.
		// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared,PluginCheck.Security.DirectDB.UnescapedDBParameter,WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- $table is $wpdb->prefix + literal; slug is bound via prepare(%s); migration-only read.
		$name_json = $wpdb->get_var( $wpdb->prepare( "SELECT name FROM {$table} WHERE slug = %s LIMIT 1", 'marketing' ) );
		if ( $name_json ) {
			$names = json_decode( $name_json, true );
			if ( is_array( $names ) ) {
				$changed = false;
				foreach ( $names as $lang => $val ) {
					if ( 'Advertisement' === $val ) {
						$names[ $lang ] = 'Marketing';
						$changed        = true;
					}
				}
				if ( $changed ) {
					// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- one-shot migration write; values JSON-encoded.
					$wpdb->update( $table, array( 'name' => wp_json_encode( $names ) ), array( 'slug' => 'marketing' ) );
				}
			}
		}

		// 3. Rename key in saved GCM region settings.
		$gcm = get_option( 'faz_gcm_settings' );
		if ( is_array( $gcm ) && ! empty( $gcm['default_settings'] ) && is_array( $gcm['default_settings'] ) ) {
			$changed = false;
			foreach ( $gcm['default_settings'] as &$region ) {
				if ( is_array( $region ) && isset( $region['advertisement'] ) && ! isset( $region['marketing'] ) ) {
					$region['marketing'] = $region['advertisement'];
					unset( $region['advertisement'] );
					$changed = true;
				}
			}
			unset( $region );
			if ( $changed ) {
				update_option( 'faz_gcm_settings', $gcm );
				\FazCookie\Admin\Modules\Gcm\Includes\Gcm_Settings::flush_runtime_cache();
			}
		}

		update_option( 'faz_migrated_advert_to_marketing', 1, false );
	}

	/**
	 * Re-check unmatched IAB vendors after cookies are updated.
	 *
	 * Hooked to `faz_after_update_cookie` so the notice stays current
	 * when cookies are added, removed, or re-categorised.
	 *
	 * @return void
	 */
	public static function maybe_check_unmatched_vendors() {
		$settings = get_option( 'faz_settings' );
		if ( ! empty( $settings['iab']['enabled'] ) ) {
			$unmatched = self::detect_unmatched_vendors();
			if ( ! empty( $unmatched ) ) {
				set_transient( 'faz_unmatched_vendors', $unmatched, WEEK_IN_SECONDS );
			} else {
				delete_transient( 'faz_unmatched_vendors' );
			}
		}
	}

	/**
	 * Detect services found by the scanner that have a Known Provider entry
	 * but no matching GVL vendor selected.
	 *
	 * Compares detected cookie domains against Known Provider patterns,
	 * then checks whether a corresponding IAB GVL vendor is selected.
	 *
	 * @return array Array of unmatched service descriptors, each with
	 *               'service', 'category', and optional 'suggested' keys.
	 */
	public static function detect_unmatched_vendors() {
		$known        = Known_Providers::get_all();
		$selected_ids = (array) get_option( 'faz_gvl_selected_vendors', array() );

		// Get selected vendor names from GVL data.
		$gvl = Gvl::get_instance();
		if ( ! $gvl->has_data() ) {
			return array();
		}

		$all_vendors    = $gvl->get_vendors();
		$selected_names = array();
		foreach ( $selected_ids as $id ) {
			if ( isset( $all_vendors[ $id ] ) ) {
				$selected_names[] = strtolower( $all_vendors[ $id ]['name'] ?? '' );
			}
		}

		// Get detected cookie domains from the database.
		global $wpdb;
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- one-shot read of cookie domains during the post-scan IAB-vendor coverage check; values change on every scan so caching would mask the answer.
		$detected_domains = $wpdb->get_col(
			"SELECT DISTINCT domain FROM {$wpdb->prefix}faz_cookies WHERE domain != '' AND discovered = 1"
		);

		// For each Known Provider, check if it is detected on the site
		// but NOT covered by a selected GVL vendor.
		$unmatched = array();
		foreach ( $known as $service ) {
			// Check if any detected cookie domain matches this service's patterns.
			$is_detected = false;
			foreach ( $detected_domains as $domain ) {
				foreach ( $service['patterns'] as $pattern ) {
					if ( false !== stripos( $domain, $pattern ) || false !== stripos( $pattern, $domain ) ) {
						$is_detected = true;
						break 2;
					}
				}
			}

			if ( ! $is_detected ) {
				continue;
			}

			// Check if there is a matching GVL vendor selected.
			$service_name_lower = strtolower( $service['label'] );
			$has_vendor         = false;
			foreach ( $selected_names as $vname ) {
				if ( false !== strpos( $vname, $service_name_lower ) || false !== strpos( $service_name_lower, $vname ) ) {
					$has_vendor = true;
					break;
				}
			}

			if ( ! $has_vendor ) {
				// Try to find a matching GVL vendor to suggest.
				$suggested_vendor = null;
				foreach ( $all_vendors as $vid => $v ) {
					$vendor_name = strtolower( $v['name'] ?? '' );
					if ( false !== strpos( $vendor_name, $service_name_lower ) || false !== strpos( $service_name_lower, $vendor_name ) ) {
						$suggested_vendor = array(
							'id'   => absint( $vid ),
							'name' => $v['name'],
						);
						break;
					}
				}

				$unmatched[] = array(
					'service'   => $service['label'],
					'category'  => $service['category'],
					'suggested' => $suggested_vendor,
				);
			}
		}

		return $unmatched;
	}

	/**
	 * Create a cookie category if it does not already exist.
	 *
	 * @param string $slug          Category slug.
	 * @param array  $fallback_data Default name/description if not in Category_Controller defaults.
	 * @param bool   $prior_consent Whether the category is ACTIVE BEFORE consent
	 *                              (the stored `prior_consent` flag, which
	 *                              Geo_Runtime::default_consent() reads as the
	 *                              GDPR default), i.e. NOT whether consent is
	 *                              required first. Default false: off until
	 *                              the visitor consents.
	 * @param bool   $visibility    Whether visible on frontend. Default true.
	 */
	private static function ensure_category_by_slug( $slug, $fallback_data, $prior_consent = false, $visibility = true ) {
		$category_controller = Category_Controller::get_instance();
		$categories          = $category_controller->get_items();
		foreach ( $categories as $cat ) {
			if ( $slug === $cat->slug ) {
				return; // Already exists.
			}
		}
		$lang     = function_exists( 'faz_default_language' ) ? faz_default_language() : 'en';
		$defaults = Category_Controller::get_defaults();
		$data     = isset( $defaults[ $slug ] ) && is_array( $defaults[ $slug ] )
			? array_merge( $fallback_data, $defaults[ $slug ] )
			: $fallback_data;

		$object = new \FazCookie\Admin\Modules\Cookies\Includes\Cookie_Categories();
		$object->set_name( array( $lang => $data['name'] ) );
		$object->set_description( array( $lang => $data['description'] ) );
		$object->set_slug( $slug );
		$object->set_prior_consent( $prior_consent );
		$object->set_visibility( $visibility );
		$object->save();
	}
}
