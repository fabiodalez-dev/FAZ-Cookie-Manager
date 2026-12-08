<?php
/**
 * What a first-time visitor receives before any consent choice.
 *
 * @package FazCookie
 */

namespace FazCookie\Admin\Modules\Scanner\Includes;

use FazCookie\Admin\Modules\Cookies\Includes\Cookie_Controller;
use FazCookie\Admin\Modules\Cookies\Includes\Category_Controller;
use FazCookie\Includes\Cookie_Definitions;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Pre-consent check.
 *
 * The cookie scan is built to DISCOVER: the browser pass appends faz_scanning=1
 * so the plugin's own blocking steps aside and every tracker gets the chance to
 * run. That is the opposite of the question an administrator also needs
 * answered — "with my configuration, what does a visitor who has not chosen
 * yet actually get?" — and nothing answered it.
 *
 * This check fetches pages server-side the way a first visit arrives: no
 * cookies at all (so no consent cookie, no login), no scan marker, a browser
 * User-Agent so the crawler-only render is not what gets measured, and the
 * plugin's blocking fully in force. On those responses it reports:
 *
 *  - Set-Cookie headers for cookies that are not necessary (or not
 *    classified), judged by the site's own catalogue first;
 *  - third-party scripts, iframes and tracking pixels still executable in
 *    the markup, i.e. not parked by the blocker (type="text/plain",
 *    data-faz-src), and inline snippets of known trackers left executable.
 *
 * It is a static, headers-and-markup view: what JavaScript later writes, what
 * a geo rule would change for another country, and what loads after an
 * interaction are outside it, and the admin screen says so.
 */
class Preconsent_Check {

	/** Option holding the latest report (not autoloaded). */
	const OPTION = 'faz_preconsent_report';

	/** Pages fetched per check. */
	const MAX_PAGES = 10;

	/** Entries kept per list in the stored report. */
	const MAX_ENTRIES = 50;

	/**
	 * Wall-clock budget for one check, in seconds. The check runs inside a
	 * REST request: ten slow pages would outlive the 30-second
	 * max_execution_time of many shared hosts (and a 60-second proxy timeout)
	 * and lose the whole report. Every request's timeout is cut to what is left
	 * of the budget, so it bounds the fetching as a whole and not only the
	 * moment the last page may start. Pages it does not reach are counted as
	 * not fetched.
	 */
	const TIME_BUDGET = 25;

	/** Longest a single request may take, in seconds. */
	const REQUEST_TIMEOUT = 10;

	/**
	 * A desktop browser's User-Agent. faz_is_bot() must not match it: with
	 * hide_from_bots on, a crawler UA gets a banner-less render that is not
	 * what visitors receive.
	 */
	const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

	/**
	 * Inline signatures of tracker bootstraps. A <script> without src whose
	 * body carries one of these and is still executable means the tracker
	 * starts before consent.
	 *
	 * Matched against the body with its whitespace removed, so `gtag( 'js'` is
	 * the same call as `gtag('js'`; a needle must therefore hold none.
	 *
	 * For the Google tag only the calls that start it count, as in
	 * Frontend::is_gcm_managed_script(). A bare `gtag(` also matches the
	 * `gtag('consent','default',…)` this plugin prints on every page in
	 * Advanced Consent Mode, i.e. the script that keeps the Google tags denied.
	 *
	 * @var array<string,string> Needle => label.
	 */
	const INLINE_SIGNATURES = array(
		"gtag('js'"                => 'Google tag (gtag.js)',
		'gtag("js"'                => 'Google tag (gtag.js)',
		"gtag('config'"            => 'Google tag (gtag.js)',
		'gtag("config"'            => 'Google tag (gtag.js)',
		'googletagmanager.com/gtm' => 'Google Tag Manager',
		'google-analytics.com'     => 'Google Analytics',
		'fbq('                     => 'Meta Pixel',
		'connect.facebook.net'     => 'Meta Pixel',
		'_paq.push'                => 'Matomo',
		'hotjar.com'               => 'Hotjar',
		'clarity.ms'               => 'Microsoft Clarity',
		'bat.bing.com'             => 'Microsoft Advertising (UET)',
		'ttq.load'                 => 'TikTok Pixel',
		'snaptr('                  => 'Snap Pixel',
		'twq('                     => 'X (Twitter) Pixel',
		'_linkedin_partner_id'     => 'LinkedIn Insight Tag',
		'pintrk('                  => 'Pinterest Tag',
	);

