<?php
/**
 * FAZ Cookie Manager — Languages Page
 *
 * @package FazCookie\Admin
 */

defined( 'ABSPATH' ) || exit;

// Load full language list from controller.
$lang_controller = \FazCookie\Admin\Modules\Languages\Includes\Controller::get_instance();
$all_languages   = $lang_controller->get_languages(); // [ 'English' => 'en', ... ]

// Flip so we get [ 'en' => 'English', ... ] for easier JS consumption.
$lang_map = array();
foreach ( $all_languages as $name => $code ) {
	$lang_map[ $code ] = $name;
}
?>
<div id="faz-languages">

	<div class="faz-card">
		<div class="faz-card-header">
			<h3><?php esc_html_e( 'Active Languages', 'faz-cookie-manager' ); ?></h3>
		</div>
		<div class="faz-card-body">

			<div class="faz-form-group">
				<label><?php esc_html_e( 'Selected Languages', 'faz-cookie-manager' ); ?></label>
				<div id="faz-lang-tags" class="faz-lang-tags">
					<!-- JS renders selected language tags here -->
				</div>
			</div>

			<div class="faz-form-group">
				<label><?php esc_html_e( 'Add Language', 'faz-cookie-manager' ); ?></label>
				<div class="faz-lang-search-wrap">
					<input type="text" class="faz-input" id="faz-lang-search" placeholder="<?php esc_attr_e( 'Search languages...', 'faz-cookie-manager' ); ?>" autocomplete="off">
					<div id="faz-lang-dropdown" class="faz-lang-dropdown"></div>
				</div>
				<div class="faz-help"><?php
					/* translators: %d: number of available languages */
					printf( esc_html__( 'Type to search from %d available languages.', 'faz-cookie-manager' ), count( $lang_map ) );
				?></div>
			</div>

			<div class="faz-form-group">
				<label><?php esc_html_e( 'Default Language', 'faz-cookie-manager' ); ?></label>
				<select class="faz-select" id="faz-default-lang" style="width:auto;max-width:300px;">
					<!-- JS populates from selected languages -->
				</select>
				<div class="faz-help"><?php esc_html_e( 'The language used when the visitor\'s browser language does not match any of the active languages above.', 'faz-cookie-manager' ); ?> <?php esc_html_e( 'With "The language of the page" below, it is used for pages whose language is not one of them.', 'faz-cookie-manager' ); ?></div>
			</div>

			<div class="faz-form-group">
				<label for="faz-lang-detection"><?php esc_html_e( 'Banner language follows', 'faz-cookie-manager' ); ?></label>
				<select class="faz-select" id="faz-lang-detection" style="width:auto;max-width:300px;">
					<option value="browser"><?php esc_html_e( 'The visitor\'s browser language', 'faz-cookie-manager' ); ?></option>
					<option value="page"><?php esc_html_e( 'The language of the page', 'faz-cookie-manager' ); ?></option>
				</select>
				<div class="faz-help"><?php esc_html_e( 'Choose "The language of the page" when your site is translated by a plugin that serves each language under its own address (for example /de/ or /it/) and is not WPML, Polylang, TranslatePress, Weglot or qTranslate. The banner and its privacy policy link then use the language set in the page\'s lang attribute; pages in a language not listed above use the default language. With one of those five plugins active the banner follows their language and this setting is ignored. With Cache Compatibility Mode on, a language that one of them passes only as a query parameter (qTranslate\'s ?lang= mode, WPML\'s language-parameter mode) cannot be read on a shared cached page, and the banner uses the default language there.', 'faz-cookie-manager' ); ?></div>
			</div>
		</div>
		<div class="faz-card-footer">
			<button class="faz-btn faz-btn-primary" id="faz-lang-save"><?php esc_html_e( 'Save Languages', 'faz-cookie-manager' ); ?></button>
		</div>
	</div>
</div>

<?php
// Pass the full ISO-code → language-name map to admin/assets/js/pages/
// languages.js via wp_add_inline_script() so the file complies with
// the WordPress.org "use wp_enqueue commands" guideline. The page-
// specific JS handle is registered in class-admin.php::enqueue_scripts().
wp_add_inline_script(
	'faz-page-languages',
	'window.fazAllLanguages = ' . wp_json_encode( $lang_map ) . ';',
	'before'
);
?>
