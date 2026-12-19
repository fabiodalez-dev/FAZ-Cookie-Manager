<?php
/**
 * Hide the banner notice from chosen user roles (#240).
 *
 * This gate is deliberately NOT part of faz_disable_banner(). That function
 * also switches off the output buffer, the tag filters and the content
 * filters, so a role check there would serve an administrator the page with
 * every tracker unblocked and no consent recorded. An administrator browsing
 * their own site is a data subject like anyone else.
 *
 * What this gate does, and all it does: the banner markup is not printed for
 * a logged-in person whose role is on the list. Everything else stays as it
 * is for any visitor who has not answered the banner:
 *   - script, iframe and cookie blocking stay on;
 *   - no consent is set or assumed for them (a role is not a person, and one
 *     person cannot consent for the five editors who share a role);
 *   - a choice they stored earlier in that browser is still honoured.
 *
 * It is off under Cache Compatibility Mode and the cache-safe jurisdiction
 * bootstrap: both promise a page that is identical for every visitor.
 *
 * @package FazCookie\Includes
 */

namespace FazCookie\Includes;

defined( 'ABSPATH' ) || exit;

/**
 * Decides whether the banner notice is withheld for a set of user roles.
 */
class Banner_Role_Gate {

	/**
	 * Role slugs the administrator listed, cleaned.
	 *
	 * @param mixed $settings The `faz_settings` option.
	 * @return string[]
	 */
	public static function configured_roles( $settings ) {
		if ( ! is_array( $settings )
			|| ! isset( $settings['banner_control'] )
			|| ! is_array( $settings['banner_control'] )
			|| ! isset( $settings['banner_control']['hidden_for_roles'] ) ) {
			return array();
		}
		return self::clean_roles( $settings['banner_control']['hidden_for_roles'] );
	}

	/**
	 * Keep the entries of a list that can be role slugs.
	 *
	 * Nothing is rewritten: an entry is kept as it is or dropped. Turning
	 * `<b>` into `b` would make a role name out of junk.
	 *
	 * @param mixed         $roles     Raw value.
	 * @param string[]|null $available When given, only these slugs are kept.
	 * @return string[] Unique slugs in their original order.
	 */
	public static function clean_roles( $roles, $available = null ) {
		if ( ! is_array( $roles ) ) {
			return array();
		}
		$clean = array();
		foreach ( $roles as $role ) {
			if ( ! is_string( $role ) ) {
				continue;
			}
			$role = trim( $role );
			if ( '' === $role || 1 !== preg_match( '/^[A-Za-z0-9_\-]+$/', $role ) ) {
				continue;
			}
			if ( null !== $available && ! in_array( $role, $available, true ) ) {
				continue;
			}
			$clean[ $role ] = true;
		}
		return array_map( 'strval', array_keys( $clean ) );
	}

	/**
	 * Whether the notice is withheld for a person with the given roles.
	 *
	 * @param mixed    $settings        The `faz_settings` option.
	 * @param string[] $user_roles      Roles of the logged-in person; empty for
	 *                                  a visitor who is not logged in.
	 * @param bool     $invariant_cache Whether Cache Compatibility Mode or the
	 *                                  cache-safe jurisdiction bootstrap is active.
	 * @return bool
	 */
	public static function applies( $settings, $user_roles, $invariant_cache ) {
		if ( $invariant_cache ) {
			return false;
		}
		$user_roles = self::clean_roles( $user_roles );
		if ( empty( $user_roles ) ) {
			return false;
		}
		$configured = self::configured_roles( $settings );
		if ( empty( $configured ) ) {
			return false;
		}
		return array() !== array_intersect( $configured, $user_roles );
	}
}