	/**
	 * Path shapes of tracking pixels on an image request.
	 */
	const PIXEL_PATH = '#/(?:tr|collect|pixel|track|g/collect|j/collect|i\.gif|p\.gif|b/ss|action/0)(?:[/?.]|$)#i';

	/**
	 * Scanner controller (HTTP client, URL policy, page discovery).
	 *
	 * @var Controller
	 */
	private $controller;

	/**
	 * Category slug by cookie name from the site's own catalogue.
	 *
	 * @var array<string,string>|null
	 */
	private $catalogue = null;

	/**
	 * Constructor.
	 *
	 * @param Controller $controller Scanner controller.
	 */
	public function __construct( $controller ) {
		$this->controller = $controller;
	}

	/**
	 * Run the check, store and return the report.
	 *
	 * @param string[] $urls Pages to check; the home page is always first. When
	 *                       empty, the home page plus published content.
	 * @return array Report (see build_report()).
	 */
	public function run( $urls = array() ) {
		$pages    = $this->pages_to_check( $urls );
		$found    = array();
		$fail     = 0;
		$deadline = microtime( true ) + self::TIME_BUDGET;
		foreach ( $pages as $url ) {
			$page = $this->fetch_as_first_visit( $url, $deadline );
			if ( null === $page['html'] ) {
				++$fail;
			}
			// A page that failed half-way is still evidence of what its earlier
			// responses set: the visitor's browser has stored those cookies.
			$found[] = array(
				'url'         => $url,
				'set_cookies' => $page['set_cookies'],
				'html'        => (string) $page['html'],
			);
		}
		$report = $this->build_report( $pages, $found, $fail );
		update_option( self::OPTION, $report, false );
		return $report;
	}

	/**
	 * The stored report, or null when no check has run.
	 *
	 * @return array|null
	 */
	public static function latest() {
		$report = get_option( self::OPTION, null );
		return is_array( $report ) ? $report : null;
	}

	/**
	 * Same-site pages to fetch, home first, bounded.
	 *
	 * @param mixed $urls Candidate URLs.
	 * @return string[]
	 */
	private function pages_to_check( $urls ) {
		$candidates = array( home_url( '/' ) );
		if ( is_array( $urls ) && ! empty( $urls ) ) {
			foreach ( $urls as $url ) {
				if ( is_string( $url ) ) {
					$candidates[] = $url;
				}
			}
		} else {
			$candidates = array_merge( $candidates, (array) $this->controller->discover_pages_from_db( self::MAX_PAGES ) );
		}
		$safe  = $this->controller->sanitize_scanned_urls( $candidates );
		$pages = array();
		$seen  = array();
		foreach ( $safe as $url ) {
			$key = $this->controller->normalize_url( $url );
			if ( isset( $seen[ $key ] ) ) {
				continue;
			}
			$seen[ $key ] = true;
			$pages[]      = $url;
			if ( count( $pages ) >= self::MAX_PAGES ) {
				break;
			}
		}
		return $pages;
	}

	/**
	 * Fetch one page the way a first visit arrives.
	 *
	 * Redirects are followed by hand (as in Controller::scan_page()) so a
	 * Set-Cookie on an intermediate hop is not lost, and each hop is re-checked
	 * against the site's own origin.
	 *
	 * The headers and the markup are returned separately because they fail
	 * separately: a redirect that sets a cookie and then leads to an error, to
	 * another site or past the deadline has set the cookie all the same.
	 *
	 * @param string $url      Same-site URL.
	 * @param float  $deadline microtime( true ) value after which nothing more is requested.
	 * @return array { set_cookies: string[], html: string|null } html is null when the page itself was not retrieved.
	 */
	private function fetch_as_first_visit( $url, $deadline ) {
		$site_host   = Controller::canonical_scan_host( wp_parse_url( home_url(), PHP_URL_HOST ) );
		$set_cookies = array();
		$html        = null;
		$current     = $url;
		for ( $hop = 0; $hop < 4; ++$hop ) {
			// Below a second there is no useful request left to make: the HTTP
			// API rounds shorter timeouts up.
			$remaining = $deadline - microtime( true );
			if ( $remaining < 1 ) {
				break;
			}
			$host        = Controller::canonical_scan_host( (string) wp_parse_url( $current, PHP_URL_HOST ) );
			$is_loopback = Controller::is_loopback_scan_host( $site_host )
				&& Controller::is_loopback_scan_host( $host )
				&& Controller::scan_hosts_match( $host, $site_host );
			$response    = $this->controller->remote_get(
				$current,
				array(
					'timeout'            => min( self::REQUEST_TIMEOUT, $remaining ),
					'sslverify'          => (bool) apply_filters( 'faz_scanner_sslverify', ! $is_loopback, $current ),
					'redirection'        => 0,
					'reject_unsafe_urls' => ! $is_loopback,
					'user-agent'         => self::USER_AGENT,
					// Deliberately empty: no consent cookie, no login, no scan
					// marker. That is what a first visit is.
					'cookies'            => array(),
				)
			);
			if ( is_wp_error( $response ) ) {
				break;
			}
			$set_cookies = array_merge( $set_cookies, $this->controller->get_set_cookie_headers( $response ) );
			$status      = (int) wp_remote_retrieve_response_code( $response );
			if ( $status < 300 || $status >= 400 ) {
				if ( 200 === $status ) {
					$html = (string) wp_remote_retrieve_body( $response );
				}
				break;
			}
			$location = wp_remote_retrieve_header( $response, 'location' );
			if ( is_array( $location ) ) {
				$location = end( $location );
			}
			if ( empty( $location ) ) {
				break;
			}
			$next = $this->controller->sanitize_scanned_urls( array( \WP_Http::make_absolute_url( (string) $location, $current ) ) );
			if ( empty( $next ) ) {
				break;
			}
			$current = $next[0];
		}
		return array(
			'set_cookies' => $set_cookies,
			'html'        => $html,
		);
	}

