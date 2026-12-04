<?php
/**
 * Plugin Name: FAZ E2E PR418 Lab
 * Description: Deterministic pages for the Web Storage discovery, scan trigger and pre-consent check E2E specs (PR #418).
 * Version: 0.1.0
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Pages (matched on the post slug):
 *
 *  - faz-pr418-storage: on load writes one localStorage key, one
 *    sessionStorage key, one key with the plugin's own prefix (which the scan
 *    must ignore) and one cookie; on the first pointer/key/scroll event it
 *    writes a second localStorage key and a second cookie, so the scan's
 *    "after interaction" trigger has something to observe.
 *  - faz-pr418-preconsent: answers with Set-Cookie headers (a cookie the spec
 *    catalogues as marketing, one it catalogues as necessary, one nobody knows
 *    and one deletion) and markup holding third-party resources that are
 *    executable, parked, commented out or not trackers at all.
 *
 * Every name carries the token stored in faz_e2e_pr418_token, so a run never
 * matches what an earlier run left behind. With faz_e2e_pr418_home_cookie set
 * to "yes", the front page also sets _faz418_home_<token> on its response.
 */
final class Faz_E2E_PR418_Lab {
	const TOKEN_OPTION = 'faz_e2e_pr418_token';
	const HOME_OPTION  = 'faz_e2e_pr418_home_cookie';

	public function __construct() {
		add_action( 'template_redirect', array( $this, 'send_cookies' ), 0 );
		add_action( 'wp_head', array( $this, 'head' ), 1 );
		add_action( 'wp_footer', array( $this, 'footer' ), 100 );
	}

	private function token() {
		$token = sanitize_key( (string) get_option( self::TOKEN_OPTION, 'default' ) );
		return '' !== $token ? $token : 'default';
	}

	private function slug() {
		if ( ! is_singular() ) {
			return '';
		}
		$post = get_post();
		return $post ? (string) $post->post_name : '';
	}

	/** Response cookies. Sent at template_redirect, where the queried page is known. */
	public function send_cookies() {
		if ( headers_sent() ) {
			return;
		}
		$token = $this->token();
		if ( is_front_page() && 'yes' === get_option( self::HOME_OPTION, 'no' ) ) {
			header( 'Set-Cookie: _faz418_home_' . $token . '=1; Path=/; SameSite=Lax', false );
		}
		if ( 'faz-pr418-preconsent' !== $this->slug() ) {
			return;
		}
		header( 'Set-Cookie: _faz418_pc_mkt_' . $token . '=1; Path=/; Max-Age=31536000; SameSite=Lax', false );
		header( 'Set-Cookie: _faz418_pc_nec_' . $token . '=1; Path=/; SameSite=Lax', false );
		header( 'Set-Cookie: _faz418_pc_unk_' . $token . '=1; Path=/; Max-Age=86400; SameSite=Lax', false );
		header( 'Set-Cookie: _faz418_pc_del_' . $token . '=deleted; Path=/; Expires=Thu, 01 Jan 1970 00:00:01 GMT; Max-Age=0', false );
	}

	public function head() {
		if ( 'faz-pr418-storage' !== $this->slug() ) {
			return;
		}
		$token = wp_json_encode( $this->token() );
		?>
<script id="faz-pr418-storage-lab">
(function () {
	var t = <?php echo $token; // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped ?>;
	try { window.localStorage.setItem('_faz418_ls_load_' + t, 'v-' + Date.now()); } catch (e) {}
	try { window.sessionStorage.setItem('_faz418_ss_load_' + t, 'v-' + Date.now()); } catch (e) {}
	try { window.localStorage.setItem('faz_418_own_' + t, 'v-' + Date.now()); } catch (e) {}
	document.cookie = '_faz418_ck_load_' + t + '=1; path=/; SameSite=Lax';
	var fired = false;
	function afterInteraction() {
		if (fired) { return; }
		fired = true;
		try { window.localStorage.setItem('_faz418_ls_int_' + t, 'v-' + Date.now()); } catch (e) {}
		document.cookie = '_faz418_ck_int_' + t + '=1; path=/; SameSite=Lax';
	}
	['pointermove', 'mousemove', 'touchstart', 'keydown', 'wheel', 'scroll'].forEach(function (name) {
		window.addEventListener(name, afterInteraction, { passive: true });
		document.addEventListener(name, afterInteraction, { passive: true });
	});
})();
</script>
		<?php
	}

	public function footer() {
		if ( 'faz-pr418-preconsent' !== $this->slug() ) {
			return;
		}
		$token = $this->token();
		// Executable third-party script on a host no catalogue knows: listed, not called a tracker.
		echo '<script src="https://cdn.faz418-unknown.example/widget-' . esc_attr( $token ) . '.js" async></script>' . "\n";
		// Parked the way the blocker parks a script: not executable, never listed.
		echo '<script type="text/plain" data-faz-category="marketing" src="https://cdn.faz418-parked.example/parked-' . esc_attr( $token ) . '.js"></script>' . "\n";
		// Commented out and inside <noscript>: a browser with JavaScript never loads either.
		echo '<!-- <script src="https://cdn.faz418-commented.example/c-' . esc_attr( $token ) . '.js"></script> -->' . "\n";
		echo '<noscript><img src="https://px.faz418-noscript.example/collect?id=' . esc_attr( $token ) . '" width="1" height="1" alt=""></noscript>' . "\n";
		// A 1x1 image on another host: a tracking pixel.
		echo '<img src="https://px.faz418-unknown.example/collect?id=' . esc_attr( $token ) . '" width="1" height="1" alt="">' . "\n";
		// An ordinary third-party image: not a pixel, not listed.
		echo '<img src="https://images.faz418-unknown.example/photo-' . esc_attr( $token ) . '.jpg" width="600" height="400" alt="">' . "\n";
		// A third-party frame on an unknown host: listed, not called a tracker.
		echo '<iframe src="https://embed.faz418-unknown.example/frame-' . esc_attr( $token ) . '" title="faz418" width="10" height="10"></iframe>' . "\n";
		// ?faz418_many=1 adds 55 more third-party scripts, past the report's 50-entry bound.
		if ( isset( $_GET['faz418_many'] ) ) { // phpcs:ignore WordPress.Security.NonceVerification.Recommended
			for ( $i = 0; $i < 55; $i++ ) {
				echo '<script src="https://cdn' . (int) $i . '.faz418-many.example/s.js" async></script>' . "\n";
			}
		}
		// A first-party script: never listed.
		echo '<script src="' . esc_url( home_url( '/faz418-first-party-' . $token . '.js' ) ) . '"></script>' . "\n";
		// An inline Pinterest Tag bootstrap. Whether it stays executable depends on the
		// site's blocker; the spec compares the report with the markup it reads itself.
		echo "<script id=\"faz418-inline-pintrk\">window.pintrk=window.pintrk||function(){};pintrk('load','faz418" . esc_js( $token ) . "');</script>\n";
	}
}

new Faz_E2E_PR418_Lab();
