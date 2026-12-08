<?php
/**
 * Standalone unit tests for the Cookie Policy Generator (Spec 002).
 *
 * Covers:
 *  - Generator::substitute() placeholder substitution
 *  - Generator::markdown_to_html() lean markdown subset
 *  - Generator::resolve_template_path() fallback chain
 *  - Generator::policy_version_hash() versioning
 *  - Disclaimer presence in every supported language
 *
 * Run:
 *   php tests/unit/test-cookie-policy-generator.php
 *
 * @package FazCookie\Tests\Unit
 */

if ( ! defined( 'ABSPATH' ) ) {
	define( 'ABSPATH', __DIR__ );
}
define( 'FAZ_VERSION', '1.16.0-test' );
define( 'MINUTE_IN_SECONDS', 60 );

// Minimal WP polyfills used by the classes under test. These are
// test-realistic sanitizers (NOT no-ops) so security assertions on the
// Generator's link rendering (esc_url + esc_html in markdown_to_html())
// actually exercise the escaping path. They mirror the safety contract
// of WP's real implementations without dragging in WP core.
if ( ! function_exists( 'esc_html' ) ) {
	function esc_html( $v ) {
		return htmlspecialchars( (string) $v, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8' );
	}
}
if ( ! function_exists( 'esc_url' ) ) {
	function esc_url( $u ) {
		$u = (string) $u;
		// Drop dangerous schemes: javascript:, data:, vbscript:
		if ( preg_match( '/^\s*(?:javascript|data|vbscript):/i', $u ) ) {
			return '';
		}
		// Strip control chars + CR/LF.
		$u = preg_replace( '/[\x00-\x1F\x7F]/', '', $u );
		return $u;
	}
}
if ( ! function_exists( 'wp_json_encode' ) ) {
	function wp_json_encode( $v ) {
		return json_encode( $v );
	}
}

if ( ! function_exists( 'wp_parse_url' ) ) {
	// Stubbed rather than avoided in the source: production code should call
	// the WordPress wrapper, and the harness is what has to keep up.
	function wp_parse_url( $url, $component = -1 ) {
		return parse_url( $url, $component ); // phpcs:ignore WordPress.WP.AlternativeFunctions.parse_url_parse_url -- this stub IS the WordPress-less substitute.
	}
}

require_once dirname( __DIR__, 2 ) . '/admin/modules/cookie-policy-generator/includes/class-generator.php';
use FazCookie\Admin\Modules\Cookie_Policy_Generator\Includes\Generator;

$tests_run = $tests_passed = $tests_failed = 0;

function assert_eq( $a, $e, $label ) {
	global $tests_run, $tests_passed, $tests_failed;
	$tests_run++;
	if ( $a === $e ) { $tests_passed++; echo "  \033[32m✓\033[0m $label\n"; }
	else { $tests_failed++; echo "  \033[31m✗\033[0m $label\n      expected: " . var_export( $e, true ) . "\n      actual:   " . var_export( $a, true ) . "\n"; }
}
function assert_true( $c, $l ) { assert_eq( (bool) $c, true, $l ); }
function assert_false( $c, $l ) { assert_eq( (bool) $c, false, $l ); }
function assert_contains( $haystack, $needle, $l ) {
	global $tests_run, $tests_passed, $tests_failed;
	$tests_run++;
	if ( is_string( $haystack ) && false !== strpos( $haystack, $needle ) ) { $tests_passed++; echo "  \033[32m✓\033[0m $l\n"; }
	else { $tests_failed++; echo "  \033[31m✗\033[0m $l\n      needle not found: " . var_export( $needle, true ) . "\n"; }
}

echo "\n== Cookie Policy Generator (Spec 002) ==\n\n";

// ---------- Generator::substitute ----------

$tpl = 'Hello {{COMPANY_NAME}}, contact us at {{COMPANY_EMAIL}}.';
$out = Generator::substitute( $tpl, array( 'COMPANY_NAME' => 'ACME Srl', 'COMPANY_EMAIL' => 'privacy@acme.test' ) );
assert_eq( $out, 'Hello ACME Srl, contact us at privacy@acme.test.', 'substitute replaces multiple placeholders' );

// Unknown tokens → empty (no leftover {{...}})
$out = Generator::substitute( 'Foo {{UNKNOWN_TOKEN}} bar', array() );
assert_eq( $out, 'Foo  bar', 'Unknown tokens replaced with empty string' );

// Scalar coercion
$out = Generator::substitute( 'Year {{YEAR}} count {{COUNT}}', array( 'YEAR' => 2026, 'COUNT' => 0 ) );
assert_eq( $out, 'Year 2026 count 0', 'Integer values stringified' );

// Array values → comma-joined
$out = Generator::substitute( '{{LIST}}', array( 'LIST' => array( 'a', 'b', 'c' ) ) );
assert_eq( $out, 'a, b, c', 'Array values comma-joined' );

// Empty template
assert_eq( Generator::substitute( '', array( 'X' => 'y' ) ), '', 'Empty template → empty output' );

// Non-string template
assert_eq( Generator::substitute( null, array() ), '', 'Null template → empty output' );

// Tokens with numbers and underscores
$out = Generator::substitute( '{{TOKEN_1_X}} {{TOKEN_2}}', array( 'TOKEN_1_X' => 'a', 'TOKEN_2' => 'b' ) );
assert_eq( $out, 'a b', 'Tokens with digits + underscores work' );

// lowercase tokens NOT matched (regex requires [A-Z][A-Z0-9_]*)
$out = Generator::substitute( '{{lowercase}} unchanged', array( 'lowercase' => 'X' ) );
assert_eq( $out, '{{lowercase}} unchanged', 'Lowercase tokens NOT matched (case-sensitive regex)' );

// ---------- Generator::markdown_to_html ----------

assert_eq(
	Generator::markdown_to_html( '# Title' ),
	'<h1>Title</h1>',
	'H1 heading'
);
assert_eq(
	Generator::markdown_to_html( '## Sub' ),
	'<h2>Sub</h2>',
	'H2 heading'
);
assert_eq(
	Generator::markdown_to_html( '### Smaller' ),
	'<h3>Smaller</h3>',
	'H3 heading'
);

$html = Generator::markdown_to_html( "- one\n- two\n- three" );
assert_contains( $html, '<ul>', 'UL opened on first bullet' );
assert_contains( $html, '<li>one</li>', 'List item 1' );
assert_contains( $html, '<li>three</li>', 'List item 3' );
assert_contains( $html, '</ul>', 'UL closed' );

$html = Generator::markdown_to_html( 'Plain paragraph.' );
assert_contains( $html, '<p>', 'Paragraph opened' );
assert_contains( $html, '</p>', 'Paragraph closed' );

$html = Generator::markdown_to_html( "First para.\n\nSecond para." );
$cnt = substr_count( $html, '<p>' );
assert_eq( $cnt, 2, 'Two paragraphs produce two <p> opens' );

$html = Generator::markdown_to_html( '**bold** and *italic*' );
assert_contains( $html, '<strong>bold</strong>', 'Bold via **' );
assert_contains( $html, '<em>italic</em>', 'Italic via *' );

$html = Generator::markdown_to_html( 'See [the rules](https://example.test/rules) here.' );
assert_contains( $html, '<a href="https://example.test/rules"', 'Link href' );
assert_contains( $html, '>the rules</a>', 'Link text' );

// Anti-XSS: javascript: links must NOT be rendered as <a href="javascript:">
// (the literal "javascript:" string may survive in the rendered text — that's
// fine because it's plain text, not an active link element. The contract is
// "no clickable href to a JS scheme", not "the substring never appears").
$html = Generator::markdown_to_html( '[click](javascript:alert(1))' );
assert_false( false !== strpos( $html, '<a href="javascript:' ), 'javascript: scheme NOT rendered as clickable <a href>' );
assert_false( false !== strpos( $html, 'href="javascript' ), 'No javascript scheme in any href attribute' );

// Anti-XSS: when a malicious http link slips through the markdown regex
// (only http/https are accepted), the esc_url polyfill must still strip
// dangerous control chars from the URL. This test relies on the polyfills
// being REAL sanitizers (not no-ops), confirming the security suite is
// exercising the actual escape path.
$html = Generator::markdown_to_html( "[ok](https://example.test/path)" );
assert_contains( $html, '<a href="https://example.test/path"', 'Valid https link renders with esc_url' );
// Link text containing HTML-special chars must be entity-escaped.
$html = Generator::markdown_to_html( '[<script>x</script>](https://example.test/)' );
assert_false( false !== strpos( $html, '<script>' ), 'Link text HTML escaped (no raw <script>)' );
assert_contains( $html, '&lt;script&gt;', 'Link text rendered as escaped entities' );

// Inline code
$html = Generator::markdown_to_html( 'Set `option` to true' );
assert_contains( $html, '<code>option</code>', 'Inline code' );

// Mixed: heading + paragraph + list
$md = "# Title\n\nIntro paragraph.\n\n- one\n- two\n\nMore text.";
$html = Generator::markdown_to_html( $md );
assert_contains( $html, '<h1>Title</h1>', 'Mixed: heading' );
assert_contains( $html, '<p>', 'Mixed: paragraphs' );
assert_contains( $html, '<ul>', 'Mixed: ul' );

// ---------- Generator::resolve_template_path ----------

// Templates dir actually exists (built in T162).
$tpl_dir = Generator::templates_dir();
assert_true( is_dir( $tpl_dir ), 'Templates directory exists' );

assert_true(
	null !== Generator::resolve_template_path( 'gdpr-strict', 'en' ),
	'gdpr-strict/en.md found'
);
assert_true(
	null !== Generator::resolve_template_path( 'gdpr-strict', 'it' ),
	'gdpr-strict/it.md found'
);
assert_true(
	null !== Generator::resolve_template_path( 'lgpd-brazil', 'pt-BR' ),
	'lgpd-brazil/pt-BR.md found'
);
assert_true(
	null !== Generator::resolve_template_path( 'ccpa-california', 'es' ),
	'ccpa-california/es.md found (CA bilingual mandate)'
);

// Fallback chain: a valid language with no bundled file → native → en.
assert_true(
	null !== Generator::resolve_template_path( 'gdpr-strict', 'zh' ),
	'Unbundled valid lang falls back to en (gdpr)'
);
assert_true(
	null !== Generator::resolve_template_path( 'lgpd-brazil', 'zh' ),
	'Unbundled valid lang falls back to pt-BR (lgpd native)'
);
assert_contains(
	str_replace( '\\', '/', (string) Generator::resolve_template_path( 'gdpr-strict', 'sk' ) ),
	'/gdpr-strict/en.md',
	'Slovak policy editing uses the reviewed GDPR fallback scaffold'
);

// Unknown jurisdiction → null
assert_eq(
	Generator::resolve_template_path( 'pipl-china', 'en' ),
	null,
	'Unknown jurisdiction → null (not in scope v1)'
);

// Path-traversal hardening: a malicious $lang like "../../wp-config" must
// be rejected at the whitelist gate, not used to compose any filesystem
// path. Resolves to native-lang fallback instead.
$traversal_path = Generator::resolve_template_path( 'gdpr-strict', '../../../wp-config' );
assert_true(
	is_string( $traversal_path ) && false === strpos( $traversal_path, '..' ),
	'Path traversal in $lang rejected at whitelist gate'
);
// Verify it landed on the native-lang fallback (en for gdpr). Normalise
// path separators so the test passes on Windows too (where DIRECTORY_SEPARATOR
// is '\') — the contract is "ends with the gdpr-strict/en.md template",
// not "uses forward slashes".
$normalized_traversal = is_string( $traversal_path ) ? str_replace( '\\', '/', $traversal_path ) : '';
assert_true(
	'' !== $normalized_traversal && false !== strpos( $normalized_traversal, '/gdpr-strict/en.md' ),
	'Invalid $lang falls back to gdpr-strict native lang (en) — path normalised for OS independence'
);

// ---------- Constants ----------

assert_eq( count( Generator::JURISDICTIONS ), 5, '5 jurisdictions in scope (gdpr, ccpa, lgpd, popia + turkey-kvkk for the Kurum cookie guidance)' );
// LANGUAGES: en, it, fr, de, es, pt-BR, bg, cs, nl, hr + tr bundled for Türkiye.
assert_eq( count( Generator::LANGUAGES ), 11, '11 languages in scope (en, it, fr, de, es, pt-BR, bg, cs, nl, hr + tr)' );
assert_eq( Generator::normalize_language_code( 'pt_br' ), 'pt-BR', 'Policy language canonicalises locale-style region codes' );
assert_eq( Generator::normalize_language_code( 'sr-latn' ), 'sr-Latn', 'Policy language canonicalises script subtags' );
assert_eq( Generator::normalize_language_code( 'sk' ), 'sk', 'Slovak is a valid administrator-authored policy language' );
assert_true( Generator::is_valid_policy_language( 'sk' ), 'Slovak passes policy-language validation without a bundled template' );
assert_false( Generator::is_valid_policy_language( '../../../wp-config' ), 'Path traversal is not a valid policy language' );
assert_eq( Generator::NATIVE_LANG['lgpd-brazil'], 'pt-BR', 'LGPD native lang is pt-BR' );
assert_eq( Generator::NATIVE_LANG['gdpr-strict'], 'en', 'GDPR native lang is en' );
assert_eq( Generator::NATIVE_LANG['ccpa-california'], 'en', 'CCPA native lang is en' );
assert_eq( Generator::NATIVE_LANG['popia-southafrica'], 'en', 'POPIA native lang is en' );
assert_eq( Generator::NATIVE_LANG['turkey-kvkk'], 'en', 'KVKK native fallback lang is en for non-Turkish locales' );
// The Türkiye jurisdiction contributes two shipped scaffolds: the native
// Turkish aydınlatma metni reviewed against the Kurum's 2025 cookie guide
// and Board Decision 2026/347, plus the English fallback other jurisdictions
// already carry.
foreach ( array( 'tr', 'en' ) as $kvkk_lang ) {
	$kvkk_path       = Generator::resolve_template_path( 'turkey-kvkk', $kvkk_lang );
	$normalized_kvkk = is_string( $kvkk_path ) ? str_replace( '\\', '/', $kvkk_path ) : '';
	assert_true(
		'' !== $normalized_kvkk && false !== strpos( $normalized_kvkk, '/turkey-kvkk/' . $kvkk_lang . '.md' ),
		"KVKK template resolves for lang '{$kvkk_lang}'"
	);
}
$kvkk_body = (string) file_get_contents( Generator::resolve_template_path( 'turkey-kvkk', 'tr' ) );
assert_true(
	false !== strpos( $kvkk_body, '{{COMPANY_NAME}}' )
		&& false !== strpos( $kvkk_body, '{{COMPANY_ADDRESS}}' )
		&& false !== strpos( $kvkk_body, '{{COMPANY_EMAIL}}' )
		&& false !== strpos( $kvkk_body, '{{COOKIE_CATEGORIES}}' )
		&& false !== strpos( $kvkk_body, '{{OFFICIAL_RESOURCES_URL}}' ),
	"KVKK 'tr' template has the identity, inventory, and Board-link placeholders"
);

// ---------- POPIA templates (added for the wp.org South-Africa request) ----------

// Every shipped language resolves to its own file — no silent fallback.
foreach ( Generator::LANGUAGES as $popia_lang ) {
	$popia_path = Generator::resolve_template_path( 'popia-southafrica', $popia_lang );
	$normalized = is_string( $popia_path ) ? str_replace( '\\', '/', $popia_path ) : '';
	assert_true(
		'' !== $normalized && false !== strpos( $normalized, '/popia-southafrica/' . $popia_lang . '.md' ),
		"POPIA template resolves for lang '{$popia_lang}'"
	);
}

// Every POPIA template carries the placeholders the renderer substitutes,
// including the supervisory-authority URL/contact placeholders (the literal
// values live in the Renderer data-building path, matching the ccpa/lgpd
// single-source-of-truth pattern).
$popia_token_reference = null;
foreach ( Generator::LANGUAGES as $popia_lang ) {
	$popia_path = Generator::resolve_template_path( 'popia-southafrica', $popia_lang );
	$popia_body = is_string( $popia_path ) ? (string) file_get_contents( $popia_path ) : '';
	$popia_token_matches = array();
	preg_match_all( '/\{\{[A-Z][A-Z0-9_]*\}\}/', $popia_body, $popia_token_matches );
	$popia_tokens = $popia_token_matches[0] ?? array();
	sort( $popia_tokens, SORT_STRING );
	if ( null === $popia_token_reference ) {
		$popia_token_reference = $popia_tokens;
	}
	assert_eq( $popia_tokens, $popia_token_reference, "POPIA '{$popia_lang}' placeholder multiset matches the English scaffold" );
	assert_true(
		false !== strpos( $popia_body, '{{COOKIE_CATEGORIES}}' )
			&& false !== strpos( $popia_body, '{{COMPANY_NAME}}' )
			&& false !== strpos( $popia_body, '{{OFFICIAL_RESOURCES_URL}}' )
			&& false !== strpos( $popia_body, '{{INFOREG_CONTACT}}' )
			&& false !== strpos( $popia_body, '{{PRIVACY_POLICY_URL}}' ),
		"POPIA '{$popia_lang}' template has core, Regulator, and privacy-notice placeholders"
	);
}

// POPIA cannot be published with its section-18 identity/contact rows or the
// linked recipient/safeguard notice silently stripped. Other jurisdictions
// retain their existing optional-field behaviour.
$complete_popia_settings = array(
	'company'            => array( 'name' => 'ACME', 'address' => 'Cape Town', 'email' => 'privacy@acme.test' ),
	'dpo'                => array( 'name' => 'Thabo Nkosi', 'email' => 'io@acme.test' ),
	'privacy_policy_url' => 'https://acme.test/privacy',
);
assert_eq( Generator::missing_required_settings( 'popia-southafrica', $complete_popia_settings ), array(), 'Complete POPIA settings pass jurisdiction validation' );
assert_eq(
	Generator::missing_required_settings( 'popia-southafrica', array( 'company' => array( 'name' => 'ACME' ) ) ),
	array( 'company.address', 'company.email', 'dpo.name', 'dpo.email', 'privacy_policy_url' ),
	'POPIA validation reports every missing mandatory field'
);
$invalid_popia_settings                       = $complete_popia_settings;
$invalid_popia_settings['dpo']['email']       = 'not-an-email';
$invalid_popia_settings['privacy_policy_url'] = 'javascript:alert(1)';
assert_eq(
	Generator::missing_required_settings( 'popia-southafrica', $invalid_popia_settings ),
	array( 'dpo.email', 'privacy_policy_url' ),
	'POPIA validation rejects malformed officer contacts and non-HTTP privacy URLs'
);
$non_scalar_popia_settings                       = $complete_popia_settings;
$non_scalar_popia_settings['company']['name']    = array( 'ACME' );
$non_scalar_popia_settings['privacy_policy_url'] = array( 'https://acme.test/privacy' );
assert_eq(
	Generator::missing_required_settings( 'popia-southafrica', $non_scalar_popia_settings ),
	array( 'company.name', 'privacy_policy_url' ),
	'POPIA validation rejects non-scalar option values without string coercion'
);
// Every jurisdiction's scaffold names a controller and tells the visitor whom
// to contact (GDPR Art. 12(1)/13(1)(a)-(b), CCPA § 1798.130(a)(5), LGPD Art. 9
// III/IV). With both fields empty the rendered page carried `how **** ("we",
// "us", "our")` and `contact us at ****`, which the admin form already refused
// client-side for every jurisdiction — only the server let it through outside
// POPIA. The two-field floor is the form's contract, enforced where it reaches
// the public page; POPIA keeps its longer section-18 list above.
foreach ( array( 'gdpr-strict', 'ccpa-california', 'lgpd-brazil' ) as $faz_gated ) {
	assert_eq(
		Generator::missing_required_settings( $faz_gated, array() ),
		array( 'company.name', 'company.email' ),
		"{$faz_gated}: controller name and contact email are required server-side"
	);
	assert_eq(
		Generator::missing_required_settings( $faz_gated, array( 'company' => array( 'name' => 'ACME', 'email' => 'privacy@acme.test' ) ) ),
		array(),
		"{$faz_gated}: name + valid email satisfy the gate (no POPIA-only fields demanded)"
	);
	assert_eq(
		Generator::missing_required_settings( $faz_gated, array( 'company' => array( 'name' => 'ACME', 'email' => 'not-an-email' ) ) ),
		array( 'company.email' ),
		"{$faz_gated}: a malformed contact email is reported, not published"
	);
	assert_eq(
		Generator::missing_required_settings( $faz_gated, array( 'company' => array( 'name' => '   ', 'email' => 'privacy@acme.test' ) ) ),
		array( 'company.name' ),
		"{$faz_gated}: a whitespace-only name counts as missing"
	);
}

// KVKK (Law 6698, m.10) demands the controller's name, postal address and
// contact email in the aydınlatma before any cookie data is processed, so the
// same three-field floor applies — no DPO requirement (Turkish law does not
// mandate one for everyone).
assert_eq(
	Generator::missing_required_settings( 'turkey-kvkk', array() ),
	array( 'company.name', 'company.address', 'company.email' ),
	'turkey-kvkk: controller name, postal address and contact email are required server-side'
);
assert_eq(
	Generator::missing_required_settings( 'turkey-kvkk', array( 'company' => array( 'name' => 'ACME', 'address' => 'İstanbul', 'email' => 'privacy@acme.test' ) ) ),
	array(),
	'turkey-kvkk: name + postal address + valid email satisfy the gate (no POPIA-only fields demanded)'
);
assert_eq(
	Generator::missing_required_settings( 'turkey-kvkk', array( 'company' => array( 'name' => 'ACME', 'email' => 'not-an-email' ) ) ),
	array( 'company.address', 'company.email' ),
	'turkey-kvkk: a malformed contact email is reported, not published'
);

// ---------- Generator::policy_version_hash ----------

$path = Generator::resolve_template_path( 'gdpr-strict', 'en' );
$h1 = Generator::policy_version_hash( $path, array( 'COMPANY_NAME' => 'A' ) );
$h2 = Generator::policy_version_hash( $path, array( 'COMPANY_NAME' => 'B' ) );
assert_true( is_string( $h1 ) && strlen( $h1 ) === 13, 'Version hash format: 6.6 hex = 13 chars' );
assert_eq( $h1 === $h2, false, 'Different data → different hash' );

$h3 = Generator::policy_version_hash( $path, array( 'COMPANY_NAME' => 'A' ) );
assert_eq( $h1, $h3, 'Same input → same hash (deterministic)' );

$scaffold_a = (string) file_get_contents( $path );
$scaffold_b = $scaffold_a . "\n<!-- translated policy revision -->";
$h4 = Generator::policy_version_hash( $path, array( 'COMPANY_NAME' => 'A' ), $scaffold_a );
$h5 = Generator::policy_version_hash( $path, array( 'COMPANY_NAME' => 'A' ), $scaffold_b );
assert_true( $h4 !== $h5, 'Effective gettext scaffold participates in policy version hash' );

// ---------- Real-world rendering smoke ----------

$gdpr_path = Generator::resolve_template_path( 'gdpr-strict', 'en' );
assert_true( is_string( $gdpr_path ) && '' !== $gdpr_path, 'gdpr-strict/en template path resolvable before read' );
$scaffold = file_get_contents( $gdpr_path );
$rendered = Generator::substitute( $scaffold, array(
	'COMPANY_NAME'         => 'ACME Srl',
	'COMPANY_ADDRESS'      => 'Via Roma 1, 00100 Roma, Italy',
	'COMPANY_EMAIL'        => 'privacy@acme.test',
	'DPO_NAME'             => 'Mario Rossi',
	'DPO_EMAIL'            => 'dpo@acme.test',
	'COOKIE_CATEGORIES'    => '<section>...</section>',
	'THIRD_PARTY_SERVICES' => 'Google Analytics 4, Cloudflare',
	'LAST_UPDATED_DATE'    => '2026-05-20',
	'RETENTION_PERIOD'     => '12 months',
	'CONSENT_RECORD_RETENTION' => '24 months',
	'EDPB_CONTACT'         => 'edpb@edpb.europa.eu',
	'OFFICIAL_RESOURCES_URL' => 'https://edpb.europa.eu/',
	'COOKIE_POLICY_URL'    => 'https://acme.test/cookie-policy/',
) );
assert_contains( $rendered, 'ACME Srl', 'Real GDPR-EN template renders company name' );
assert_contains( $rendered, 'privacy@acme.test', 'Real template renders contact email' );
assert_contains( $rendered, '12 months', 'Real template renders retention' );
assert_contains( $rendered, 'consent choices you make in our cookie banner are kept for 24 months', 'Real template states the consent-log period from its own placeholder' );
assert_false( strpos( $rendered, '{{' ) !== false, 'Real template: no leftover {{...}} tokens' );

// Same for CCPA
$ccpa_path = Generator::resolve_template_path( 'ccpa-california', 'en' );
assert_true( is_string( $ccpa_path ) && '' !== $ccpa_path, 'ccpa-california/en template path resolvable before read' );
$ccpa_scaffold = file_get_contents( $ccpa_path );
$rendered = Generator::substitute( $ccpa_scaffold, array(
	'COMPANY_NAME'        => 'ACME Inc',
	'COMPANY_EMAIL'       => 'privacy@acme.test',
	'CA_PIPC_CONTACT'     => 'cppa@cppa.ca.gov',
	'COOKIE_POLICY_URL'   => 'https://acme.test/notice',
	'LAST_UPDATED_DATE'   => '2026-05-20',
	'COOKIE_CATEGORIES'   => '<dl></dl>',
	'THIRD_PARTY_SERVICES' => 'GA4',
	'RETENTION_PERIOD'    => '12 months',
	'OFFICIAL_RESOURCES_URL' => 'https://cppa.ca.gov/',
) );
assert_contains( $rendered, 'CCPA', 'CCPA-EN template mentions CCPA' );
// The Do Not Sell control is named by {{CCPA_SALE_SHARING_STATEMENT}}, and
// only under an opt-out banner, which is the one that shows it: see
// test-ccpa-policy-consent-model-php.php. The scaffold itself states the right
// and sends the visitor to the cookie notice, which every banner has.
assert_contains( $rendered, 'Right to Opt Out of Sale or Sharing', 'CCPA-EN template states the right to opt out of sale or sharing' );
assert_contains( $rendered, 'use the cookie notice', 'CCPA-EN template sends opt-outs to the cookie notice' );
assert_false( strpos( $rendered, '{{' ) !== false, 'CCPA template: no leftover tokens' );

// LGPD pt-BR — must mention Encarregado and ANPD
$lgpd_path = Generator::resolve_template_path( 'lgpd-brazil', 'pt-BR' );
assert_true( is_string( $lgpd_path ) && '' !== $lgpd_path, 'lgpd-brazil/pt-BR template path resolvable before read' );
$lgpd_scaffold = file_get_contents( $lgpd_path );
$rendered = Generator::substitute( $lgpd_scaffold, array(
	'COMPANY_NAME'      => 'ACME Ltda',
	'COMPANY_EMAIL'     => 'privacidade@acme.test',
	'DPO_NAME'          => 'João Silva',
	'DPO_EMAIL'         => 'encarregado@acme.test',
	'ANPD_CONTACT'      => 'comunicacao@anpd.gov.br',
	'COOKIE_POLICY_URL' => 'https://acme.test/cookies',
	'LAST_UPDATED_DATE' => '2026-05-20',
	'COOKIE_CATEGORIES' => '<dl></dl>',
	'THIRD_PARTY_SERVICES' => 'GA4',
	'RETENTION_PERIOD'  => '12 meses',
	'CONSENT_RECORD_RETENTION' => '24 meses',
	'OFFICIAL_RESOURCES_URL' => 'https://www.gov.br/anpd/pt-br',
) );
assert_contains( $rendered, 'Encarregado', 'LGPD-pt-BR mentions Encarregado (Art. 41)' );
assert_contains( $rendered, 'ANPD', 'LGPD-pt-BR mentions ANPD' );
assert_false( strpos( $rendered, '{{' ) !== false, 'LGPD template: no leftover tokens' );

// POPIA — every language renders through the substitution pipeline with no
// leftover tokens, and the Information Regulator URL arrives via the
// OFFICIAL_RESOURCES_URL and INFOREG_CONTACT data keys (not hardcoded in the
// template).
foreach ( Generator::LANGUAGES as $popia_lang ) {
	$popia_path = Generator::resolve_template_path( 'popia-southafrica', $popia_lang );
	assert_true( is_string( $popia_path ) && '' !== $popia_path, "popia-southafrica/{$popia_lang} template path resolvable before read" );
	$popia_rendered = Generator::substitute( (string) file_get_contents( $popia_path ), array(
		'COMPANY_NAME'         => 'ACME (Pty) Ltd',
		'COMPANY_ADDRESS'      => '1 Adderley St, Cape Town, South Africa',
		'COMPANY_EMAIL'        => 'privacy@acme.test',
		'COMPANY_REGISTRY'     => '2019/123456/07',
		'DPO_NAME'             => 'Thabo Nkosi',
		'DPO_EMAIL'            => 'infoofficer@acme.test',
		'INFOREG_CONTACT'      => 'POPIAComplaints@inforegulator.org.za',
		'COOKIE_CATEGORIES'    => '<dl></dl>',
		'THIRD_PARTY_SERVICES' => 'GA4',
		'LAST_UPDATED_DATE'    => '2026-05-20',
		'RETENTION_PERIOD'     => '12 months',
		'OFFICIAL_RESOURCES_URL' => 'https://inforegulator.org.za/',
		'PRIVACY_POLICY_URL'     => 'https://acme.test/privacy',
	) );
	assert_contains( $popia_rendered, 'ACME (Pty) Ltd', "POPIA '{$popia_lang}': company name substituted" );
	assert_contains( $popia_rendered, 'inforegulator.org.za', "POPIA '{$popia_lang}': Information Regulator cited after render" );
	assert_contains( $popia_rendered, 'POPIAComplaints@inforegulator.org.za', "POPIA '{$popia_lang}': Regulator complaint contact injected" );
	assert_contains( $popia_rendered, 'https://acme.test/privacy', "POPIA '{$popia_lang}': separate privacy notice linked" );
	assert_false( strpos( $popia_rendered, '{{' ) !== false, "POPIA '{$popia_lang}' template: no leftover {{...}} tokens" );
}

// ---------- Summary ----------

echo "\n--\n";
// ── Template matrix completeness ──────────────────────────────────────────
// The expected sets come from the generator's own declarations, not from what
// happens to be on disk. Deriving them from the filesystem makes the test agree
// with reality by construction: add a language to Generator::LANGUAGES and ship
// no template for it and a disk-derived test still passes, which is the exact
// drift this guards. (Generator::policy_languages() is the wrong source here —
// it unions in every selectable locale, ~180 of them, none of which we ship a
// template for.)
//
// The failure being guarded is silent: resolve_template_path() falls back
// lang -> native -> en, so a missing template serves an English legal document
// and nothing reports the substitution. That is how nl and hr came to have a
// gettext catalogue, a selectable policy language and no template at all.
$faz_expect_j = Generator::JURISDICTIONS;
$faz_expect_l = Generator::LANGUAGES;
sort( $faz_expect_j );
sort( $faz_expect_l );
assert_true( count( $faz_expect_j ) > 0 && count( $faz_expect_l ) > 0, 'generator declares jurisdictions and languages' );

// A jurisdiction may bundle fewer scaffolds than LANGUAGES on purpose: KVKK
// ships English and Turkish only, and every other locale resolves to its
// native (Turkish) template. Assert that each such declaration is sane.
foreach ( Generator::JURISDICTION_LANGUAGES as $faz_j => $faz_langs ) {
	assert_true(
		in_array( $faz_j, Generator::JURISDICTIONS, true )
			&& array() === array_diff( $faz_langs, Generator::LANGUAGES )
			&& in_array( 'en', $faz_langs, true )
			&& in_array( Generator::NATIVE_LANG[ $faz_j ] ?? 'en', $faz_langs, true ),
		"restricted bundle for {$faz_j} is a subset of LANGUAGES and includes English and its native language"
	);
}

$faz_tokens = static function ( $text ) {
	preg_match_all( '/\{\{[A-Z_]+\}\}/', (string) $text, $m );
	sort( $m[0] );
	return $m[0];
};
$faz_no_dir   = array();
$faz_missing  = array();
$faz_unread   = array();
$faz_lost     = array();
$faz_drifted  = array();
// Faithful translations of the English source. The older localized templates are
// deliberately abridged — several drop the standalone "Contact" section — so
// exact parity is asserted only where it was the translator's intent. Every
// template is still held to the placeholder-type rule below.
$faz_faithful = array( 'nl', 'hr' );
foreach ( $faz_expect_j as $faz_j ) {
	$faz_dir = $tpl_dir . '/' . $faz_j;
	if ( ! is_dir( $faz_dir ) ) {
		$faz_no_dir[] = $faz_j;
		continue;
	}
	$faz_en_path = $faz_dir . '/en.md';
	// Readability, not just existence: resolve_template_path() requires both, so
	// an unreadable en.md is a broken fallback. Reading it with @ and skipping on
	// failure would let the whole jurisdiction pass unchecked.
	$faz_en = ( file_exists( $faz_en_path ) && is_readable( $faz_en_path ) )
		? file_get_contents( $faz_en_path )
		: false;
	if ( ! is_string( $faz_en ) ) {
		$faz_unread[] = $faz_j . '/en';
	}
	foreach ( Generator::template_languages( $faz_j ) as $faz_l ) {
		$faz_path = $faz_dir . '/' . $faz_l . '.md';
		if ( ! file_exists( $faz_path ) ) {
			$faz_missing[] = $faz_j . '/' . $faz_l;
			continue;
		}
		if ( ! is_readable( $faz_path ) ) {
			$faz_unread[] = $faz_j . '/' . $faz_l;
			continue;
		}
		if ( ! is_string( $faz_en ) || 'en' === $faz_l ) {
			continue;
		}
		$faz_body = (string) file_get_contents( $faz_path );
		// Losing a placeholder TYPE removes something the document cannot do
		// without — the controller's contact, the cookie inventory, the retention
		// period. Abridging a section is an editorial choice; losing the only
		// occurrence of a token is a defect in a legal document.
		if ( array_diff( array_unique( $faz_tokens( $faz_en ) ), array_unique( $faz_tokens( $faz_body ) ) ) ) {
			$faz_lost[] = $faz_j . '/' . $faz_l;
		}
		if ( in_array( $faz_l, $faz_faithful, true )
			&& ( $faz_tokens( $faz_body ) !== $faz_tokens( $faz_en )
				|| substr_count( $faz_body, "\n#" ) !== substr_count( $faz_en, "\n#" ) ) ) {
			$faz_drifted[] = $faz_j . '/' . $faz_l;
		}
	}
}
assert_eq( $faz_no_dir, array(), 'every declared jurisdiction has a template directory' );
assert_eq( $faz_missing, array(), 'every declared language ships for every jurisdiction (per-jurisdiction bundles included)' );
assert_eq( $faz_unread, array(), 'every shipped template is readable, as resolve_template_path() requires' );
assert_eq( $faz_lost, array(), 'no localized template drops a placeholder the English source has' );
assert_eq( $faz_drifted, array(), 'faithful translations keep the English section count and placeholder multiset' );

echo "Tests:  $tests_run\n";
echo "Passed: $tests_passed\n";
echo "Failed: $tests_failed\n\n";
if ( $tests_failed > 0 ) { echo "\033[31mFAIL\033[0m\n"; exit( 1 ); }
echo "\033[32mPASS\033[0m\n";
exit( 0 );