	/**
	 * Aggregate per-page findings into the bounded report.
	 *
	 * @param string[] $pages Pages attempted.
	 * @param array[]  $found Per page: url, set_cookies, html ('' when not retrieved).
	 * @param int      $fail  Pages whose markup could not be retrieved.
	 * @return array {
	 *     date: string, pages: string[], pages_failed: int,
	 *     cookies: array[], resources: array[], truncated: bool
	 * }
	 */
	public function build_report( $pages, $found, $fail ) {
		$site_host = (string) wp_parse_url( home_url(), PHP_URL_HOST );
		$cookies   = array();
		$resources = array();
		foreach ( $found as $page ) {
			foreach ( (array) $page['set_cookies'] as $header ) {
				$parsed = $this->controller->parse_set_cookie( (string) $header );
				if ( empty( $parsed['name'] ) || $this->controller->set_cookie_is_deletion( $parsed ) ) {
					continue;
				}
				$name     = sanitize_text_field( (string) $parsed['name'] );
				$category = $this->category_of( $name );
				if ( 'necessary' === $category ) {
					continue;
				}
				if ( ! isset( $cookies[ $name ] ) ) {
					$cookies[ $name ] = array(
						'name'     => $name,
						'category' => $category,
						'page'     => $page['url'],
						'pages'    => 0,
					);
				}
				++$cookies[ $name ]['pages'];
			}
			foreach ( self::analyze_html( (string) $page['html'], $page['url'], $site_host ) as $entry ) {
				$key = $entry['kind'] . '|' . $entry['url'];
				if ( ! isset( $resources[ $key ] ) ) {
					$entry['page']     = $page['url'];
					$entry['pages']    = 0;
					$resources[ $key ] = $entry;
				}
				++$resources[ $key ]['pages'];
			}
		}

		$cookies   = array_values( $cookies );
		$resources = array_values( $resources );
		// Trackers first: they are the findings that need action. Within each
		// group, the most widespread first.
		usort(
			$resources,
			static function ( $a, $b ) {
				if ( $a['tracker'] !== $b['tracker'] ) {
					return $a['tracker'] ? -1 : 1;
				}
				return $b['pages'] - $a['pages'];
			}
		);
		usort(
			$cookies,
			static function ( $a, $b ) {
				return $b['pages'] - $a['pages'];
			}
		);
		$truncated = count( $cookies ) > self::MAX_ENTRIES || count( $resources ) > self::MAX_ENTRIES;

		return array(
			'date'         => current_time( 'mysql' ),
			'pages'        => array_values( array_map( 'esc_url_raw', (array) $pages ) ),
			'pages_failed' => (int) $fail,
			'cookies'      => array_slice( $cookies, 0, self::MAX_ENTRIES ),
			'resources'    => array_slice( $resources, 0, self::MAX_ENTRIES ),
			'trackers'     => count(
				array_filter(
					$resources,
					static function ( $entry ) {
						return ! empty( $entry['tracker'] );
					}
				)
			) + count( $cookies ),
			'truncated'    => $truncated,
		);
	}

