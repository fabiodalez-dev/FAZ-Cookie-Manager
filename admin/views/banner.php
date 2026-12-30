<?php
/**
 * FAZ Cookie Manager — Cookie Banner (Customize) Page
 *
 * @package FazCookie\Admin
 */

defined( 'ABSPATH' ) || exit;

/*
 * Controls the jurisdiction runtime overrides.
 *
 * `Geo_Runtime::apply_ui_requirements()` rewrites parts of the saved banner
 * before it renders, so several switches on this page can be moved, saved,
 * and have no effect. Until this was addressed an administrator got no hint
 * of that anywhere — they turned Reject off, reloaded, saw it still there,
 * and went to the support forum. Three separate reports were the same defect.
 *
 * The treatment is NOT uniform, and the distinction matters:
 *
 *   - When every shipped rule set asserts the requirement, the control can
 *     never take effect for any visitor. Disable it and say why: leaving it
 *     clickable is a plain untruth.
 *   - When only some rule sets assert it, the control still governs every
 *     visitor outside those jurisdictions. Disabling it would be an untruth
 *     in the other direction — it would remove a working setting to make a
 *     partial case look tidy. Those get a sentence, and stay usable.
 *
 * Which case applies is read from the catalogue rather than asserted here,
 * so the copy cannot drift as rule sets are added. See
 * Ruleset_Loader::requirement_coverage().
 */
$faz_geo_on = class_exists( '\FazCookie\Frontend\Includes\Geo_Runtime' )
	&& \FazCookie\Frontend\Includes\Geo_Runtime::is_enabled();

/**
 * Which georouting state this install is in, so the copy below can describe
 * what the runtime DOES rather than what the feature is called.
 *
 * On an install with no country source the runtime applies exactly one rule set
 * — the most-protective fallback — to every visitor. The screens used to call
 * that "jurisdiction routing" and count the requirement against all 47 rule
 * sets, so an admin was told 47 jurisdictions demanded a control that one
 * fallback demanded. The lock was real; only the reason given for it was not.
 */
$faz_geo_state = class_exists( '\FazCookie\Frontend\Includes\Geo_Runtime' )
	&& method_exists( '\FazCookie\Frontend\Includes\Geo_Runtime', 'current_state' )
	? \FazCookie\Frontend\Includes\Geo_Runtime::current_state()
	: array(
		'mode'       => $faz_geo_on ? 'baseline' : 'off',
		'configured' => false,
		'working'    => false,
		'source'     => 'none',
		'reason'     => '',
	);
$faz_geo_mode     = isset( $faz_geo_state['mode'] ) ? (string) $faz_geo_state['mode'] : 'off';
$faz_geo_routing  = ( 'routing' === $faz_geo_mode );
$faz_geo_baseline = ( 'baseline' === $faz_geo_mode || 'degraded' === $faz_geo_mode );

/**
 * Resolve how much of the catalogue asserts a requirement.
 *
 * @param string|array $paths Dotted rule-set path(s); truthy in ANY counts.
 * @return array{all:bool,some:bool,required:int,total:int}
 */
$faz_requirement = function ( $paths ) use ( $faz_geo_on, $faz_geo_mode ) {
	$none = array(
		'all'      => false,
		'some'     => false,
		'required' => 0,
		'total'    => 0,
	);
	if ( ! $faz_geo_on || ! class_exists( '\FazCookie\Admin\Modules\Geo_Routing\Includes\Ruleset_Loader' ) ) {
		return $none;
	}
	$faz_loader   = \FazCookie\Admin\Modules\Geo_Routing\Includes\Ruleset_Loader::get_instance();
	$faz_reachable = method_exists( $faz_loader, 'reachable_ruleset_ids' )
		? $faz_loader->reachable_ruleset_ids( $faz_geo_mode, get_option( 'faz_settings', array() ) )
		: null;
	$coverage = $faz_loader->requirement_coverage( $paths, $faz_reachable );
	if ( empty( $coverage['total'] ) ) {
		return $none;
	}
	return array(
		'all'      => ( $coverage['required'] === $coverage['total'] ),
		'some'     => ( $coverage['required'] > 0 ),
		'required' => (int) $coverage['required'],
		'total'    => (int) $coverage['total'],
	);
};

$faz_equal_weight = $faz_requirement( 'ui.equal_weight_buttons' );
$faz_revisit_req  = $faz_requirement( 'ui.revisit_widget_required' );
$faz_settings_req = $faz_requirement( 'ui.sensitive_separate_optin' );

// What `ui.revisit_widget_required` asks for is a standing way to reopen and
// withdraw consent — not this particular widget. Locking the widget on is how
// the plugin guarantees that while the widget is the only route it can see.
// When a different route has been verified to exist, the guarantee already
// holds, and keeping the lock would override a choice the administrator was
// entitled to make: it is what stopped an admin who had deliberately put
// `[faz_cookie_settings type="link"]` in the footer from turning the floating
// one off.
//
// Same predicate the runtime overlay asks, so the lock shown here and the
// overlay the visitor receives cannot disagree.
$faz_withdrawal_elsewhere = class_exists( '\FazCookie\Includes\Withdrawal_Path' )
	&& \FazCookie\Includes\Withdrawal_Path::satisfies_revisit_requirement();
$faz_revisit_locked       = ( $faz_revisit_req['all'] && ! $faz_withdrawal_elsewhere );
?>

