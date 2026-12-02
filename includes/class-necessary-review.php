<?php
/**
 * One-time review of catalogue entries classified as necessary.
 *
 * Until issue #291 a refreshed Open Cookie Database was used without any
 * authentication, and the scanner wrote the category it suggested into the
 * cookie catalogue. Necessary is the one category the frontend never blocks,
 * so a row filed there on the word of an unverified download is worth a second
 * look. The catalogue does not record where a category came from — the
 * `discovered` column only says the scanner found the cookie — so nothing here
 * can tell such a row from one an administrator filed on purpose (a payment
 * gateway session, a cart cookie). Moving them would break sites that are
 * correct. They are listed for the administrator instead, once, and the
 * catalogue is left exactly as it is.
 *
 * @package FazCookie\Includes
 */

namespace FazCookie\Includes;

use FazCookie\Admin\Modules\Scanner\Includes\Cookie_Database;
use FazCookie\Frontend\Frontend;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class Necessary_Review {

	/**
	 * Entries still waiting for a look: `items` (id + name), `more` (the
	 * number MAX_STORED left out), `cursor` (the id of the last stored item,
	 * where the next read starts) and `ceiling` (the highest id the catalogue
	 * had when it was examined, past which nothing is ever read).
	 */
	const OPTION = 'faz_necessary_review';

	/**
	 * Set once the catalogue has been examined, whatever the outcome.
	 */
	const DONE_OPTION = 'faz_necessary_review_done';

	/**
	 * Entries kept in OPTION. The rest is counted, and read in when these
	 * have been dealt with.
	 */
	const MAX_STORED = 200;

	/**
	 * Names printed in the notice.
	 */
	const MAX_LISTED = 20;

	/**
	 * Query argument and nonce action of the dismiss link.
	 */
	const DISMISS_ACTION = 'faz_dismiss_necessary_review';

	/**
	 * Admin page the notice is shown on.
	 */
	const PAGE = 'faz-cookie-manager-cookies';

	/**
	 * Migration step: examine the catalogue once and store what needs a look.
	 *
	 * @return bool False when the catalogue could not be read or the result
	 *              could not be stored, so the migration batch retries.
	 */
	public static function migrate() {
		if ( get_option( self::DONE_OPTION ) ) {
			return true;
		}
		$state = self::compute( 0, 0 );
		if ( null === $state ) {
			return false;
		}
		if ( ! self::store( $state ) ) {
			return false;
		}
		return update_option( self::DONE_OPTION, 1, false ) || (bool) get_option( self::DONE_OPTION );
	}

	/**
	 * Whether something other than a download says this cookie is necessary.
	 *
	 * @param string $name Cookie name as stored in the catalogue.
	 * @return bool
	 */
	public static function is_confirmed( $name ) {
		$name = trim( (string) $name );
		if ( '' === $name ) {
			return true;
		}
		// WordPress' own cookies and the editor bookkeeping the plugin never
		// blocks or declares, whatever category the row carries.
		if ( Frontend::is_wp_internal_cookie( $name ) ) {
			return true;
		}
		$builtin = Cookie_Database::lookup( $name );
		if ( is_array( $builtin ) && isset( $builtin['category'] )
			&& in_array( $builtin['category'], array( 'necessary', 'wordpress-internal' ), true ) ) {
			return true;
		}
		return Cookie_Definitions::get_instance()->bundled_vouches_necessary( $name );
	}

	/**
	 * Read the necessary rows above an id and keep the unconfirmed ones.
	 *
	 * Reads only. The first MAX_STORED unconfirmed rows are returned with
	 * their names; the ones after them are counted.
	 *
	 * The first read (no ceiling) records the highest id it saw. A later read
	 * for the rows MAX_STORED left out passes that ceiling back, so a row
	 * created after the upgrade is never listed: the notice is about what
	 * earlier versions may have written, not about the catalogue in general.
	 *
	 * @param int $after_id Only rows with a higher cookie_id are examined.
	 * @param int $ceiling  Highest cookie_id to examine; 0 on the first read.
	 * @return array|null State array, or null when the catalogue could not be read.
	 */
	public static function compute( $after_id = 0, $ceiling = 0 ) {
		global $wpdb;
		$cookies   = $wpdb->prefix . 'faz_cookies';
		$necessary = self::necessary_category_id();
		if ( null === $necessary ) {
			return null;
		}
		$ceiling = absint( $ceiling );
		$bounded = $ceiling > 0;
		$state   = array(
			'items'   => array(),
			'more'    => 0,
			'cursor'  => absint( $after_id ),
			'ceiling' => $ceiling,
		);
		if ( 0 === $necessary ) {
			return $state;
		}
		if ( $bounded ) {
			// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared,WordPress.DB.PreparedSQL.NotPrepared,WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- $cookies is $wpdb->prefix + literal (escaped via esc_sql); every value bound via prepare(); read only while the notice is pending.
			$rows = $wpdb->get_results( $wpdb->prepare( 'SELECT cookie_id, name FROM `' . esc_sql( $cookies ) . '` WHERE category = %d AND cookie_id > %d AND cookie_id <= %d ORDER BY cookie_id ASC', $necessary, absint( $after_id ), $ceiling ), ARRAY_A );
		} else {
			// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared,WordPress.DB.PreparedSQL.NotPrepared,WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- $cookies is $wpdb->prefix + literal (escaped via esc_sql); both values bound via prepare(); read made once per upgrade.
			$rows = $wpdb->get_results( $wpdb->prepare( 'SELECT cookie_id, name FROM `' . esc_sql( $cookies ) . '` WHERE category = %d AND cookie_id > %d ORDER BY cookie_id ASC', $necessary, absint( $after_id ) ), ARRAY_A );
		}
		if ( ! is_array( $rows ) || '' !== (string) $wpdb->last_error ) {
			return null;
		}
		foreach ( $rows as $row ) {
			$id   = isset( $row['cookie_id'] ) ? absint( $row['cookie_id'] ) : 0;
			$name = isset( $row['name'] ) ? (string) $row['name'] : '';
			if ( ! $bounded && $id > $state['ceiling'] ) {
				$state['ceiling'] = $id;
			}
			if ( 0 === $id || self::is_confirmed( $name ) ) {
				continue;
			}
			if ( count( $state['items'] ) >= self::MAX_STORED ) {
				++$state['more'];
				continue;
			}
			$state['items'][] = array(
				'id'   => $id,
				'name' => $name,
			);
			$state['cursor']  = $id;
		}
		return $state;
	}

	/**
	 * The stored entries, without touching the database tables.
	 *
	 * @return array State array; `items` is empty when nothing is pending.
	 */
	public static function pending() {
		$stored = get_option( self::OPTION, false );
		$state  = array(
			'items'   => array(),
			'more'    => 0,
			'cursor'  => 0,
			'ceiling' => 0,
		);
		if ( ! is_array( $stored ) ) {
			return $state;
		}
		$state['more']    = isset( $stored['more'] ) ? absint( $stored['more'] ) : 0;
		$state['cursor']  = isset( $stored['cursor'] ) ? absint( $stored['cursor'] ) : 0;
		$state['ceiling'] = isset( $stored['ceiling'] ) ? absint( $stored['ceiling'] ) : 0;
		if ( isset( $stored['items'] ) && is_array( $stored['items'] ) ) {
			foreach ( array_slice( $stored['items'], 0, self::MAX_STORED ) as $item ) {
				$id = is_array( $item ) && isset( $item['id'] ) ? absint( $item['id'] ) : 0;
				if ( $id > 0 ) {
					$state['items'][] = array(
						'id'   => $id,
						'name' => isset( $item['name'] ) ? (string) $item['name'] : '',
					);
				}
			}
		}
		return $state;
	}

	/**
	 * Drop stored entries that were deleted or moved out of necessary, and
	 * read in the ones MAX_STORED left out once the stored ones are gone.
	 *
	 * @return array The state after the refresh.
	 */
	public static function refresh() {
		global $wpdb;
		$state = self::pending();
		if ( empty( $state['items'] ) && 0 === $state['more'] ) {
			return $state;
		}
		$before    = $state;
		$necessary = self::necessary_category_id();
		if ( null === $necessary ) {
			// Unreadable is not the same as gone: keep the list as it is.
			return $state;
		}
		if ( ! empty( $state['items'] ) ) {
			$kept = array();
			if ( $necessary > 0 ) {
				$ids          = wp_list_pluck( $state['items'], 'id' );
				$placeholders = implode( ',', array_fill( 0, count( $ids ), '%d' ) );
				$cookies      = $wpdb->prefix . 'faz_cookies';
				// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared,WordPress.DB.PreparedSQL.NotPrepared,WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare,WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- $cookies is $wpdb->prefix + literal (escaped via esc_sql); $placeholders is a run of %d, one per bound id; at most MAX_STORED ids, read only while the notice is pending.
				$rows = $wpdb->get_results( $wpdb->prepare( 'SELECT cookie_id, name FROM `' . esc_sql( $cookies ) . '` WHERE category = %d AND cookie_id IN (' . $placeholders . ') ORDER BY cookie_id ASC', array_merge( array( $necessary ), $ids ) ), ARRAY_A );
				if ( ! is_array( $rows ) || '' !== (string) $wpdb->last_error ) {
					return $state;
				}
				foreach ( $rows as $row ) {
					$kept[] = array(
						'id'   => absint( $row['cookie_id'] ),
						'name' => (string) $row['name'],
					);
				}
			}
			$state['items'] = $kept;
		}
		if ( empty( $state['items'] ) && $state['more'] > 0 ) {
			// Without a ceiling there is no telling which rows predate the
			// upgrade, and listing newer ones would misdescribe them.
			$next = $state['ceiling'] > 0 ? self::compute( $state['cursor'], $state['ceiling'] ) : array(
				'items'   => array(),
				'more'    => 0,
				'cursor'  => $state['cursor'],
				'ceiling' => 0,
			);
			if ( null === $next ) {
				return $before;
			}
			$state = $next;
		}
		if ( $state !== $before ) {
			self::store( $state );
		}
		return $state;
	}

	/**
	 * Take entries an administrator has saved off the list.
	 *
	 * Saving an entry is the review: whatever category it has afterwards is
	 * the administrator's decision.
	 *
	 * @param array $ids Cookie ids.
	 * @return void
	 */
	public static function mark_reviewed( $ids ) {
		if ( false === get_option( self::OPTION, false ) ) {
			return;
		}
		$ids = array_filter( array_map( 'absint', (array) $ids ) );
		if ( empty( $ids ) ) {
			return;
		}
		$state = self::pending();
		$kept  = array();
		foreach ( $state['items'] as $item ) {
			if ( ! in_array( $item['id'], $ids, true ) ) {
				$kept[] = $item;
			}
		}
		if ( count( $kept ) === count( $state['items'] ) ) {
			return;
		}
		$state['items'] = $kept;
		self::store( $state );
	}

	/**
	 * Stop showing the notice for good.
	 *
	 * DONE_OPTION stays set, so the catalogue is not examined again.
	 *
	 * @return void
	 */
	public static function dismiss() {
		delete_option( self::OPTION );
	}

	/**
	 * Admin notice on the Cookies page.
	 *
	 * @return void
	 */
	public static function render_notice() {
		if ( ! current_user_can( 'manage_options' ) ) {
			return;
		}
		// phpcs:ignore WordPress.Security.NonceVerification.Recommended -- reads which admin page is being rendered; the dismiss below verifies its own nonce.
		$page = isset( $_GET['page'] ) ? sanitize_key( wp_unslash( $_GET['page'] ) ) : '';
		if ( self::PAGE !== $page ) {
			return;
		}
		if ( false === get_option( self::OPTION, false ) ) {
			return;
		}
		if ( isset( $_GET[ self::DISMISS_ACTION ] )
			&& wp_verify_nonce( sanitize_text_field( wp_unslash( $_GET['_faz_nonce'] ?? '' ) ), self::DISMISS_ACTION ) ) {
			self::dismiss();
			return;
		}

		$state = self::refresh();
		if ( empty( $state['items'] ) ) {
			return;
		}
		$total  = count( $state['items'] ) + $state['more'];
		$listed = array_slice( $state['items'], 0, self::MAX_LISTED );
		$names  = array();
		foreach ( $listed as $item ) {
			$names[] = '<code>' . esc_html( $item['name'] ) . '</code>';
		}
		$rest        = $total - count( $listed );
		$dismiss_url = wp_nonce_url(
			add_query_arg( self::DISMISS_ACTION, '1', admin_url( 'admin.php?page=' . self::PAGE ) ),
			self::DISMISS_ACTION,
			'_faz_nonce'
		);

		echo '<div class="notice notice-warning" id="faz-necessary-review-notice" style="position:relative">';
		echo '<p><strong>' . esc_html__( 'FAZ Cookie Manager — check the cookies classified as necessary', 'faz-cookie-manager' ) . '</strong></p>';
		echo '<p>' . esc_html(
			sprintf(
				/* translators: %d: number of cookie catalogue entries. */
				_n(
					'%d entry in your cookie list is classified as Necessary without confirmation from the cookie database shipped with the plugin.',
					'%d entries in your cookie list are classified as Necessary without confirmation from the cookie database shipped with the plugin.',
					$total,
					'faz-cookie-manager'
				),
				$total
			)
		) . '</p>';
		echo '<p>' . esc_html__( 'Earlier versions could take a category from a downloaded copy of the Open Cookie Database that had not been verified. Necessary cookies are never blocked before consent, so please check that each of these really belongs there, and move the ones that do not. Nothing has been changed for you: these may well be correct, for example a payment or cart cookie you classified yourself. An entry leaves this list when you save or delete it.', 'faz-cookie-manager' ) . '</p>';
		// Each name is escaped above; the separators and <code> tags are literals.
		echo '<p>' . implode( ', ', $names ); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped
		if ( $rest > 0 ) {
			echo ' ' . esc_html(
				sprintf(
					/* translators: %d: number of further cookie catalogue entries not listed by name. */
					__( '… and %d more.', 'faz-cookie-manager' ),
					$rest
				)
			);
		}
		echo '</p>';
		echo '<a href="' . esc_url( $dismiss_url ) . '" aria-label="' . esc_attr__( 'Dismiss this notice', 'faz-cookie-manager' ) . '" style="position:absolute;top:0;right:0;padding:9px;text-decoration:none;color:#787c82">';
		echo '<span class="dashicons dashicons-dismiss" aria-hidden="true"></span></a>';
		echo '</div>';
	}

	/**
	 * Id of the necessary category.
	 *
	 * @return int|null 0 when the site has no such category, null when the
	 *                  tables could not be read.
	 */
	private static function necessary_category_id() {
		global $wpdb;
		$categories = $wpdb->prefix . 'faz_cookie_categories';
		foreach ( array( $wpdb->prefix . 'faz_cookies', $categories ) as $table ) {
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- SHOW TABLES probe before reading a custom table.
			if ( $wpdb->get_var( $wpdb->prepare( 'SHOW TABLES LIKE %s', $table ) ) !== $table ) {
				return null;
			}
		}
		// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared,WordPress.DB.PreparedSQL.NotPrepared,WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching -- $categories is $wpdb->prefix + literal (escaped via esc_sql); slug bound via %s.
		$id = $wpdb->get_var( $wpdb->prepare( 'SELECT category_id FROM `' . esc_sql( $categories ) . '` WHERE slug = %s', 'necessary' ) );
		if ( null === $id ) {
			return '' !== (string) $wpdb->last_error ? null : 0;
		}
		return absint( $id );
	}

	/**
	 * Write the state, or remove it when nothing is left.
	 *
	 * @param array $state State array.
	 * @return bool Whether the stored value now matches.
	 */
	private static function store( array $state ) {
		if ( empty( $state['items'] ) && empty( $state['more'] ) ) {
			delete_option( self::OPTION );
			return false === get_option( self::OPTION, false );
		}
		// Read back rather than trust the return: update_option() answers
		// false for an unchanged value as well as for a failed write.
		update_option( self::OPTION, $state, false );
		return get_option( self::OPTION, false ) === $state;
	}
}