	/**
	 * Category slug of a cookie name: the site's catalogue first (it is what
	 * the plugin enforces), then the built-in database, then the Open Cookie
	 * Database. '' when nothing knows it — reported as unclassified, since an
	 * unknown cookie set before consent is exactly what needs a look.
	 *
	 * @param string $name Cookie name.
	 * @return string
	 */
	private function category_of( $name ) {
		if ( null === $this->catalogue ) {
			$this->catalogue = array();
			$slugs           = array();
			foreach ( (array) Category_Controller::get_instance()->get_items() as $category ) {
				if ( isset( $category->category_id, $category->slug ) ) {
					$slugs[ (int) $category->category_id ] = (string) $category->slug;
				}
			}
			foreach ( (array) Cookie_Controller::get_instance()->get_item_from_db() as $row ) {
				if ( isset( $row->name, $row->category ) && isset( $slugs[ (int) $row->category ] ) ) {
					$this->catalogue[ (string) $row->name ] = $slugs[ (int) $row->category ];
				}
			}
		}
		if ( isset( $this->catalogue[ $name ] ) ) {
			return $this->catalogue[ $name ];
		}
		$known = Cookie_Database::lookup( $name );
		if ( is_array( $known ) && ! empty( $known['category'] ) ) {
			return (string) $known['category'];
		}
		$ocd = Cookie_Definitions::get_instance()->lookup( $name );
		if ( is_array( $ocd ) && ! empty( $ocd['category'] ) ) {
			return (string) $ocd['category'];
		}
		return '';
	}

	/**
	 * Third-party resources left executable in a page's markup.
	 *
	 * Pure: reads the HTML a first visit receives and lists what will run or
	 * load straight away. What the blocker parked is not executable and is
	 * skipped by construction: a script retyped to text/plain, an iframe or
	 * image whose src moved to data-faz-src. Comments and <noscript> blocks
	 * are removed first (a browser with JavaScript never loads the latter).
	 * First-party URLs are not listed: they cannot reach another party.
	 *
	 * @param string $html      Page markup.
	 * @param string $page_url  URL the markup came from (resolves relative src).
	 * @param string $site_host The site's host.
	 * @return array[] { kind: script|iframe|pixel|inline, url: string, host: string, tracker: bool, label: string, category: string }
	 */
	public static function analyze_html( $html, $page_url, $site_host ) {
		$entries = array();
		if ( ! is_string( $html ) || '' === $html ) {
			return $entries;
		}
		$html = preg_replace( '#<!--.*?-->#s', '', $html );
		$html = preg_replace( '#<noscript\b[^>]*>.*?</noscript>#is', '', (string) $html );
		$html = (string) $html;

		if ( preg_match_all( '#<script\b([^>]*)>(.*?)</script\s*>#is', $html, $scripts, PREG_SET_ORDER ) ) {
			foreach ( $scripts as $match ) {
				$attrs = self::parse_attributes( $match[1] );
				if ( ! self::script_is_executable( $attrs ) ) {
					continue;
				}
				if ( isset( $attrs['src'] ) && '' !== trim( $attrs['src'] ) ) {
					$entry = self::third_party_entry( 'script', $attrs['src'], $page_url, $site_host );
					if ( $entry ) {
						$entries[] = $entry;
					}
					continue;
				}
				// wp_localize_script() and wp_set_script_translations() output is
				// data, never code, and the blocker leaves it alone for the same
				// reason (Frontend::is_wp_localize_or_translations_inline_id()).
				// This plugin's own _fazConfig is one: when its provider list is
				// not served as a static file, it carries the patterns below.
				if ( isset( $attrs['id'] ) && preg_match( '/-js-(?:extra|translations)$/', $attrs['id'] ) ) {
					continue;
				}
				$body = strtolower( (string) preg_replace( '/\s+/', '', (string) $match[2] ) );
				foreach ( self::INLINE_SIGNATURES as $needle => $label ) {
					if ( false !== strpos( $body, strtolower( $needle ) ) ) {
						$entries[] = array(
							'kind'     => 'inline',
							'url'      => 'inline:' . $label,
							'host'     => '',
							'tracker'  => true,
							'label'    => $label,
							'category' => '',
						);
						break;
					}
				}
			}
		}

		if ( preg_match_all( '#<iframe\b([^>]*)>#i', $html, $frames ) ) {
			foreach ( $frames[1] as $raw ) {
				$attrs = self::parse_attributes( $raw );
				if ( empty( $attrs['src'] ) ) {
					continue;
				}
				$entry = self::third_party_entry( 'iframe', $attrs['src'], $page_url, $site_host );
				if ( $entry ) {
					$entries[] = $entry;
				}
			}
		}

		if ( preg_match_all( '#<img\b([^>]*)>#i', $html, $images ) ) {
			foreach ( $images[1] as $raw ) {
				$attrs = self::parse_attributes( $raw );
				if ( empty( $attrs['src'] ) ) {
					continue;
				}
				$entry = self::third_party_entry( 'pixel', $attrs['src'], $page_url, $site_host );
				if ( ! $entry ) {
					continue;
				}
				$tiny = isset( $attrs['width'], $attrs['height'] )
					&& (int) $attrs['width'] <= 1 && (int) $attrs['height'] <= 1;
				$path = (string) wp_parse_url( $entry['url'], PHP_URL_PATH );
				// An ordinary third-party image (a CDN, an embed thumbnail) is
				// not a pixel: only a 1x1 image or a tracking endpoint is.
				if ( ! $tiny && ! $entry['tracker'] && ! preg_match( self::PIXEL_PATH, $path ) ) {
					continue;
				}
				$entry['tracker'] = true;
				$entries[]        = $entry;
			}
		}

		return $entries;
	}

