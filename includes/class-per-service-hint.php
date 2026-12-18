<?php
/**
 * Admin hint that per-service consent is available (#252).
 *
 * Per-service consent is off by default and, until an administrator turns it
 * on, nothing on the Cookies page says the preference center can list each
 * service separately. This class answers one question for that page: is the
 * option off while the site has services the catalogue recognises?
 *
 * It is read-only and admin-side. The frontend builds its own service list in
 * Frontend::get_per_service_services(); this class only counts.
 *
 * @package FazCookie\Includes
 */

namespace FazCookie\Includes;

defined( 'ABSPATH' ) || exit;

/**
 * Decides whether the Cookies page shows the per-service consent hint.
 */
class Per_Service_Hint {

	/**
	 * Labels of the catalogue services that declare one of the given cookies.
	 *
	 * Same matching as the frontend list: a "*" in a declared cookie name is a
	 * wildcard, other names match exactly, both case-insensitively. Services in
	 * the "necessary" category are left out because they get no toggle.
	 *
	 * @param string[]   $detected_names Cookie names found on the site.
	 * @param array|null $providers      Catalogue, id => service. Defaults to
	 *                                   Known_Providers::get_all().
	 * @return string[] Service labels, sorted, without duplicates.
	 */
	public static function detected_service_labels( $detected_names, $providers = null ) {
		$detected_names = array_values( array_filter( array_map( 'strval', (array) $detected_names ), 'strlen' ) );
		if ( empty( $detected_names ) ) {
			return array();
		}
		if ( null === $providers ) {
			$providers = Known_Providers::get_all();
		}
		$labels = array();
		foreach ( (array) $providers as $id => $service ) {
			if ( ! is_array( $service ) || empty( $service['cookies'] ) || ! is_array( $service['cookies'] ) ) {
				continue;
			}
			if ( isset( $service['category'] ) && 'necessary' === $service['category'] ) {
				continue;
			}
			if ( ! self::declares_any( $service['cookies'], $detected_names ) ) {
				continue;
			}
			$label    = isset( $service['label'] ) && is_string( $service['label'] ) && '' !== $service['label'] ? $service['label'] : (string) $id;
			$labels[] = $label;
		}
		$labels = array_values( array_unique( $labels ) );
		sort( $labels, SORT_NATURAL | SORT_FLAG_CASE );
		return $labels;
	}

	/**
	 * Whether one of the declared cookie names matches a detected one.
	 *
	 * @param array    $declared Cookie names a service declares.
	 * @param string[] $detected Cookie names found on the site.
	 * @return bool
	 */
	private static function declares_any( $declared, $detected ) {
		foreach ( $declared as $name ) {
			if ( ! is_string( $name ) || '' === $name ) {
				continue;
			}
			$regex = '/^' . str_replace( '\*', '.*', preg_quote( $name, '/' ) ) . '$/i';
			foreach ( $detected as $found ) {
				if ( 1 === preg_match( $regex, $found ) ) {
					return true;
				}
			}
		}
		return false;
	}

	/**
	 * Cookie names the scanner found on this site.
	 *
	 * Shares the `faz_detected_cookie_names` transient with the frontend, which
	 * the cookie controller clears whenever a cookie is created or changed.
	 *
	 * @return string[]
	 */
	private static function detected_cookie_names() {
		$cached = get_transient( 'faz_detected_cookie_names' );
		if ( is_array( $cached ) ) {
			return $cached;
		}
		global $wpdb;
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching,WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- custom table, prefix interpolation only, no user input; result cached in the transient set immediately below.
		$names = $wpdb->get_col( "SELECT DISTINCT name FROM {$wpdb->prefix}faz_cookies WHERE name <> '' AND discovered = 1" );
		if ( ! is_array( $names ) ) {
			// A failed read is not "no cookies": do not cache it.
			return array();
		}
		$names = array_values( array_filter( array_map( 'strval', $names ) ) );
		set_transient( 'faz_detected_cookie_names', $names, 6 * HOUR_IN_SECONDS );
		return $names;
	}

	/**
	 * What the Cookies page should show.
	 *
	 * @return array{show:bool,labels:string[]} `show` is true only when
	 *         per-service consent is off and at least one service is recognised.
	 */
	public static function state() {
		$settings = get_option( 'faz_settings', array() );
		$enabled  = is_array( $settings )
			&& isset( $settings['banner_control'] )
			&& is_array( $settings['banner_control'] )
			&& ! empty( $settings['banner_control']['per_service_consent'] );
		if ( $enabled ) {
			return array(
				'show'   => false,
				'labels' => array(),
			);
		}
		$labels = self::detected_service_labels( self::detected_cookie_names() );
		return array(
			'show'   => ! empty( $labels ),
			'labels' => $labels,
		);
	}
}