<div id="faz-banner">

	<!-- Banner switcher (1.14.1+) — chip-style list of every banner row,
	     always visible (replaces the collapsed <select> dropdown used in
	     1.14.0). Populated by banner.js from /faz/v1/banners. Active chip
	     uses the dark-fill primary state; clicking any other chip
	     deep-links to its banner_id. The rename input that used to live
	     here moved into the General tab (less visual noise + clearer
	     scoping: "I'm editing this banner, here's its name"). -->
	<div id="faz-b-switcher" style="display:flex;align-items:center;gap:.5rem;margin-bottom:.75rem;font-size:13px;flex-wrap:wrap;">
		<span style="color:#6b7280;white-space:nowrap;font-weight:500;">
			<?php esc_html_e( 'Banners:', 'faz-cookie-manager' ); ?>
		</span>
		<div id="faz-b-switcher-chips" style="display:flex;gap:.35rem;flex-wrap:wrap;align-items:center;"></div>
		<button type="button" class="faz-btn faz-btn-sm faz-btn-secondary" id="faz-b-switcher-new" title="<?php esc_attr_e( 'Create a new banner', 'faz-cookie-manager' ); ?>" style="padding:.25rem .6rem;font-size:13px;line-height:1;">
			+ <?php esc_html_e( 'New', 'faz-cookie-manager' ); ?>
		</button>
		<button type="button" class="faz-btn faz-btn-sm faz-btn-secondary" id="faz-b-switcher-delete" title="<?php esc_attr_e( 'Delete this banner', 'faz-cookie-manager' ); ?>" style="display:none;padding:.25rem .5rem;font-size:13px;line-height:1;color:#b91c1c;border-color:#fecaca;" aria-label="<?php esc_attr_e( 'Delete this banner', 'faz-cookie-manager' ); ?>">
			&times;
		</button>
	</div>

	<!--
	     Tab order (1.14.1+): Geo Targeting promoted to 2nd position so the
	     "WHO sees this banner" question is answered immediately after the
	     "is it on/off" toggle, BEFORE the admin starts customising content
	     and colours for a banner they may not have correctly targeted yet.
	     Content / Colours / Buttons / Preference Center / Advanced follow
	     in customisation-frequency order. The data-tab slugs are unchanged
	     so deep-links (#tab-geo, etc.) keep working.
	-->
	<div class="faz-tabs" id="faz-banner-tabs">
		<button class="faz-tab active" data-tab="general"><?php esc_html_e( 'General', 'faz-cookie-manager' ); ?></button>
		<button class="faz-tab" data-tab="geo"><?php esc_html_e( 'Geo Targeting', 'faz-cookie-manager' ); ?></button>
		<button class="faz-tab" data-tab="content"><?php esc_html_e( 'Content', 'faz-cookie-manager' ); ?></button>
		<button class="faz-tab" data-tab="colours"><?php esc_html_e( 'Colours', 'faz-cookie-manager' ); ?></button>
		<button class="faz-tab" data-tab="buttons"><?php esc_html_e( 'Buttons', 'faz-cookie-manager' ); ?></button>
		<button class="faz-tab" data-tab="preferences"><?php esc_html_e( 'Preference Center', 'faz-cookie-manager' ); ?></button>
		<button class="faz-tab" data-tab="advanced"><?php esc_html_e( 'Advanced', 'faz-cookie-manager' ); ?></button>
	</div>

	<!--
	     Missing-banner notice. Shown by banner.js when GET /faz/v1/banners/{id}
	     returns 404 (i.e. the ?banner_id= in the URL points to a row that no
	     longer exists — e.g. after a banner deletion or an old bookmark from
	     before the auto-increment bug fix in 1.14.1). The JS hides the tabs +
	     editor below it and surfaces a CTA that links back to the default
	     banner so the admin doesn't see an empty / half-rendered editor.
	-->
	<div id="faz-banner-missing" class="faz-card" style="display:none;border-color:#fbbf24;background:#fffbeb;">
		<div class="faz-card-body" style="display:flex;flex-direction:column;gap:.75rem;">
			<h3 style="margin:0;color:#92400e;">
				<?php esc_html_e( 'This banner does not exist', 'faz-cookie-manager' ); ?>
			</h3>
			<p style="margin:0;color:#78350f;">
				<?php
				printf(
					/* translators: %s: HTML <code> with the banner id from the URL. */
					esc_html__( 'Banner ID %s was not found. It may have been deleted, or the link you followed is from an older version of the plugin.', 'faz-cookie-manager' ),
					'<code id="faz-banner-missing-id" style="background:#fef3c7;padding:.1rem .35rem;border-radius:3px;">—</code>'
				);
				?>
			</p>
			<div style="display:flex;gap:.5rem;flex-wrap:wrap;">
				<a href="#" id="faz-banner-missing-default" class="faz-btn faz-btn-primary">
					<?php esc_html_e( 'Open the default banner', 'faz-cookie-manager' ); ?>
				</a>
				<a href="<?php echo esc_url( admin_url( 'admin.php?page=faz-cookie-manager' ) ); ?>" class="faz-btn faz-btn-secondary">
					<?php esc_html_e( 'Back to dashboard', 'faz-cookie-manager' ); ?>
				</a>
			</div>
		</div>
	</div>
	<div id="faz-banner-body">

	<!-- ─── General ─────────────────────────────────────── -->
	<div id="tab-general" class="faz-tab-panel active">

		<!--
		     Banner name (1.14.1+) — moved here from the toolbar input that
		     used to live inside #faz-b-switcher. The toolbar version was
		     always visible and edited the *current* banner regardless of
		     where the admin was on the page, which was confusing when the
		     install had two banners with the same name. Keeping it here
		     makes the scoping explicit: this is the name of THE banner
		     you are currently editing, and you change it from inside its
		     own General tab.
		-->
		<div class="faz-card">
			<div class="faz-card-header"><h3><?php esc_html_e( 'Banner Name', 'faz-cookie-manager' ); ?></h3></div>
			<div class="faz-card-body">
				<div class="faz-form-group">
					<input type="text" class="faz-input" id="faz-b-name" placeholder="<?php esc_attr_e( 'e.g. GDPR — EU + UK', 'faz-cookie-manager' ); ?>" maxlength="120" style="max-width:480px;" />
					<div class="faz-help"><?php esc_html_e( 'Used to tell your banners apart in the switcher above. Not shown to visitors.', 'faz-cookie-manager' ); ?></div>
				</div>
			</div>
		</div>

		<div class="faz-card">
			<div class="faz-card-header"><h3><?php esc_html_e( 'Banner Status', 'faz-cookie-manager' ); ?></h3></div>
			<div class="faz-card-body">
				<div class="faz-form-group">
					<label class="faz-toggle">
						<input type="checkbox" id="faz-b-enabled">
						<span class="faz-toggle-track"></span>
						<span class="faz-toggle-label"><?php esc_html_e( 'Enable cookie banner', 'faz-cookie-manager' ); ?></span>
					</label>
					<div class="faz-help"><?php
						$faz_settings_link = '<a href="' . esc_url( admin_url( 'admin.php?page=faz-cookie-manager-settings' ) ) . '">'
							. esc_html__( 'Settings → Banner Control', 'faz-cookie-manager' )
							. '</a>';
						echo wp_kses(
							sprintf(
								/* translators: %s: HTML <a> link to the Settings page (Banner Control card). */
								__( 'When disabled, the cookie consent banner will not appear on your site and no scripts will be blocked. This is the same setting available under %s.', 'faz-cookie-manager' ),
								$faz_settings_link
							),
							array(
								'a' => array(
									'href' => array(),
								),
							)
						);
					?></div>
				</div>
			</div>
		</div>

		<div class="faz-card">
			<div class="faz-card-header"><h3><?php esc_html_e( 'Design Presets', 'faz-cookie-manager' ); ?></h3></div>
			<div class="faz-card-body">
				<div id="faz-presets-grid" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:12px;">
					<p style="color:var(--faz-text-muted);"><?php esc_html_e( 'Loading presets...', 'faz-cookie-manager' ); ?></p>
				</div>
				<div class="faz-help" style="margin-top:8px;"><?php esc_html_e( 'Click a preset to apply its colours and layout. Your text content will not be changed.', 'faz-cookie-manager' ); ?></div>
			</div>
		</div>

		<div class="faz-card">
			<div class="faz-card-header"><h3><?php esc_html_e( 'Banner Layout', 'faz-cookie-manager' ); ?></h3></div>
			<div class="faz-card-body">

				<div class="faz-form-group">
					<label><?php esc_html_e( 'Banner Type', 'faz-cookie-manager' ); ?></label>
					<select class="faz-select" id="faz-b-type" style="width:auto;max-width:280px;">
						<option value="box"><?php esc_html_e( 'Box (bottom corner)', 'faz-cookie-manager' ); ?></option>
						<option value="popup"><?php esc_html_e( 'Box (centered)', 'faz-cookie-manager' ); ?></option>
						<option value="banner"><?php esc_html_e( 'Full-width Banner', 'faz-cookie-manager' ); ?></option>
						<option value="classic"><?php esc_html_e( 'Classic', 'faz-cookie-manager' ); ?></option>
					</select>
					<div class="faz-help" id="faz-b-type-ccpa-hint" style="display:none;color:#92400e;" role="status" aria-live="polite" aria-atomic="true">
						<?php esc_html_e( 'Classic, and Full-width or Box with a Pushdown preference center, have no opt-out popup, so they are not available for a CCPA / US State Laws banner — the "Do Not Sell" link needs a working opt-out to be compliant. Use Box or Full-width with Popup/Sidebar.', 'faz-cookie-manager' ); ?>
					</div>
				</div>

				<div class="faz-form-group">
					<label><?php esc_html_e( 'Position', 'faz-cookie-manager' ); ?></label>
					<select class="faz-select" id="faz-b-position" style="width:auto;max-width:280px;">
						<option value="bottom-left"><?php esc_html_e( 'Bottom Left', 'faz-cookie-manager' ); ?></option>
						<option value="bottom-right"><?php esc_html_e( 'Bottom Right', 'faz-cookie-manager' ); ?></option>
						<option value="top"><?php esc_html_e( 'Top', 'faz-cookie-manager' ); ?></option>
						<option value="bottom"><?php esc_html_e( 'Bottom', 'faz-cookie-manager' ); ?></option>
					</select>
				</div>

				<div class="faz-form-group">
					<label><?php esc_html_e( 'Theme', 'faz-cookie-manager' ); ?></label>
					<select class="faz-select" id="faz-b-theme" style="width:auto;max-width:280px;">
						<option value="light"><?php esc_html_e( 'Light', 'faz-cookie-manager' ); ?></option>
						<option value="dark"><?php esc_html_e( 'Dark', 'faz-cookie-manager' ); ?></option>
					</select>
				</div>

				<div class="faz-form-group">
					<label><?php esc_html_e( 'Preference Center Type', 'faz-cookie-manager' ); ?></label>
					<select class="faz-select" id="faz-b-pref-type" style="width:auto;max-width:280px;">
						<option value="popup"><?php esc_html_e( 'Popup', 'faz-cookie-manager' ); ?></option>
						<option value="pushdown"><?php esc_html_e( 'Pushdown', 'faz-cookie-manager' ); ?></option>
						<option value="sidebar"><?php esc_html_e( 'Sidebar', 'faz-cookie-manager' ); ?></option>
					</select>
				</div>

				<div class="faz-form-group" id="faz-soft-cookie-wall-group">
					<label class="faz-toggle">
						<input type="checkbox" id="faz-b-soft-cookie-wall">
						<span class="faz-toggle-track"></span>
						<span class="faz-toggle-label"><?php esc_html_e( 'Dim the page behind the banner', 'faz-cookie-manager' ); ?></span>
					</label>
					<div class="faz-help"><?php esc_html_e( 'Greys out the page to draw attention to the banner. The page stays fully usable — visitors can still read, scroll, and click links while the banner is shown; the overlay is a visual cue only and never blocks interaction.', 'faz-cookie-manager' ); ?></div>
					<div class="faz-help" style="margin-top:4px;">&#9888; <?php esc_html_e( 'Keep this as a visual cue only. An overlay that blocked interaction would act as a cookie wall, which carries EU consent-validity risk under GDPR/EDPB guidance (consent must stay freely given).', 'faz-cookie-manager' ); ?></div>
				</div>
			</div>
		</div>

		<div class="faz-card">
			<div class="faz-card-header"><h3><?php esc_html_e( 'Applicable Regulation', 'faz-cookie-manager' ); ?></h3></div>
			<div class="faz-card-body">
				<div class="faz-form-group">
					<label><?php esc_html_e( 'Privacy Regulation', 'faz-cookie-manager' ); ?></label>
					<select class="faz-select" id="faz-b-law" style="width:auto;max-width:320px;">
						<option value="gdpr"><?php esc_html_e( 'GDPR (EU General Data Protection Regulation)', 'faz-cookie-manager' ); ?></option>
						<option value="ccpa"><?php esc_html_e( 'CCPA / US State Privacy Laws', 'faz-cookie-manager' ); ?></option>
						<option value="gdpr_ccpa"><?php esc_html_e( 'Both GDPR + US State Laws', 'faz-cookie-manager' ); ?></option>
					</select>
					<div class="faz-help">
						<?php echo wp_kses_post( __( '<strong>GDPR</strong>: Shows consent category toggles. Visitors must opt-in.<br><strong>CCPA / US State Laws</strong>: Shows "Do Not Sell or Share My Personal Data" opt-out link.<br><strong>Both</strong>: Shows both category toggles and opt-out link.', 'faz-cookie-manager' ) ); ?>
					</div>
					<div class="faz-help" id="faz-b-law-content-hint" style="display:none;color:#92400e;" role="status" aria-live="polite" aria-atomic="true">
						<?php esc_html_e( 'Your banner text still mentions the "Do Not Sell" link, but the selected law no longer shows it. Update the description on the Content tab so it matches.', 'faz-cookie-manager' ); ?>
					</div>
				</div>
			</div>
		</div>

		<div class="faz-card">
			<div class="faz-card-header"><h3><?php esc_html_e( 'Consent Expiry', 'faz-cookie-manager' ); ?></h3></div>
			<div class="faz-card-body">
				<div class="faz-form-group">
					<label><?php esc_html_e( 'Days until consent expires', 'faz-cookie-manager' ); ?></label>
					<input type="number" class="faz-input" id="faz-b-expiry" min="1" max="182" step="1" style="width:120px;" aria-describedby="faz-b-expiry-help">
					<div class="faz-help" id="faz-b-expiry-help"><?php esc_html_e( 'After this many days, visitors will see the banner again. GDPR and Both are capped at 182 days (six months) — a shorter value is allowed and asks again sooner, which is more protective. CCPA / US State Laws keeps the choice for at least 365 days, because a consumer who opted out may not be asked again for twelve months; its maximum is 3650 days. The field limits update automatically when the regulation changes, and the same limits are enforced at serve time.', 'faz-cookie-manager' ); ?></div>
					<?php // data-template is read verbatim by banner.js (getAttribute + two .replace() calls) and written into the notice as-is, so the echo stays on the attribute's own line: split across lines, the source indentation became part of the translated string. ?>
					<div class="faz-help" id="faz-b-expiry-hint" style="display:none;color:#92400e;" role="status"
						data-template="<?php
						/* translators: 1: the lifetime the admin had entered, in days. 2: the lifetime it was changed to. */
						echo esc_attr__( 'Consent lifetime changed from %1$d to %2$d days to stay within the selected regulation.', 'faz-cookie-manager' ); ?>"></div>
				</div>
			</div>
		</div>

		<div class="faz-card">
			<div class="faz-card-header"><h3><?php esc_html_e( 'Brand Logo', 'faz-cookie-manager' ); ?></h3></div>
			<div class="faz-card-body">
				<div class="faz-form-group">
					<label class="faz-toggle" id="faz-b-brandlogo-toggle">
						<input type="checkbox">
						<span class="faz-toggle-track"></span>
						<span><?php esc_html_e( 'Show brand logo in banner', 'faz-cookie-manager' ); ?></span>
					</label>
				</div>
				<div class="faz-form-group" id="faz-b-brandlogo-group">
					<label><?php esc_html_e( 'Logo Image', 'faz-cookie-manager' ); ?></label>
					<div style="display:flex;align-items:center;gap:12px;">
						<img id="faz-b-brandlogo-preview" src="" alt="<?php esc_attr_e( 'Brand Logo Preview', 'faz-cookie-manager' ); ?>"
							style="max-width:120px;max-height:60px;border:1px solid var(--faz-border);border-radius:4px;padding:4px;background:#fff;display:none;">
						<button type="button" class="faz-btn faz-btn-outline faz-btn-sm" id="faz-b-brandlogo-upload"><?php esc_html_e( 'Select Image', 'faz-cookie-manager' ); ?></button>
						<button type="button" class="faz-btn faz-btn-outline faz-btn-sm" id="faz-b-brandlogo-remove" style="display:none;color:var(--faz-danger);"><?php esc_html_e( 'Remove', 'faz-cookie-manager' ); ?></button>
					</div>
					<input type="file" id="faz-b-brandlogo-file" accept="image/*" style="display:none;">
					<input type="hidden" id="faz-b-brandlogo-url" value="">
					<div id="faz-b-brandlogo-upload-status" role="status" aria-live="polite" aria-atomic="true" style="display:none;margin-top:6px;font-size:13px;"></div>
					<div class="faz-help"><?php esc_html_e( 'Select or upload a logo. Uses the media library on WordPress, or file upload on ClassicPress. The logo must be on this site: a logo on another site would be requested from it before the visitor has made a choice, and is not shown.', 'faz-cookie-manager' ); ?></div>
				</div>
				<div class="faz-form-group">
					<label for="faz-b-brandlogo-placement"><?php esc_html_e( 'Logo position', 'faz-cookie-manager' ); ?></label>
					<select class="faz-select" id="faz-b-brandlogo-placement" style="width:auto;max-width:240px;" aria-describedby="faz-b-brandlogo-placement-help">
						<option value=""><?php esc_html_e( 'Above the title', 'faz-cookie-manager' ); ?></option>
						<option value="beside"><?php esc_html_e( 'Beside the title and text', 'faz-cookie-manager' ); ?></option>
					</select>
					<div id="faz-b-brandlogo-placement-help" class="faz-help"><?php esc_html_e( 'Beside puts the logo in its own column, to the left of the title, the description and the buttons.', 'faz-cookie-manager' ); ?></div>
				</div>
			</div>
		</div>
	</div>

	<!-- ─── Content ─────────────────────────────────────── -->
	<div id="tab-content" class="faz-tab-panel">
		<div class="faz-card">
			<div class="faz-card-header">
				<h3><?php esc_html_e( 'Banner Text', 'faz-cookie-manager' ); ?></h3>
				<div class="faz-card-header-actions">
					<label style="font-weight:normal;font-size:13px;"><?php esc_html_e( 'Language:', 'faz-cookie-manager' ); ?>
						<select class="faz-select faz-select-sm" id="faz-b-content-lang" style="width:auto;min-width:120px;"></select>
					</label>
				</div>
			</div>
			<div class="faz-card-body">
				<div class="faz-form-group">
					<label><?php esc_html_e( 'Notice Title', 'faz-cookie-manager' ); ?></label>
					<input type="text" class="faz-input" id="faz-b-notice-title" placeholder="<?php esc_attr_e( 'We value your privacy', 'faz-cookie-manager' ); ?>">
				</div>
				<div class="faz-form-group">
					<label><?php esc_html_e( 'Notice Description', 'faz-cookie-manager' ); ?></label>
					<?php
					wp_editor(
						'',
						'faz-b-notice-desc',
						array(
							'textarea_rows' => 6,
							'media_buttons' => false,
							'quicktags'     => true,
							'teeny'         => false,
							'tinymce'       => array(
								'toolbar1' => 'bold,italic,underline,link,unlink,bullist,numlist,blockquote,hr,undo,redo',
								'toolbar2' => '',
							),
						)
					);
					?>
					<div class="faz-help"><?php esc_html_e( 'Supports plain text or HTML. The preview uses the frontend site styles for the final result.', 'faz-cookie-manager' ); ?></div>
				</div>
			</div>
		</div>

		<div class="faz-card">
			<div class="faz-card-header"><h3><?php esc_html_e( 'Button Labels', 'faz-cookie-manager' ); ?></h3></div>
			<div class="faz-card-body">
				<div class="faz-grid faz-grid-2">
					<div class="faz-form-group">
						<label><?php esc_html_e( 'Accept Button', 'faz-cookie-manager' ); ?></label>
						<input type="text" class="faz-input" id="faz-b-btn-accept-label" placeholder="<?php esc_attr_e( 'Accept All', 'faz-cookie-manager' ); ?>">
					</div>
					<div class="faz-form-group">
						<label><?php esc_html_e( 'Reject Button', 'faz-cookie-manager' ); ?></label>
						<input type="text" class="faz-input" id="faz-b-btn-reject-label" placeholder="<?php esc_attr_e( 'Reject All', 'faz-cookie-manager' ); ?>">
					</div>
					<div class="faz-form-group">
						<label><?php esc_html_e( 'Settings Button', 'faz-cookie-manager' ); ?></label>
						<input type="text" class="faz-input" id="faz-b-btn-settings-label" placeholder="<?php esc_attr_e( 'Customize', 'faz-cookie-manager' ); ?>">
					</div>
					<div class="faz-form-group">
						<label><?php esc_html_e( 'Read More Link', 'faz-cookie-manager' ); ?></label>
						<input type="text" class="faz-input" id="faz-b-btn-readmore-label" placeholder="<?php esc_attr_e( 'Cookie Policy', 'faz-cookie-manager' ); ?>">
					</div>
					<div class="faz-form-group">
						<label for="faz-b-privacy-link"><?php esc_html_e( 'Cookie Policy URL', 'faz-cookie-manager' ); ?></label>
						<input type="text" class="faz-input" id="faz-b-privacy-link" data-faz-page-search placeholder="/cookie-policy">
						<div class="faz-help"><?php esc_html_e( 'Type a page title to find its URL, or enter a link manually.', 'faz-cookie-manager' ); ?></div>
						<div class="faz-help"><?php esc_html_e( 'Relative (/cookie-policy) or absolute (https://example.com/privacy). Default: /cookie-policy', 'faz-cookie-manager' ); ?></div>
					</div>
				</div>
			</div>
		</div>

		<div class="faz-card">
			<div class="faz-card-header"><h3><?php esc_html_e( 'Close Button', 'faz-cookie-manager' ); ?></h3></div>
			<div class="faz-card-body">
				<div class="faz-form-group">
					<label><?php esc_html_e( 'Close Button Text (Accessibility)', 'faz-cookie-manager' ); ?></label>
					<input type="text" class="faz-input" id="faz-b-close-label" placeholder="<?php esc_attr_e( 'Close', 'faz-cookie-manager' ); ?>" style="width:200px;">
					<div class="faz-help"><?php echo wp_kses_post( __( 'Used as <code>aria-label</code> for screen readers. The close button displays only the X icon — this text is read aloud by assistive technology to describe the button\'s action.', 'faz-cookie-manager' ) ); ?></div>
				</div>
			</div>
		</div>
	</div>

	<!-- ─── Colours ────────────────────────────────────── -->
	<div id="tab-colours" class="faz-tab-panel">
		<div class="faz-card">
			<div class="faz-card-header"><h3><?php esc_html_e( 'Notice Banner Colours', 'faz-cookie-manager' ); ?></h3></div>
			<div class="faz-card-body">
				<div class="faz-grid faz-grid-3">
					<div class="faz-form-group">
						<label><?php esc_html_e( 'Background', 'faz-cookie-manager' ); ?></label>
						<div class="faz-input-color-wrap">
							<input type="color" id="faz-b-notice-bg">
							<input type="text" class="faz-input faz-input-sm" id="faz-b-notice-bg-hex" style="width:90px;">
						</div>
					</div>
					<div class="faz-form-group">
						<label><?php esc_html_e( 'Border', 'faz-cookie-manager' ); ?></label>
						<div class="faz-input-color-wrap">
							<input type="color" id="faz-b-notice-border">
							<input type="text" class="faz-input faz-input-sm" id="faz-b-notice-border-hex" style="width:90px;">
						</div>
					</div>
					<div class="faz-form-group">
						<label><?php esc_html_e( 'Title Text', 'faz-cookie-manager' ); ?></label>
						<div class="faz-input-color-wrap">
							<input type="color" id="faz-b-title-color">
							<input type="text" class="faz-input faz-input-sm" id="faz-b-title-color-hex" style="width:90px;">
						</div>
					</div>
					<div class="faz-form-group">
						<label><?php esc_html_e( 'Description Text', 'faz-cookie-manager' ); ?></label>
						<div class="faz-input-color-wrap">
							<input type="color" id="faz-b-desc-color">
							<input type="text" class="faz-input faz-input-sm" id="faz-b-desc-color-hex" style="width:90px;">
						</div>
					</div>
					<div class="faz-form-group">
						<label><?php esc_html_e( 'Link Text', 'faz-cookie-manager' ); ?></label>
						<div class="faz-input-color-wrap">
							<input type="color" id="faz-b-link-color" aria-label="<?php esc_attr_e( 'Link text colour picker', 'faz-cookie-manager' ); ?>">
							<input type="text" class="faz-input faz-input-sm" id="faz-b-link-color-hex" aria-label="<?php esc_attr_e( 'Link text colour hex value', 'faz-cookie-manager' ); ?>" style="width:90px;">
						</div>
					</div>
				</div>
				<div class="faz-grid faz-grid-3" style="border-top:1px solid var(--faz-border);padding-top:16px;margin-top:4px;">
					<div class="faz-form-group">
						<label for="faz-b-notice-opacity"><?php esc_html_e( 'Background opacity (%)', 'faz-cookie-manager' ); ?></label>
						<input type="number" class="faz-input faz-input-sm" id="faz-b-notice-opacity" min="50" max="100" step="5" placeholder="100" style="width:110px;" aria-describedby="faz-b-notice-opacity-help">
						<div id="faz-b-notice-opacity-help" class="faz-help"><?php esc_html_e( 'Makes the banner background see-through, from 50 to 100. Text and buttons stay fully opaque. Leave empty for a solid background.', 'faz-cookie-manager' ); ?></div>
					</div>
					<div class="faz-form-group">
						<label for="faz-b-text-align"><?php esc_html_e( 'Text alignment', 'faz-cookie-manager' ); ?></label>
						<select class="faz-select" id="faz-b-text-align" style="width:auto;max-width:200px;" aria-describedby="faz-b-text-align-help">
							<option value=""><?php esc_html_e( 'Default', 'faz-cookie-manager' ); ?></option>
							<option value="left"><?php esc_html_e( 'Left', 'faz-cookie-manager' ); ?></option>
							<option value="center"><?php esc_html_e( 'Centre', 'faz-cookie-manager' ); ?></option>
							<option value="right"><?php esc_html_e( 'Right', 'faz-cookie-manager' ); ?></option>
						</select>
						<div id="faz-b-text-align-help" class="faz-help"><?php esc_html_e( 'Aligns the banner title and description.', 'faz-cookie-manager' ); ?></div>
					</div>
				</div>
			</div>
		</div>

		<div class="faz-card">
			<div class="faz-card-header"><h3><?php esc_html_e( 'Button Colours', 'faz-cookie-manager' ); ?></h3></div>
			<div class="faz-card-body">
				<div class="faz-grid faz-grid-3">
					<div class="faz-form-group">
						<label><?php esc_html_e( 'Accept — Background', 'faz-cookie-manager' ); ?></label>
						<div class="faz-input-color-wrap">
							<input type="color" id="faz-b-accept-bg">
							<input type="text" class="faz-input faz-input-sm" id="faz-b-accept-bg-hex" style="width:90px;">
						</div>
					</div>
					<div class="faz-form-group">
						<label><?php esc_html_e( 'Accept — Text', 'faz-cookie-manager' ); ?></label>
						<div class="faz-input-color-wrap">
							<input type="color" id="faz-b-accept-text">
							<input type="text" class="faz-input faz-input-sm" id="faz-b-accept-text-hex" style="width:90px;">
						</div>
					</div>
					<div class="faz-form-group">
						<label><?php esc_html_e( 'Accept — Border', 'faz-cookie-manager' ); ?></label>
						<div class="faz-input-color-wrap">
							<input type="color" id="faz-b-accept-border">
							<input type="text" class="faz-input faz-input-sm" id="faz-b-accept-border-hex" style="width:90px;">
						</div>
					</div>

					<?php
					// Not a switch, and the reason it needs saying here: when a
					// rule set demands equal prominence the runtime copies the
					// ACCEPT button's styles onto Reject, so these three fields
					// save correctly and then render as something else. Nothing
					// told the administrator that. Disabling them would be wrong
					// — the colours are real, they simply come from Accept — so
					// this is the one case that takes a sentence and no lock.
					if ( $faz_equal_weight['all'] ) :
						?>
							<?php // Wrapped in a .faz-form-group for two reasons: the help typography is descendant-scoped (`.faz-form-group .faz-help`), and this note is a direct child of a 3-column .faz-grid — without the full-row span it would be squeezed into a single colour-picker cell. ?>
						<div class="faz-form-group" style="grid-column:1/-1;margin-bottom:0;">
							<p class="faz-help" id="faz-b-reject-colours-note" style="margin-bottom:.75rem;"><?php esc_html_e( 'While jurisdiction routing is active these three fields are overridden: equal prominence means Reject is painted with the Accept button\'s colours, so set the pair you want on Accept above. They apply again if you disable the routing runtime.', 'faz-cookie-manager' ); ?></p>
						</div>
					<?php endif; ?>
					<div class="faz-form-group">
						<label><?php esc_html_e( 'Reject — Background', 'faz-cookie-manager' ); ?></label>
						<div class="faz-input-color-wrap">
							<input type="color" id="faz-b-reject-bg"<?php echo $faz_equal_weight['all'] ? ' aria-describedby="faz-b-reject-colours-note"' : ''; ?>>
							<input type="text" class="faz-input faz-input-sm" id="faz-b-reject-bg-hex" style="width:90px;">
						</div>
					</div>
					<div class="faz-form-group">
						<label><?php esc_html_e( 'Reject — Text', 'faz-cookie-manager' ); ?></label>
						<div class="faz-input-color-wrap">
							<input type="color" id="faz-b-reject-text"<?php echo $faz_equal_weight['all'] ? ' aria-describedby="faz-b-reject-colours-note"' : ''; ?>>
							<input type="text" class="faz-input faz-input-sm" id="faz-b-reject-text-hex" style="width:90px;">
						</div>
					</div>
					<div class="faz-form-group">
						<label><?php esc_html_e( 'Reject — Border', 'faz-cookie-manager' ); ?></label>
						<div class="faz-input-color-wrap">
							<input type="color" id="faz-b-reject-border"<?php echo $faz_equal_weight['all'] ? ' aria-describedby="faz-b-reject-colours-note"' : ''; ?>>
							<input type="text" class="faz-input faz-input-sm" id="faz-b-reject-border-hex" style="width:90px;">
						</div>
					</div>

					<div class="faz-form-group">
						<label><?php esc_html_e( 'Settings — Background', 'faz-cookie-manager' ); ?></label>
						<div class="faz-input-color-wrap">
							<input type="color" id="faz-b-settings-bg">
							<input type="text" class="faz-input faz-input-sm" id="faz-b-settings-bg-hex" style="width:90px;">
						</div>
					</div>
					<div class="faz-form-group">
						<label><?php esc_html_e( 'Settings — Text', 'faz-cookie-manager' ); ?></label>
						<div class="faz-input-color-wrap">
							<input type="color" id="faz-b-settings-text">
							<input type="text" class="faz-input faz-input-sm" id="faz-b-settings-text-hex" style="width:90px;">
						</div>
					</div>
					<div class="faz-form-group">
						<label><?php esc_html_e( 'Settings — Border', 'faz-cookie-manager' ); ?></label>
						<div class="faz-input-color-wrap">
							<input type="color" id="faz-b-settings-border">
							<input type="text" class="faz-input faz-input-sm" id="faz-b-settings-border-hex" style="width:90px;">
						</div>
					</div>

					<div class="faz-form-group" id="faz-donotsell-color-row" style="display:none;">
						<label><?php esc_html_e( 'Do Not Sell — Text', 'faz-cookie-manager' ); ?></label>
						<div class="faz-input-color-wrap">
							<input type="color" id="faz-b-donotsell-text" aria-label="<?php esc_attr_e( 'Do Not Sell text colour picker', 'faz-cookie-manager' ); ?>">
							<input type="text" class="faz-input faz-input-sm" id="faz-b-donotsell-text-hex" aria-label="<?php esc_attr_e( 'Do Not Sell text colour hex value', 'faz-cookie-manager' ); ?>" style="width:90px;">
						</div>
					</div>
				</div>
				<div class="faz-form-group" style="border-top:1px solid var(--faz-border);padding-top:16px;margin-top:4px;max-width:280px;">
					<label for="faz-b-border-radius"><?php esc_html_e( 'Button corner radius', 'faz-cookie-manager' ); ?></label>
					<input type="text" class="faz-input faz-input-sm" id="faz-b-border-radius" style="width:110px;" placeholder="2px" aria-describedby="faz-b-border-radius-help">
					<div id="faz-b-border-radius-help" class="faz-help"><?php esc_html_e( 'Applies to every banner button — Accept, Reject, Customise and Do Not Sell — in the notice bar and the preference center. A length such as 0, 8px, 50px for pill-shaped, or 0.5rem. Leave empty to keep the shipped 2px.', 'faz-cookie-manager' ); ?></div>
				</div>
			</div>
		</div>

		<?php
		/*
		 * The consent toggles get their own card, and it is ALWAYS visible.
		 *
		 * These two colours feed --faz-toggle-active/inactive-background-color
		 * (class-template.php), which style `.faz-modal .faz-switch` — the
		 * preference-centre toggles, present for EVERY banner type. They used to
		 * live inside the Category Preview card, which JavaScript reveals only
		 * for the Classic type, so an admin running a Box or Full-width banner
		 * had modal toggles they could see but not colour.
		 *
		 * The Category Preview card below keeps only what genuinely applies to
		 * the Classic inline preview.
		 */
		?>
		<div class="faz-card" id="faz-toggle-colors-card">
			<div class="faz-card-header"><h3><?php esc_html_e( 'Consent Toggle Colours', 'faz-cookie-manager' ); ?></h3></div>
			<div class="faz-card-body">
				<div class="faz-grid faz-grid-3">
					<div class="faz-form-group">
						<label><?php esc_html_e( 'Toggle — Active', 'faz-cookie-manager' ); ?></label>
						<div class="faz-input-color-wrap">
							<input type="color" id="faz-b-catprev-toggle-active">
							<input type="text" class="faz-input faz-input-sm" id="faz-b-catprev-toggle-active-hex" style="width:90px;">
						</div>
					</div>
					<div class="faz-form-group">
						<label><?php esc_html_e( 'Toggle — Inactive', 'faz-cookie-manager' ); ?></label>
						<div class="faz-input-color-wrap">
							<input type="color" id="faz-b-catprev-toggle-inactive">
							<input type="text" class="faz-input faz-input-sm" id="faz-b-catprev-toggle-inactive-hex" style="width:90px;">
						</div>
					</div>
				</div>
				<div class="faz-help"><?php esc_html_e( 'Applies to the category switches in the preference centre, and to the inline category toggles when the Classic banner type shows them.', 'faz-cookie-manager' ); ?></div>
			</div>
		</div>

		<div class="faz-card" id="faz-catprev-colors-card" style="display:none;">
			<div class="faz-card-header"><h3><?php esc_html_e( 'Category Preview Colours', 'faz-cookie-manager' ); ?></h3></div>
			<div class="faz-card-body">
				<div class="faz-grid faz-grid-3">
					<div class="faz-form-group">
						<label><?php esc_html_e( 'Label Text', 'faz-cookie-manager' ); ?></label>
						<div class="faz-input-color-wrap">
							<input type="color" id="faz-b-catprev-label">
							<input type="text" class="faz-input faz-input-sm" id="faz-b-catprev-label-hex" style="width:90px;">
						</div>
					</div>
					<div class="faz-form-group">
						<label><?php esc_html_e( 'Save Button — Text', 'faz-cookie-manager' ); ?></label>
						<div class="faz-input-color-wrap">
							<input type="color" id="faz-b-catprev-save-text">
							<input type="text" class="faz-input faz-input-sm" id="faz-b-catprev-save-text-hex" style="width:90px;">
						</div>
					</div>
					<div class="faz-form-group">
						<label><?php esc_html_e( 'Save Button — Background', 'faz-cookie-manager' ); ?></label>
						<div class="faz-input-color-wrap">
							<input type="color" id="faz-b-catprev-save-bg">
							<input type="text" class="faz-input faz-input-sm" id="faz-b-catprev-save-bg-hex" style="width:90px;">
						</div>
					</div>
					<div class="faz-form-group">
						<label><?php esc_html_e( 'Save Button — Border', 'faz-cookie-manager' ); ?></label>
						<div class="faz-input-color-wrap">
							<input type="color" id="faz-b-catprev-save-border">
							<input type="text" class="faz-input faz-input-sm" id="faz-b-catprev-save-border-hex" style="width:90px;">
						</div>
					</div>
				</div>
			</div>
		</div>

		<div class="faz-card" id="faz-prefcenter-colors-card">
			<div class="faz-card-header"><h3><?php esc_html_e( 'Preference Center Colours', 'faz-cookie-manager' ); ?></h3></div>
			<div class="faz-card-body">
				<div class="faz-grid faz-grid-3">
					<div class="faz-form-group">
						<label><?php esc_html_e( 'Show More / Show Less Link', 'faz-cookie-manager' ); ?></label>
						<div class="faz-input-color-wrap">
							<input type="color" id="faz-b-showdesc-color" aria-label="<?php esc_attr_e( 'Show More / Show Less link colour picker', 'faz-cookie-manager' ); ?>">
							<input type="text" class="faz-input faz-input-sm" id="faz-b-showdesc-color-hex" aria-label="<?php esc_attr_e( 'Show More / Show Less link colour hex value', 'faz-cookie-manager' ); ?>" style="width:90px;">
						</div>
					</div>
					<div class="faz-form-group" id="faz-readmore-color-group">
						<label><?php esc_html_e( 'Read More / Cookie Policy Link', 'faz-cookie-manager' ); ?></label>
						<div class="faz-input-color-wrap">
							<input type="color" id="faz-b-readmore-color" aria-label="<?php esc_attr_e( 'Read More / Cookie Policy link colour picker', 'faz-cookie-manager' ); ?>">
							<input type="text" class="faz-input faz-input-sm" id="faz-b-readmore-color-hex" aria-label="<?php esc_attr_e( 'Read More / Cookie Policy link colour hex value', 'faz-cookie-manager' ); ?>" style="width:90px;">
						</div>
					</div>
				</div>
			</div>
		</div>

		<div class="faz-card">
			<div class="faz-card-header"><h3><?php esc_html_e( 'Preference Center Save Button', 'faz-cookie-manager' ); ?></h3></div>
			<div class="faz-card-body">
				<p class="faz-help" style="margin-bottom:.75rem;"><?php esc_html_e( 'Left empty, the Save button uses the colours of the Settings button. Accept and Reject use the same colours as on the banner.', 'faz-cookie-manager' ); ?></p>
				<div class="faz-grid faz-grid-3">
					<div class="faz-form-group">
						<label for="faz-b-detail-save-bg-hex"><?php esc_html_e( 'Save — Background', 'faz-cookie-manager' ); ?></label>
						<div class="faz-input-color-wrap">
							<input type="color" id="faz-b-detail-save-bg" aria-label="<?php esc_attr_e( 'Save — Background', 'faz-cookie-manager' ); ?>">
							<input type="text" class="faz-input faz-input-sm" id="faz-b-detail-save-bg-hex" style="width:90px;" placeholder="<?php esc_attr_e( 'Default', 'faz-cookie-manager' ); ?>">
						</div>
					</div>
					<div class="faz-form-group">
						<label for="faz-b-detail-save-text-hex"><?php esc_html_e( 'Save — Text', 'faz-cookie-manager' ); ?></label>
						<div class="faz-input-color-wrap">
							<input type="color" id="faz-b-detail-save-text" aria-label="<?php esc_attr_e( 'Save — Text', 'faz-cookie-manager' ); ?>">
							<input type="text" class="faz-input faz-input-sm" id="faz-b-detail-save-text-hex" style="width:90px;" placeholder="<?php esc_attr_e( 'Default', 'faz-cookie-manager' ); ?>">
						</div>
					</div>
					<div class="faz-form-group">
						<label for="faz-b-detail-save-border-hex"><?php esc_html_e( 'Save — Border', 'faz-cookie-manager' ); ?></label>
						<div class="faz-input-color-wrap">
							<input type="color" id="faz-b-detail-save-border" aria-label="<?php esc_attr_e( 'Save — Border', 'faz-cookie-manager' ); ?>">
							<input type="text" class="faz-input faz-input-sm" id="faz-b-detail-save-border-hex" style="width:90px;" placeholder="<?php esc_attr_e( 'Default', 'faz-cookie-manager' ); ?>">
						</div>
					</div>
				</div>
			</div>
		</div>

		<div class="faz-card">
			<div class="faz-card-header"><h3><?php esc_html_e( 'Button Hover Colours', 'faz-cookie-manager' ); ?></h3></div>
			<div class="faz-card-body">
				<p class="faz-help" style="margin-bottom:.75rem;"><?php esc_html_e( 'Left empty, a button keeps its colours and fades to 80% opacity on hover.', 'faz-cookie-manager' ); ?> <?php esc_html_e( 'A button with hover colours changes to them in 0.2 seconds, unless the visitor\'s system asks for reduced motion.', 'faz-cookie-manager' ); ?></p>
<?php if ( $faz_equal_weight['all'] ) : ?>
				<p class="faz-help" style="margin-bottom:.75rem;"><?php esc_html_e( 'While jurisdiction routing is active the Reject hover colours are overridden by the Accept ones, like its other colours.', 'faz-cookie-manager' ); ?></p>
<?php endif; ?>
				<div class="faz-grid faz-grid-3">
					<div class="faz-form-group">
						<label for="faz-b-accept-hover-bg-hex"><?php esc_html_e( 'Accept hover — Background', 'faz-cookie-manager' ); ?></label>
						<div class="faz-input-color-wrap">
							<input type="color" id="faz-b-accept-hover-bg" aria-label="<?php esc_attr_e( 'Accept hover — Background', 'faz-cookie-manager' ); ?>">
							<input type="text" class="faz-input faz-input-sm" id="faz-b-accept-hover-bg-hex" style="width:90px;" placeholder="<?php esc_attr_e( 'Default', 'faz-cookie-manager' ); ?>">
						</div>
					</div>
					<div class="faz-form-group">
						<label for="faz-b-accept-hover-text-hex"><?php esc_html_e( 'Accept hover — Text', 'faz-cookie-manager' ); ?></label>
						<div class="faz-input-color-wrap">
							<input type="color" id="faz-b-accept-hover-text" aria-label="<?php esc_attr_e( 'Accept hover — Text', 'faz-cookie-manager' ); ?>">
							<input type="text" class="faz-input faz-input-sm" id="faz-b-accept-hover-text-hex" style="width:90px;" placeholder="<?php esc_attr_e( 'Default', 'faz-cookie-manager' ); ?>">
						</div>
					</div>
					<div class="faz-form-group">
						<label for="faz-b-accept-hover-border-hex"><?php esc_html_e( 'Accept hover — Border', 'faz-cookie-manager' ); ?></label>
						<div class="faz-input-color-wrap">
							<input type="color" id="faz-b-accept-hover-border" aria-label="<?php esc_attr_e( 'Accept hover — Border', 'faz-cookie-manager' ); ?>">
							<input type="text" class="faz-input faz-input-sm" id="faz-b-accept-hover-border-hex" style="width:90px;" placeholder="<?php esc_attr_e( 'Default', 'faz-cookie-manager' ); ?>">
						</div>
					</div>
					<div class="faz-form-group">
						<label for="faz-b-reject-hover-bg-hex"><?php esc_html_e( 'Reject hover — Background', 'faz-cookie-manager' ); ?></label>
						<div class="faz-input-color-wrap">
							<input type="color" id="faz-b-reject-hover-bg" aria-label="<?php esc_attr_e( 'Reject hover — Background', 'faz-cookie-manager' ); ?>">
							<input type="text" class="faz-input faz-input-sm" id="faz-b-reject-hover-bg-hex" style="width:90px;" placeholder="<?php esc_attr_e( 'Default', 'faz-cookie-manager' ); ?>">
						</div>
					</div>
					<div class="faz-form-group">
						<label for="faz-b-reject-hover-text-hex"><?php esc_html_e( 'Reject hover — Text', 'faz-cookie-manager' ); ?></label>
						<div class="faz-input-color-wrap">
							<input type="color" id="faz-b-reject-hover-text" aria-label="<?php esc_attr_e( 'Reject hover — Text', 'faz-cookie-manager' ); ?>">
							<input type="text" class="faz-input faz-input-sm" id="faz-b-reject-hover-text-hex" style="width:90px;" placeholder="<?php esc_attr_e( 'Default', 'faz-cookie-manager' ); ?>">
						</div>
					</div>
					<div class="faz-form-group">
						<label for="faz-b-reject-hover-border-hex"><?php esc_html_e( 'Reject hover — Border', 'faz-cookie-manager' ); ?></label>
						<div class="faz-input-color-wrap">
							<input type="color" id="faz-b-reject-hover-border" aria-label="<?php esc_attr_e( 'Reject hover — Border', 'faz-cookie-manager' ); ?>">
							<input type="text" class="faz-input faz-input-sm" id="faz-b-reject-hover-border-hex" style="width:90px;" placeholder="<?php esc_attr_e( 'Default', 'faz-cookie-manager' ); ?>">
						</div>
					</div>
					<div class="faz-form-group">
						<label for="faz-b-settings-hover-bg-hex"><?php esc_html_e( 'Settings hover — Background', 'faz-cookie-manager' ); ?></label>
						<div class="faz-input-color-wrap">
							<input type="color" id="faz-b-settings-hover-bg" aria-label="<?php esc_attr_e( 'Settings hover — Background', 'faz-cookie-manager' ); ?>">
							<input type="text" class="faz-input faz-input-sm" id="faz-b-settings-hover-bg-hex" style="width:90px;" placeholder="<?php esc_attr_e( 'Default', 'faz-cookie-manager' ); ?>">
						</div>
					</div>
					<div class="faz-form-group">
						<label for="faz-b-settings-hover-text-hex"><?php esc_html_e( 'Settings hover — Text', 'faz-cookie-manager' ); ?></label>
						<div class="faz-input-color-wrap">
							<input type="color" id="faz-b-settings-hover-text" aria-label="<?php esc_attr_e( 'Settings hover — Text', 'faz-cookie-manager' ); ?>">
							<input type="text" class="faz-input faz-input-sm" id="faz-b-settings-hover-text-hex" style="width:90px;" placeholder="<?php esc_attr_e( 'Default', 'faz-cookie-manager' ); ?>">
						</div>
					</div>
					<div class="faz-form-group">
						<label for="faz-b-settings-hover-border-hex"><?php esc_html_e( 'Settings hover — Border', 'faz-cookie-manager' ); ?></label>
						<div class="faz-input-color-wrap">
							<input type="color" id="faz-b-settings-hover-border" aria-label="<?php esc_attr_e( 'Settings hover — Border', 'faz-cookie-manager' ); ?>">
							<input type="text" class="faz-input faz-input-sm" id="faz-b-settings-hover-border-hex" style="width:90px;" placeholder="<?php esc_attr_e( 'Default', 'faz-cookie-manager' ); ?>">
						</div>
					</div>
					<div class="faz-form-group">
						<label for="faz-b-detail-save-hover-bg-hex"><?php esc_html_e( 'Save hover — Background', 'faz-cookie-manager' ); ?></label>
						<div class="faz-input-color-wrap">
							<input type="color" id="faz-b-detail-save-hover-bg" aria-label="<?php esc_attr_e( 'Save hover — Background', 'faz-cookie-manager' ); ?>">
							<input type="text" class="faz-input faz-input-sm" id="faz-b-detail-save-hover-bg-hex" style="width:90px;" placeholder="<?php esc_attr_e( 'Default', 'faz-cookie-manager' ); ?>">
						</div>
					</div>
					<div class="faz-form-group">
						<label for="faz-b-detail-save-hover-text-hex"><?php esc_html_e( 'Save hover — Text', 'faz-cookie-manager' ); ?></label>
						<div class="faz-input-color-wrap">
							<input type="color" id="faz-b-detail-save-hover-text" aria-label="<?php esc_attr_e( 'Save hover — Text', 'faz-cookie-manager' ); ?>">
							<input type="text" class="faz-input faz-input-sm" id="faz-b-detail-save-hover-text-hex" style="width:90px;" placeholder="<?php esc_attr_e( 'Default', 'faz-cookie-manager' ); ?>">
						</div>
					</div>
					<div class="faz-form-group">
						<label for="faz-b-detail-save-hover-border-hex"><?php esc_html_e( 'Save hover — Border', 'faz-cookie-manager' ); ?></label>
						<div class="faz-input-color-wrap">
							<input type="color" id="faz-b-detail-save-hover-border" aria-label="<?php esc_attr_e( 'Save hover — Border', 'faz-cookie-manager' ); ?>">
							<input type="text" class="faz-input faz-input-sm" id="faz-b-detail-save-hover-border-hex" style="width:90px;" placeholder="<?php esc_attr_e( 'Default', 'faz-cookie-manager' ); ?>">
						</div>
					</div>
				</div>
			</div>
		</div>

		<div class="faz-card">
			<div class="faz-card-header"><h3><?php esc_html_e( 'Revisit Widget', 'faz-cookie-manager' ); ?></h3></div>
			<div class="faz-card-body">
				<div class="faz-grid faz-grid-3">
					<div class="faz-form-group">
						<label><?php esc_html_e( 'Background', 'faz-cookie-manager' ); ?></label>
						<div class="faz-input-color-wrap">
							<input type="color" id="faz-b-revisit-bg">
							<input type="text" class="faz-input faz-input-sm" id="faz-b-revisit-bg-hex" style="width:90px;">
						</div>
					</div>
					<div class="faz-form-group">
						<label><?php esc_html_e( 'Icon', 'faz-cookie-manager' ); ?></label>
						<div class="faz-input-color-wrap">
							<input type="color" id="faz-b-revisit-icon">
							<input type="text" class="faz-input faz-input-sm" id="faz-b-revisit-icon-hex" style="width:90px;">
						</div>
					</div>
					<div class="faz-form-group">
						<label for="faz-b-revisit-border-hex"><?php esc_html_e( 'Border', 'faz-cookie-manager' ); ?></label>
						<div class="faz-input-color-wrap">
							<input type="color" id="faz-b-revisit-border" aria-label="<?php esc_attr_e( 'Revisit widget border', 'faz-cookie-manager' ); ?>">
							<input type="text" class="faz-input faz-input-sm" id="faz-b-revisit-border-hex" style="width:90px;" placeholder="<?php esc_attr_e( 'None', 'faz-cookie-manager' ); ?>">
						</div>
					</div>
					<div class="faz-form-group">
						<label for="faz-b-revisit-widget-size"><?php esc_html_e( 'Widget size (px)', 'faz-cookie-manager' ); ?></label>
						<input type="number" class="faz-input faz-input-sm" id="faz-b-revisit-widget-size" min="30" max="100" step="1" placeholder="45" style="width:90px;">
					</div>
					<div class="faz-form-group">
						<label for="faz-b-revisit-image-size"><?php esc_html_e( 'Icon or image size (px)', 'faz-cookie-manager' ); ?></label>
						<input type="number" class="faz-input faz-input-sm" id="faz-b-revisit-image-size" min="12" max="100" step="1" placeholder="30" style="width:90px;">
					</div>
				</div>
				<div class="faz-form-group" style="margin-top:16px;">
					<label><?php esc_html_e( 'Custom Image', 'faz-cookie-manager' ); ?></label>
					<div style="display:flex;align-items:center;gap:12px;">
						<img id="faz-b-revisit-image-preview" src="" alt="<?php esc_attr_e( 'Revisit Widget Image Preview', 'faz-cookie-manager' ); ?>"
							style="max-width:60px;max-height:60px;border:1px solid var(--faz-border);border-radius:4px;padding:4px;background:#fff;display:none;">
						<button type="button" class="faz-btn faz-btn-outline faz-btn-sm" id="faz-b-revisit-image-upload"><?php esc_html_e( 'Select Image', 'faz-cookie-manager' ); ?></button>
						<button type="button" class="faz-btn faz-btn-outline faz-btn-sm" id="faz-b-revisit-image-remove" style="display:none;color:var(--faz-danger);"><?php esc_html_e( 'Remove', 'faz-cookie-manager' ); ?></button>
					</div>
					<input type="file" id="faz-b-revisit-image-file" accept="image/*" style="display:none;">
					<input type="hidden" id="faz-b-revisit-image-url" value="">
					<div id="faz-b-revisit-image-upload-status" role="status" aria-live="polite" aria-atomic="true" style="display:none;margin-top:6px;font-size:13px;"></div>
					<div class="faz-help"><?php esc_html_e( 'Shown in place of the default icon, at the icon or image size above. The Icon colour applies only to the default icon. Left empty, the default icon is used. The image must be on this site, as an image from the Media Library is: the widget is part of every page, so an image on another site would be requested from it before the visitor has made a choice, and the default icon is shown instead.', 'faz-cookie-manager' ); ?></div>
				</div>
			</div>
		</div>
	</div>

	<!-- ─── Buttons ─────────────────────────────────────── -->
	<div id="tab-buttons" class="faz-tab-panel">
		<div class="faz-card">
			<div class="faz-card-header"><h3><?php esc_html_e( 'Button Visibility', 'faz-cookie-manager' ); ?></h3></div>
			<div class="faz-card-body">
				<?php
				// Equal prominence forces Accept AND Reject on together, so the
				// Accept switch is as inert as the Reject one was. It was left
				// out of the first fix by looking only at the control that had
				// been reported, rather than at what the runtime rewrites.
				$faz_buttons_locked = $faz_equal_weight['all'];
				?>
				<div class="faz-form-group">
					<label class="faz-toggle" id="faz-b-accept-toggle">
						<input type="checkbox"<?php checked( $faz_buttons_locked ); ?><?php disabled( $faz_buttons_locked ); ?><?php echo $faz_buttons_locked ? ' data-faz-runtime-locked="1" aria-describedby="faz-b-accept-locked"' : ''; ?>>
						<span class="faz-toggle-track"></span>
						<span><?php esc_html_e( 'Show Accept Button', 'faz-cookie-manager' ); ?></span>
					</label>
					<?php if ( $faz_buttons_locked ) : ?>
						<p class="faz-help" id="faz-b-accept-locked"><?php echo esc_html( $faz_geo_baseline ? __( 'Locked on. Every visitor is served the most-protective fallback rule set, because nothing on this site can resolve their country. Equal prominence works both ways: the runtime keeps Accept and Reject on together, so neither can be hidden while the other stays. Their wording and colours are still yours.', 'faz-cookie-manager' ) : __( 'Locked on while jurisdiction routing is active. Equal prominence works both ways: the runtime keeps Accept and Reject on together, so neither can be hidden while the other stays. Their wording and colours are still yours.', 'faz-cookie-manager' ) ); ?></p>
					<?php endif; ?>
				</div>
				<div class="faz-form-group">
					<label class="faz-toggle" id="faz-b-reject-toggle">
						<input type="checkbox"<?php checked( $faz_buttons_locked ); ?><?php disabled( $faz_buttons_locked ); ?><?php echo $faz_buttons_locked ? ' data-faz-runtime-locked="1" aria-describedby="faz-b-reject-locked"' : ''; ?>>
						<span class="faz-toggle-track"></span>
						<span><?php esc_html_e( 'Show Reject Button', 'faz-cookie-manager' ); ?></span>
					</label>
					<?php if ( $faz_buttons_locked ) : ?>
						<p class="faz-help" id="faz-b-reject-locked"><?php echo esc_html( $faz_geo_baseline ? __( 'Locked on. Every visitor is served the most-protective fallback rule set, because nothing on this site can resolve their country, and it requires Reject to sit beside Accept with equal prominence. Styling both buttons more quietly is fine; hiding the refusal is not.', 'faz-cookie-manager' ) : __( 'Locked on while jurisdiction routing is active. Rule sets for the EU, UK, Switzerland and most other opt-in regimes require Reject to sit beside Accept with equal prominence, so the runtime keeps it visible for those visitors whatever this switch says. Styling both buttons more quietly is fine; hiding the refusal is not.', 'faz-cookie-manager' ) ); ?></p>
					<?php endif; ?>
				</div>
				<div class="faz-form-group">
					<label class="faz-toggle" id="faz-b-settings-toggle">
						<input type="checkbox"<?php echo $faz_settings_req['some'] ? ' aria-describedby="faz-b-settings-note"' : ''; ?>>
						<span class="faz-toggle-track"></span>
						<span><?php esc_html_e( 'Show Settings Button', 'faz-cookie-manager' ); ?></span>
					</label>
					<?php if ( $faz_settings_req['some'] ) : ?>
						<p class="faz-help" id="faz-b-settings-note">
							<?php
							printf(
								/* translators: 1: number of rule sets requiring a separate sensitive-data choice, 2: total number of shipped rule sets. */
								esc_html__( 'This switch still applies, but not everywhere: %1$d of the %2$d shipped rule sets require a separate opt-in for sensitive data, which needs a reachable preference centre. For visitors under those laws the runtime shows this button and the Save control regardless. Everyone else sees your choice.', 'faz-cookie-manager' ),
								(int) $faz_settings_req['required'],
								(int) $faz_settings_req['total']
							);
							?>
						</p>
					<?php endif; ?>
				</div>
				<div class="faz-form-group">
					<label class="faz-toggle" id="faz-b-readmore-toggle">
						<input type="checkbox">
						<span class="faz-toggle-track"></span>
						<span><?php esc_html_e( 'Show Read More / Cookie Policy Link', 'faz-cookie-manager' ); ?></span>
					</label>
				</div>
				<div class="faz-form-group">
					<label class="faz-toggle" id="faz-b-close-toggle">
						<input type="checkbox">
						<span class="faz-toggle-track"></span>
						<span><?php esc_html_e( 'Show Close Button', 'faz-cookie-manager' ); ?></span>
					</label>
				</div>
				<div class="faz-form-group" id="faz-b-close-with-reject-group" style="margin-left:1.5rem;border-left:3px solid #f59e0b;padding:.75rem 1rem;background:#fffbeb;border-radius:0 4px 4px 0;">
					<label class="faz-toggle" id="faz-b-close-with-reject-toggle">
						<input type="checkbox" id="faz-b-close-with-reject">
						<span class="faz-toggle-track"></span>
						<span style="font-weight:500;">
							<span aria-hidden="true" style="margin-right:.35rem;">&#9888;</span><?php esc_html_e( 'Allow Close (X) alongside Reject button', 'faz-cookie-manager' ); ?>
							<span style="display:inline-block;margin-left:.5rem;padding:.05rem .4rem;font-size:11px;border-radius:3px;background:#92400e;color:#fff;letter-spacing:.5px;text-transform:uppercase;"><?php esc_html_e( 'Non-EU only', 'faz-cookie-manager' ); ?></span>
						</span>
					</label>
					<div class="faz-help" style="margin-top:.4rem;color:#78350f;">
						<?php echo wp_kses(
							sprintf(
								/* translators: %1$s: EDPB Guidelines link, %2$s: Italian Garante Provvedimento link. */
								__( '<strong>Off by default — keep OFF for EU/EEA/UK visitors.</strong> The %1$s and the %2$s identify "X close + labelled Reject on the same banner" as a recognised dark pattern (unequal-weight dismissal paths). Safe to enable on banners targeted at US, Brazil, Canada or Australian traffic where this rule does not apply — typically used together with multi-banner geo-routing (Geo Targeting tab) to keep the X on a CCPA-style banner.', 'faz-cookie-manager' ),
								'<a href="https://edpb.europa.eu/system/files/2023-02/edpb_03-2022_guidelines_on_deceptive_design_patterns_in_social_media_platform_interfaces_v2_en.pdf" target="_blank" rel="noopener noreferrer">EDPB Guidelines 03/2022</a>',
								'<a href="https://www.garanteprivacy.it/web/guest/home/docweb/-/docweb-display/docweb/9677876" target="_blank" rel="noopener noreferrer">Italian Garante Provv. 10 June 2021</a>'
							),
							array(
								'a'      => array(
									'href'   => array(),
									'target' => array(),
									'rel'    => array(),
								),
								'strong' => array(),
							)
						); ?>
					</div>
				</div>
			</div>
		</div>
		<div class="faz-card">
			<div class="faz-card-header"><h3><?php esc_html_e( 'Button Order', 'faz-cookie-manager' ); ?></h3></div>
			<div class="faz-card-body">
				<div class="faz-form-group">
					<label for="faz-b-button-order"><?php esc_html_e( 'Order of the banner buttons', 'faz-cookie-manager' ); ?></label>
					<select class="faz-select" id="faz-b-button-order" style="width:auto;max-width:360px;" aria-describedby="faz-b-button-order-help">
						<option value="settings-reject-accept"><?php esc_html_e( 'Customise → Reject All → Accept All (default)', 'faz-cookie-manager' ); ?></option>
						<option value="settings-accept-reject"><?php esc_html_e( 'Customise → Accept All → Reject All', 'faz-cookie-manager' ); ?></option>
						<option value="reject-accept-settings"><?php esc_html_e( 'Reject All → Accept All → Customise', 'faz-cookie-manager' ); ?></option>
						<option value="accept-reject-settings"><?php esc_html_e( 'Accept All → Reject All → Customise', 'faz-cookie-manager' ); ?></option>
					</select>
					<p class="faz-help" id="faz-b-button-order-help"><?php esc_html_e( 'The same order is used on desktop and on phones, and keyboard users reach the buttons in this order. Accept All and Reject All always stay next to each other: accepting and refusing must carry the same weight, and an order that put one of them first and the other last behind Customise would not.', 'faz-cookie-manager' ); ?></p>
				</div>
			</div>
		</div>
	</div>

	<!-- ─── Preference Center ──────────────────────────── -->
	<div id="tab-preferences" class="faz-tab-panel">
		<div class="faz-help" style="margin:0 0 12px;"><?php echo wp_kses_post( __( 'Looking for the preference center <strong>colours</strong> (the &quot;Show more/less&quot; and Cookie Policy link)? They live under <strong>Colours → Preference Center Colours</strong>, grouped with every other colour setting.', 'faz-cookie-manager' ) ); ?></div>
		<div class="faz-card">
			<div class="faz-card-header">
				<h3><?php esc_html_e( 'Preference Center Text', 'faz-cookie-manager' ); ?></h3>
				<div class="faz-card-header-actions">
					<label style="font-weight:normal;font-size:13px;"><?php esc_html_e( 'Language:', 'faz-cookie-manager' ); ?>
						<select class="faz-select faz-select-sm" id="faz-b-pref-lang" style="width:auto;min-width:120px;"></select>
					</label>
				</div>
			</div>
			<div class="faz-card-body">
				<div class="faz-form-group">
					<label><?php esc_html_e( 'Title', 'faz-cookie-manager' ); ?></label>
					<input type="text" class="faz-input" id="faz-b-pref-title" placeholder="<?php esc_attr_e( 'Customize consent preferences', 'faz-cookie-manager' ); ?>">
				</div>
				<div class="faz-form-group">
					<label><?php esc_html_e( 'Description', 'faz-cookie-manager' ); ?></label>
					<?php
					wp_editor(
						'',
						'faz-b-pref-desc',
						array(
							'textarea_rows' => 6,
							'media_buttons' => false,
							'quicktags'     => true,
							'teeny'         => false,
							'tinymce'       => array(
								'toolbar1' => 'bold,italic,underline,link,unlink,bullist,numlist,blockquote,hr,undo,redo',
								'toolbar2' => '',
							),
						)
					);
					?>
					<div class="faz-help"><?php esc_html_e( 'Supports plain text or HTML. Keep it short enough to stay readable on mobile.', 'faz-cookie-manager' ); ?></div>
				</div>
				<div class="faz-grid faz-grid-2">
					<div class="faz-form-group">
						<label><?php esc_html_e( 'Accept All Button', 'faz-cookie-manager' ); ?></label>
						<input type="text" class="faz-input" id="faz-b-pref-accept" placeholder="<?php esc_attr_e( 'Accept All', 'faz-cookie-manager' ); ?>">
					</div>
					<div class="faz-form-group">
						<label><?php esc_html_e( 'Save Preferences Button', 'faz-cookie-manager' ); ?></label>
						<input type="text" class="faz-input" id="faz-b-pref-save" placeholder="<?php esc_attr_e( 'Save My Preferences', 'faz-cookie-manager' ); ?>">
					</div>
					<div class="faz-form-group">
						<label><?php esc_html_e( 'Reject All Button', 'faz-cookie-manager' ); ?></label>
						<input type="text" class="faz-input" id="faz-b-pref-reject" placeholder="<?php esc_attr_e( 'Reject All', 'faz-cookie-manager' ); ?>">
					</div>
				</div>
			</div>
		</div>

		<?php // Opt-out (Do Not Sell) modal text. Only shown for CCPA / US State Laws banners (law = ccpa or gdpr_ccpa); toggleDoNotSellColorRow() controls visibility. Writes to optoutPopup.elements.* (#187). ?>
		<div class="faz-card" id="faz-optout-text-card" style="display:none;">
			<div class="faz-card-header">
				<h3><?php esc_html_e( 'Opt-out (Do Not Sell) Text', 'faz-cookie-manager' ); ?></h3>
			</div>
			<div class="faz-card-body">
				<div class="faz-help" style="margin-bottom:12px;"><?php esc_html_e( 'Text for the "Opt-out Preferences" modal a visitor sees after clicking the "Do Not Sell or Share My Personal Information" link. Shown only on CCPA / US State Laws (and Both) banners. Follows the language selected above.', 'faz-cookie-manager' ); ?></div>
				<div class="faz-form-group">
					<label><?php esc_html_e( 'Title', 'faz-cookie-manager' ); ?></label>
					<input type="text" class="faz-input" id="faz-b-optout-title" placeholder="<?php esc_attr_e( 'Opt-out Preferences', 'faz-cookie-manager' ); ?>">
				</div>
				<div class="faz-form-group">
					<label><?php esc_html_e( 'Description', 'faz-cookie-manager' ); ?></label>
					<?php
					wp_editor(
						'',
						'faz-b-optout-desc',
						array(
							'textarea_rows' => 6,
							'media_buttons' => false,
							'quicktags'     => true,
							'teeny'         => false,
							'tinymce'       => array(
								'toolbar1' => 'bold,italic,underline,link,unlink,bullist,numlist,blockquote,hr,undo,redo',
								'toolbar2' => '',
							),
						)
					);
					?>
					<div class="faz-help"><?php esc_html_e( 'Supports plain text or HTML. Keep it short enough to stay readable on mobile.', 'faz-cookie-manager' ); ?></div>
				</div>
				<div class="faz-form-group">
					<label><?php esc_html_e( 'Opt-out Toggle Label', 'faz-cookie-manager' ); ?></label>
					<input type="text" class="faz-input" id="faz-b-optout-option-title" placeholder="<?php esc_attr_e( 'Do Not Sell or Share My Personal Information', 'faz-cookie-manager' ); ?>">
				</div>
			</div>
		</div>

		<div class="faz-card">
			<div class="faz-card-header"><h3><?php esc_html_e( 'Audit Table', 'faz-cookie-manager' ); ?></h3></div>
			<div class="faz-card-body">
				<div class="faz-form-group">
					<label class="faz-toggle" id="faz-b-audit-toggle">
						<input type="checkbox">
						<span class="faz-toggle-track"></span>
						<span><?php esc_html_e( 'Show cookie audit table in preference center', 'faz-cookie-manager' ); ?></span>
					</label>
				</div>
			</div>
		</div>
	</div>

	<!-- ─── Advanced ───────────────────────────────────── -->
	<div id="tab-advanced" class="faz-tab-panel">
		<div class="faz-card">
			<div class="faz-card-header"><h3><?php esc_html_e( 'Revisit Consent', 'faz-cookie-manager' ); ?></h3></div>
			<div class="faz-card-body">
				<div class="faz-form-group">
					<label class="faz-toggle" id="faz-b-revisit-toggle">
						<input type="checkbox"<?php checked( $faz_revisit_locked ); ?><?php disabled( $faz_revisit_locked ); ?><?php echo $faz_revisit_locked ? ' data-faz-runtime-locked="1" aria-describedby="faz-b-revisit-locked"' : ''; ?>>
						<span class="faz-toggle-track"></span>
						<span><?php esc_html_e( 'Show revisit consent widget', 'faz-cookie-manager' ); ?></span>
					</label>
					<?php if ( ! $faz_revisit_locked && $faz_revisit_req['all'] ) : ?>
						<p class="faz-help" style="border-left:3px solid #059669;padding-left:10px;">
							<?php esc_html_e( 'Rule sets that can reach your visitors require a standing way to reopen and withdraw consent, and this switch would normally be locked on for that reason. It is unlocked because your site was checked and a persistent consent-preferences link was found on every page, which satisfies the same requirement. Turn the widget off here if you prefer to rely on that link alone. If the link is ever removed, the requirement is no longer met and this switch locks again.', 'faz-cookie-manager' ); ?>
						</p>
					<?php endif; ?>
					<?php if ( $faz_revisit_locked ) : ?>
						<p class="faz-help" id="faz-b-revisit-locked"><?php echo esc_html( $faz_geo_baseline ? __( 'Locked on. Every visitor is served the most-protective fallback rule set, because nothing on this site can resolve their country, and it requires a standing way to reopen and withdraw consent — withdrawing has to stay as easy as giving. The runtime keeps this widget visible whatever this switch says. Its position, colours and icon below remain yours to change. To use a footer link instead, add one and have it verified under Settings » Banner Control » How visitors withdraw consent — once it checks out, this switch unlocks.', 'faz-cookie-manager' ) : __( 'Locked on while jurisdiction routing is active. Every rule set that can reach a visitor here requires a standing way to reopen and withdraw consent, so the runtime keeps this widget visible whatever this switch says — withdrawing has to stay as easy as giving. Its position, colours and icon below remain yours to change. To use a footer link instead, add one and have it verified under Settings » Banner Control » How visitors withdraw consent — once it checks out, this switch unlocks.', 'faz-cookie-manager' ) ); ?></p>
					<?php endif; ?>
				</div>
				<div class="faz-form-group">
					<label><?php esc_html_e( 'Widget Position', 'faz-cookie-manager' ); ?></label>
					<select class="faz-select" id="faz-b-revisit-position" style="width:auto;max-width:280px;">
						<option value="bottom-left"><?php esc_html_e( 'Bottom Left', 'faz-cookie-manager' ); ?></option>
						<option value="bottom-right"><?php esc_html_e( 'Bottom Right', 'faz-cookie-manager' ); ?></option>
					</select>
				</div>
				<div class="faz-form-group">
					<label><?php esc_html_e( 'Widget Label', 'faz-cookie-manager' ); ?></label>
					<input type="text" class="faz-input" id="faz-b-revisit-title" placeholder="<?php esc_attr_e( 'Consent Preferences', 'faz-cookie-manager' ); ?>" style="max-width:320px;">
					<div class="faz-help"><?php esc_html_e( 'Used as tooltip and screen reader label (aria-label).', 'faz-cookie-manager' ); ?></div>
				</div>
				<div class="faz-form-group" style="border-top:1px solid var(--faz-border);padding-top:16px;margin-top:4px;">
					<strong style="display:block;font-size:13px;font-weight:700;color:var(--faz-text);margin-bottom:8px;"><?php esc_html_e( 'Inline consent button or footer link', 'faz-cookie-manager' ); ?></strong>
					<p style="margin:0 0 8px;font-size:13px;"><?php esc_html_e( 'Place this shortcode in a Shortcode block in your footer, page or post to reopen consent preferences:', 'faz-cookie-manager' ); ?></p>
					<code style="display:inline-block;font-size:14px;padding:8px 12px;background:var(--faz-bg);border:1px solid var(--faz-border);border-radius:var(--faz-radius);user-select:all;">[faz_cookie_settings]</code>
					<p><code style="user-select:all;">[faz_cookie_settings type="link" text="Cookie preferences"]</code></p>
					<p class="faz-help"><?php esc_html_e( 'The link uses your theme’s link styling. To use it instead of the floating widget, add it to a persistent footer on every page and turn off “Show revisit consent widget” above. When jurisdiction routing locks that switch on, go to Settings » Banner Control » How visitors withdraw consent and run the check: the plugin loads your own pages, and once it finds the link on every one of them the switch unlocks and the widget stops being forced on.', 'faz-cookie-manager' ); ?></p>
					<p class="faz-help"><?php esc_html_e( 'For a custom HTML link, use the data-faz-open-preferences attribute. Standard navigation menu labels do not process shortcodes.', 'faz-cookie-manager' ); ?></p>
					<code style="user-select:all;">&lt;a href="#faz-consent" data-faz-open-preferences="1" aria-haspopup="dialog"&gt;Cookie preferences&lt;/a&gt;</code>
					<div class="faz-help"><?php echo wp_kses_post( __( 'Optional attributes: <code>text=&quot;Manage cookies&quot;</code> (custom label) and <code>class=&quot;my-button&quot;</code> (extra CSS classes). The button automatically inherits your banner&#39;s primary button colours. <strong>It needs the banner runtime to work, so place it on a page where the banner is active</strong> — pages added to the banner exclusion list don\'t load the consent runtime, so the button won\'t open the preferences there.', 'faz-cookie-manager' ) ); ?></div>
				</div>
			</div>
		</div>

		<div class="faz-card">
			<div class="faz-card-header"><h3><?php esc_html_e( 'Behaviours', 'faz-cookie-manager' ); ?></h3></div>
			<div class="faz-card-body">
				<div class="faz-form-group">
					<label class="faz-toggle" id="faz-b-reload-toggle">
						<input type="checkbox">
						<span class="faz-toggle-track"></span>
						<span><?php esc_html_e( 'Reload page after accepting consent', 'faz-cookie-manager' ); ?></span>
					</label>
				</div>
				<div class="faz-form-group">
					<label class="faz-toggle" id="faz-b-gpc-toggle">
						<input type="checkbox" aria-describedby="faz-b-gpc-note">
						<span class="faz-toggle-track"></span>
						<span><?php esc_html_e( 'Respect Global Privacy Control (GPC)', 'faz-cookie-manager' ); ?></span>
					</label>
					<?php
					// This note used to say "Outside them, this switch decides". It
					// did not: since 1.27 neither script.js, the server-side blocker
					// nor the AMP bridge reads the switch — a browser signal is not a
					// publisher preference, and a browser cannot say which law covers
					// its visitor. Telling admins otherwise sent them looking in the
					// wrong place when GPC visitors could not load maps.
					?>
					<div class="faz-help" id="faz-b-gpc-note">
						<p><?php esc_html_e( 'A Global Privacy Control signal is always honoured, whether this switch is on or off. GPC is a binding opt-out of the sale and sharing of personal data in several US states, and a browser does not say which law applies to its visitor, so the plugin treats it the same everywhere.', 'faz-cookie-manager' ); ?></p>
						<p><?php esc_html_e( 'What it blocks is decided on the Cookies page: a visitor sending GPC (Brave, DuckDuckGo, Firefox with the setting on) is opted out of every category flagged Sale or Sharing, and no other category is touched. On a site running IAB TCF, their vendor consents are withdrawn as well. If those visitors report that maps or videos never load, check that Functional is not flagged there.', 'faz-cookie-manager' ); ?></p>
						<p><?php esc_html_e( 'One exception: a visitor who clicks Accept on a blocked embed (a map, a video) gets that one service, even under GPC. The category stays denied, every other service stays blocked, and a Do Not Sell request still wins over the click. The consent log records it as a GPC exception.', 'faz-cookie-manager' ); ?></p>
						<p><?php esc_html_e( 'Smash Balloon\'s Instagram Feed is left out while per-service consent is off: under GPC its Accept button does not open it.', 'faz-cookie-manager' ); ?></p>
						<p><?php esc_html_e( 'A visitor who sends GPC and presses Accept All is shown a notice that names the categories the signal keeps closed, with a button to turn them on for this site. Accept All alone never does it, and Reject or a Do Not Sell request takes it back. The consent log records that choice too.', 'faz-cookie-manager' ); ?></p>
						<p><?php esc_html_e( 'In Colorado that notice has no button, because the state\'s rules limit asking for consent again after an opt-out. The plugin can tell only with Geo-Targeting on and a location source that recognises US states, such as GeoLite2 City; otherwise the button is shown. The rules differ from state to state: check the ones that apply to you.', 'faz-cookie-manager' ); ?></p>
					</div>
				</div>
			</div>
		</div>

	</div>

	<!-- ─── Tab: Geo Targeting ─────────────────────────────────────── -->
	<div id="tab-geo" class="faz-tab-panel">
		<?php
		// Prerequisite notice: geo-routing silently falls back to "show every
		// banner to everyone" when neither MaxMind nor Cloudflare CF-IPCountry
		// is wired up. Surface that to the admin BEFORE they configure target
		// countries, instead of letting them discover later that the feature
		// they thought they enabled is a no-op.
		$faz_geo_settings = get_option( 'faz_settings', array() );
		// Mirror what the resolver actually uses: Geolocation::has_database()
		// wraps get_database_path(), which honours FAZ_MAXMIND_DB_PATH and any
		// .mmdb the plugin downloaded into wp-content/uploads/faz-cookie-manager/.
		// Previously this notice only checked an inline option/constant test, so a
		// site whose database had been downloaded through the plugin still saw
		// "Geo source not configured" even though geo-detection worked — a false
		// negative. A saved license key also counts as configured (the plugin
		// downloads + auto-updates the DB). The option key is maxmind_license_key
		// — the value written by Settings → Geolocation (class-settings.php) — not
		// maxmind_key, which the prior code checked and which is never set.
		//
		// 1.34.0: this used to count a saved licence key as proof, so a site that
		// had entered a key but never completed the download — or whose database
		// was deleted afterwards — was told its geo source was configured while
		// the resolver returned '' for every visitor. The key records an
		// intention; only a working lookup records a capability. $faz_geo_state
		// separates the two, and the notice now fires for both "never set up"
		// and "set up but not working", with different wording.
		$faz_geo_reason   = isset( $faz_geo_state['reason'] ) ? (string) $faz_geo_state['reason'] : '';
		// The opt-in counts as a source only while the peer check it depends on
		// passes on this request: source_status() probes it on admin requests
		// and answers peer_not_cloudflare when it fails, and an opt-in that
		// resolves nobody's country is the "configured but not working" case.
		$faz_has_cf       = (bool) apply_filters( 'faz_trust_cf_ipcountry_header', false )
			&& 'peer_not_cloudflare' !== $faz_geo_reason;
		$faz_geo_degraded = ( 'degraded' === $faz_geo_mode );
		$faz_has_maxmind  = ! empty( $faz_geo_state['working'] );

		// Country-dependent fields on this tab are switched off when nothing can
		// resolve a country, because without one they genuinely cannot act: the
		// picker receives '' and falls straight through to the match-all /
		// default row. The same condition drives the notice below, deliberately —
		// a screen that explains an effect and then lets you configure it anyway
		// is the shape this whole change is removing.
		//
		// Scoped to Region presets and the custom country list, and NOT to
		// Priority or "default fallback". Those two keep working with no country
		// at all: Controller::get_active_banner_for_country() resolves the
		// match-all bucket through pick_highest_priority_id() as well, so on a
		// site with two match-all banners priority still decides the winner.
		// Disabling them would be a plausible-looking mistake.
		//
		// Inert, not disabled — see the .faz-inert-fields comment in
		// faz-admin.css for why `disabled` would silently discard saved values.
		$faz_banner_geo_inert = ( ! $faz_has_maxmind && ! $faz_has_cf )
			? ' inert class="faz-card-body faz-inert-fields" aria-describedby="faz-b-geo-inert"'
			: ' class="faz-card-body"';
		if ( ! $faz_has_maxmind && ! $faz_has_cf ) :
			?>
			<div class="faz-card" style="border-left:3px solid #f59e0b;background:#fffbeb;">
				<div class="faz-card-body" id="faz-b-geo-inert" style="color:#78350f;">
					<strong style="display:block;margin-bottom:.35rem;">
						<span aria-hidden="true" style="margin-right:.3rem;">&#9888;</span><?php
						echo esc_html(
							$faz_geo_degraded
								? __( 'Geo source configured but not working', 'faz-cookie-manager' )
								: __( 'Geo source not configured', 'faz-cookie-manager' )
						);
						?>
					</strong>
					<?php
					echo wp_kses(
						sprintf(
							/* translators: %1$s: Settings -> Geolocation link, %2$s: the faz_trust_cf_ipcountry_header filter name, %3$s: the add_filter() code snippet, %4$s: nginx real_ip_header directive name, %5$s: Apache mod_remoteip module name, %6$s: the second add_filter() code snippet. */
							__( 'No country signal is available on this install. Multi-banner geo-routing will resolve every visitor to "unknown" and fall back to your match-all / default banner. The usual fix is to configure %1$s with a free MaxMind GeoLite2 license key. If your site sits behind Cloudflare instead, the %2$s filter is available — note this is a developer code filter, NOT a setting in this screen: a developer adds %3$s in your theme or a code-snippets plugin. That filter says the header may be read; it does not say the request came from Cloudflare, and the country is only taken from a request that did. Where your server or host restores the visitor&#8217;s own address at the origin — nginx %4$s, Apache %5$s, and most managed hosts — add %6$s as well, which asserts that the rewrite happens only for Cloudflare&#8217;s ranges and that the origin cannot be reached any other way. Until one of these works, the region presets and custom country list below are switched off rather than merely ineffective — anything already saved there is kept untouched and becomes editable again the moment a country can be resolved. Priority and &#8220;default fallback&#8221; stay editable: they decide between your match-all banners and do not need a country.', 'faz-cookie-manager' ),
							'<a href="' . esc_url( admin_url( 'admin.php?page=faz-cookie-manager-settings#tab-geolocation' ) ) . '">' . esc_html__( 'Settings &raquo; Geolocation', 'faz-cookie-manager' ) . '</a>',
							'<code>faz_trust_cf_ipcountry_header</code>',
							"<code>add_filter( 'faz_trust_cf_ipcountry_header', '__return_true' );</code>",
							'<code>real_ip_header</code>',
							'<code>mod_remoteip</code>',
							"<code>add_filter( 'faz_remote_addr_rewritten_by_cloudflare', '__return_true' );</code>"
						),
						array(
							'a'    => array( 'href' => array() ),
							'code' => array(),
						)
					);
					if ( 'module_untrusted' === $faz_geo_reason ) :
						?>
						<p style="margin:.5rem 0 0;">
							<?php
							echo wp_kses(
								sprintf(
									/* translators: %s: the add_filter() code snippet for faz_trust_geoip_country_code. */
									__( 'Apache mod_geoip is present on this server, but its value is not used until a developer adds %s — it is off by default because, on a misconfigured server, a request header can fill the same variable.', 'faz-cookie-manager' ),
									"<code>add_filter( 'faz_trust_geoip_country_code', '__return_true' );</code>"
								),
								array( 'code' => array() )
							);
							?>
						</p>
						<?php
					elseif ( 'peer_not_cloudflare' === $faz_geo_reason ) :
						?>
						<p style="margin:.5rem 0 0;">
							<?php echo esc_html__( 'The Cloudflare CF-IPCountry opt-in (faz_trust_cf_ipcountry_header) is active, but this request did not arrive from a Cloudflare address, so visitor countries will not resolve and every visitor is served the fallback rule set. If your server or host restores the visitor\'s own address at the origin (nginx real_ip_header, Apache mod_remoteip, most managed hosts), a developer must also add the faz_remote_addr_rewritten_by_cloudflare filter, which asserts that the rewrite happens only for Cloudflare\'s ranges and that the origin cannot be reached any other way.', 'faz-cookie-manager' ); ?>
						</p>
						<?php
					endif;

					?>
				</div>
			</div>
		<?php endif; ?>

		<!-- In-page guide: explains the split between WHAT-text vs WHERE-target
		     so admins do not look for "language / Do not sell copy" in the
		     Geo Targeting tab (they live in the Content tab) and vice versa.
		     Plus a Brexit / UK-GDPR caveat — EU preset deliberately excludes
		     GB; UK is its own preset. -->
		<div class="faz-card" style="border-left:3px solid #0ea5e9;background:#f0f9ff;">
			<div class="faz-card-body" style="color:#075985;">
				<strong style="display:block;margin-bottom:.5rem;">
					<span aria-hidden="true" style="margin-right:.3rem;">&#9432;</span><?php esc_html_e( 'How multi-banner works — quick guide', 'faz-cookie-manager' ); ?>
				</strong>
				<ul style="margin:0 0 .5rem 1.25rem;padding:0;line-height:1.6;">
					<li><?php
						echo wp_kses(
							sprintf(
								/* translators: %1$s: Geo Targeting (tab name), %2$s: Content (tab name). */
								__( '%1$s (this tab) = <em>WHICH visitors</em> see this banner. Pick countries / regions; the multi-banner picker matches against the visitor\'s detected country. Leave empty to make this banner the universal fallback.', 'faz-cookie-manager' ),
								'<strong>' . esc_html__( 'Geo Targeting', 'faz-cookie-manager' ) . '</strong>',
								'<strong>' . esc_html__( 'Content', 'faz-cookie-manager' ) . '</strong>'
							),
							array( 'strong' => array(), 'em' => array() )
						);
					?></li>
					<li><?php
						echo wp_kses(
							sprintf(
								/* translators: %1$s: Content (tab name). */
								__( '%1$s = <em>WHAT the banner says</em> — title, description, button labels, per-language translations. This is where you put law-specific copy: "Não vender minhas informações pessoais" for LGPD (Brazil), "Do not sell or share my personal information" for CCPA/CPRA (California 2024+), German consent text for GDPR-DE, and so on. Same banner row, multiple languages.', 'faz-cookie-manager' ),
								'<strong>' . esc_html__( 'Content', 'faz-cookie-manager' ) . '</strong>'
							),
							array( 'strong' => array(), 'em' => array() )
						);
					?></li>
					<li><?php
						echo wp_kses(
							__( '<strong>EU</strong> preset = 27 EU + 3 EEA (Iceland, Liechtenstein, Norway). It does <em>not</em> include the UK — pick the <strong>United Kingdom</strong> preset separately when you want a UK-GDPR variant with different copy. To cover EU+UK with one banner, tick both presets.', 'faz-cookie-manager' ),
							array( 'strong' => array(), 'em' => array() )
						);
					?></li>
				</ul>
			</div>
		</div>

		<div class="faz-card">
			<div class="faz-card-header"><h3><?php esc_html_e( 'Region presets', 'faz-cookie-manager' ); ?></h3></div>
			<div<?php echo $faz_banner_geo_inert; // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- one of two fixed literals chosen above, no user input. ?>>
				<fieldset style="border:0;padding:0;margin:0;">
					<legend class="faz-help" style="margin-bottom:1rem;padding:0;">
						<?php esc_html_e( 'Tick the regions where this banner should be shown. A visitor from any country in the selected regions sees this banner. Leave all unchecked to make this banner match every visitor (fallback / single-banner installs).', 'faz-cookie-manager' ); ?>
					</legend>
					<div class="faz-form-group" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:.5rem;">
						<label class="faz-toggle"><input type="checkbox" class="faz-b-geo-region" value="EU"><span class="faz-toggle-track"></span><span><?php esc_html_e( 'EU / EEA (27 + IS, LI, NO)', 'faz-cookie-manager' ); ?></span></label>
						<label class="faz-toggle"><input type="checkbox" class="faz-b-geo-region" value="UK"><span class="faz-toggle-track"></span><span><?php esc_html_e( 'United Kingdom (UK-GDPR)', 'faz-cookie-manager' ); ?></span></label>
						<label class="faz-toggle"><input type="checkbox" class="faz-b-geo-region" value="US"><span class="faz-toggle-track"></span><span><?php esc_html_e( 'United States (CCPA / state laws)', 'faz-cookie-manager' ); ?></span></label>
						<label class="faz-toggle"><input type="checkbox" class="faz-b-geo-region" value="CA"><span class="faz-toggle-track"></span><span><?php esc_html_e( 'Canada (PIPEDA)', 'faz-cookie-manager' ); ?></span></label>
						<label class="faz-toggle"><input type="checkbox" class="faz-b-geo-region" value="BR"><span class="faz-toggle-track"></span><span><?php esc_html_e( 'Brazil (LGPD)', 'faz-cookie-manager' ); ?></span></label>
						<label class="faz-toggle"><input type="checkbox" class="faz-b-geo-region" value="AU"><span class="faz-toggle-track"></span><span><?php esc_html_e( 'Australia', 'faz-cookie-manager' ); ?></span></label>
						<label class="faz-toggle"><input type="checkbox" class="faz-b-geo-region" value="JP"><span class="faz-toggle-track"></span><span><?php esc_html_e( 'Japan (APPI)', 'faz-cookie-manager' ); ?></span></label>
						<label class="faz-toggle"><input type="checkbox" class="faz-b-geo-region" value="CH"><span class="faz-toggle-track"></span><span><?php esc_html_e( 'Switzerland (nFADP)', 'faz-cookie-manager' ); ?></span></label>
						<label class="faz-toggle"><input type="checkbox" class="faz-b-geo-region" value="ZA"><span class="faz-toggle-track"></span><span><?php esc_html_e( 'South Africa (POPIA)', 'faz-cookie-manager' ); ?></span></label>
						<label class="faz-toggle"><input type="checkbox" class="faz-b-geo-region" value="TR"><span class="faz-toggle-track"></span><span><?php esc_html_e( 'Türkiye (KVKK)', 'faz-cookie-manager' ); ?></span></label>
					</div>
				</fieldset>
			</div>
		</div>

		<div class="faz-card">
			<div class="faz-card-header"><h3><?php esc_html_e( 'Custom country list', 'faz-cookie-manager' ); ?></h3></div>
			<div<?php echo $faz_banner_geo_inert; // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- one of two fixed literals chosen above, no user input. ?>>
				<div class="faz-form-group">
					<label for="faz-b-geo-custom"><?php esc_html_e( 'Additional ISO-3166 alpha-2 country codes', 'faz-cookie-manager' ); ?></label>
					<input type="text" class="faz-input" id="faz-b-geo-custom" placeholder="<?php esc_attr_e( 'e.g. NZ, SG, KR', 'faz-cookie-manager' ); ?>" style="max-width:480px;">
					<div class="faz-help"><?php esc_html_e( 'Comma-separated, two letters per code. Use this for countries not covered by the region presets above. Codes are normalised to upper-case and deduplicated automatically.', 'faz-cookie-manager' ); ?></div>
				</div>
			</div>
		</div>

		<div class="faz-card">
			<div class="faz-card-header"><h3><?php esc_html_e( 'Priority & fallback', 'faz-cookie-manager' ); ?></h3></div>
			<div class="faz-card-body">
				<div class="faz-form-group">
					<label for="faz-b-geo-priority"><?php esc_html_e( 'Priority', 'faz-cookie-manager' ); ?></label>
					<input type="number" class="faz-input faz-input-sm" id="faz-b-geo-priority" min="0" max="9999" step="1" value="0" style="width:140px;">
					<div class="faz-help"><?php esc_html_e( 'Tie-breaker when several banners are candidates for the same visitor. Higher wins. Default 0. This applies to banners targeting the same country AND to banners with no targeting at all, so it still decides between your match-all banners on a site that cannot resolve a country.', 'faz-cookie-manager' ); ?></div>
				</div>
				<div class="faz-form-group">
					<label class="faz-toggle" id="faz-b-geo-default-toggle">
						<input type="checkbox" id="faz-b-geo-default">
						<span class="faz-toggle-track"></span>
						<span><?php esc_html_e( 'Use this banner as the default fallback', 'faz-cookie-manager' ); ?></span>
					</label>
					<div class="faz-help"><?php esc_html_e( 'Shown to visitors from countries no banner targets explicitly. Exactly one banner should be marked as default. Saving this option will clear the flag on every other banner.', 'faz-cookie-manager' ); ?></div>
					<div id="faz-b-geo-default-impact" class="faz-help" style="display:none;margin-top:.5rem;padding:.5rem .75rem;background:#fef3c7;border-left:3px solid #f59e0b;color:#78350f;border-radius:0 3px 3px 0;"></div>
				</div>
			</div>
		</div>
	</div>

	<!-- Bottom spacer: room for the fixed preview + save bar -->
	<div id="faz-b-spacer" style="height:240px;"></div>

	<!-- ─── Fixed Bottom: Preview + Save Bar ────── -->
	<div id="faz-b-fixed-bottom">
		<div id="faz-b-preview-panel">
			<div id="faz-b-preview-host">
				<iframe
					id="faz-b-preview-frame"
					title="<?php esc_attr_e( 'Frontend banner preview', 'faz-cookie-manager' ); ?>"
					tabindex="-1"
					aria-hidden="true"
					loading="eager"
					referrerpolicy="same-origin"
					sandbox="allow-same-origin"
				></iframe>
				<div id="faz-b-preview-message" role="status" aria-live="polite" aria-atomic="true">
					<?php esc_html_e( 'Loading real site preview...', 'faz-cookie-manager' ); ?>
				</div>
			</div>
		</div>
		<div class="faz-save-bar">
			<button class="faz-btn faz-btn-primary" id="faz-b-save"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></svg> <?php esc_html_e( 'Save Banner Settings', 'faz-cookie-manager' ); ?></button>
			<button class="faz-btn faz-btn-outline" id="faz-b-toggle-preview" type="button"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg> <?php esc_html_e( 'Hide Preview', 'faz-cookie-manager' ); ?></button>
			<button class="faz-btn faz-btn-outline" id="faz-b-refresh-preview" type="button"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/></svg> <?php esc_html_e( 'Refresh Preview', 'faz-cookie-manager' ); ?></button>
			<span class="faz-save-status" id="faz-b-status"></span>
		</div>
	</div>
	</div><!-- /#faz-banner-body -->
</div>
