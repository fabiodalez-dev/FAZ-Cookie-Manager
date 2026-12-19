<?php
/**
 * FAZ Cookie Manager — Cookie Policy generator (Spec 002).
 *
 * Loaded by views/base.php as a snippet — no <div class="wrap"> wrapper,
 * no <h1>: the base template owns the chrome, top-nav, page header, and
 * description. This file contributes only the page content (faz-card
 * blocks) so the page integrates with the rest of the admin UI.
 *
 * @package FazCookie\Admin
 */

defined( 'ABSPATH' ) || exit;

$rest_nonce = wp_create_nonce( 'wp_rest' );
$rest_url   = esc_url( rest_url( 'faz/v1/cookie-policy/' ) );

$faz_cp_generator = '\\FazCookie\\Admin\\Modules\\Cookie_Policy_Generator\\Includes\\Generator';
$faz_cp_languages = $faz_cp_generator::policy_languages();
$faz_cp_language_names = array();
$faz_cp_language_controller = \FazCookie\Admin\Modules\Languages\Includes\Controller::get_instance();
foreach ( $faz_cp_language_controller->get_languages() as $faz_cp_language_name => $faz_cp_language_code ) {
	$faz_cp_canonical_code = $faz_cp_generator::normalize_language_code( $faz_cp_language_code );
	if ( '' !== $faz_cp_canonical_code ) {
		$faz_cp_language_names[ $faz_cp_canonical_code ] = (string) $faz_cp_language_name;
	}
}
$faz_cp_bundled_language_names = array(
	'en'    => __( 'English', 'faz-cookie-manager' ),
	'it'    => __( 'Italian', 'faz-cookie-manager' ),
	'fr'    => __( 'French', 'faz-cookie-manager' ),
	'de'    => __( 'German', 'faz-cookie-manager' ),
	'es'    => __( 'Spanish', 'faz-cookie-manager' ),
	'pt-BR' => __( 'Portuguese (Brazil)', 'faz-cookie-manager' ),
	'bg'    => __( 'Bulgarian', 'faz-cookie-manager' ),
	'cs'    => __( 'Czech', 'faz-cookie-manager' ),
	'nl'    => __( 'Dutch', 'faz-cookie-manager' ),
	'hr'    => __( 'Croatian', 'faz-cookie-manager' ),
	'tr'    => __( 'Turkish', 'faz-cookie-manager' ),
);
?>
<div id="faz-cookie-policy-app"
     data-faz-rest-url="<?php echo esc_url( $rest_url ); ?>"
     data-faz-rest-nonce="<?php echo esc_attr( $rest_nonce ); ?>">

	<?php /* Blocked-script watchdog: cookie-policy.js sets window.fazCpBooted the
		instant it runs. When an ad blocker or browser privacy shield blocks that
		file by name — its filename contains "cookie", which some filter lists
		match — the script never runs, so Save and Preview silently do nothing and
		the only symptom is "the button does not work". This server-rendered notice
		(hidden by default) is revealed by the watchdog inline script registered via
		wp_add_inline_script() in class-admin.php (handle faz-page-cookie-policy) when
		the page-load lifecycle completes and the boot flag is still unset. The
		notice carries an aria-live region so the reveal is announced to screen
		readers when the inner status text is populated. */ ?>
	<div id="faz-cp-script-blocked" class="notice notice-error inline" style="display:none;">
		<p id="faz-cp-script-blocked-msg" aria-live="assertive" aria-atomic="true"></p>
		<template id="faz-cp-script-blocked-text"><?php esc_html_e( 'The Cookie Policy editor did not load, so Save and Preview will not work on this page. A browser privacy shield or ad blocker is most likely blocking its script (the filename contains the word “cookie”, which some block lists match). Allow scripts for /wp-admin in this browser — or pause the shield for this page — then reload.', 'faz-cookie-manager' ); ?></template>
	</div>

	<?php
	/*
	 * Policy-version review. evaluate() compares the hash the renderer stamps on
	 * the current policy against the last one the operator confirmed; on a fresh
	 * install (or the first load after this feature ships) it silently adopts the
	 * current hash, which is why an update never greets anyone with this notice.
	 *
	 * Only the 'changed' status renders anything. The decision it asks for is one
	 * the plugin must not take on its own: re-prompting every visitor has a real
	 * cost, and not re-prompting after a substantive rewrite is a compliance
	 * failure. The low-consequence path is therefore the visually primary button —
	 * a nag that pushes towards invalidation would train operators to click the
	 * loud button without reading it.
	 */
	$faz_cp_ledger = \FazCookie\Admin\Modules\Cookie_Policy_Generator\Includes\Version_Ledger::evaluate();
	?>
	<?php if ( 'changed' === $faz_cp_ledger['status'] ) : ?>
	<div id="faz-cp-version-notice" class="notice notice-warning inline" data-current-hash="<?php echo esc_attr( $faz_cp_ledger['current'] ); ?>">
		<p>
			<?php
			echo esc_html(
				sprintf(
					/* translators: 1: previously confirmed version, 2: current version. */
					__( 'Your Cookie Policy has changed since you last confirmed it (version %1$s → %2$s).', 'faz-cookie-manager' ),
					$faz_cp_ledger['acknowledged'],
					$faz_cp_ledger['current']
				)
			);
			?>
		</p>
		<p><?php esc_html_e( 'FAZ never re-asks visitors automatically — you decide whether this change is material. Template and translation updates shipped with the plugin also move this version and are usually minor.', 'faz-cookie-manager' ); ?></p>
		<p>
			<button type="button" class="faz-btn faz-btn-primary" id="faz-cp-version-minor"><?php esc_html_e( 'This was a minor change — keep existing consents', 'faz-cookie-manager' ); ?></button>
			<button type="button" class="faz-btn faz-btn-secondary" id="faz-cp-version-material"><?php esc_html_e( 'Material change — ask visitors to consent again', 'faz-cookie-manager' ); ?></button>
			<button type="button" class="faz-btn faz-btn-secondary" id="faz-cp-version-dismiss"><?php esc_html_e( 'Decide later', 'faz-cookie-manager' ); ?></button>
		</p>
	</div>
	<?php endif; ?>

	<?php /* onsubmit="return false" is a no-JS / broken-JS safety net: the form is
		saved entirely by cookie-policy.js (it preventDefault()s and POSTs via REST).
		If that script never runs — a JS conflict from another plugin/theme, or a
		cache/minify layer stripping admin scripts — a plain <form> would do a native
		GET to admin.php, landing on a blank page with the fields in the URL and the
		input lost. The attribute blocks that native submit unconditionally; the
		script's own submit listener still fires and saves normally. */ ?>
	<form id="faz-cookie-policy-form" novalidate onsubmit="return false">

		<!-- 1. Company details -->
		<div class="faz-card">
			<div class="faz-card-header">
				<h3><?php esc_html_e( 'Company details', 'faz-cookie-manager' ); ?></h3>
			</div>
			<div class="faz-card-body">
				<div class="faz-form-group">
					<label for="cp-company-name"><?php esc_html_e( 'Legal entity name', 'faz-cookie-manager' ); ?></label>
					<input type="text" id="cp-company-name" name="company.name" class="faz-input" required>
				</div>
				<div class="faz-form-group">
					<label for="cp-company-address"><?php esc_html_e( 'Postal address', 'faz-cookie-manager' ); ?></label>
					<textarea id="cp-company-address" name="company.address" class="faz-input" rows="2"></textarea>
				</div>
				<div class="faz-form-group">
					<label for="cp-company-email"><?php esc_html_e( 'Privacy contact email', 'faz-cookie-manager' ); ?></label>
					<input type="email" id="cp-company-email" name="company.email" class="faz-input" required>
				</div>
				<div class="faz-form-group">
					<label for="cp-obfuscate-emails">
						<input type="checkbox" id="cp-obfuscate-emails" name="obfuscate_emails" checked>
						<?php esc_html_e( 'Obfuscate public email addresses', 'faz-cookie-manager' ); ?>
					</label>
					<div class="faz-help"><?php esc_html_e( 'Encodes privacy contact and privacy officer email addresses in cookie policies as HTML character references. Visitors can still read and copy them, and existing email links still work, without JavaScript. Deters simple scrapers, but cannot prevent collection by bots that decode HTML. Enabled by default.', 'faz-cookie-manager' ); ?></div>
				</div>
				<div class="faz-form-group">
					<label for="cp-company-registry"><?php esc_html_e( 'Registry / VAT / CNPJ (optional)', 'faz-cookie-manager' ); ?></label>
					<input type="text" id="cp-company-registry" name="company.registry" class="faz-input">
				</div>
				<div class="faz-form-group">
					<label for="cp-company-representative"><?php esc_html_e( 'Data controller representative (optional)', 'faz-cookie-manager' ); ?></label>
					<input type="text" id="cp-company-representative" name="company.representative" class="faz-input">
					<div class="faz-help"><?php esc_html_e( 'Under KVKK (Türkiye), if applicable — particularly for controllers established outside Türkiye — enter the representative\'s name and contact details.', 'faz-cookie-manager' ); ?></div>
				</div>
			</div>
		</div>

		<!-- 2. Privacy officer -->
		<div class="faz-card">
			<div class="faz-card-header">
				<h3><?php esc_html_e( 'Privacy officer / DPO', 'faz-cookie-manager' ); ?></h3>
			</div>
			<div class="faz-card-body">
				<div class="faz-form-group">
					<label for="cp-dpo-name"><?php esc_html_e( 'DPO / Encarregado / Information Officer name', 'faz-cookie-manager' ); ?></label>
					<input type="text" id="cp-dpo-name" name="dpo.name" class="faz-input">
				</div>
				<div class="faz-form-group">
					<label for="cp-dpo-email"><?php esc_html_e( 'DPO / Encarregado / Information Officer email', 'faz-cookie-manager' ); ?></label>
					<input type="email" id="cp-dpo-email" name="dpo.email" class="faz-input">
					<div class="faz-help"><?php esc_html_e( 'Mandatory for LGPD (Art. 41). Under POPIA, the head of a public or private body is the Information Officer by default; name and contact email are required by this POPIA template. Recommended for GDPR where no DPO is legally required.', 'faz-cookie-manager' ); ?></div>
				</div>
			</div>
		</div>

		<!-- 3. Jurisdiction -->
		<div class="faz-card">
			<div class="faz-card-header">
				<h3><?php esc_html_e( 'Jurisdiction', 'faz-cookie-manager' ); ?></h3>
			</div>
			<div class="faz-card-body">
				<div class="faz-form-group">
					<label for="cp-jurisdiction"><?php esc_html_e( 'Primary jurisdiction', 'faz-cookie-manager' ); ?></label>
					<select id="cp-jurisdiction" name="jurisdiction" class="faz-select">
						<option value="gdpr-strict"><?php esc_html_e( 'GDPR (EU / EEA / UK)', 'faz-cookie-manager' ); ?></option>
						<option value="ccpa-california"><?php esc_html_e( 'CCPA / CPRA (California, USA)', 'faz-cookie-manager' ); ?></option>
						<option value="lgpd-brazil"><?php esc_html_e( 'LGPD (Brazil)', 'faz-cookie-manager' ); ?></option>
						<option value="popia-southafrica"><?php esc_html_e( 'POPIA (South Africa)', 'faz-cookie-manager' ); ?></option>
						<option value="turkey-kvkk"><?php esc_html_e( 'KVKK (Türkiye)', 'faz-cookie-manager' ); ?></option>
					</select>
					<div class="faz-help"><?php esc_html_e( 'Override per shortcode call with [faz_cookie_policy_complete jurisdiction="..."].', 'faz-cookie-manager' ); ?></div>
					<p id="cp-ccpa-methods-summary" class="faz-help" hidden><?php esc_html_e( 'For CCPA, review the rights section in Policy text below and configure the request methods your business provides. The default email-only wording does not fit every business.', 'faz-cookie-manager' ); ?></p>
					<p id="cp-kvkk-summary" class="faz-help" hidden><?php esc_html_e( 'For KVKK (Law 6698, m.10), the aydınlatma must name the data controller, its address and a contact email before any cookie data is processed. Fill in the company name, postal address and privacy contact email above; the policy will not publish until they are set.', 'faz-cookie-manager' ); ?></p>
				</div>
			</div>
		</div>

		<!-- 4. Third-party services — ADVANCED. Collapsed by default because
		     for most sites the cookie list auto-populated from the scanner
		     (section 5) is sufficient. The third-party-services declaration
		     is mostly useful for services that transmit data WITHOUT setting
		     cookies (server-side GTM, Meta CAPI, iframe pixels, etc.) where
		     the scanner has nothing to detect.
		     `open` attribute deliberately omitted to keep the section
		     collapsed on first load. -->
		<div class="faz-card">
			<details>
				<summary class="faz-card-header" style="cursor:pointer; list-style:revert;">
					<h3 style="display:inline-block; margin:0;">
						<?php esc_html_e( 'Third-party services', 'faz-cookie-manager' ); ?>
						<span style="font-weight:normal; font-size:12px; color:#666; margin-left:6px;">
							<?php esc_html_e( '— advanced, optional', 'faz-cookie-manager' ); ?>
						</span>
					</h3>
				</summary>
				<div class="faz-card-body">
					<div class="faz-help" style="margin-bottom:.75rem;">
						<?php echo wp_kses_post( __( '<strong>You probably don\'t need this.</strong> If you\'ve run the cookie scanner (section 5 below), the policy already names every service from your site\'s actual cookies. This section is only useful for services that exchange data with third parties <em>without setting cookies</em> — for example: server-side Google Tag Manager, Meta CAPI server events, pixel iframes that block the visitor cookie store, embedded analytics that opt out of cookies. Leave it empty unless you know one of those applies.', 'faz-cookie-manager' ) ); ?>
					</div>
					<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:.75rem;">
						<?php // Disabled by default — cookie-policy.js re-enables it only once the saved settings have hydrated (and keeps it disabled if that load fails), so a click during hydration can't auto-detect and Save over the real config. The status span carries the hydrating message server-side so the disabled control has accessible context before JS runs. ?>
						<button class="faz-btn faz-btn-secondary faz-btn-sm" id="cp-services-auto-detect" type="button" disabled title="<?php esc_attr_e( 'Pre-tick services whose tracking domains were observed by the cookie scanner. You still need to click Save to commit.', 'faz-cookie-manager' ); ?>"><?php esc_html_e( 'Auto-detect from cookie scan', 'faz-cookie-manager' ); ?></button>
						<span id="cp-services-auto-detect-status" aria-live="polite" aria-atomic="true" style="color:var(--faz-text-secondary, #555);font-size:13px;"><?php esc_html_e( 'Loading saved selection…', 'faz-cookie-manager' ); ?></span>
					</div>
					<div id="cp-services-list" class="faz-form-group"></div>
				</div>
			</details>
		</div>

		<!-- 4b. Policy text — ADVANCED. Collapsed by default: the shipped
		     sections are reviewed and most sites should leave them alone.
		     Exists because the operator is the one who knows their own
		     processing, and because a policy may be needed in a language the
		     plugin ships no template for. -->
		<div class="faz-card" id="cp-policy-text">
			<details>
				<summary class="faz-card-header" style="cursor:pointer; list-style:revert;">
					<h3 style="display:inline-block; margin:0;">
						<?php esc_html_e( 'Policy text', 'faz-cookie-manager' ); ?>
						<span style="font-weight:normal; font-size:12px; color:#666; margin-left:6px;">
							<?php esc_html_e( '— advanced, optional', 'faz-cookie-manager' ); ?>
						</span>
					</h3>
				</summary>
				<div class="faz-card-body">
					<div class="faz-help" style="margin-bottom:.75rem;">
						<?php echo wp_kses_post( __( '<strong>You probably don\'t need this.</strong> The shipped sections are reviewed starting points. Fill a box only to replace that section with your own wording — placeholders such as <code>{{COMPANY_NAME}}</code> keep working inside it. Text you write here is <strong>your</strong> document, so review the disclaimer setting below accordingly. Leave a box empty to keep the shipped text.', 'faz-cookie-manager' ) ); ?>
					</div>
					<div style="display:flex;gap:8px;align-items:flex-end;flex-wrap:wrap;margin-bottom:.75rem;">
						<div class="faz-form-group" style="margin:0;">
							<label for="cp-override-jurisdiction"><?php esc_html_e( 'Jurisdiction', 'faz-cookie-manager' ); ?></label>
							<select id="cp-override-jurisdiction" class="faz-select">
								<option value="gdpr-strict"><?php esc_html_e( 'GDPR (EU / EEA / UK)', 'faz-cookie-manager' ); ?></option>
								<option value="ccpa-california"><?php esc_html_e( 'CCPA / CPRA (California, USA)', 'faz-cookie-manager' ); ?></option>
								<option value="lgpd-brazil"><?php esc_html_e( 'LGPD (Brazil)', 'faz-cookie-manager' ); ?></option>
								<option value="popia-southafrica"><?php esc_html_e( 'POPIA (South Africa)', 'faz-cookie-manager' ); ?></option>
								<option value="turkey-kvkk"><?php esc_html_e( 'KVKK (Türkiye)', 'faz-cookie-manager' ); ?></option>
							</select>
						</div>
						<div class="faz-form-group" style="margin:0;">
							<label for="cp-override-lang"><?php esc_html_e( 'Language', 'faz-cookie-manager' ); ?></label>
							<select id="cp-override-lang" class="faz-select">
								<?php
								foreach ( $faz_cp_languages as $faz_cp_lang ) {
									$faz_cp_label = $faz_cp_bundled_language_names[ $faz_cp_lang ]
										?? ( $faz_cp_language_names[ $faz_cp_lang ] ?? $faz_cp_lang );
									printf(
										'<option value="%1$s">%2$s (%1$s)</option>',
										esc_attr( $faz_cp_lang ),
										esc_html( $faz_cp_label )
									);
								}
								?>
							</select>
						</div>
						<button class="faz-btn faz-btn-secondary faz-btn-sm" id="cp-override-load" type="button">
							<?php esc_html_e( 'Load sections', 'faz-cookie-manager' ); ?>
						</button>
						<span id="cp-override-status" aria-live="polite" aria-atomic="true" style="color:var(--faz-text-secondary);font-size:12px;"></span>
					</div>
					<div id="cp-ccpa-methods-help" class="faz-help" hidden>
						<p><?php esc_html_e( 'CCPA request methods: the default rights section uses the privacy email. Email alone is appropriate only for a business operating exclusively online with a direct relationship with the consumers whose information it collects. Otherwise, replace the rights section below with at least two designated request methods, including a toll-free number and a method on your website. Use your real contact details in every published language.', 'faz-cookie-manager' ); ?></p>
						<p><?php esc_html_e( 'Also describe how to request a limit on sensitive information use and disclosure when that right applies. Provide the required website link and request method; an opt-out or limit request must not require identity verification or an account.', 'faz-cookie-manager' ); ?> <a href="https://cppa.ca.gov/faq.html" target="_blank" rel="noopener noreferrer"><?php esc_html_e( 'CPPA request guidance', 'faz-cookie-manager' ); ?></a></p>
					</div>
					<div id="cp-override-sections" class="faz-form-group"></div>
				</div>
			</details>
		</div>

		<!-- 5. Cookies link (read-only — list pulled at render time) -->
		<div class="faz-card">
			<div class="faz-card-header">
				<h3><?php esc_html_e( 'Cookies on this site', 'faz-cookie-manager' ); ?></h3>
			</div>
			<div class="faz-card-body">
				<p class="faz-help">
					<?php
					echo wp_kses_post(
						sprintf(
							/* translators: %s: URL of the Cookies admin page */
							__( 'The cookie list is auto-populated from the <a href="%s">Cookies admin page</a>. Add or scan cookies there; the generator reads the latest snapshot at render time.', 'faz-cookie-manager' ),
							esc_url( admin_url( 'admin.php?page=faz-cookie-manager-cookies' ) )
						)
					);
					?>
				</p>
			</div>
		</div>

		<!-- 6. Retention + Privacy Policy URL -->
		<div class="faz-card">
			<div class="faz-card-header">
				<h3><?php esc_html_e( 'Retention &amp; links', 'faz-cookie-manager' ); ?></h3>
			</div>
			<div class="faz-card-body">
				<div class="faz-form-group">
					<label for="cp-retention-months"><?php esc_html_e( 'Declared fallback retention period (months)', 'faz-cookie-manager' ); ?></label>
					<input type="number" id="cp-retention-months" name="retention_months" class="faz-input" min="1" max="120" step="1" value="12" style="max-width:8em;">
					<div class="faz-help"><?php esc_html_e( 'Used only as a policy declaration when no shorter cookie-specific period applies. It does not change consent-log or third-party analytics retention settings.', 'faz-cookie-manager' ); ?> <?php esc_html_e( 'The period the policy states for consent records is the consent log retention set under Settings.', 'faz-cookie-manager' ); ?></div>
				</div>
				<div class="faz-form-group">
					<label for="cp-privacy-policy-url"><?php esc_html_e( 'Separate Privacy Policy URL (required for POPIA)', 'faz-cookie-manager' ); ?></label>
					<input type="url" id="cp-privacy-policy-url" name="privacy_policy_url" class="faz-input" data-faz-page-search placeholder="<?php echo esc_attr__( 'https://example.com/privacy', 'faz-cookie-manager' ); ?>">
					<p class="faz-help"><?php esc_html_e( 'Type a page title to find its URL, or enter a link manually.', 'faz-cookie-manager' ); ?></p>
				</div>
			</div>
		</div>

		<!-- 7. Default language -->
		<div class="faz-card">
			<div class="faz-card-header">
				<h3><?php esc_html_e( 'Default language', 'faz-cookie-manager' ); ?></h3>
			</div>
			<div class="faz-card-body">
				<div class="faz-form-group">
					<label for="cp-default-lang"><?php esc_html_e( 'Force a specific language (otherwise follows visitor locale)', 'faz-cookie-manager' ); ?></label>
					<select id="cp-default-lang" name="default_lang" class="faz-select">
						<option value=""><?php esc_html_e( 'Follow visitor locale (recommended)', 'faz-cookie-manager' ); ?></option>
						<?php
						foreach ( $faz_cp_languages as $faz_cp_lang ) {
							$faz_cp_label = $faz_cp_bundled_language_names[ $faz_cp_lang ]
								?? ( $faz_cp_language_names[ $faz_cp_lang ] ?? $faz_cp_lang );
							printf(
								'<option value="%1$s">%2$s (%1$s)</option>',
								esc_attr( $faz_cp_lang ),
								esc_html( $faz_cp_label )
							);
						}
						?>
					</select>
				</div>
			</div>
		</div>

		<!-- 8. Disclaimer (visibility + custom text) -->
		<div class="faz-card">
			<div class="faz-card-header">
				<h3><?php esc_html_e( 'Footer disclaimer', 'faz-cookie-manager' ); ?></h3>
			</div>
			<div class="faz-card-body">
				<div class="faz-form-group">
					<label class="faz-toggle">
						<input type="checkbox" id="cp-disclaimer-show" name="disclaimer.show" checked>
						<span class="faz-toggle-track"></span>
						<span><?php esc_html_e( 'Show the disclaimer at the bottom of the policy', 'faz-cookie-manager' ); ?></span>
					</label>
					<p class="faz-help"><?php esc_html_e( 'When enabled, a short notice is appended to clarify that the generated policy is a template and not legal advice. Recommended for sites without an in-house legal review.', 'faz-cookie-manager' ); ?></p>
				</div>
				<div class="faz-form-group">
					<label class="faz-toggle" for="cp-disclaimer-link-plugin">
						<input type="checkbox" id="cp-disclaimer-link-plugin" name="disclaimer.link_plugin">
						<span class="faz-toggle-track"></span>
						<span><?php esc_html_e( 'Link “FAZ Cookie Manager” to the plugin page on fabiodalez.it in the standard disclaimer', 'faz-cookie-manager' ); ?></span>
					</label>
				</div>
				<div class="faz-form-group">
					<label for="cp-disclaimer-text"><?php esc_html_e( 'Custom disclaimer text (optional)', 'faz-cookie-manager' ); ?></label>
					<textarea id="cp-disclaimer-text" name="disclaimer.text" class="faz-input" rows="4" placeholder="<?php echo esc_attr__( 'Leave empty to use the default localised disclaimer.', 'faz-cookie-manager' ); ?>"></textarea>
					<p class="faz-help"><?php esc_html_e( 'Basic HTML is allowed (links, emphasis, line breaks). Leave blank to fall back to the standard FAZ disclaimer in the active language.', 'faz-cookie-manager' ); ?></p>
				</div>
			</div>
		</div>

		<!-- Actions -->
		<div class="faz-card">
			<div class="faz-card-body" style="display:flex;align-items:center;gap:.75rem;flex-wrap:wrap;">
				<button type="submit" class="faz-btn faz-btn-primary"><?php esc_html_e( 'Save settings', 'faz-cookie-manager' ); ?></button>
				<button type="button" id="cp-preview-btn" class="faz-btn faz-btn-secondary"><?php esc_html_e( 'Preview', 'faz-cookie-manager' ); ?></button>
				<span id="cp-save-status" class="faz-help" aria-live="polite"></span>
			</div>
		</div>

	</form>

	<!-- Embed instructions -->
	<div class="faz-card">
		<div class="faz-card-header">
			<h3><?php esc_html_e( 'Embed the policy', 'faz-cookie-manager' ); ?></h3>
		</div>
		<div class="faz-card-body">
			<p><?php esc_html_e( 'Paste this shortcode on any page or post:', 'faz-cookie-manager' ); ?></p>
			<p><code>[faz_cookie_policy_complete]</code></p>
			<p class="faz-help"><?php esc_html_e( 'With explicit language or jurisdiction:', 'faz-cookie-manager' ); ?></p>
			<p>
				<code>[faz_cookie_policy_complete lang="it"]</code><br>
				<code>[faz_cookie_policy_complete jurisdiction="ccpa-california"]</code><br>
				<code>[faz_cookie_policy_complete lang="pt-BR" jurisdiction="lgpd-brazil"]</code>
			</p>
			<p class="faz-help"><?php echo wp_kses_post( __( 'By default the policy does <strong>not</strong> print its own title — your page already has one, so a second "Cookie Policy" heading would duplicate it. Add <code>show_title="true"</code> if you embed the policy somewhere without a page title and want the heading back.', 'faz-cookie-manager' ) ); ?></p>
			<p class="faz-help" style="margin-top:14px;">
				<?php echo wp_kses_post( __( '<strong>Note:</strong> the long-standing <code>[faz_cookie_policy]</code> shortcode (with <code>site_name</code> / <code>contact</code> / <code>show_table</code> attributes) is still supported for backward compatibility. The new <code>[faz_cookie_policy_complete]</code> renders the jurisdiction-aware template from the form above.', 'faz-cookie-manager' ) ); ?>
			</p>
			<hr style="margin:14px 0;">
			<p class="faz-help"><strong><?php esc_html_e( 'Editor compatibility:', 'faz-cookie-manager' ); ?></strong></p>
			<ul style="margin-left:1.2em; list-style:disc;">
				<li><?php esc_html_e( 'Classic editor: paste the shortcode anywhere in the content area.', 'faz-cookie-manager' ); ?></li>
				<li><?php echo wp_kses_post( __( 'Gutenberg / block editor: add a <strong>Shortcode block</strong>, paste the code inside.', 'faz-cookie-manager' ) ); ?></li>
				<li><?php echo wp_kses_post( __( 'Page builders (Bricks, Elementor, Beaver, Divi, WPBakery): use the builder\'s <strong>Shortcode</strong> widget/element and paste the code. Some builders (Bricks in particular) skip <code>the_content()</code> entirely on pages without a builder template, so the bare shortcode in the WP editor will not render — use the shortcode element of your builder instead.', 'faz-cookie-manager' ) ); ?></li>
				<li><?php echo wp_kses_post( __( 'Theme template files: <code>echo do_shortcode( \'[faz_cookie_policy_complete]\' );</code>', 'faz-cookie-manager' ) ); ?></li>
				<li><?php echo wp_kses_post( __( 'WordPress block templates (FSE themes like Twenty Twenty-Four/Five): add a Shortcode block to your <em>Single Page</em> template, or use the Shortcode block on the individual page.', 'faz-cookie-manager' ) ); ?></li>
			</ul>
		</div>
	</div>

	<!-- Preview modal -->
	<div id="cp-preview-modal" class="faz-cp-modal" hidden>
		<div class="faz-cp-modal-inner">
			<button type="button" class="faz-cp-modal-close" aria-label="<?php esc_attr_e( 'Close preview', 'faz-cookie-manager' ); ?>">&times;</button>
			<div id="cp-preview-content"></div>
		</div>
	</div>

</div>

<style>
.faz-cp-modal { position:fixed; inset:0; background:rgba(0,0,0,0.5); z-index:99999; display:flex; align-items:center; justify-content:center; padding:24px; }
.faz-cp-modal[hidden] { display:none; }
.faz-cp-modal-inner { background:#fff; border-radius:6px; max-width:900px; width:100%; max-height:88vh; overflow:auto; position:relative; padding:24px; }
.faz-cp-modal-close { position:absolute; top:8px; right:14px; background:none; border:none; font-size:28px; cursor:pointer; line-height:1; padding:4px 10px; }
#cp-services-list label { display:inline-flex; align-items:center; margin-right:14px; margin-bottom:6px; gap:6px; }
.faz-cookie-policy article.faz-cookie-policy h1 { margin-top: 0; }
.faz-cookie-policy-disclaimer { margin-top: 32px; padding:14px 16px; background:#fff5d6; border-left:3px solid #d4a017; font-size:13px; }
</style>
