<?php
/**
 * FAZ Cookie Manager — Settings Page
 *
 * @package FazCookie\Admin
 */

defined( 'ABSPATH' ) || exit;
?>
<div id="faz-settings">

	<div class="faz-card">
		<div class="faz-card-header">
			<h3><?php esc_html_e( 'Banner Control', 'faz-cookie-manager' ); ?></h3>
		</div>
		<div class="faz-card-body">
			<div class="faz-form-group">
				<label class="faz-toggle">
					<input type="checkbox" data-path="banner_control.status">
					<span class="faz-toggle-track"></span>
					<span class="faz-toggle-label"><?php esc_html_e( 'Enable cookie banner', 'faz-cookie-manager' ); ?></span>
				</label>
				<div class="faz-help"><?php esc_html_e( 'When disabled, the cookie consent banner will not appear on your site and no scripts will be blocked.', 'faz-cookie-manager' ); ?></div>
			</div>
			<div class="faz-form-group">
				<label><?php esc_html_e( 'Excluded Pages', 'faz-cookie-manager' ); ?></label>
				<textarea class="faz-textarea" data-path="banner_control.excluded_pages" rows="3" placeholder="<?php esc_attr_e( 'One per line: page ID or URL pattern like /privacy/*', 'faz-cookie-manager' ); ?>"></textarea>
				<div class="faz-help"><?php esc_html_e( 'Enter page IDs or URL patterns, one per line.', 'faz-cookie-manager' ); ?></div>
			</div>
			<?php
			/*
			 * Hide the banner notice from chosen roles (#240). Server-rendered
			 * from the site's own roles, no data-path: settings.js reads and
			 * writes the list as banner_control.hidden_for_roles.
			 */
			$faz_role_names = function_exists( 'wp_roles' ) ? wp_roles()->get_names() : array();
			?>
			<div class="faz-form-group" id="faz-hidden-roles">
				<label><?php esc_html_e( 'Hide the banner for these user roles', 'faz-cookie-manager' ); ?></label>
				<div class="faz-hidden-roles-list" style="display:flex;flex-wrap:wrap;gap:6px 18px;margin:6px 0;">
					<?php foreach ( $faz_role_names as $faz_role_slug => $faz_role_name ) : ?>
						<label style="display:inline-flex;align-items:center;gap:6px;font-weight:400;">
							<input type="checkbox" class="faz-hidden-role" value="<?php echo esc_attr( $faz_role_slug ); ?>">
							<span><?php echo esc_html( translate_user_role( $faz_role_name ) ); ?></span>
						</label>
					<?php endforeach; ?>
				</div>
				<div class="faz-help"><?php esc_html_e( 'A logged-in person with one of these roles is not shown the cookie banner. Hiding the banner records no consent and changes no blocking rule: scripts and cookies are handled for them as for a visitor who has not answered, and a choice already stored in that browser still applies. They can still make or change a choice from the cookie settings button, where the banner has one or the visitor\'s jurisdiction requires it, and from a cookie settings link or shortcode on the page. On AMP pages those controls appear only once a choice is stored. To see trackers fire while testing, use the banner preview or the scanner instead. Has no effect with Cache Compatibility Mode or the cache-safe jurisdiction bootstrap, which serve the same page to every visitor.', 'faz-cookie-manager' ); ?></div>
			</div>
			<div class="faz-form-group">
				<label class="faz-toggle">
					<input type="checkbox" data-path="banner_control.hide_from_bots">
					<span class="faz-toggle-track"></span>
					<span class="faz-toggle-label"><?php esc_html_e( 'Hide banner from search engine bots', 'faz-cookie-manager' ); ?></span>
				</label>
				<div class="faz-help"><?php esc_html_e( 'Automatically detects search engine crawlers (Googlebot, Bingbot, etc.) and skips the banner for them. Improves SEO by serving cleaner HTML to crawlers. Note: with Cache Compatibility Mode enabled the bot-skip is bypassed — cached pages must stay identical for every visitor, so bots receive the banner too.', 'faz-cookie-manager' ); ?></div>
			</div>
			<div class="faz-form-group">
				<label class="faz-toggle">
					<input type="checkbox" data-path="banner_control.gtm_datalayer">
					<span class="faz-toggle-track"></span>
					<span class="faz-toggle-label"><?php esc_html_e( 'Push consent events to GTM Data Layer', 'faz-cookie-manager' ); ?></span>
				</label>
				<div class="faz-help"><?php esc_html_e( 'Pushes a faz_consent_update event with per-category granted/denied values to window.dataLayer after each consent action. Enable if you use Google Tag Manager.', 'faz-cookie-manager' ); ?></div>
			</div>
			<div class="faz-form-group">
				<label class="faz-toggle">
					<input type="checkbox" data-path="banner_control.alternative_asset_path">
					<span class="faz-toggle-track"></span>
					<span class="faz-toggle-label"><?php esc_html_e( 'Ad-blocker compatibility mode', 'faz-cookie-manager' ); ?></span>
				</label>
				<div class="faz-help"><?php esc_html_e( 'Serves every frontend bundle (banner, accessibility, GCM, TCF, WP Consent API and Microsoft consent) through generic inline handles so plugin-URL filter rules cannot block only part of the consent runtime.', 'faz-cookie-manager' ); ?></div>
			</div>
			<div class="faz-form-group">
				<label class="faz-toggle">
					<input type="checkbox" data-path="banner_control.adblock_resilience">
					<span class="faz-toggle-track"></span>
					<span class="faz-toggle-label"><?php esc_html_e( 'Keep banner visible against ad blockers', 'faz-cookie-manager' ); ?></span>
				</label>
				<div class="faz-help"><?php esc_html_e( "If an ad blocker's cosmetic filter list hides the consent banner (some lists hide any element whose name contains \"cookie\" or \"consent\"), this re-asserts the banner's visibility a few times over the first seconds after it loads, so the legally required notice is not suppressed even when the filter list is applied late. It never forces interaction and respects a visitor who has already accepted, rejected or dismissed. This is different from Ad-blocker compatibility mode above, which stops the banner script itself from being blocked.", 'faz-cookie-manager' ); ?></div>
			</div>
			<div class="faz-form-group">
				<label class="faz-toggle">
					<input type="checkbox" data-path="banner_control.subdomain_sharing">
					<span class="faz-toggle-track"></span>
					<span class="faz-toggle-label"><?php esc_html_e( 'Share consent across subdomains', 'faz-cookie-manager' ); ?></span>
				</label>
				<div class="faz-help"><?php esc_html_e( 'Scope the consent cookie to your registrable domain (e.g. .example.com) so it is shared across www, shop, app, etc. Recommended only when all subdomains belong to you and are covered by the same privacy policy. Public-suffix-aware for multi-level TLDs (.co.uk, .com.au). On multisite, each site requires its own consent even when the cookie domain is shared.', 'faz-cookie-manager' ); ?></div>
			</div>
			<?php
			// Which route satisfies a jurisdiction's standing-withdrawal
			// requirement. The floating widget always does, because the plugin
			// renders it. A link in the site template can too — the Garante's
			// 2021 cookie guidelines contemplate a link to a dedicated area
			// explicitly — but the plugin cannot see a theme's footer, so that
			// claim is checked by fetching the site's own pages rather than
			// taken on trust. Until it checks out, the banner screen keeps the
			// revisit widget locked on and the visitor keeps a way out.
			$faz_withdrawal = class_exists( '\FazCookie\Includes\Withdrawal_Path' )
				? \FazCookie\Includes\Withdrawal_Path::state()
				: array( 'path' => 'widget', 'satisfied' => false, 'status' => 'never', 'checked' => 0, 'stale' => false, 'found' => array() );
			?>
			<div class="faz-form-group">
				<label for="faz-withdrawal-path"><?php esc_html_e( 'How visitors withdraw consent', 'faz-cookie-manager' ); ?></label>
				<?php // The save-time warning needs to know whether the check passed; the client has no other way to find out before a reload. ?>
				<select class="faz-select" id="faz-withdrawal-path" data-path="banner_control.withdrawal_path" data-faz-verified="<?php echo $faz_withdrawal['satisfied'] ? '1' : '0'; ?>" style="width:auto;max-width:420px;">
					<option value="widget"><?php esc_html_e( 'The floating revisit widget (recommended)', 'faz-cookie-manager' ); ?></option>
					<option value="footer_link"><?php esc_html_e( 'A persistent link in my site template', 'faz-cookie-manager' ); ?></option>
				</select>
				<div class="faz-help"><?php echo wp_kses_post( __( 'Withdrawing consent has to stay as easy as giving it, so most jurisdictions require a standing way to reopen the choices. The floating widget provides one and needs nothing from you. If you would rather use a link in your footer, place <code>[faz_cookie_settings type="link"]</code> there, check it below, and the revisit widget stops being forced on. Until the check passes the widget stays locked on, so a visitor is never left without a route.', 'faz-cookie-manager' ) ); ?></div>
				<p style="margin:10px 0 0;">
					<button class="faz-btn faz-btn-secondary" id="faz-withdrawal-verify" type="button"><?php esc_html_e( 'Check my site for a withdrawal link', 'faz-cookie-manager' ); ?></button>
				</p>
				<div id="faz-withdrawal-status" role="status" aria-live="polite" aria-atomic="true" style="margin-top:10px;padding:10px 12px;border-radius:6px;background:var(--faz-bg-secondary);border-left:3px solid <?php echo esc_attr( $faz_withdrawal['satisfied'] ? '#059669' : '#f59e0b' ); ?>;">
					<?php
					if ( 'widget' === $faz_withdrawal['path'] && 'verified' !== $faz_withdrawal['status'] ) {
						esc_html_e( 'Not checked. The floating widget is providing the withdrawal route, so no check is needed.', 'faz-cookie-manager' );
					} elseif ( $faz_withdrawal['satisfied'] ) {
						printf(
							/* translators: %1$s: number of pages checked, %2$s: human-readable time since the check. */
							esc_html( _n( 'Verified on %1$s page, %2$s ago. The revisit widget is no longer forced on.', 'Verified on %1$s pages, %2$s ago. The revisit widget is no longer forced on.', count( $faz_withdrawal['found'] ), 'faz-cookie-manager' ) ),
							esc_html( number_format_i18n( count( $faz_withdrawal['found'] ) ) ),
							esc_html( human_time_diff( $faz_withdrawal['checked'] ) )
						);
					} elseif ( ! empty( $faz_withdrawal['stale'] ) ) {
						esc_html_e( 'The last check passed, but it is too old to rely on — a template edit could have removed the link since. The revisit widget is forced on again until you check once more.', 'faz-cookie-manager' );
					} elseif ( 'failed' === $faz_withdrawal['status'] ) {
						esc_html_e( 'The last check did not find a withdrawal link on every page. The revisit widget stays forced on.', 'faz-cookie-manager' );
					} else {
						esc_html_e( 'Never checked. Choosing the footer link has no effect until a check passes.', 'faz-cookie-manager' );
					}
					?>
				</div>
			</div>
			<div class="faz-form-group">
				<label class="faz-toggle">
					<input type="checkbox" data-path="banner_control.cache_compatibility">
					<span class="faz-toggle-track"></span>
					<span class="faz-toggle-label"><?php esc_html_e( 'Cache compatibility mode', 'faz-cookie-manager' ); ?></span>
				</label>
				<div class="faz-help"><?php echo wp_kses_post( __( 'Keep a visitor-invariant page fully cacheable when jurisdiction enforcement is off and one banner law applies to everyone. When per-country enforcement is on, use the Cache-safe jurisdiction bootstrap under Jurisdiction &amp; Geo-routing instead. Developers can override the runtime with the <code>faz_geo_ruleset_runtime</code> filter. When this compatibility mode is active, it also pauses server-side A/B splitting and bot-specific output.', 'faz-cookie-manager' ) ); ?></div>
				<?php
				// The mode has three states and the switch only showed two. With
				// jurisdiction routing on, the runtime has been standing this mode
				// down for a while — correctly, since per-country enforcement
				// cannot be served from one shared cached page — but the screen
				// still presented it as on, so an administrator could reasonably
				// believe their pages were being cached when they were not, and
				// had no way to find out from here. Say which state it is in.
				if ( class_exists( '\FazCookie\Includes\Cache_Compatibility' )
					&& \FazCookie\Includes\Cache_Compatibility::is_paused() ) :
					?>
					<div class="faz-help" role="status" style="margin-top:10px;padding:10px 12px;border-left:3px solid #f59e0b;background:var(--faz-bg-secondary);border-radius:6px;">
						<strong style="display:block;margin-bottom:.25rem;">
							<span aria-hidden="true" style="margin-right:.3rem;">&#9888;</span><?php esc_html_e( 'Saved, but paused while jurisdiction routing is active.', 'faz-cookie-manager' ); ?>
						</strong>
						<?php
						echo wp_kses(
							sprintf(
								/* translators: %s: the name of the jurisdiction-routing switch, as shown in this screen. */
								__( 'Each visitor is being resolved to their own jurisdiction, which one shared cached page cannot represent, so this optimisation stands down and the normal cache bypass applies. Nothing here was changed: your choice is still saved and resumes by itself the moment %s is switched off. Server-side A/B splitting and bot-specific output keep running in the meantime. For a cacheable setup that keeps per-country enforcement, use the <strong>Cache-safe jurisdiction bootstrap</strong> below instead.', 'faz-cookie-manager' ),
								'<strong>' . esc_html__( 'Apply jurisdiction rules by visitor location', 'faz-cookie-manager' ) . '</strong>'
							),
							array( 'strong' => array() )
						);
						?>
					</div>
				<?php endif; ?>
			</div>
			<div class="faz-form-group">
				<label class="faz-toggle">
					<input type="checkbox" data-path="banner_control.ab_test.status">
					<span class="faz-toggle-track"></span>
					<span class="faz-toggle-label"><?php esc_html_e( 'A/B test banner variants', 'faz-cookie-manager' ); ?></span>
				</label>
				<div class="faz-help"><?php echo wp_kses_post( __( 'Run two or more of your existing banners at the same time. A visitor is randomly shown one eligible variant without creating an experiment cookie before consent; after a choice, the banner slug in the consent record keeps the assignment stable. Acceptance rate per variant is reported on the Dashboard. Variants must use the same privacy-law and Do-Not-Sell model; country targeting is always respected, so the experiment can vary presentation but never a visitor\'s legal regime. <strong>Requires Cache Compatibility Mode above to be OFF</strong>, because a per-visitor split cannot run behind full-page caching.', 'faz-cookie-manager' ) ); ?></div>
			</div>
			<div class="faz-form-group" data-show-if="banner_control.ab_test.status">
				<label><?php esc_html_e( 'Variants in the test group', 'faz-cookie-manager' ); ?></label>
				<div class="faz-help"><?php esc_html_e( 'Select two or more active banners with the same consent model. Incompatible or country-ineligible banners are ignored for that visitor.', 'faz-cookie-manager' ); ?></div>
				<div id="faz-abtest-variants" class="faz-abtest-variants">
					<p style="color:var(--faz-text-muted);"><?php esc_html_e( 'Loading banners…', 'faz-cookie-manager' ); ?></p>
				</div>
			</div>
		</div>
	</div>

	<?php
	/*
	 * Its own card (#252). These two switches used to sit in Banner Control
	 * between the ad-blocker options, where nobody looks for how fine-grained
	 * consent is. The id is the target of the hint on the Cookies page.
	 */
	?>
	<div class="faz-card" id="faz-consent-granularity">
		<div class="faz-card-header">
			<h3><?php esc_html_e( 'Consent granularity', 'faz-cookie-manager' ); ?></h3>
		</div>
		<div class="faz-card-body">
			<div class="faz-help" style="margin-bottom:12px;"><?php esc_html_e( 'By default a visitor accepts or rejects whole categories (Functional, Analytics, Marketing…). These options add a switch for each service inside a category, and optionally for each cookie.', 'faz-cookie-manager' ); ?></div>
			<div class="faz-form-group">
				<label class="faz-toggle">
					<input type="checkbox" data-path="banner_control.per_service_consent">
					<span class="faz-toggle-track"></span>
					<span class="faz-toggle-label"><?php esc_html_e( 'Enable per-service consent', 'faz-cookie-manager' ); ?></span>
				</label>
				<div class="faz-help"><?php esc_html_e( 'When enabled, visitors can accept or reject individual services (e.g., Google Analytics, YouTube) instead of entire categories. Services detected by the scanner are shown immediately, and embedded providers blocked at runtime are revealed when the browser sees them on the page. This keeps the preference center present-aware but makes it more complex.', 'faz-cookie-manager' ); ?></div>
			</div>
			<?php
			/*
			 * Gated on its parent because Settings::sanitize() forces
			 * per_cookie_consent off whenever per_service_consent is off. Left
			 * ungated, the admin could tick a nested-cookie mode that the server
			 * silently discarded, get the generic "Settings saved successfully."
			 * toast, and keep looking at an enabled toggle for the rest of the
			 * session — the one thing a settings screen must never do.
			 *
			 * Hiding alone DOES keep it out of the payload: FAZ.serializeForm()
			 * skips any [data-path] whose [data-show-if] wrapper computes to
			 * display:none (faz-admin.js). An earlier version of this comment
			 * claimed the opposite. Corrected rather than deleted, because a
			 * comment that misdescribes the serializer is how somebody later adds
			 * a redundant guard, or removes a load-bearing one.
			 *
			 * data-clear-when-hidden is still needed, for a different reason: the
			 * box keeps its ticked state while hidden, so re-enabling the parent
			 * would restore a choice the server had already discarded. See
			 * settings.js applyShowIf().
			 */
			?>
			<div class="faz-form-group" data-show-if="banner_control.per_service_consent" data-clear-when-hidden>
				<label class="faz-toggle">
					<input type="checkbox" data-path="banner_control.per_cookie_consent">
					<span class="faz-toggle-track"></span>
					<span class="faz-toggle-label"><?php esc_html_e( 'Enable per-cookie consent', 'faz-cookie-manager' ); ?></span>
				</label>
				<div class="faz-help"><?php esc_html_e( 'Requires per-service consent. Adds a nested row for each cookie a service declares. First-party cookies that the site can write are enforced by client cleanup and the server-side shredder. Cookies set by embedded third-party services on their own domains (for example YouTube, Vimeo, Maps, social embeds) cannot be deleted individually by this site; those rows are shown as disabled and are controlled by allowing or blocking the whole embed.', 'faz-cookie-manager' ); ?></div>
			</div>
		</div>
	</div>

	<div class="faz-card">
		<div class="faz-card-header">
			<h3><?php esc_html_e( 'Cross-Domain Consent', 'faz-cookie-manager' ); ?></h3>
		</div>
		<div class="faz-card-body">
			<div class="faz-form-group">
				<label class="faz-toggle">
					<input type="checkbox" data-path="consent_forwarding.enabled">
					<span class="faz-toggle-track"></span>
					<span class="faz-toggle-label"><?php esc_html_e( 'Enable cross-domain consent forwarding', 'faz-cookie-manager' ); ?></span>
				</label>
				<div class="faz-help"><?php esc_html_e( 'Share consent choices across multiple domains. When a visitor accepts or rejects cookies on one domain, the same choice is forwarded to all configured target domains via secure postMessage.', 'faz-cookie-manager' ); ?></div>
			</div>
			<div class="faz-form-group">
				<label><?php esc_html_e( 'Target Domains', 'faz-cookie-manager' ); ?></label>
				<textarea class="faz-textarea" data-path="consent_forwarding.target_domains" rows="3" placeholder="<?php esc_attr_e( 'One per line: https://shop.example.com', 'faz-cookie-manager' ); ?>"></textarea>
				<div class="faz-help"><?php esc_html_e( 'Full URLs of other sites that should receive consent state. Each site must also have FAZ Cookie Manager installed. One URL per line.', 'faz-cookie-manager' ); ?></div>
			</div>
		</div>
	</div>

	<?php
	// The domains GTranslate's own settings say its proxy serves this site on,
	// trusted without being typed here (faz_trusted_origins()). Listed so the
	// administrator can see what is already covered and does not add a second
	// copy that keeps being trusted after GTranslate is switched off.
	$faz_gt_hosts = \FazCookie\Includes\Integrations\Gtranslate::translated_hosts();
	?>
	<div class="faz-card">
		<div class="faz-card-header">
			<h3><?php esc_html_e( 'Trusted Alternate Domains', 'faz-cookie-manager' ); ?></h3>
		</div>
		<div class="faz-card-body">
			<div class="faz-form-group">
				<label for="faz-trusted-alternate-domains"><?php esc_html_e( 'Domains this site is also served on', 'faz-cookie-manager' ); ?></label>
				<textarea class="faz-textarea" id="faz-trusted-alternate-domains" data-path="trusted_origins.alternate_domains" rows="3" placeholder="<?php esc_attr_e( 'One per line: example.de or https://shop.example.de:8443', 'faz-cookie-manager' ); ?>"></textarea>
				<div class="faz-help"><?php esc_html_e( 'Domains on which this same WordPress site is served by something in front of it: a translation proxy such as GTranslate, Weglot sub-domains, a mirror or a CDN host. Consent records and Do-Not-Sell submissions arriving from these domains are accepted instead of being refused as cross-origin. Enter a bare domain to trust it over https (both schemes on a plain-http site), or a full URL when the scheme or a non-default port matters. Only list domains whose pages are this site\'s own. Lines that are neither a domain nor an http(s) URL (wildcards, single-label names) are not saved. Developers can also use the faz_trusted_origins filter.', 'faz-cookie-manager' ); ?></div>
				<?php if ( ! empty( $faz_gt_hosts ) ) : ?>
					<div class="faz-help">
						<?php esc_html_e( 'Detected automatically from your GTranslate settings and already trusted (no need to add them here):', 'faz-cookie-manager' ); ?>
						<code><?php echo esc_html( implode( ', ', $faz_gt_hosts ) ); ?></code>
					</div>
				<?php endif; ?>
				<div class="faz-help"><?php esc_html_e( 'On these domains the consent cookie is stored for that domain only, because a browser cannot share a cookie between different registrable domains: a visitor chooses once per domain.', 'faz-cookie-manager' ); ?></div>
			</div>
		</div>
	</div>

	<div class="faz-card">
		<div class="faz-card-header">
			<h3><?php esc_html_e( 'Pageview Tracking', 'faz-cookie-manager' ); ?></h3>
		</div>
		<div class="faz-card-body">
			<div class="faz-form-group">
				<label class="faz-toggle">
					<input type="checkbox" data-path="pageview_tracking">
					<span class="faz-toggle-track"></span>
					<span class="faz-toggle-label"><?php esc_html_e( 'Enable pageview and banner interaction tracking', 'faz-cookie-manager' ); ?></span>
				</label>
				<div class="faz-help"><?php esc_html_e( 'Tracks pageviews and banner interactions (accept, reject, settings) for the dashboard analytics. Data is aggregate-only: it sends the page URL and title with no per-visitor identifier or cookie, so the events cannot be linked across pages or sessions. Counts are stored first-party in your own database. Disable for stricter compliance.', 'faz-cookie-manager' ); ?></div>
			</div>
			<div class="faz-form-group">
				<label><?php esc_html_e( 'Pageview and interaction retention (months)', 'faz-cookie-manager' ); ?></label>
				<input type="number" class="faz-input faz-input-sm" data-path="pageviews.retention" value="6" min="0" max="120" style="width:120px;">
				<div class="faz-help"><?php esc_html_e( 'How long aggregate pageview and banner-interaction records are kept before automatic deletion. Enter 0 to disable automatic deletion; choose and document a period appropriate to your analytics purpose. Default is 6 months.', 'faz-cookie-manager' ); ?></div>
			</div>
			<div class="faz-form-group">
				<button type="button" class="faz-btn faz-btn-danger" id="faz-clear-pageview-stats"
					data-confirm="<?php esc_attr_e( 'Permanently delete all stored pageviews and banner interactions for this site?', 'faz-cookie-manager' ); ?>"
					data-loading="<?php esc_attr_e( 'Clearing stats…', 'faz-cookie-manager' ); ?>"
					aria-describedby="faz-clear-pageview-stats-help">
					<?php esc_html_e( 'Clear pageview and interaction stats', 'faz-cookie-manager' ); ?>
				</button>
				<div class="faz-help" id="faz-clear-pageview-stats-help"><?php esc_html_e( 'Consent logs are kept. If tracking is enabled, new stats will still be collected.', 'faz-cookie-manager' ); ?></div>
			</div>
		</div>
	</div>


	<div class="faz-card">
		<div class="faz-card-header">
			<h3><?php esc_html_e( 'Banner HTML Tags', 'faz-cookie-manager' ); ?></h3>
		</div>
		<div class="faz-card-body">
			<p class="faz-help" id="faz-heading-tags-help"><?php esc_html_e( 'Choose how banner titles appear in the page structure. This applies to all banner languages. Heading tags help screen reader users navigate; paragraph, div and span remove heading semantics while keeping dialog labels and controls accessible.', 'faz-cookie-manager' ); ?></p>
			<?php
			$faz_heading_fields = array(
				'banner_title_tag'     => __( 'Banner title', 'faz-cookie-manager' ),
				'preference_title_tag' => __( 'Preferences title', 'faz-cookie-manager' ),
				'category_title_tag'   => __( 'Category titles', 'faz-cookie-manager' ),
			);
			$faz_heading_options = array(
				'h1'   => __( 'Heading 1 (H1)', 'faz-cookie-manager' ),
				'h2'   => __( 'Heading 2 (H2)', 'faz-cookie-manager' ),
				'h3'   => __( 'Heading 3 (H3)', 'faz-cookie-manager' ),
				'h4'   => __( 'Heading 4 (H4)', 'faz-cookie-manager' ),
				'h5'   => __( 'Heading 5 (H5)', 'faz-cookie-manager' ),
				'h6'   => __( 'Heading 6 (H6)', 'faz-cookie-manager' ),
				'p'    => __( 'Paragraph (p)', 'faz-cookie-manager' ),
				'div'  => __( 'Text block (div)', 'faz-cookie-manager' ),
				'span' => __( 'Inline text (span)', 'faz-cookie-manager' ),
			);
			foreach ( $faz_heading_fields as $faz_heading_key => $faz_heading_label ) :
				$faz_heading_default = 'category_title_tag' === $faz_heading_key ? 'h3' : 'h2';
				?>
				<div class="faz-form-group">
					<label for="faz-<?php echo esc_attr( $faz_heading_key ); ?>"><?php echo esc_html( $faz_heading_label ); ?></label>
					<select id="faz-<?php echo esc_attr( $faz_heading_key ); ?>" class="faz-select" data-path="banner_control.<?php echo esc_attr( $faz_heading_key ); ?>" aria-describedby="faz-heading-tags-help" style="width:auto;max-width:280px;">
						<?php foreach ( $faz_heading_options as $faz_heading_tag => $faz_heading_text ) : ?>
							<option value="<?php echo esc_attr( $faz_heading_tag ); ?>" <?php selected( $faz_heading_default, $faz_heading_tag ); ?>><?php echo esc_html( $faz_heading_text ); ?></option>
						<?php endforeach; ?>
					</select>
				</div>
			<?php endforeach; ?>
			<p class="faz-help"><?php esc_html_e( 'Defaults: H2 for the banner and preferences titles, H3 for category titles. Text size and colours remain controlled by the banner design.', 'faz-cookie-manager' ); ?></p>
		</div>
	</div>

	<div class="faz-card">
		<div class="faz-card-header">
			<h3><?php esc_html_e( 'Mobile Layout', 'faz-cookie-manager' ); ?></h3>
		</div>
		<div class="faz-card-body">
			<div class="faz-form-group">
				<label for="faz-mobile-layout"><?php esc_html_e( 'Banner layout on phones', 'faz-cookie-manager' ); ?></label>
				<select id="faz-mobile-layout" class="faz-select" data-path="banner_control.mobile_layout" aria-describedby="faz-mobile-layout-help" style="width:auto;max-width:280px;">
					<option value="comfortable" selected><?php esc_html_e( 'Comfortable (default) — buttons stacked', 'faz-cookie-manager' ); ?></option>
					<option value="compact"><?php esc_html_e( 'Compact — buttons on one row', 'faz-cookie-manager' ); ?></option>
				</select>
				<div class="faz-help" id="faz-mobile-layout-help">
					<?php esc_html_e( 'Below 440px the comfortable layout gives each button its own full-width row, which makes the banner about 44% of a 390px screen. The compact layout puts them on a shared row and brings the same banner to about 29%. Desktop is not affected.', 'faz-cookie-manager' ); ?>
				</div>
			</div>
			<p class="faz-help">
				<?php esc_html_e( 'Compact keeps every button at least 44px tall so it stays comfortable to tap, and keeps the accept and reject buttons exactly the same size as each other, as equal prominence requires. On screens 360px wide or narrower, accept and reject stay side by side and the customise button moves to a row of its own.', 'faz-cookie-manager' ); ?>
			</p>
		</div>
	</div>

	<div class="faz-card">
		<div class="faz-card-header">
			<h3><?php esc_html_e( 'Script Blocking', 'faz-cookie-manager' ); ?></h3>
		</div>
		<div class="faz-card-body">
			<div class="faz-form-group">
				<label><?php esc_html_e( 'Pages Excluded from Script Blocking', 'faz-cookie-manager' ); ?></label>
				<textarea class="faz-textarea" data-path="script_blocking.excluded_pages" rows="3" placeholder="<?php esc_attr_e( 'One per line: /checkout/* or /cart/*', 'faz-cookie-manager' ); ?>"></textarea>
				<div class="faz-help"><?php echo wp_kses_post( __( 'URL patterns where script blocking is disabled (banner still shows). One per line, supports wildcards (e.g. <code>/checkout/*</code>).', 'faz-cookie-manager' ) ); ?></div>
			</div>
			<div class="faz-form-group">
				<label><?php esc_html_e( 'Script Blocking Exceptions', 'faz-cookie-manager' ); ?></label>
				<textarea class="faz-textarea" data-path="script_blocking.whitelist_patterns" rows="3" placeholder="<?php esc_attr_e( 'One per line: googleapis.com/youtube/v3, recaptcha, my-inline-script-id', 'faz-cookie-manager' ); ?>"></textarea>
				<div class="faz-help"><?php echo wp_kses_post( __( 'Scripts that should never be blocked, even before consent. One per line. Accepts three types of pattern:<br>- <strong>URL fragment</strong> (contains <code>.</code> or <code>/</code>): matched against the script\'s <code>src</code> or related URL attribute, e.g. <code>googleapis.com/youtube/v3</code>.<br>- <strong>Script ID</strong> (no dots/slashes): matched against the <code>id</code> attribute of the script tag, e.g. <code>my-product-form-data</code>.<br>- <strong>CSS class</strong> (no dots/slashes): matched against the script\'s <code>class</code> attribute, e.g. <code>recaptcha</code>.<br>- <strong>How IDs and classes match:</strong> whole words, plus their hyphen or underscore children. <code>recaptcha</code> matches <code>recaptcha</code>, <code>recaptcha-badge</code> and <code>recaptcha_frame</code>, but not <code>myrecaptcha</code>. Ending a pattern with <code>-</code> or <code>_</code> (e.g. <code>wp-</code>) matches <em>every</em> word starting with it, which is much broader — prefer the exact ID or class wherever you can.<br>These exceptions bypass blocking entirely. Use them only for scripts that genuinely do not set tracking cookies. <strong>Be specific</strong> to avoid accidentally unblocking trackers.<br><strong>Tip:</strong> You can also add <code>class="faz-skip"</code> directly to any script tag to exclude it without adding anything here — no configuration needed.', 'faz-cookie-manager' ) ); ?></div>
			</div>
			<div class="faz-form-group">
				<label class="faz-toggle">
					<input type="checkbox" data-path="script_blocking.allow_antispam_before_consent">
					<span class="faz-toggle-track"></span>
					<span class="faz-toggle-label"><?php esc_html_e( 'Allow anti-spam services before consent', 'faz-cookie-manager' ); ?></span>
				</label>
				<div class="faz-help"><?php echo wp_kses_post( __( 'Lets Google reCAPTCHA, hCaptcha and Cloudflare Turnstile load before consent, as protection of the forms a visitor submits. Whether that counts as strictly necessary depends on your legal advice: in some countries reCAPTCHA is expected to wait for consent because it sends data to Google. If you switch this off, these services are held under the Functional category until the visitor accepts it (under Uncategorized, or another category your banner shows, when Functional is deleted or hidden), so <strong>forms protected by them will not submit before consent</strong>, unless a custom exception pattern that differs from the defaults lets them load. If your banner offers only Necessary, there is no category to hold them under and they keep loading before consent. While this is off, exceptions matching a default CAPTCHA pattern are ignored, even if you added them yourself; other custom exception patterns still apply.', 'faz-cookie-manager' ) ); ?></div>
			</div>
			<div class="faz-form-group">
				<label class="faz-toggle">
					<input type="checkbox" data-path="script_blocking.aggressive_css_url_blocking">
					<span class="faz-toggle-track"></span>
					<span class="faz-toggle-label"><?php esc_html_e( 'Advanced inline CSS URL blocking', 'faz-cookie-manager' ); ?></span>
				</label>
				<div class="faz-help"><?php echo wp_kses_post( __( 'Optional high-coverage mode for CSS-based third-party loads. The default blocker already handles server-rendered <code>&lt;style&gt;</code> tags and direct <code>HTMLStyleElement</code> updates. Enable this only if you have confirmed that a theme, page builder, or CSS-in-JS library injects blocked <code>url()</code> or <code>@import</code> rules through broader runtime channels such as <code>Element.innerHTML</code>, <code>insertAdjacentHTML</code>, <code>CharacterData</code> edits inside a style tag, or Constructable Stylesheets. This strengthens pre-consent blocking but hooks global browser APIs and may affect builders, editors, icon fonts, or CSS-in-JS libraries. Test the site before enabling in production.', 'faz-cookie-manager' ) ); ?></div>
			</div>
			<div class="faz-form-group">
				<label class="faz-toggle">
					<input type="checkbox" data-path="script_blocking.block_server_cookies">
					<span class="faz-toggle-track"></span>
					<span class="faz-toggle-label"><?php esc_html_e( 'Block non-consented cookies emitted by PHP', 'faz-cookie-manager' ); ?></span>
				</label>
				<div class="faz-help"><?php echo wp_kses_post( __( '<strong>Advanced, off by default.</strong> Filters outgoing <code>Set-Cookie</code> headers from pages, AJAX, REST and redirects, including HttpOnly cookies that JavaScript cannot remove. Necessary, WordPress-internal, security and checkout cookies are preserved, and deletion headers always pass. Enable only after testing login, forms, cart and checkout; unknown cookies fail permissive until the scanner classifies them.', 'faz-cookie-manager' ) ); ?></div>
			</div>
			<?php if ( class_exists( '\\FazCookie\\Frontend\\Frontend' ) ) : ?>
			<div class="faz-form-group">
				<label><?php esc_html_e( 'Payment gateway scripts (e-commerce)', 'faz-cookie-manager' ); ?></label>
				<div class="faz-help"><?php echo wp_kses_post( __( '<strong>Only enable a gateway if your site takes payments.</strong> A payment provider\'s SDK (PayPal, Stripe, …) can set cookies and fingerprint the visitor, so it is blocked until consent by default. Enabling a gateway here loads its <em>payment</em> scripts before consent across your site — needed for payment forms that live outside a WooCommerce checkout (Forminator, Paid Memberships Pro, Easy Digital Downloads, Give, …). This is a compliance decision and <strong>your responsibility</strong> for your jurisdiction. A real WooCommerce checkout/cart page already loads these automatically as strictly necessary; a gateway\'s marketing pixel (e.g. PayPal\'s <code>pptm.js</code>) stays blocked regardless.', 'faz-cookie-manager' ) ); ?></div>
				<?php foreach ( \FazCookie\Frontend\Frontend::payment_gateway_catalog() as $faz_gw_key => $faz_gw ) : ?>
				<label class="faz-toggle" style="margin-top:10px">
					<input type="checkbox" data-path="script_blocking.payment_gateways.<?php echo esc_attr( $faz_gw_key ); ?>">
					<span class="faz-toggle-track"></span>
					<span class="faz-toggle-label"><?php
						/* translators: %s: payment gateway name, e.g. PayPal. */
						printf( esc_html__( 'Allow %s payment scripts before consent', 'faz-cookie-manager' ), esc_html( $faz_gw['label'] ) );
					?></span>
				</label>
				<?php endforeach; ?>
			</div>
			<?php endif; ?>
		</div>
	</div>

	<div class="faz-card">
		<div class="faz-card-header">
			<h3><?php esc_html_e( 'Consent Logs', 'faz-cookie-manager' ); ?></h3>
		</div>
		<div class="faz-card-body">
			<div class="faz-form-group">
				<label class="faz-toggle">
					<input type="checkbox" data-path="consent_logs.status">
					<span class="faz-toggle-track"></span>
					<span class="faz-toggle-label"><?php esc_html_e( 'Enable consent logging', 'faz-cookie-manager' ); ?></span>
				</label>
				<div class="faz-help"><?php esc_html_e( 'Records each visitor\'s consent choice (accepted, rejected, or partial) for GDPR accountability. Required by Art. 7(1) GDPR to demonstrate that consent was given.', 'faz-cookie-manager' ); ?></div>
			</div>
			<div class="faz-form-group">
				<label><?php esc_html_e( 'Consent log retention (months)', 'faz-cookie-manager' ); ?></label>
				<input type="number" class="faz-input faz-input-sm" data-path="consent_logs.retention" value="12" min="1" max="120" style="width:120px;">
				<div class="faz-help"><?php esc_html_e( 'How long consent records are kept before automatic deletion. Choose a documented period appropriate to your accountability obligations. Logs older than this period are purged daily.', 'faz-cookie-manager' ); ?></div>
			</div>
		</div>
	</div>

	<div class="faz-card">
		<div class="faz-card-header">
			<h3><?php esc_html_e( 'Data Subject Requests', 'faz-cookie-manager' ); ?></h3>
		</div>
		<div class="faz-card-body">
			<div class="faz-form-group">
				<label><?php esc_html_e( 'Data subject request retention (months)', 'faz-cookie-manager' ); ?></label>
				<input type="number" class="faz-input faz-input-sm" data-path="dsar.retention" value="24" min="1" max="120" style="width:120px;">
				<div class="faz-help"><?php esc_html_e( 'How long completed data-subject request records are kept before automatic deletion. Keep a period that supports your ability to demonstrate and manage requests.', 'faz-cookie-manager' ); ?></div>
			</div>
		</div>
	</div>

	<div class="faz-card">
		<div class="faz-card-header">
			<h3><?php esc_html_e( 'Scanner', 'faz-cookie-manager' ); ?></h3>
		</div>
		<div class="faz-card-body">
			<div class="faz-form-group">
				<label><?php esc_html_e( 'Max Pages to Scan', 'faz-cookie-manager' ); ?></label>
				<input type="number" class="faz-input faz-input-sm" data-path="scanner.max_pages" value="100" min="1" style="width:120px;">
				<div class="faz-help"><?php esc_html_e( 'Maximum number of pages the cookie scanner will crawl. Higher values find more cookies but take longer. 100 pages is sufficient for most sites.', 'faz-cookie-manager' ); ?></div>
			</div>
			<div class="faz-form-group">
				<label><?php esc_html_e( 'Static public IP (optional)', 'faz-cookie-manager' ); ?></label>
				<input type="text" class="faz-input" data-path="scanner.static_ip" placeholder="203.0.113.10" style="max-width:320px;">
				<div class="faz-help"><?php esc_html_e( 'Pin every server-side scanner request — sitemap discovery and page fetches — to this site IP while preserving the hostname, HTTPS certificate validation and SNI. Only public IPv4/IPv6 addresses are accepted; requires the WordPress cURL transport. Leave blank to use DNS.', 'faz-cookie-manager' ); ?></div>
			</div>
			<div class="faz-form-group">
				<label class="faz-toggle">
					<input type="checkbox" data-path="scanner.debug_mode">
					<span class="faz-toggle-track"></span>
					<span class="faz-toggle-label"><?php esc_html_e( 'Scanner Debug Mode', 'faz-cookie-manager' ); ?></span>
				</label>
				<div class="faz-help"><?php esc_html_e( 'When enabled, the scanner logs every categorization decision. Download logs from the Cookies page.', 'faz-cookie-manager' ); ?></div>
			</div>
		</div>
	</div>

	<div class="faz-card">
		<div class="faz-card-header">
			<h3><?php esc_html_e( 'Automatic Scanning', 'faz-cookie-manager' ); ?></h3>
		</div>
		<div class="faz-card-body">
			<div class="faz-form-group">
				<label class="faz-toggle">
					<input type="checkbox" data-path="scanner.auto_scan">
					<span class="faz-toggle-track"></span>
					<span class="faz-toggle-label"><?php esc_html_e( 'Enable automatic cookie scanning', 'faz-cookie-manager' ); ?></span>
				</label>
				<div class="faz-help"><?php esc_html_e( 'Automatically scan your site for new cookies on a schedule. You will receive an email notification if new uncategorized cookies are found.', 'faz-cookie-manager' ); ?></div>
			</div>
			<div class="faz-form-group">
				<label class="faz-toggle">
					<input type="checkbox" data-path="scanner.auto_update_definitions">
					<span class="faz-toggle-track"></span>
					<span class="faz-toggle-label"><?php esc_html_e( 'Update cookie definitions weekly', 'faz-cookie-manager' ); ?></span>
				</label>
				<div class="faz-help"><?php esc_html_e( 'Optional: downloads the Open Cookie Database from raw.githubusercontent.com once a week. Off by default. Without this option, the bundled database is updated with plugin releases. Each download must carry a valid signature, and a failed or unsigned download keeps the existing definitions.', 'faz-cookie-manager' ); ?></div>
			</div>
			<div class="faz-form-group">
				<label><?php esc_html_e( 'Scan Frequency', 'faz-cookie-manager' ); ?></label>
				<select class="faz-select" data-path="scanner.scan_frequency" style="width:auto;max-width:200px;">
					<option value="daily"><?php esc_html_e( 'Daily', 'faz-cookie-manager' ); ?></option>
					<option value="weekly"><?php esc_html_e( 'Weekly', 'faz-cookie-manager' ); ?></option>
					<option value="monthly"><?php esc_html_e( 'Monthly', 'faz-cookie-manager' ); ?></option>
				</select>
				<div class="faz-help"><?php esc_html_e( 'How often the scanner runs automatically. Weekly is recommended for most sites.', 'faz-cookie-manager' ); ?></div>
			</div>
		</div>
	</div>

	<div class="faz-card">
		<div class="faz-card-header">
			<h3><?php esc_html_e( 'Microsoft Consent APIs', 'faz-cookie-manager' ); ?></h3>
		</div>
		<div class="faz-card-body">
			<div class="faz-form-group">
				<label class="faz-toggle">
					<input type="checkbox" data-path="microsoft.uet_consent_mode">
					<span class="faz-toggle-track"></span>
					<span class="faz-toggle-label"><?php esc_html_e( 'Microsoft UET Consent Mode', 'faz-cookie-manager' ); ?></span>
				</label>
				<div class="faz-help"><?php esc_html_e( 'Signals consent status to Microsoft Advertising (Bing Ads) via the UET tag. Enable if you use Microsoft Advertising and need to respect consent for ad tracking.', 'faz-cookie-manager' ); ?></div>
			</div>
			<div class="faz-form-group">
				<label class="faz-toggle">
					<input type="checkbox" data-path="microsoft.clarity_consent">
					<span class="faz-toggle-track"></span>
					<span class="faz-toggle-label"><?php esc_html_e( 'Microsoft Clarity Consent API', 'faz-cookie-manager' ); ?></span>
				</label>
				<div class="faz-help"><?php esc_html_e( 'Signals consent status to Microsoft Clarity (heatmaps and session recordings). Enable if you use Clarity and want it to pause tracking until consent is given.', 'faz-cookie-manager' ); ?></div>
			</div>
		</div>
	</div>

	<div class="faz-card">
		<div class="faz-card-header">
			<h3><?php esc_html_e( 'Age Verification', 'faz-cookie-manager' ); ?></h3>
		</div>
		<div class="faz-card-body">
			<div class="faz-form-group">
				<label class="faz-toggle">
					<input type="checkbox" data-path="age_gate.enabled">
					<span class="faz-toggle-track"></span>
					<span class="faz-toggle-label"><?php esc_html_e( 'Require age verification for consent', 'faz-cookie-manager' ); ?></span>
				</label>
				<div class="faz-help"><?php esc_html_e( 'Under GDPR Art. 8, children below the minimum age cannot give valid consent for data processing. When enabled, the visitor sees an age-confirmation checkbox directly above the Accept/Reject buttons; it gates only the Accept path — Reject stays available and is never blocked, and the checkbox is never pre-ticked.', 'faz-cookie-manager' ); ?></div>
				<div class="faz-help"><?php esc_html_e( 'This is a self-declared age affirmation only. It is NOT a substitute for verifying parental consent for under-age children under GDPR Art. 8(2), which requires separate reasonable-efforts verification this feature does not provide.', 'faz-cookie-manager' ); ?></div>
			</div>
			<div class="faz-form-group">
				<label><?php esc_html_e( 'Minimum Age', 'faz-cookie-manager' ); ?></label>
				<input type="number" class="faz-input faz-input-sm" data-path="age_gate.min_age" min="13" max="18" style="width:80px;">
				<div class="faz-help"><?php esc_html_e( 'GDPR default is 16. Some EU member states allow 13-15 (e.g. Italy 14, Spain 14, France 15, Germany 16). Check your local law.', 'faz-cookie-manager' ); ?></div>
			</div>
		</div>
	</div>

	<div class="faz-card">
		<div class="faz-card-header">
			<h3><?php esc_html_e( 'IAB TCF', 'faz-cookie-manager' ); ?></h3>
		</div>
		<div class="faz-card-body">
			<div class="faz-form-group">
				<label class="faz-toggle">
					<input type="checkbox" data-path="iab.enabled">
					<span class="faz-toggle-track"></span>
					<span class="faz-toggle-label"><?php esc_html_e( 'Enable IAB TCF v2.3', 'faz-cookie-manager' ); ?></span>
				</label>
				<div class="faz-help"><?php esc_html_e( 'Enables the IAB Transparency & Consent Framework. Required if you work with ad-tech vendors that need a standardised TC String for programmatic advertising in the EU.', 'faz-cookie-manager' ); ?></div>
			</div>
			<div class="faz-form-group" data-show-if="iab.enabled" style="margin-top:12px;">
				<label for="faz-iab-publisher-cc" style="display:block;margin-bottom:4px;font-weight:600;"><?php esc_html_e( 'Publisher Country Code', 'faz-cookie-manager' ); ?></label>
				<input type="text" id="faz-iab-publisher-cc" data-path="iab.publisher_cc" maxlength="2" style="width:60px;text-transform:uppercase;" placeholder="IT">
				<div class="faz-help"><?php esc_html_e( 'ISO 3166-1 alpha-2 code of the publisher\'s country (e.g. IT, DE, FR). Used in the TCF consent string.', 'faz-cookie-manager' ); ?></div>
			</div>
			<div class="faz-form-group" data-show-if="iab.enabled" style="margin-top:12px;">
				<label for="faz-iab-cmp-id" style="display:block;margin-bottom:4px;font-weight:600;"><?php esc_html_e( 'CMP ID', 'faz-cookie-manager' ); ?></label>
				<input type="number" id="faz-iab-cmp-id" class="faz-input faz-input-sm" data-path="iab.cmp_id" min="0" max="4095" style="width:120px;" placeholder="0">
				<div class="faz-help"><?php echo wp_kses_post( __( 'Your registered IAB CMP ID (<a href="https://iabeurope.eu/cmp-list/" target="_blank" rel="noopener noreferrer">IAB CMP List</a>). With ID&nbsp;0 the banner and cookie blocking work normally, but ad-tech vendors will ignore the TC String. Google Consent Mode v2 works regardless of CMP registration.', 'faz-cookie-manager' ) ); ?></div>
			</div>
			<div class="faz-form-group" data-show-if="iab.enabled" style="margin-top:12px;">
				<label class="faz-toggle">
					<input type="checkbox" data-path="iab.purpose_one_treatment">
					<span class="faz-toggle-track"></span>
					<span class="faz-toggle-label"><?php esc_html_e( 'Purpose One Treatment', 'faz-cookie-manager' ); ?></span>
				</label>
				<div class="faz-help"><?php esc_html_e( 'Set to true if Purpose 1 consent was NOT disclosed (e.g. publisher in a country where Purpose 1 is not required).', 'faz-cookie-manager' ); ?></div>
			</div>
			<div class="faz-form-group" data-show-if="iab.enabled" style="margin-top:12px;">
				<div id="faz-gvl-status" role="status" aria-live="polite" aria-atomic="true" style="padding:10px;border-radius:6px;background:var(--faz-bg-secondary);">
					<span style="color:var(--faz-text-secondary);"><?php esc_html_e( 'Loading GVL status...', 'faz-cookie-manager' ); ?></span>
				</div>
				<button class="faz-btn faz-btn-secondary" id="faz-gvl-update" type="button" style="margin-top:8px;"><?php esc_html_e( 'Update GVL Now', 'faz-cookie-manager' ); ?></button>
			</div>
		</div>
	</div>

	<div class="faz-card">
		<div class="faz-card-header">
			<h3><?php esc_html_e( 'Jurisdiction & Geo-routing', 'faz-cookie-manager' ); ?></h3>
		</div>
		<div class="faz-card-body">
			<div class="faz-form-group">
				<label class="faz-toggle">
					<input type="checkbox" data-path="geolocation.geo_targeting">
					<span class="faz-toggle-track"></span>
					<span class="faz-toggle-label"><?php esc_html_e( 'Apply jurisdiction rules by visitor location', 'faz-cookie-manager' ); ?></span>
				</label>
				<div class="faz-help"><?php esc_html_e( 'Recommended and enabled by default. Detect each visitor\'s location to enforce the matching jurisdiction rules and mandatory controls, and optionally limit banner display to selected regions. Turning this off means the law saved on the active banner applies to every visitor; for example, a CCPA banner will no longer gain GDPR blocking for an EEA visitor. Location requires a MaxMind GeoLite2 database (configured below), or a trusted country signal such as Cloudflare CF-IPCountry.', 'faz-cookie-manager' ); ?></div>
				<?php
				// State of the feature, server-rendered, directly under the switch
				// that turns it on. Everything this screen says about routing by
				// country is true only when a country can actually be resolved;
				// on an install where it cannot, one fallback rule set is applied
				// to everyone and the routing options below do nothing. That was
				// never stated anywhere the switch is, so an admin could enable
				// "routing", see locked controls elsewhere citing jurisdictions,
				// and never learn no routing was happening.
				$faz_geo_state = class_exists( '\FazCookie\Frontend\Includes\Geo_Runtime' )
					&& method_exists( '\FazCookie\Frontend\Includes\Geo_Runtime', 'current_state' )
					? \FazCookie\Frontend\Includes\Geo_Runtime::current_state()
					: array( 'mode' => 'off' );
				$faz_geo_mode = isset( $faz_geo_state['mode'] ) ? (string) $faz_geo_state['mode'] : 'off';
				if ( 'off' !== $faz_geo_mode ) :
					$faz_geo_tone = ( 'routing' === $faz_geo_mode ) ? '#059669' : '#f59e0b';
					?>
					<div class="faz-help" role="status" style="margin-top:10px;padding:10px 12px;border-left:3px solid <?php echo esc_attr( $faz_geo_tone ); ?>;background:var(--faz-bg-secondary);border-radius:6px;">
						<strong style="display:block;margin-bottom:.25rem;">
							<?php
							switch ( $faz_geo_mode ) {
								case 'routing':
									esc_html_e( 'Routing by country is active.', 'faz-cookie-manager' );
									break;
								case 'degraded':
									esc_html_e( 'Routing by country is NOT active — the geo source is configured but not working.', 'faz-cookie-manager' );
									break;
								default:
									esc_html_e( 'Routing by country is NOT active — no country source on this install.', 'faz-cookie-manager' );
							}
							?>
						</strong>
						<?php
						switch ( $faz_geo_mode ) {
							case 'routing':
								esc_html_e( 'Each visitor receives the rule set for their own jurisdiction, and the targeting options below apply.', 'faz-cookie-manager' );
								break;
							case 'degraded':
								// Different faults reach this state and they need
								// different instructions. Saying "no database was
								// found" to a site whose database exists but cannot
								// resolve an address sends the admin to download a
								// file they already have.
								$faz_geo_reason = isset( $faz_geo_state['reason'] ) ? (string) $faz_geo_state['reason'] : '';
								if ( 'probe_failed' === $faz_geo_reason ) {
									esc_html_e( 'A GeoLite2 database is installed but a test lookup returned no country, so it cannot be relied on — it may be truncated, corrupt or the wrong edition. Until it is repaired, every visitor is served the most-protective fallback rule set and the targeting options below have no effect. Download the database again in the MaxMind section further down.', 'faz-cookie-manager' );
								} elseif ( 'php_geoip_probe_failed' === $faz_geo_reason ) {
									esc_html_e( 'The PHP GeoIP extension is installed, but test lookups returned no country. Repair its database or download a MaxMind GeoLite2 database below. Until a source works, every visitor receives the most-protective fallback rule set and the targeting options have no effect.', 'faz-cookie-manager' );
								} elseif ( 'peer_not_cloudflare' === $faz_geo_reason ) {
									// The opt-in is half the gate; the peer is the
									// other half, and source_status() probed it on
									// this very request. An origin that restores
									// the visitor's address never looks like
									// Cloudflare, so without the second filter the
									// header is never read and nobody is routed.
									esc_html_e( 'The Cloudflare CF-IPCountry opt-in (faz_trust_cf_ipcountry_header) is active, but this request did not arrive from a Cloudflare address, so visitor countries will not resolve and every visitor is served the fallback rule set. If your server or host restores the visitor\'s own address at the origin (nginx real_ip_header, Apache mod_remoteip, most managed hosts), a developer must also add the faz_remote_addr_rewritten_by_cloudflare filter, which asserts that the rewrite happens only for Cloudflare\'s ranges and that the origin cannot be reached any other way.', 'faz-cookie-manager' );
								} elseif ( 'module_untrusted' === $faz_geo_reason ) {

									// The module being loaded is not the resolver
									// using it: detect_country() reads its value only
									// behind the trust filter, so a request header
									// cannot steer routing on a misconfigured server.
									// Saying "routing is active" here sent the admin
									// away believing a fallback was a per-country rule.
									echo wp_kses(
										sprintf(
											/* translators: %s: the faz_trust_geoip_country_code filter name. */
											esc_html__( 'Apache mod_geoip is present on this server, but its country value is ignored until a developer enables the %s code filter — it is off by default because, on a misconfigured server, a request header can fill the same variable. Until then every visitor is served the most-protective fallback rule set and the targeting options below have no effect. Alternatively, download a MaxMind GeoLite2 database in the section further down.', 'faz-cookie-manager' ),
											'<code>faz_trust_geoip_country_code</code>'
										),
										array( 'code' => array() )
									);
								} else {
									esc_html_e( 'A MaxMind licence key is saved but no usable GeoLite2 database was found, so no visitor country can be resolved. Until it is repaired, every visitor is served the most-protective fallback rule set and the targeting options below have no effect. Download the database in the MaxMind section further down.', 'faz-cookie-manager' );
								}
								break;
							default:
								esc_html_e( 'Nothing here can resolve a visitor country, so every visitor is served the most-protective fallback rule set and the targeting options below have no effect. Your banner is still protected — it is protected the same way for everyone. To route by country, add a MaxMind GeoLite2 licence key below and download the database, or have a developer enable a trusted country header.', 'faz-cookie-manager' );
						}
						?>
					</div>
				<?php endif; ?>
			</div>
			<div class="faz-form-group" data-show-if="geolocation.geo_targeting">
				<div id="faz-missing-law-banner-info" class="faz-help"><?php esc_html_e( 'When a visitor needs opt-in consent and no active GDPR banner applies, your opt-out banner is shown with its look and policy links but with the default GDPR text and buttons. The visitor can accept or reject before optional cookies are set. To use your own wording, add a banner with the GDPR law.', 'faz-cookie-manager' ); ?></div>
			</div>
			<div class="faz-form-group" data-show-if="geolocation.geo_targeting">
				<label class="faz-toggle">
					<input type="checkbox" data-path="geolocation.cache_geo_bootstrap">
					<span class="faz-toggle-track"></span>
					<span class="faz-toggle-label"><?php esc_html_e( 'Cache-safe jurisdiction bootstrap', 'faz-cookie-manager' ); ?></span>
				</label>
				<div class="faz-help"><?php esc_html_e( 'Allows compatible full-page caches and CDNs to share one strict GDPR shell. The browser resolves the live jurisdiction through a no-store endpoint before mounting the banner or releasing optional scripts. If the configuration is unsupported or the endpoint fails, FAZ keeps the stricter shell and preserves the normal page-cache bypass.', 'faz-cookie-manager' ); ?></div>
				<div id="faz-geo-bootstrap-status" role="status" aria-live="polite" aria-atomic="true" style="margin-top:8px;padding:10px;border-radius:6px;background:var(--faz-bg-secondary);">
					<span style="color:var(--faz-text-secondary);"><?php esc_html_e( 'Checking cache-safe bootstrap readiness...', 'faz-cookie-manager' ); ?></span>
				</div>
				<div class="faz-help"><?php esc_html_e( 'Currently excluded: AMP, IAB TCF, country-based language fallback, country-targeted banner rows, hiding the banner outside selected regions, and custom country-dependent output. Excluded configurations remain protected but bypass full-page caching.', 'faz-cookie-manager' ); ?></div>
			</div>
			<?php
			// These two controls decide what happens to a visitor from OUTSIDE
			// the target regions, and is_geo_banner_disabled() only reaches that
			// decision once a country has been resolved: with no country, it
			// returns false and shows the banner to everyone. So on an install
			// with no working country source they do nothing at all — which the
			// status row above already says, in words, while leaving them fully
			// editable. An administrator could tick regions, choose "Hide
			// banner", save successfully, and reasonably conclude the site was
			// hiding the banner outside the EU. Make the screen behave the way it
			// reads.
			//
			// Inert, not disabled: see the .faz-inert-fields comment in
			// faz-admin.css. In short, FAZ.serializeForm() skips disabled fields
			// and Settings::sanitize() substitutes the DEFAULT for any key the
			// payload omits, so `disabled` here would quietly wipe saved
			// targeting on the next unrelated save — the opposite of what an
			// administrator would expect from a greyed-out field.
			// The class goes in the EXISTING class attribute, not in a second one.
			// Appending ` class="faz-inert-fields"` to a tag that already carries
			// class="faz-form-group" produces two class attributes, and the HTML
			// parser keeps the first and discards the second — so `inert` applied
			// (the fields stopped responding) while the dimming silently did not.
			// A control that looks completely normal and ignores every click is
			// worse than either alternative. Caught by reading the rendered DOM,
			// which is the only place a duplicate attribute shows up at all.
			$faz_geo_targets_inert = empty( $faz_geo_state['working'] );
			$faz_geo_inert_class   = $faz_geo_targets_inert ? ' faz-inert-fields' : '';
			$faz_geo_inert_attrs   = $faz_geo_targets_inert
				? ' inert aria-describedby="faz-geo-targets-inert"'
				: '';
			if ( $faz_geo_targets_inert ) :
				?>
				<div class="faz-form-group" data-show-if="geolocation.geo_targeting">
					<div id="faz-geo-targets-inert" class="faz-help" role="status" style="padding:10px 12px;border-left:3px solid #f59e0b;background:var(--faz-bg-secondary);border-radius:6px;">
						<strong style="display:block;margin-bottom:.25rem;"><?php esc_html_e( 'The two settings below are switched off because nothing here can resolve a visitor country.', 'faz-cookie-manager' ); ?></strong>
						<?php esc_html_e( 'Choosing regions or hiding the banner outside them both need a country to compare against, so with no source they would change nothing. Anything you already saved is kept exactly as it is and becomes editable again — and takes effect — as soon as a country source works. Set one up in the MaxMind section below.', 'faz-cookie-manager' ); ?>
					</div>
				</div>
			<?php endif; ?>
			<div class="faz-form-group<?php echo esc_attr( $faz_geo_inert_class ); ?>" data-show-if="geolocation.geo_targeting"<?php echo $faz_geo_inert_attrs; // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- fixed literal chosen above, no user input. ?>>
				<label><?php esc_html_e( 'Target Regions', 'faz-cookie-manager' ); ?></label>
				<div id="faz-geo-regions" style="display:flex;flex-wrap:wrap;gap:8px;">
					<?php
					$region_labels = array(
						'eu' => __( 'EU / EEA', 'faz-cookie-manager' ),
						'uk' => __( 'United Kingdom', 'faz-cookie-manager' ),
						'us' => __( 'United States', 'faz-cookie-manager' ),
						'ca' => __( 'Canada', 'faz-cookie-manager' ),
						'br' => __( 'Brazil', 'faz-cookie-manager' ),
						'au' => __( 'Australia', 'faz-cookie-manager' ),
						'jp' => __( 'Japan', 'faz-cookie-manager' ),
						'ch' => __( 'Switzerland', 'faz-cookie-manager' ),
						'za' => __( 'South Africa', 'faz-cookie-manager' ),
						'tr' => __( 'Türkiye', 'faz-cookie-manager' ),
					);
					foreach ( $region_labels as $code => $label ) :
					?>
					<label style="display:flex;align-items:center;gap:4px;padding:4px 10px;background:var(--faz-bg-secondary);border-radius:6px;font-size:13px;cursor:pointer;">
						<input type="checkbox" data-path="geolocation.target_regions" value="<?php echo esc_attr( $code ); ?>">
						<?php echo esc_html( $label ); ?>
					</label>
					<?php endforeach; ?>
				</div>
				<div class="faz-help"><?php esc_html_e( 'Select which regions should see the cookie banner. Visitors from other regions will not see it (if "Hide banner" is selected below).', 'faz-cookie-manager' ); ?></div>
			</div>
			<div class="faz-form-group<?php echo esc_attr( $faz_geo_inert_class ); ?>" data-show-if="geolocation.geo_targeting"<?php echo $faz_geo_inert_attrs; // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- fixed literal chosen above, no user input. ?>>
				<label><?php esc_html_e( 'Non-target visitors', 'faz-cookie-manager' ); ?></label>
				<select class="faz-select" data-path="geolocation.default_behavior" style="width:auto;max-width:280px;">
					<option value="show_banner"><?php esc_html_e( 'Show banner anyway (safest)', 'faz-cookie-manager' ); ?></option>
					<option value="no_banner"><?php esc_html_e( 'Hide banner (scripts load normally)', 'faz-cookie-manager' ); ?></option>
				</select>
				<div class="faz-help"><?php esc_html_e( 'What happens when a visitor is from outside the target regions. "Show banner anyway" is the safest option and recommended for sites with global audiences.', 'faz-cookie-manager' ); ?></div>
			</div>
		</div>
	</div>

	<div class="faz-card">
		<div class="faz-card-header">
			<h3><?php esc_html_e( 'GeoIP Database (MaxMind GeoLite2)', 'faz-cookie-manager' ); ?></h3>
		</div>
		<div class="faz-card-body">
			<p style="margin:0 0 12px;color:var(--faz-text-secondary);">
				<?php echo wp_kses_post( __( 'Geo-targeting requires a MaxMind GeoLite2 database. <a href="https://www.maxmind.com/en/geolite2/signup" target="_blank" rel="noopener">Get a free license key</a>.', 'faz-cookie-manager' ) ); ?>
			</p>
			<div class="faz-form-group">
				<label><?php esc_html_e( 'Database edition', 'faz-cookie-manager' ); ?></label>
				<select class="faz-select" data-path="geolocation.geolite2_edition" style="width:auto;max-width:340px;">
					<option value="country"><?php esc_html_e( 'Country &#8212; country-level only (recommended)', 'faz-cookie-manager' ); ?></option>
					<option value="city"><?php esc_html_e( 'City &#8212; adds region / state detection', 'faz-cookie-manager' ); ?></option>
				</select>
				<div class="faz-help">
					<?php echo wp_kses_post( __( '<strong>Country</strong> (~10 MB) resolves the visitor&#8217;s country only &#8212; enough for country-based banner targeting and most per-jurisdiction rules. <strong>City</strong> (~60&#8211;110 MB) additionally resolves the region / province / state, which a few rules need: sub-national regimes such as <em>Quebec Law 25</em> apply only inside one region of a country, so without City (or a Cloudflare <code>CF-Region-Code</code> header) the plugin can only see &#8220;Canada&#8221; and cannot route that visitor to the Quebec ruleset. Choose City only if you rely on region-level routing &#8212; it is a much larger download. Changing this and clicking &#8220;Update Database&#8221; replaces the installed database.', 'faz-cookie-manager' ) ); ?>
				</div>
			</div>
			<div class="faz-form-group">
				<label><?php esc_html_e( 'MaxMind License Key', 'faz-cookie-manager' ); ?></label>
				<input type="password" class="faz-input" data-path="geolocation.maxmind_license_key" placeholder="<?php esc_attr_e( 'Enter your MaxMind license key', 'faz-cookie-manager' ); ?>" style="max-width:400px;">
			</div>
			<div id="faz-geodb-status" style="margin:12px 0;padding:10px;border-radius:6px;background:var(--faz-bg-secondary);display:none;">
			</div>
			<button class="faz-btn faz-btn-secondary" id="faz-geodb-update" type="button"><?php esc_html_e( 'Update Database', 'faz-cookie-manager' ); ?></button>
		</div>
	</div>

	<div class="faz-card">
		<div class="faz-card-header">
			<h3><?php esc_html_e( 'Data Management', 'faz-cookie-manager' ); ?></h3>
		</div>
		<div class="faz-card-body">
			<div class="faz-form-group">
				<label class="faz-toggle">
					<input type="checkbox" data-path="general.remove_data_on_uninstall">
					<span class="faz-toggle-track"></span>
					<span class="faz-toggle-label"><?php esc_html_e( 'Remove all data on uninstall', 'faz-cookie-manager' ); ?></span>
				</label>
				<div class="faz-help" style="color:var(--faz-danger);"><?php esc_html_e( 'When enabled, deleting the plugin will permanently remove ALL data: cookies, categories, consent logs, pageviews, banner settings, and scan history. Keep this OFF if you plan to reinstall or update the plugin.', 'faz-cookie-manager' ); ?></div>
			</div>
			<div class="faz-form-group">
				<label><?php esc_html_e( 'Privacy Request Retention Period (months)', 'faz-cookie-manager' ); ?></label>
				<input type="number" class="faz-input faz-input-sm" data-path="dsar.retention" value="24" min="1" max="120" style="width:120px;">
				<div class="faz-help"><?php esc_html_e( 'How long completed privacy (DSAR) request records are kept before automatic deletion. They are the evidence that a data-subject request was answered, so a minimum of 12–24 months is recommended. Default is 24 months.', 'faz-cookie-manager' ); ?></div>
			</div>
		</div>
	</div>

	<?php if ( \FazCookie\Includes\Integrations\Paid_Memberships_Pro::is_pmp_active() ) : ?>
	<div class="faz-card">
		<div class="faz-card-header">
			<h3><?php esc_html_e( 'Paid Memberships Pro integration', 'faz-cookie-manager' ); ?></h3>
		</div>
		<div class="faz-card-body">
			<p style="margin:0 0 12px;color:var(--faz-text-secondary);">
				<?php echo wp_kses_post( __( 'Offer selected Paid Memberships Pro levels a privacy-preserving membership alternative: logged-in members skip the cookie banner, necessary storage remains available, and <strong>all optional purposes stay denied</strong> until the member explicitly changes them in the preference center. Other visitors continue to use the standard consent flow.', 'faz-cookie-manager' ) ); ?>
			</p>
			<p style="margin:0 0 12px;padding:10px 12px;border-radius:6px;background:var(--faz-bg-secondary);color:var(--faz-text-secondary);font-size:13px;">
				<strong><?php esc_html_e( 'Legal note:', 'faz-cookie-manager' ); ?></strong>
				<?php esc_html_e( 'This option does not grant consent on the member\'s behalf. Disclose the privacy-preserving membership alternative in your Terms and Privacy Policy, keep the paid service genuinely equivalent, and leave the standard preference control available so members can change any optional purpose at any time. Assess your specific model with qualified counsel; EDPB Opinion 08/2024 does not make every consent-or-pay implementation lawful.', 'faz-cookie-manager' ); ?>
			</p>
			<div class="faz-form-group">
				<label class="faz-toggle">
					<input type="checkbox" data-path="integrations.paid_memberships_pro.enabled">
					<span class="faz-toggle-track"></span>
					<span class="faz-toggle-label"><?php esc_html_e( 'Enable PMP integration', 'faz-cookie-manager' ); ?></span>
				</label>
			</div>
			<div class="faz-form-group">
				<label><?php esc_html_e( 'Exempt membership level IDs', 'faz-cookie-manager' ); ?></label>
				<input type="text" class="faz-input" data-path="integrations.paid_memberships_pro.exempt_levels" placeholder="<?php esc_attr_e( 'e.g. 2, 3, 5', 'faz-cookie-manager' ); ?>" style="max-width:300px;">
				<div class="faz-help">
					<?php echo wp_kses_post( __( 'Comma-separated PMP level IDs whose members should be exempted. Find level IDs in <strong>Memberships → Settings → Levels</strong>. Leave empty to disable exemption.', 'faz-cookie-manager' ) ); ?>
				</div>
			</div>
		</div>
	</div>
	<?php endif; ?>

	<div class="faz-card">
		<div class="faz-card-header">
			<h3><?php esc_html_e( 'Footer legal links', 'faz-cookie-manager' ); ?></h3>
		</div>
		<div class="faz-card-body">
			<div class="faz-form-group">
				<label class="faz-toggle">
					<input type="checkbox" data-path="legal_links.enabled">
					<span class="faz-toggle-track"></span>
					<span class="faz-toggle-label"><?php esc_html_e( 'Show legal links in the footer', 'faz-cookie-manager' ); ?></span>
				</label>
				<div class="faz-help"><?php esc_html_e( 'Off by default. When enabled, the pages you select below are printed as a small navigation block in your theme footer (via wp_footer). The markup is identical for every visitor — it does not depend on consent, login state or country — so it stays safe to serve from a page cache.', 'faz-cookie-manager' ); ?></div>
			</div>
			<div class="faz-form-group">
				<label><?php esc_html_e( 'Pages to link', 'faz-cookie-manager' ); ?></label>
				<?php
				// Server-rendered on purpose: the list is static for the request,
				// so saveSettings() never has to guard against an async list that
				// has not loaded yet (unlike the A/B-test variant checkboxes).
				// NOTE: these inputs deliberately carry NO data-path — FAZ.serializeForm
				// must skip them; settings.js collects them through its own serializer.
				//
				// 'number' bounds both the query and the DOM: without it a site with
				// thousands of published pages pays for an unbounded query and then
				// renders two inputs per page into this screen. 200 is far above what
				// a legal-links footer needs (the stored list is capped at 20) while
				// still covering ordinary sites in full.
				//
				// Stored selections are rendered FIRST even when they are unpublished,
				// deleted, or outside this query's first 200 rows. Every persisted link
				// therefore has a visible checkbox the operator can remove.
				$faz_stored_settings = get_option( 'faz_settings', array() );
				$faz_stored_items    = isset( $faz_stored_settings['legal_links']['link_items'] ) && is_array( $faz_stored_settings['legal_links']['link_items'] )
					? $faz_stored_settings['legal_links']['link_items']
					: array();
				$faz_legal_pages = get_pages(
					array(
						'post_status' => 'publish',
						'number'      => 200,
					)
				);
				$faz_legal_rows = array();
				$faz_selected_ids = array();
				foreach ( $faz_stored_items as $faz_stored_item ) {
					$faz_page_id = isset( $faz_stored_item['page_id'] ) ? absint( $faz_stored_item['page_id'] ) : 0;
					if ( ! $faz_page_id || isset( $faz_selected_ids[ $faz_page_id ] ) ) {
						continue;
					}
					$faz_selected_ids[ $faz_page_id ] = true;
					$faz_post = get_post( $faz_page_id );
					if ( ! $faz_post || 'page' !== $faz_post->post_type ) {
						/* translators: %d: WordPress page ID. */
						$faz_title = sprintf( __( 'Page #%d (unavailable)', 'faz-cookie-manager' ), $faz_page_id );
					} else {
						if ( '' !== trim( (string) $faz_post->post_title ) ) {
							$faz_title = $faz_post->post_title;
						} else {
							/* translators: %d: WordPress page ID. */
							$faz_title = sprintf( __( 'Page #%d (untitled)', 'faz-cookie-manager' ), $faz_page_id );
						}
						if ( 'publish' !== $faz_post->post_status ) {
							$faz_status = get_post_status_object( $faz_post->post_status );
							$faz_title .= sprintf(
								' (%s)',
								$faz_status && isset( $faz_status->label ) ? $faz_status->label : $faz_post->post_status
							);
						}
					}
					$faz_legal_rows[] = array(
						'id'       => $faz_page_id,
						'title'    => $faz_title,
						'label'    => isset( $faz_stored_item['label'] ) ? (string) $faz_stored_item['label'] : '',
						'selected' => true,
					);
				}
				foreach ( $faz_legal_pages as $faz_legal_page ) {
					if ( isset( $faz_selected_ids[ $faz_legal_page->ID ] ) ) {
						continue;
					}
					$faz_legal_rows[] = array(
						'id'       => $faz_legal_page->ID,
						'title'    => $faz_legal_page->post_title,
						'label'    => '',
						'selected' => false,
					);
				}
				?>
				<?php if ( empty( $faz_legal_rows ) ) : ?>
					<div class="faz-help"><?php esc_html_e( 'No published pages yet. Publish your Cookie Policy or Privacy Policy page first.', 'faz-cookie-manager' ); ?></div>
				<?php else : ?>
					<div id="faz-legal-links-pages" style="max-height:260px;overflow:auto;padding:8px;border-radius:6px;background:var(--faz-bg-secondary);">
						<?php foreach ( $faz_legal_rows as $faz_legal_row ) : ?>
							<div style="display:flex;align-items:center;gap:10px;margin-bottom:6px;">
								<label class="faz-checkbox" style="flex:1;min-width:0;">
									<input type="checkbox" class="faz-legal-link-page" value="<?php echo esc_attr( $faz_legal_row['id'] ); ?>" <?php checked( $faz_legal_row['selected'] ); ?>>
									<span style="margin-left:6px;"><?php echo esc_html( $faz_legal_row['title'] ); ?></span>
								</label>
								<input type="text" class="faz-input faz-input-sm faz-legal-link-label" data-page-id="<?php echo esc_attr( $faz_legal_row['id'] ); ?>" value="<?php echo esc_attr( $faz_legal_row['label'] ); ?>" placeholder="<?php esc_attr_e( 'Custom label (optional)', 'faz-cookie-manager' ); ?>" style="max-width:220px;">
							</div>
						<?php endforeach; ?>
					</div>
					<div class="faz-help"><?php esc_html_e( 'Selected links appear first in their saved order. Leave the label empty to use the page title. Unpublished or unavailable selections stay visible here so you can remove them; they are never printed in the footer.', 'faz-cookie-manager' ); ?></div>
				<?php endif; ?>
			</div>
		</div>
	</div>

	<div class="faz-card">
		<div class="faz-card-header">
			<h3><?php esc_html_e( 'Force re-consent', 'faz-cookie-manager' ); ?></h3>
		</div>
		<div class="faz-card-body">
			<p style="margin:0 0 12px;color:var(--faz-text-secondary);">
				<?php echo wp_kses_post( __( 'Show the cookie banner again to all returning visitors. Useful when you change which cookies or services are used on your site (e.g. new AdSense tags, added analytics) and want prior visitors to renew their consent before those services run.', 'faz-cookie-manager' ) ); ?>
			</p>
			<div class="faz-form-group">
				<label><?php esc_html_e( 'Current consent revision', 'faz-cookie-manager' ); ?></label>
				<div style="display:flex;align-items:center;gap:12px;">
					<input type="number" class="faz-input faz-input-sm" data-path="general.consent_revision" readonly disabled style="width:100px;background:var(--faz-bg-secondary);">
					<button class="faz-btn faz-btn-secondary" id="faz-invalidate-consents" type="button">
						<?php esc_html_e( 'Invalidate all consents', 'faz-cookie-manager' ); ?>
					</button>
				</div>
				<div class="faz-help"><?php esc_html_e( 'Visitors whose stored consent has a lower revision will see the banner again on their next visit. This does not affect the current page load.', 'faz-cookie-manager' ); ?></div>
			</div>
		</div>
	</div>

</div>

<div style="margin-top:8px;">
	<button class="faz-btn faz-btn-primary" id="faz-settings-save"><?php esc_html_e( 'Save Settings', 'faz-cookie-manager' ); ?></button>
</div>