	/**
	 * Whether a <script> tag's type makes the browser execute it.
	 *
	 * @param array $attrs Lower-cased attribute map.
	 * @return bool
	 */
	private static function script_is_executable( $attrs ) {
		if ( ! isset( $attrs['type'] ) ) {
			return true;
		}
		$type = strtolower( trim( (string) $attrs['type'] ) );
		return in_array( $type, array( '', 'text/javascript', 'application/javascript', 'module', 'text/ecmascript', 'application/ecmascript', 'application/x-javascript', 'text/jscript' ), true );
	}

	/**
	 * Build an entry for a URL that leaves the site, or null.
	 *
	 * @param string $kind      script|iframe|pixel.
	 * @param string $src       Raw attribute value.
	 * @param string $page_url  Base URL.
	 * @param string $site_host The site's host.
	 * @return array|null
	 */
	private static function third_party_entry( $kind, $src, $page_url, $site_host ) {
		$src = trim( html_entity_decode( (string) $src, ENT_QUOTES ) );
		if ( '' === $src || preg_match( '#^(?:data|about|javascript|blob):#i', $src ) ) {
			return null;
		}
		if ( 0 === strpos( $src, '//' ) ) {
			$src = 'https:' . $src;
		} elseif ( ! preg_match( '#^https?://#i', $src ) ) {
			return null; // Relative: first-party.
		}
		$host = strtolower( (string) wp_parse_url( $src, PHP_URL_HOST ) );
		$site = strtolower( (string) $site_host );
		$bare = preg_replace( '/^www\./', '', $site );
		if ( '' === $host || $host === $site || preg_replace( '/^www\./', '', $host ) === $bare
			|| ( '' !== $bare && substr( $host, -strlen( '.' . $bare ) ) === '.' . $bare ) ) {
			return null;
		}
		$url      = substr( esc_url_raw( $src ), 0, 500 );
		$category = '';
		$label    = '';
		$inferred = Cookie_Database::lookup_scripts( array( $url ), $site ? $site : 'localhost' );
		foreach ( (array) $inferred as $cookie ) {
			if ( is_array( $cookie ) && ! empty( $cookie['category'] ) ) {
				$category = (string) $cookie['category'];
				break;
			}
		}
		return array(
			'kind'     => $kind,
			'url'      => $url,
			'host'     => $host,
			// A known provider outside the necessary category is a tracker; an
			// unknown third party is listed but not called one.
			'tracker'  => '' !== $category && 'necessary' !== $category,
			'label'    => $label,
			'category' => $category,
		);
	}

	/**
	 * Parse a tag's attribute string into a lower-cased-name map.
	 *
	 * @param string $raw Attribute text.
	 * @return array<string,string>
	 */
	private static function parse_attributes( $raw ) {
		$attrs = array();
		if ( preg_match_all( '#([^\s=/>"\']+)(?:\s*=\s*(?:"([^"]*)"|\'([^\']*)\'|([^\s>]+)))?#', (string) $raw, $pairs, PREG_SET_ORDER ) ) {
			foreach ( $pairs as $pair ) {
				$name = strtolower( $pair[1] );
				if ( isset( $attrs[ $name ] ) ) {
					continue; // The browser keeps the first occurrence.
				}
				$value = '';
				if ( isset( $pair[2] ) && '' !== $pair[2] ) {
					$value = $pair[2];
				} elseif ( isset( $pair[3] ) && '' !== $pair[3] ) {
					$value = $pair[3];
				} elseif ( isset( $pair[4] ) ) {
					$value = $pair[4];
				}
				$attrs[ $name ] = $value;
			}
		}
		return $attrs;
	}
}
