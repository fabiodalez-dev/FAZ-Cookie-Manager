<?php
/**
 * Class Api file.
 *
 * @package Settings
 */

namespace FazCookie\Admin\Modules\Settings\Api;

use WP_REST_Server;
use WP_REST_Request;
use WP_REST_Response;
use WP_Error;
use stdClass;
use FazCookie\Includes\Rest_Controller;
use FazCookie\Admin\Modules\Settings\Includes\Settings;
use FazCookie\Admin\Modules\Settings\Includes\Controller;
use FazCookie\Admin\Modules\Settings\Includes\Onboarding;
use FazCookie\Admin\Modules\Gcm\Includes\Gcm_Settings;
use FazCookie\Admin\Modules\Cookies\Api\Cookies_API;
use FazCookie\Admin\Modules\Cookies\Includes\Cookie;
use FazCookie\Includes\Notice;

if ( ! defined( 'ABSPATH' ) ) {
	exit; // Exit if accessed directly.
}

/**
 * Cookies API
 *
 * @class       Api
 * @version     3.0.0
 * @package     FazCookie
 */
class Api extends Rest_Controller {

	/**
	 * Endpoint namespace.
	 *
	 * @var string
	 */
	protected $namespace = 'faz/v1';
	/**
	 * Route base.
	 *
	 * @var string
	 */
	protected $rest_base = 'settings';

	/**
	 * Constructor
	 */
	public function __construct() {
		add_action( 'rest_api_init', array( $this, 'register_routes' ), 10 );
	}
	/**
	 * Register the routes for cookies.
	 *
	 * @return void
	 */
	public function register_routes() {
		register_rest_route( $this->namespace, '/' . $this->rest_base . '/pages', array(
			'methods'             => WP_REST_Server::READABLE,
			'callback'            => array( $this, 'search_pages' ),
			'permission_callback' => array( $this, 'get_items_permissions_check' ),
			'args'                => array(
				'search' => array( 'type' => 'string', 'required' => true, 'maxLength' => 100, 'sanitize_callback' => 'sanitize_text_field', 'validate_callback' => 'rest_validate_request_arg' ),
			),
		) );
		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base,
			array(
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( $this, 'get_items' ),
					'permission_callback' => array( $this, 'get_items_permissions_check' ),
					'args'                => $this->get_collection_params(),
				),
				array(
					'methods'             => WP_REST_Server::CREATABLE,
					'callback'            => array( $this, 'create_item' ),
					'permission_callback' => array( $this, 'create_item_permissions_check' ),
					'args'                => $this->get_endpoint_args_for_item_schema( WP_REST_Server::CREATABLE ),
				),
				'schema' => array( $this, 'get_public_item_schema' ),
			)
		);
		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base . '/notices/(?P<notice>[a-zA-Z0-9-_]+)',
			array(
				array(
					'methods'             => WP_REST_Server::CREATABLE,
					'callback'            => array( $this, 'update_notice' ),
					'permission_callback' => array( $this, 'create_item_permissions_check' ),
					'args'                => $this->get_collection_params(),
				),
			)
		);
		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base . '/reinstall',
			array(
				array(
					'methods'             => WP_REST_Server::CREATABLE,
					'callback'            => array( $this, 'install_missing_tables' ),
					'permission_callback' => array( $this, 'create_item_permissions_check' ),
					'args'                => $this->get_collection_params(),
				),
			)
		);
		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base . '/apply_filter',
			array(
				array(
					'methods'             => WP_REST_Server::CREATABLE,
					'callback'            => array( $this, 'apply_filter' ),
					'permission_callback' => array( $this, 'create_item_permissions_check' ),
					'args'                => $this->get_collection_params(),
				),
			)
		);
		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base . '/notices/pageviews_overage_notice',
			array(
				array(
					'methods'             => WP_REST_Server::CREATABLE,
					'callback'            => array( $this, 'dismiss_pageviews_overage_notice' ),
					'permission_callback' => array( $this, 'create_item_permissions_check' ),
					'args'                => $this->get_collection_params(),
				),
			)
		);
		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base . '/geolite2/update',
			array(
				array(
					'methods'             => WP_REST_Server::CREATABLE,
					'callback'            => array( $this, 'update_geolite2' ),
					'permission_callback' => array( $this, 'create_item_permissions_check' ),
				),
			)
		);
		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base . '/geolite2/status',
			array(
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( $this, 'geolite2_status' ),
					'permission_callback' => array( $this, 'get_items_permissions_check' ),
				),
			)
		);
		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base . '/geo-bootstrap/status',
			array(
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( $this, 'geo_bootstrap_status' ),
					'permission_callback' => array( $this, 'get_items_permissions_check' ),
				),
			)
		);
		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base . '/export',
			array(
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( $this, 'export_settings' ),
					'permission_callback' => array( $this, 'get_items_permissions_check' ),
				),
			)
		);
		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base . '/import',
			array(
				array(
					'methods'             => WP_REST_Server::CREATABLE,
					'callback'            => array( $this, 'import_settings' ),
					'permission_callback' => array( $this, 'create_item_permissions_check' ),
				),
			)
		);
		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base . '/withdrawal-link/verify',
			array(
				array(
					// CREATABLE, not READABLE: this performs outbound HTTP
					// requests and writes an option. A GET that does both would
					// be fetched by link prefetchers and cached by proxies.
					'methods'             => WP_REST_Server::CREATABLE,
					'callback'            => array( $this, 'verify_withdrawal_link' ),
					'permission_callback' => array( $this, 'create_item_permissions_check' ),
				),
			)
		);
		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base . '/invalidate-consents',
			array(
				array(
					'methods'             => WP_REST_Server::CREATABLE,
					'callback'            => array( $this, 'invalidate_consents' ),
					'permission_callback' => array( $this, 'create_item_permissions_check' ),
				),
			)
		);
		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base . '/onboarding',
			array(
				array(
					'methods'             => WP_REST_Server::CREATABLE,
					'callback'            => array( $this, 'complete_onboarding' ),
					'permission_callback' => array( $this, 'create_item_permissions_check' ),
					'args'                => array(
						'create_cookie_page' => array( 'type' => 'boolean', 'validate_callback' => 'rest_validate_request_arg' ),
						'law'              => array(
							'required'          => true,
							'type'              => 'string',
							'enum'              => Onboarding::LAWS,
							'sanitize_callback' => 'sanitize_key',
							'validate_callback' => 'rest_validate_request_arg',
						),
						// The optional step selections. Structural validation
						// happens at the REST boundary; the value-level
						// allowlists live in Onboarding::apply_options() and
						// Settings::sanitize, so nothing here is trusted alone.
						'language'         => array(
							'type'              => 'string',
							'sanitize_callback' => 'sanitize_text_field',
							'validate_callback' => 'rest_validate_request_arg',
						),
						'banner_control'   => array(
							'type'                 => 'object',
							'properties'           => array_fill_keys(
								Onboarding::BANNER_CONTROL_KEYS,
								array( 'type' => 'boolean' )
							),
							'additionalProperties' => false,
							'validate_callback'    => 'rest_validate_request_arg',
						),
						'gcm'              => array(
							'type'                 => 'object',
							'properties'           => array(
								'enabled' => array( 'type' => 'boolean' ),
							),
							'additionalProperties' => false,
							'validate_callback'    => 'rest_validate_request_arg',
						),
						'microsoft'        => array(
							'type'                 => 'object',
							'properties'           => array(
								'uet_consent_mode' => array( 'type' => 'boolean' ),
								'clarity_consent'  => array( 'type' => 'boolean' ),
							),
							'additionalProperties' => false,
							'validate_callback'    => 'rest_validate_request_arg',
						),
						'iab'              => array(
							'type'                 => 'object',
							'properties'           => array(
								'enabled'      => array( 'type' => 'boolean' ),
								'cmp_id'       => array( 'type' => 'integer', 'minimum' => 0, 'maximum' => 4095 ),
								'publisher_cc' => array( 'type' => 'string', 'pattern' => '^[A-Za-z]{0,2}$' ),
							),
							'additionalProperties' => false,
							'validate_callback'    => 'rest_validate_request_arg',
						),
						'geolocation'      => array(
							'type'                 => 'object',
							'properties'           => array(
								'geo_targeting'       => array( 'type' => 'boolean' ),
								'cache_geo_bootstrap' => array( 'type' => 'boolean' ),
								'target_regions'   => array(
									'type'  => 'array',
									'items' => array( 'type' => 'string', 'enum' => Onboarding::REGIONS ),
								),
								'default_behavior' => array( 'type' => 'string', 'enum' => array( 'show_banner', 'no_banner' ) ),
							),
							'additionalProperties' => false,
							'validate_callback'    => 'rest_validate_request_arg',
						),
						'payment_gateways' => array(
							// Map { gateway => bool } (canonical: explicit state of
							// every gateway the wizard showed) or legacy string list.
							//
							// The union type cannot express "known keys, boolean
							// values" on its own: `properties`/`additionalProperties`
							// only apply on the object branch, and rest_validate_request_arg
							// would wave through {"stripe":"banana"} or an unknown key,
							// each of which exempts a third-party SDK from pre-consent
							// blocking. The pair below enforces both shapes explicitly
							// and rejects anything else with a 400.
							'type'              => array( 'object', 'array' ),
							'validate_callback' => array( Onboarding::class, 'validate_payment_gateways' ),
							'sanitize_callback' => array( Onboarding::class, 'sanitize_payment_gateways' ),
						),
					),
				),
			)
		);
		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base . '/onboarding/recommendations',
			array(
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( $this, 'get_onboarding_recommendations' ),
					'permission_callback' => array( $this, 'create_item_permissions_check' ),
				),
			)
		);
	}

	/** Search published pages without exposing drafts or password-protected content. */
	public function search_pages( $request ) {
		$search = trim( (string) $request->get_param( 'search' ) );
		if ( strlen( $search ) < 2 ) {
			return rest_ensure_response( array() );
		}
		$query = new \WP_Query( array(
			'post_type' => 'page', 'post_status' => 'publish', 'has_password' => false,
			's' => $search, 'posts_per_page' => 10, 'no_found_rows' => true,
			'orderby' => 'title', 'order' => 'ASC',
		) );
		$pages = array();
		foreach ( $query->posts as $page ) {
			$pages[] = array( 'id' => $page->ID, 'title' => wp_strip_all_tags( get_the_title( $page ) ), 'url' => get_permalink( $page ) );
		}
		return rest_ensure_response( $pages );
	}

	/**
	 * Finish the guided setup wizard.
	 *
	 * Applies the chosen jurisdiction to the default banner (opt-in for GDPR,
	 * opt-out notice model for CCPA, the more-protective opt-in + US Do-Not-Sell
	 * entry point for "both"), re-asserts the accountability baseline (banner
	 * visible + consent logging), and persists the onboarding completion flags.
	 * All compliance-critical logic lives in the Onboarding helper so it can be
	 * unit-tested directly.
	 *
	 * When create_cookie_page is true, the cookie policy page is created and
	 * linked afterwards by Policy_Page::apply_to_setup(). That step is advisory:
	 * its failures come back in the response's `warning`, never as an error.
	 *
	 * @param WP_REST_Request $request Full details about the request.
	 * @return WP_Error|WP_REST_Response
	 */
	public function complete_onboarding( $request ) {
		$law = $request->get_param( 'law' );
		$law = is_scalar( $law ) ? sanitize_key( (string) $law ) : '';
		if ( ! in_array( $law, Onboarding::LAWS, true ) ) {
			return new WP_Error(
				'faz_invalid_onboarding_law',
				__( 'Choose a valid privacy law before finishing setup.', 'faz-cookie-manager' ),
				array( 'status' => 400 )
			);
		}

		$options = array();
		foreach ( array( 'language', 'banner_control', 'gcm', 'microsoft', 'iab', 'geolocation', 'payment_gateways' ) as $key ) {
			$value = $request->get_param( $key );
			if ( null !== $value ) {
				$options[ $key ] = $value;
			}
		}

		$onboarding = new Onboarding();
		$result     = $onboarding->finish( $law, $options );
		// The cookie-policy page is advisory: finish() errors are the only hard
		// failures. Everything the policy step cannot do is reported through
		// the result's warning, because the setup itself is already saved.
		if ( ! is_wp_error( $result ) && true === $request->get_param( 'create_cookie_page' ) ) {
			$result = \FazCookie\Admin\Modules\Settings\Includes\Policy_Page::apply_to_setup( $result, $options['language'] ?? '', $law );
		}

		return rest_ensure_response( $result );
	}

	/**
	 * Environment-aware wizard suggestions: detected cache plugin, Google tags,
	 * WooCommerce, payment gateways, and the site language. Read-only.
	 *
	 * @return \WP_REST_Response
	 */
	public function get_onboarding_recommendations() {
		$onboarding = new Onboarding();
		return rest_ensure_response( $onboarding->get_recommendations() );
	}
	/**
	 * Get a collection of items.
	 *
	 * @param WP_REST_Request $request Full details about the request.
	 * @return WP_Error|WP_REST_Response
	 */
	public function get_items( $request ) {
		$object = new Settings();
		$data   = $object->get();
		return rest_ensure_response( $data );
	}
	/**
	 * Create a single cookie or cookie category.
	 *
	 * @param WP_REST_Request $request Full details about the request.
	 * @return WP_Error|WP_REST_Response
	 */
	public function create_item( $request ) {
		$data    = $this->prepare_item_for_database( $request );
		$context = ! empty( $request['context'] ) ? $request['context'] : 'view';
		$data    = $this->add_additional_fields_to_object( $data, $request );
		$data    = $this->filter_response_by_context( $data, $context );
		return rest_ensure_response( $data );
	}

	/**
	 * Apply WordPress filter hook
	 *
	 * @param WP_REST_Request $request Full details about the request.
	 * @return WP_Error|WP_REST_Response
	 */
	public function apply_filter( $request ) {
		$filter_name = $request->get_param( 'filter_name' );
		$filter_data = $request->get_param( 'filter_data' );

		if ( empty( $filter_name ) ) {
			return new WP_Error( 'missing_filter_name', __( 'Filter name is required.', 'faz-cookie-manager' ), array( 'status' => 400 ) );
		}

		// Allowlist of permitted filter names to prevent arbitrary filter invocation.
		$allowed_filters = array(
			'faz_before_navigate',
			'faz_settings_update',
			'faz_banner_preview',
		);
		if ( ! in_array( $filter_name, $allowed_filters, true ) ) {
			return new WP_Error( 'invalid_filter_name', __( 'Filter name is not permitted.', 'faz-cookie-manager' ), array( 'status' => 403 ) );
		}

		// Sanitize filter data before passing to apply_filters.
		$filter_data = $this->sanitize_filter_data( $filter_data );

		// Apply the WordPress filter
		// phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.DynamicHooknameFound -- $filter_name is pre-validated above against an allowlist (the function returns a WP_Error 'invalid_filter_name' on any unmatched name); only known plugin filter names ever reach this line.
		$result = apply_filters( $filter_name, $filter_data );

		// If filter returns false, it means navigation should be prevented
		$response_data = array(
			'prevent_navigation' => ( $result === false ),
			'filter_result' => $result,
		);

		return rest_ensure_response( $response_data );
	}

	/**
	 * Recursively sanitize filter data before passing to apply_filters.
	 *
	 * @param mixed $data Raw filter data from the request.
	 * @return mixed Sanitized data.
	 */
	private function sanitize_filter_data( $data ) {
		if ( is_string( $data ) ) {
			return sanitize_text_field( $data );
		}
		if ( is_array( $data ) ) {
			return array_map( array( $this, 'sanitize_filter_data' ), $data );
		}
		if ( is_bool( $data ) ) {
			return $data;
		}
		if ( is_int( $data ) || is_float( $data ) ) {
			return $data;
		}
		// Null or unsupported types — return null.
		return null;
	}

	/**
	 * Normalize a notice-expiry integer without converting invalid input into a
	 * valid value. In particular, absint() would turn -1 into 1 before schema
	 * validation on runtimes that sanitize first.
	 *
	 * @param mixed $value Raw REST parameter.
	 * @return mixed Integer for decimal non-negative input; original value otherwise.
	 */
	public function sanitize_notice_expiry( $value ) {
		if ( is_int( $value ) ) {
			return $value;
		}
		if ( is_string( $value ) && preg_match( '/^\d+$/D', $value ) ) {
			return (int) $value;
		}
		return $value;
	}

	/**
	 * Dismiss the pageviews overage notice.
	 *
	 * @param WP_REST_Request $request Full details about the request.
	 * @return WP_Error|WP_REST_Response
	 */
	public function dismiss_pageviews_overage_notice( $request ) {
		// The route schema has already rejected malformed/negative values and
		// normalised the remaining value. Keep 0 as the permanent-dismissal
		// sentinel understood by Notice::dismiss().
		$expiry = $request->get_param( 'expiry' );
		$notice = Notice::get_instance();
		$notice->dismiss( 'pageviews_overage_notice', $expiry );
		return rest_ensure_response( array( 'success' => true ) );
	}

	/**
	 * Update the status of admin notices.
	 *
	 * @param object $request Request.
	 * @return WP_Error|WP_REST_Response
	 */
	public function update_notice( $request ) {
		$response = array( 'status' => false );
		$notice   = isset( $request['notice'] ) ? $request['notice'] : false;
		$expiry   = isset( $request['expiry'] ) ? $request['expiry'] : 0;
		if ( $notice ) {
			Notice::get_instance()->dismiss( $notice, $expiry );
			$response['status'] = true;
		}
		return rest_ensure_response( $response );
	}

	/**
	 * Update the status of admin notices.
	 *
	 * @param object $request Request.
	 * @return WP_Error|WP_REST_Response
	 */
	public function install_missing_tables( $request ) {
		$missing_tables = faz_missing_tables();
		if ( count( $missing_tables ) > 0 ) {
			do_action( 'faz_reinstall_tables' );
			do_action( 'faz_clear_cache' );
		}
		return rest_ensure_response( array( 'success' => true ) );
	}

	/**
	 * Format data to provide output to API
	 *
	 * @param object $object Object of the corresponding item Cookie or Cookie_Categories.
	 * @param array  $request Request params.
	 * @return array
	 */
	public function prepare_item_for_response( $object, $request ) {
		$context = ! empty( $request['context'] ) ? $request['context'] : 'view';
		$data    = $this->add_additional_fields_to_object( $object, $request );
		$data    = $this->filter_response_by_context( $data, $context );
		return rest_ensure_response( $data );
	}

	/**
	 * Prepare a single item for create or update.
	 *
	 * @param  WP_REST_Request $request Request object.
	 * @return stdClass
	 */
	public function prepare_item_for_database( $request ) {
		$clear = $request->get_param('clear');
		if ( is_null( $clear ) ) {
			$clear = true;
		} else {
			$clear = filter_var( $clear, FILTER_VALIDATE_BOOLEAN, FILTER_NULL_ON_FAILURE );
			// FILTER_NULL_ON_FAILURE hands back null for anything it cannot
			// read as a boolean. An unintelligible value must keep the safe
			// default (clear the caches), not become a third state that the
			// faz_after_update_settings listeners never anticipated.
			if ( is_null( $clear ) ) {
				$clear = true;
			}
		}
		$object     = new Settings();
		$data       = $object->get();

		// Merge JSON body directly into settings data.
		$json = $request->get_json_params();
		if ( ! empty( $json ) && is_array( $json ) ) {
			foreach ( $json as $key => $value ) {
				if ( isset( $data[ $key ] ) && is_array( $data[ $key ] ) && is_array( $value ) ) {
					$data[ $key ] = faz_merge_settings( $data[ $key ], $value );
				} else {
					$data[ $key ] = $value;
				}
			}
		}

		$object->update( $data, $clear );
		return $object->get();
	}

	/**
	 * Get the query params for collections.
	 *
	 * @return array
	 */
	public function get_collection_params() {
		return array(
			'context'  => $this->get_context_param( array( 'default' => 'view' ) ),
			'paged'    => array(
				'description'       => __( 'Current page of the collection.', 'faz-cookie-manager' ),
				'type'              => 'integer',
				'default'           => 1,
				'sanitize_callback' => 'absint',
				'validate_callback' => 'rest_validate_request_arg',
				'minimum'           => 1,
			),
			'per_page' => array(
				'description'       => __( 'Maximum number of items to be returned in result set.', 'faz-cookie-manager' ),
				'type'              => 'integer',
				'default'           => 10,
				'minimum'           => 1,
				'maximum'           => 100,
				'sanitize_callback' => 'absint',
				'validate_callback' => 'rest_validate_request_arg',
			),
			'search'   => array(
				'description'       => __( 'Limit results to those matching a string.', 'faz-cookie-manager' ),
				'type'              => 'string',
				'sanitize_callback' => 'sanitize_text_field',
				'validate_callback' => 'rest_validate_request_arg',
			),
			'force'    => array(
				'type'        => 'boolean',
				'description' => __( 'Force fetch data', 'faz-cookie-manager' ),
			),
			'expiry'   => array(
				'description'       => __( 'Notice dismissal duration in seconds; zero dismisses permanently.', 'faz-cookie-manager' ),
				'type'              => 'integer',
				'default'           => 0,
				'minimum'           => 0,
				'sanitize_callback' => array( $this, 'sanitize_notice_expiry' ),
				'validate_callback' => 'rest_validate_request_arg',
			),
		);
	}

	/**
	 * Get the Consent logs's schema, conforming to JSON Schema.
	 *
	 * @return array
	 */
	public function get_item_schema() {
		$schema = array(
			'$schema'    => 'http://json-schema.org/draft-04/schema#',
			'title'      => 'consentlogs',
			'type'       => 'object',
			'properties' => array(
				'id'           => array(
					'description' => __( 'Unique identifier for the resource.', 'faz-cookie-manager' ),
					'type'        => 'integer',
					'context'     => array( 'view' ),
					'readonly'    => true,
				),
				'api'          => array(
					'description' => __( 'Language.', 'faz-cookie-manager' ),
					'type'        => 'object',
					'context'     => array( 'view', 'edit' ),
				),
				'account'      => array(
					'description' => __( 'Language.', 'faz-cookie-manager' ),
					'type'        => 'object',
					'context'     => array( 'view', 'edit' ),
				),
				'consent_logs' => array(
					'description' => __( 'Language.', 'faz-cookie-manager' ),
					'type'        => 'object',
					'context'     => array( 'view', 'edit' ),
				),
				'languages'    => array(
					'description' => __( 'Language.', 'faz-cookie-manager' ),
					'type'        => 'object',
					'context'     => array( 'view', 'edit' ),
				),
				'onboarding'   => array(
					'description' => __( 'Language.', 'faz-cookie-manager' ),
					'type'        => 'object',
					'context'     => array( 'view', 'edit' ),
				),
				'banner_control' => array(
					'description' => __( 'Banner control settings.', 'faz-cookie-manager' ),
					'type'        => 'object',
					'context'     => array( 'view', 'edit' ),
				),
				'microsoft'    => array(
					'description' => __( 'Microsoft consent settings.', 'faz-cookie-manager' ),
					'type'        => 'object',
					'context'     => array( 'view', 'edit' ),
				),
				'scanner'      => array(
					'description' => __( 'Scanner settings.', 'faz-cookie-manager' ),
					'type'        => 'object',
					'context'     => array( 'view', 'edit' ),
				),
				'site_links'   => array(
					'description' => __( 'Linked sites settings.', 'faz-cookie-manager' ),
					'type'        => 'object',
					'context'     => array( 'view', 'edit' ),
				),
				'iab'          => array(
					'description' => __( 'IAB TCF settings.', 'faz-cookie-manager' ),
					'type'        => 'object',
					'context'     => array( 'view', 'edit' ),
				),
			),
		);

		return $this->add_additional_fields_schema( $schema );
	}

	/**
	 * Download/update the MaxMind GeoLite2 database.
	 *
	 * @param WP_REST_Request $request Request with 'license_key' param.
	 * @return WP_Error|WP_REST_Response
	 */
	public function update_geolite2( $request ) {
		$settings    = new Settings();
		$license_key = $request->get_param( 'license_key' );
		$license_key = is_scalar( $license_key ) ? trim( sanitize_text_field( (string) $license_key ) ) : '';
		if ( '' === $license_key ) {
			// Try from saved settings.
			$saved_key   = $settings->get( 'geolocation', 'maxmind_license_key' );
			$license_key = is_scalar( $saved_key ) ? trim( sanitize_text_field( (string) $saved_key ) ) : '';
		}
		if ( '' === $license_key ) {
			return new \WP_Error( 'missing_license_key', __( 'A MaxMind license key is required.', 'faz-cookie-manager' ), array( 'status' => 400 ) );
		}

		// Edition choice ('country' | 'city'). Download and activate first; only
		// persist the choice after success so a failed switch cannot leave the
		// settings pointing at a database that was never installed.
		$edition_param = $request->get_param( 'edition' );
		$edition_param = is_scalar( $edition_param ) ? strtolower( trim( (string) $edition_param ) ) : '';
		$edition_id    = null;
		if ( 'city' === $edition_param || 'country' === $edition_param ) {
			$edition_id = ( 'city' === $edition_param ) ? 'GeoLite2-City' : 'GeoLite2-Country';
		}

		$result = \FazCookie\Includes\Geolocation::download_database( $license_key, $edition_id );
		if ( is_wp_error( $result ) ) {
			return $result;
		}

		if ( null !== $edition_id ) {
			$all = $settings->get();
			if ( ! is_array( $all ) ) {
				$all = array();
			}
			if ( ! isset( $all['geolocation'] ) || ! is_array( $all['geolocation'] ) ) {
				$all['geolocation'] = array();
			}
			$all['geolocation']['geolite2_edition'] = $edition_param;
			$settings->update( $all );
		}

		$info = \FazCookie\Includes\Geolocation::get_database_info();
		return rest_ensure_response(
			array(
				'success'  => true,
				'database' => $info,
			)
		);
	}

	/**
	 * Get GeoLite2 database status.
	 *
	 * @return WP_REST_Response
	 */
	public function geolite2_status() {
		$info = \FazCookie\Includes\Geolocation::get_database_info();
		return rest_ensure_response(
			array(
				'installed' => ! empty( $info ),
				'database'  => $info,
			)
		);
	}

	/**
	 * Report whether the cache-safe jurisdiction bootstrap is actually usable.
	 *
	 * The saved checkbox expresses intent; Frontend owns the authoritative
	 * readiness gate. Returning its exact reason prevents the UI from claiming
	 * that pages are cacheable while an unsupported output dimension has safely
	 * kept the no-cache veto in place.
	 *
	 * @return WP_REST_Response
	 */
	public function geo_bootstrap_status() {
		$status = class_exists( '\\FazCookie\\Frontend\\Frontend' )
			? \FazCookie\Frontend\Frontend::get_geo_bootstrap_status( ( new Settings() )->get() )
			: array( 'requested' => true, 'active' => false, 'reason' => 'missing_strict_ruleset' );

		$messages = array(
			'ready'                  => __( 'Active: pages use one strict GDPR shell, then resolve the live jurisdiction before the banner mounts or optional scripts can run.', 'faz-cookie-manager' ),
			'disabled'               => __( 'Off: while jurisdiction enforcement is active, country-dependent pages bypass the full-page cache.', 'faz-cookie-manager' ),
			'enforcement_disabled'   => __( 'Unavailable because jurisdiction enforcement is off. The active banner law applies to every visitor instead.', 'faz-cookie-manager' ),
			'country_language'       => __( 'Safe fallback: country-based language selection still changes server output, so these pages bypass the full-page cache.', 'faz-cookie-manager' ),
			'iab'                    => __( 'Safe fallback: IAB TCF output is not yet represented by the bootstrap payload, so these pages bypass the full-page cache.', 'faz-cookie-manager' ),
			'no_banner'              => __( 'Safe fallback: hiding the banner outside target regions changes server output, so these pages bypass the full-page cache.', 'faz-cookie-manager' ),
			'country_banners'        => __( 'Safe fallback: one or more banners target specific countries, so these pages bypass the full-page cache.', 'faz-cookie-manager' ),
			'custom_output'          => __( 'Safe fallback: a custom integration declared country-dependent output, so these pages bypass the full-page cache.', 'faz-cookie-manager' ),
			'missing_gdpr_banner'    => __( 'Safe fallback: no active banner applies to every visitor, so there is nothing to build the strict shell from and these pages bypass the full-page cache.', 'faz-cookie-manager' ),
			'missing_strict_ruleset' => __( 'Safe fallback: the strict GDPR ruleset could not be loaded, so these pages bypass the full-page cache.', 'faz-cookie-manager' ),
		);
		$reason            = isset( $status['reason'] ) ? (string) $status['reason'] : 'missing_strict_ruleset';
		$status['message'] = isset( $messages[ $reason ] ) ? $messages[ $reason ] : $messages['missing_strict_ruleset'];
		$status['level']   = ! empty( $status['active'] ) ? 'success' : ( ! empty( $status['requested'] ) ? 'warning' : 'info' );

		return rest_ensure_response( $status );
	}

	/**
	 * Export all plugin settings, banners, categories, and cookies as JSON.
	 *
	 * Consent logs, pageview data, and sensitive API keys are excluded.
	 *
	 * @param WP_REST_Request $request Full details about the request.
	 * @return WP_REST_Response|WP_Error
	 */
	public function export_settings( $request ) {
		global $wpdb;

		// The file says its cookie and category text is in the clean form
		// (text_unslashed), so the rows read below must be. The migration runs
		// first; until it has completed the export is refused, as the import is:
		// rows it converted before failing to record the flag are clean, and a
		// file marked otherwise would be unslashed a second time on import.
		if ( ! \FazCookie\Includes\Store::ensure_text_unslashed() ) {
			return new WP_Error( 'faz_text_migration_pending', __( 'The cookie texts are being upgraded. Please try again in a minute.', 'faz-cookie-manager' ), array( 'status' => 503 ) );
		}

		$settings     = get_option( 'faz_settings' );
		$gcm_settings = get_option( 'faz_gcm_settings' );

		// Strip sensitive data from the export.
		if ( is_array( $settings ) && isset( $settings['geolocation']['maxmind_license_key'] ) ) {
			$settings['geolocation']['maxmind_license_key'] = '';
		}

		// Banners.
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching,WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- Settings export endpoint; $wpdb->prefix + literal plugin table, no user input. Export is one-shot — caching irrelevant.
		$banners = $wpdb->get_results(
			"SELECT * FROM {$wpdb->prefix}faz_banners",
			ARRAY_A
		);
		if ( is_array( $banners ) ) {
			foreach ( $banners as &$banner ) {
				if ( isset( $banner['settings'] ) ) {
					$banner['settings'] = json_decode( $banner['settings'], true );
				}
				if ( isset( $banner['contents'] ) ) {
					$banner['contents'] = json_decode( $banner['contents'], true );
				}
			}
			unset( $banner );
		}

		// Cookie categories.
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching,WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- Settings export endpoint; $wpdb->prefix + literal plugin table, no user input.
		$categories = $wpdb->get_results(
			"SELECT * FROM {$wpdb->prefix}faz_cookie_categories",
			ARRAY_A
		);
		if ( is_array( $categories ) ) {
			foreach ( $categories as &$cat ) {
				if ( isset( $cat['name'] ) ) {
					$cat['name'] = json_decode( $cat['name'], true );
				}
				if ( isset( $cat['description'] ) ) {
					$cat['description'] = json_decode( $cat['description'], true );
				}
				if ( isset( $cat['meta'] ) ) {
					$decoded = json_decode( $cat['meta'], true );
					$cat['meta'] = ( null !== $decoded ) ? $decoded : $cat['meta'];
				}
			}
			unset( $cat );
		}

		// Cookies — decode JSON fields so they export as structured data
		// (matching categories above) and avoid double-encoding on re-import.
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching,WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- Settings export endpoint; $wpdb->prefix + literal plugin table, no user input.
		$cookies = $wpdb->get_results(
			"SELECT * FROM {$wpdb->prefix}faz_cookies",
			ARRAY_A
		);
		if ( is_array( $cookies ) ) {
			foreach ( $cookies as &$ck ) {
				if ( isset( $ck['description'] ) ) {
					$decoded = json_decode( $ck['description'], true );
					$ck['description'] = ( null !== $decoded ) ? $decoded : $ck['description'];
				}
				if ( isset( $ck['meta'] ) ) {
					$decoded = json_decode( $ck['meta'], true );
					$ck['meta'] = ( null !== $decoded ) ? $decoded : $ck['meta'];
				}
			}
			unset( $ck );
		}

		$export = array(
			'plugin'       => 'faz-cookie-manager',
			'version'      => FAZ_VERSION,
			'exported_at'  => current_time( 'c' ),
			'site_url'     => home_url(),
			'settings'     => $settings,
			'gcm_settings' => $gcm_settings,
			'banners'      => $banners ? $banners : array(),
			'categories'   => $categories ? $categories : array(),
			'cookies'      => $cookies ? $cookies : array(),
			// Whether the cookie and category text above is stored without the legacy
			// slashes (see Store::TEXT_UNSLASHED_OPTION). The import reads it to
			// unslash a file written by an older version.
			'text_unslashed' => true,
		);

		return rest_ensure_response( $export );
	}

	/**
	 * Import plugin settings, banners, categories, and cookies from JSON.
	 *
	 * @param WP_REST_Request $request Full details about the request.
	 * @return WP_Error|WP_REST_Response
	 */
	public function import_settings( $request ) {
		global $wpdb;

		$data = $request->get_json_params();

		// Validate export file identifier.
		if ( empty( $data['plugin'] ) || 'faz-cookie-manager' !== $data['plugin'] ) {
			return new WP_Error( 'invalid_export', __( 'Invalid export file.', 'faz-cookie-manager' ), array( 'status' => 400 ) );
		}

		$imported = array();

		// Files exported before the slashing fix carry the cookie and category
		// text as the old setters stored it ("It\'s"); a file marked
		// text_unslashed is already clean. The site's own rows must be in the
		// clean form before either is written: the one-time migration strips a
		// level of slashes from every row, so a clean file imported ahead of it
		// would lose a real backslash. It is run here if it is still pending,
		// and the import is refused while it cannot complete.
		if ( ! \FazCookie\Includes\Store::ensure_text_unslashed() ) {
			return new WP_Error( 'faz_text_migration_pending', __( 'The cookie texts are being upgraded. Please try again in a minute.', 'faz-cookie-manager' ), array( 'status' => 503 ) );
		}
		// A pre-fix file is unslashed on the way in, once; a marked one is not
		// (that would eat a real backslash).
		$unslash_text = empty( $data['text_unslashed'] );
		$text_column  = static function ( $value ) use ( $unslash_text ) {
			return $unslash_text ? \FazCookie\Includes\Store::unslash_text_column( $value ) : $value;
		};

		// --- Settings ---
		if ( ! empty( $data['settings'] ) && is_array( $data['settings'] ) ) {
			// Preserve the current MaxMind key when the export has it stripped.
			$current = get_option( 'faz_settings' );
			if (
				empty( $data['settings']['geolocation']['maxmind_license_key'] )
				&& is_array( $current )
				&& ! empty( $current['geolocation']['maxmind_license_key'] )
			) {
				$data['settings']['geolocation']['maxmind_license_key'] = $current['geolocation']['maxmind_license_key'];
			}
			// Use Settings::update() for sanitization, cache clearing, and hooks.
			$settings_obj = new Settings();
			$settings_obj->update( $data['settings'] );
			$imported[] = 'settings';
		}

		// --- GCM Settings ---
		if ( ! empty( $data['gcm_settings'] ) && is_array( $data['gcm_settings'] ) ) {
			// Use Gcm_Settings::update() for sanitization and hooks.
			$gcm_obj = new Gcm_Settings();
			$gcm_obj->update( $data['gcm_settings'] );
			$imported[] = 'gcm_settings';
		}

		// --- Banners ---
		if ( ! empty( $data['banners'] ) && is_array( $data['banners'] ) ) {
			$table = $wpdb->prefix . 'faz_banners';
			$wpdb->query( 'START TRANSACTION' ); // phpcs:ignore WordPress.DB.DirectDatabaseQuery
			$banner_failed = false;
			foreach ( $data['banners'] as $banner ) {
				$banner_id = absint( $banner['banner_id'] ?? 0 );
				if ( ! $banner_id ) {
					continue;
				}
				// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching,WordPress.DB.PreparedSQL.InterpolatedNotPrepared,PluginCheck.Security.DirectDB.UnescapedDBParameter -- $table is plugin-prefix; $banner_id absint()-ed and bound via prepare(%d). Existence probe inside the import transaction — caching would mask the just-imported state.
				$existing = $wpdb->get_var( $wpdb->prepare(
					"SELECT banner_id FROM {$table} WHERE banner_id = %d", // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
					$banner_id
				) );

				// Sanitize banner contents — strip dangerous HTML from all text
				// values to prevent stored XSS via crafted import files.
				// Decoded first: a column sent as a JSON string would otherwise
				// reach the sanitizers as one opaque string whose \u003c
				// escapes hide the markup from kses.
				$safe_contents = $this->sanitize_banner_contents( $this->decode_json_import( $banner['contents'] ?? array() ) );
				$safe_settings = $this->sanitize_banner_settings( $this->decode_json_import( $banner['settings'] ?? array() ) );

				$row = array(
					'banner_id'      => $banner_id,
					'name'           => sanitize_text_field( $banner['name'] ?? '' ),
					'slug'           => sanitize_text_field( $banner['slug'] ?? '' ),
					'status'         => absint( $banner['status'] ?? 0 ),
					'settings'       => $this->encode_json_column( $safe_settings, array() ),
					'banner_default' => absint( $banner['banner_default'] ?? 0 ),
					'contents'       => $this->encode_json_column( $safe_contents, array() ),
				);

				if ( $existing ) {
					$result = $wpdb->update( $table, $row, array( 'banner_id' => $banner_id ) ); // phpcs:ignore WordPress.DB.DirectDatabaseQuery
				} else {
					$result = $wpdb->insert( $table, $row ); // phpcs:ignore WordPress.DB.DirectDatabaseQuery
				}
				if ( false === $result ) {
					$banner_failed = true;
					break;
				}
			}
			if ( $banner_failed ) {
				$wpdb->query( 'ROLLBACK' ); // phpcs:ignore WordPress.DB.DirectDatabaseQuery
				return new WP_Error( 'import_banners_failed', __( 'Failed to import banners. Transaction rolled back.', 'faz-cookie-manager' ), array( 'status' => 500 ) );
			}
			$wpdb->query( 'COMMIT' ); // phpcs:ignore WordPress.DB.DirectDatabaseQuery
			// Clear banner cache (base + language variants) so the template is regenerated.
			faz_clear_banner_template_cache();
			$imported[] = 'banners';
		}

		// --- Categories ---
		// `! empty()` (not `isset() && is_array()`): an EMPTY array must NOT
		// enter this branch. The branch starts by `DELETE FROM` the whole
		// categories table and then re-inserts from the payload, so an empty
		// (malformed / partial) "categories": [] would wipe every category and
		// insert nothing — silent data loss. An import that genuinely wants to
		// clear categories is not a real use case (the defaults always exist),
		// so skipping the destructive replace on an empty set is the safe choice.
		if ( ! empty( $data['categories'] ) && is_array( $data['categories'] ) ) {
			$table = $wpdb->prefix . 'faz_cookie_categories';
			$wpdb->query( 'START TRANSACTION' ); // phpcs:ignore WordPress.DB.DirectDatabaseQuery
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching,WordPress.DB.PreparedSQL.InterpolatedNotPrepared,PluginCheck.Security.DirectDB.UnescapedDBParameter -- $table is $wpdb->prefix + literal "faz_cookie_categories"; full-table TRUNCATE-equivalent used to replace the categories table with the imported set, inside an explicit transaction.
			$wpdb->query( "DELETE FROM {$table}" );
			$cat_failed = false;
			foreach ( $data['categories'] as $cat ) {
				// Capability-aware sanitisation of meta blobs: callers without
				// unfiltered_html (e.g. multisite site-admins, WP-CLI run as
				// non-super-admin) cannot smuggle opt_in_script /
				// opt_out_script through the import payload. This is the
				// single source of truth shared with the REST per-field
				// gate and the bulk_update endpoint.
				$cat_meta = array_key_exists( 'meta', $cat ) ? Cookies_API::sanitize_meta_for_current_user( $cat['meta'] ) : null;
				$result   = $wpdb->insert( $table, array( // phpcs:ignore WordPress.DB.DirectDatabaseQuery
					'category_id'        => absint( $cat['category_id'] ?? 0 ),
					'name'               => $this->encode_json_column( $this->sanitize_import_text( $text_column( $cat['name'] ?? null ) ), array() ),
					'slug'               => sanitize_text_field( $cat['slug'] ?? '' ),
					'description'        => $this->encode_json_column( $this->sanitize_import_text( $text_column( $cat['description'] ?? null ) ), array() ),
					'prior_consent'      => absint( $cat['prior_consent'] ?? 0 ),
					'visibility'         => absint( $cat['visibility'] ?? 1 ),
					'priority'           => absint( $cat['priority'] ?? 0 ),
					'sell_personal_data' => absint( $cat['sell_personal_data'] ?? 1 ),
					'share_personal_data' => absint( $cat['share_personal_data'] ?? 1 ),
					'meta'               => array_key_exists( 'meta', $cat ) ? $this->encode_json_column( $cat_meta, array() ) : null,
				) );
				if ( false === $result ) {
					$cat_failed = true;
					break;
				}
			}
			if ( $cat_failed ) {
				$wpdb->query( 'ROLLBACK' ); // phpcs:ignore WordPress.DB.DirectDatabaseQuery
				return new WP_Error( 'import_categories_failed', __( 'Failed to import categories. Transaction rolled back.', 'faz-cookie-manager' ), array( 'status' => 500 ) );
			}
			$wpdb->query( 'COMMIT' ); // phpcs:ignore WordPress.DB.DirectDatabaseQuery
			// Invalidate category cache.
			do_action( 'faz_after_update_cookie_category' );
			$imported[] = 'categories';
		}

		// --- Cookies ---
		// `! empty()` for the same data-loss reason as the categories branch:
		// the branch `DELETE FROM` the whole cookies table before re-inserting,
		// so an empty "cookies": [] must not enter it and wipe the inventory.
		if ( ! empty( $data['cookies'] ) && is_array( $data['cookies'] ) ) {
			$table = $wpdb->prefix . 'faz_cookies';
			$wpdb->query( 'START TRANSACTION' ); // phpcs:ignore WordPress.DB.DirectDatabaseQuery
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching,WordPress.DB.PreparedSQL.InterpolatedNotPrepared,PluginCheck.Security.DirectDB.UnescapedDBParameter -- $table is $wpdb->prefix + literal "faz_cookies"; full-table replace inside an explicit transaction for the import.
			$wpdb->query( "DELETE FROM {$table}" );
			$cookie_failed = false;
			foreach ( $data['cookies'] as $cookie ) {
				// Capability-aware meta sanitisation — see categories branch
				// above. opt_in_script / opt_out_script are stripped when the
				// importing user lacks unfiltered_html, closing the stored-XSS
				// surface F040 identified.
				$cookie_meta = array_key_exists( 'meta', $cookie ) ? Cookies_API::sanitize_meta_for_current_user( $cookie['meta'] ) : null;
				$result      = $wpdb->insert( $table, array( // phpcs:ignore WordPress.DB.DirectDatabaseQuery
					'cookie_id'   => absint( $cookie['cookie_id'] ?? 0 ),
					'name'        => 'cookie' === Cookie::storage_kind_of_row( $cookie ) ? sanitize_text_field( $cookie['name'] ?? '' ) : faz_sanitize_storage_key( $cookie['name'] ?? '' ),
					'slug'        => sanitize_text_field( $cookie['slug'] ?? '' ),
					'description' => $this->encode_json_column( $this->sanitize_import_text( $text_column( $cookie['description'] ?? null ) ), '' ),
					'duration'    => sanitize_text_field( $text_column( $cookie['duration'] ?? '' ) ),
					'domain'      => sanitize_text_field( $cookie['domain'] ?? '' ),
					'category'    => absint( $cookie['category'] ?? 0 ),
					'type'        => sanitize_text_field( $cookie['type'] ?? '' ),
					'discovered'  => absint( $cookie['discovered'] ?? 0 ),
					'url_pattern' => sanitize_text_field( $cookie['url_pattern'] ?? '' ),
					'meta'        => array_key_exists( 'meta', $cookie ) ? $this->encode_json_column( $cookie_meta, array() ) : null,
				) );
				if ( false === $result ) {
					$cookie_failed = true;
					break;
				}
			}
			if ( $cookie_failed ) {
				$wpdb->query( 'ROLLBACK' ); // phpcs:ignore WordPress.DB.DirectDatabaseQuery
				return new WP_Error( 'import_cookies_failed', __( 'Failed to import cookies. Transaction rolled back.', 'faz-cookie-manager' ), array( 'status' => 500 ) );
			}
			$wpdb->query( 'COMMIT' ); // phpcs:ignore WordPress.DB.DirectDatabaseQuery
			// Invalidate cookie cache.
			do_action( 'faz_after_update_cookie' );
			$imported[] = 'cookies';
		}

		// Clear the banner template cache — settings changes (e.g. consent
		// forwarding, GCM) can affect the rendered template.
		if ( ! empty( $imported ) ) {
			faz_clear_banner_template_cache();
		}

		return rest_ensure_response( array(
			'success'  => true,
			'imported' => $imported,
		) );
	}

	/**
	 * Check whether a persistent withdrawal link is present on the site.
	 *
	 * Fetches the site's own pages as an anonymous visitor and looks for the
	 * marker every FAZ preference-reopening control carries. The reason this
	 * exists at all: a footer link is a legitimate way to satisfy a rule set's
	 * standing-withdrawal requirement, but unlike the floating widget the
	 * plugin does not render it and so cannot otherwise know it is there. An
	 * administrator's assurance is not evidence; a fetch is.
	 *
	 * @param WP_REST_Request $request Full details about the request.
	 * @return WP_REST_Response
	 */
	public function verify_withdrawal_link( $request ) {
		unset( $request );

		\FazCookie\Includes\Withdrawal_Path::verify();
		$state = \FazCookie\Includes\Withdrawal_Path::state();

		$messages = array(
			'marker_on_every_page' => __( 'Found a consent-preferences link on every page checked. You can now choose the footer link as the withdrawal route.', 'faz-cookie-manager' ),
			'marker_missing'       => __( 'No consent-preferences link was found on at least one of the pages checked. Add the shortcode to a part of your template that appears on every page — a footer widget area or block template — and check again.', 'faz-cookie-manager' ),
			'request_failed'       => __( 'Could not load your own pages to check them. This is usually a loopback restriction, a firewall, or HTTP authentication on a staging site — it says nothing about your link. Fix the connection or keep using the floating widget.', 'faz-cookie-manager' ),
			'no_urls'             => __( 'No published page was found to check.', 'faz-cookie-manager' ),
		);
		$message = isset( $messages[ $state['reason'] ] )
			? $messages[ $state['reason'] ]
			: sprintf(
				/* translators: %s: HTTP status code returned by the site. */
				__( 'A page returned HTTP %s instead of loading, so the check could not be completed.', 'faz-cookie-manager' ),
				preg_replace( '/[^0-9]/', '', $state['reason'] )
			);

		return rest_ensure_response(
			array(
				'verified' => ( 'verified' === $state['status'] ),
				'state'    => $state,
				'message'  => $message,
			)
		);
	}

	/**
	 * Invalidate all stored visitor consents by bumping the consent revision.
	 *
	 * Visitors whose stored cookie carries a revision lower than the new value
	 * will be treated as not having consented yet, and the banner will be
	 * shown again on their next page load. Existing scripts already loaded
	 * on the current page are not affected.
	 *
	 * @param WP_REST_Request $request Full details about the request.
	 * @return WP_REST_Response
	 */
	public function invalidate_consents( $request ) {
		$settings_obj = new Settings();
		$general      = $settings_obj->get( 'general' );
		$current      = isset( $general['consent_revision'] ) ? absint( $general['consent_revision'] ) : 1;
		$next         = max( 1, $current + 1 );

		$all                                = $settings_obj->get();
		$all['general']['consent_revision'] = $next;
		$settings_obj->update( $all );

		// Re-read the persisted revision: Settings::sanitize_option('consent_revision')
		// caps the value at 999999, so the stored revision can be lower than what
		// we computed above when the counter is approaching the ceiling. The API
		// must report what was actually saved, not what we tried to save.
		$persisted = $settings_obj->get( 'general' );
		$saved     = isset( $persisted['consent_revision'] ) ? absint( $persisted['consent_revision'] ) : 1;

		// Clear banner template cache so any frontend data depending on the
		// revision is regenerated on next request.
		if ( function_exists( 'faz_clear_banner_template_cache' ) ) {
			faz_clear_banner_template_cache();
		}

		return rest_ensure_response(
			array(
				'success'          => true,
				'consent_revision' => $saved,
			)
		);
	}

	/**
	 * Encode a value for storage in a JSON column without re-encoding
	 * values that were exported as strings.
	 *
	 * The export endpoint decodes JSON fields (categories.name, cookies.meta,
	 * etc.) into native arrays/objects, but legacy exports — and third-party
	 * export tooling — may pass them back through as already-encoded JSON
	 * strings. Blindly calling `wp_json_encode()` on a string re-wraps it
	 * (`"[]"` becomes `"\"[]\""`, then `"\"\\\"[]\\\"\""`, etc.). Under
	 * repeated import/export round-trips the string doubles every cycle
	 * until it hits the MEDIUMTEXT / MEDIUMBLOB ceiling (16 MB), which
	 * then makes every cache-population `SELECT *` from that table return
	 * ~100 MB of payload — the exact path that produced a 40 GB debug.log
	 * for one of our users.
	 *
	 * Contract:
	 *   - array/object → json_encode it.
	 *   - string that is valid JSON → keep as-is.
	 *   - string that is NOT valid JSON → json_encode it (new storage).
	 *   - empty/null → json_encode of the provided default.
	 *
	 * @param mixed $value   Raw import payload fragment for a JSON column.
	 * @param mixed $default Value to substitute when `$value` is null.
	 * @return string|null JSON string ready for insertion, or null when the
	 *                    caller explicitly wants a NULL column value.
	 */
	private function encode_json_column( $value, $default = array() ) {
		if ( null === $value ) {
			return null;
		}
		if ( is_string( $value ) ) {
			if ( '' === $value ) {
				return wp_json_encode( $default );
			}
			json_decode( $value, true );
			if ( JSON_ERROR_NONE === json_last_error() ) {
				return $value;
			}
			return wp_json_encode( $value );
		}
		return wp_json_encode( $value );
	}

	/**
	 * Unwrap the JSON-string layers of an imported column value.
	 *
	 * Exports carry the JSON columns decoded, but older exports and other
	 * tools pass them back as JSON text, sometimes more than once. Every
	 * layer is unwrapped (bounded) so the sanitizers see the real strings.
	 * A value that is not JSON is returned unchanged.
	 *
	 * @param mixed $value Raw import fragment.
	 * @return mixed
	 */
	private function decode_json_import( $value ) {
		for ( $depth = 0; is_string( $value ) && '' !== $value && $depth < 4; $depth++ ) {
			$decoded = json_decode( $value, true );
			if ( null === $decoded || JSON_ERROR_NONE !== json_last_error() ) {
				break;
			}
			$value = $decoded;
		}
		return $value;
	}

	/**
	 * Sanitise an imported multilingual text column (category name and
	 * description, cookie description) at import time.
	 *
	 * The read-time getters run wp_kses_post() as well, but a reader that
	 * takes the raw column (a shortcode, a third-party query) should not
	 * depend on that: the value is stored already filtered. Same filter as
	 * the getters, so nothing an administrator can type is lost.
	 *
	 * @param mixed $value Raw import fragment ({lang: text}, JSON text or a string).
	 * @return mixed Sanitised value, null when it was null.
	 */
	private function sanitize_import_text( $value ) {
		if ( null === $value ) {
			return null;
		}
		$value = $this->decode_json_import( $value );
		if ( is_string( $value ) ) {
			return wp_kses_post( $value );
		}
		if ( is_array( $value ) ) {
			$clean = array();
			foreach ( $value as $key => $item ) {
				if ( is_string( $item ) ) {
					$clean[ $key ] = wp_kses_post( $item );
				} elseif ( is_array( $item ) ) {
					$clean[ $key ] = $this->sanitize_import_text( $item );
				} elseif ( is_bool( $item ) || is_int( $item ) || is_float( $item ) ) {
					$clean[ $key ] = $item;
				}
			}
			return $clean;
		}
		if ( is_bool( $value ) || is_int( $value ) || is_float( $value ) ) {
			return $value;
		}
		return null;
	}

	/**
	 * Recursively sanitize banner contents to prevent stored XSS.
	 *
	 * Applies wp_kses_post() to all string values (titles, descriptions,
	 * button labels) while preserving the nested array structure.
	 *
	 * @param mixed $contents Raw banner contents from import.
	 * @return mixed Sanitized contents.
	 */
	private function sanitize_banner_contents( $contents ) {
		if ( is_string( $contents ) ) {
			return wp_kses_post( $contents );
		}
		if ( is_array( $contents ) ) {
			return array_map( array( $this, 'sanitize_banner_contents' ), $contents );
		}
		if ( is_bool( $contents ) || is_int( $contents ) || is_float( $contents ) ) {
			return $contents;
		}
		return null;
	}

	/**
	 * Recursively sanitize banner settings (styles, config).
	 *
	 * Validates CSS property values against an allowlist of safe patterns
	 * and sanitizes all other string values with sanitize_text_field().
	 *
	 * @param mixed $settings Raw banner settings from import.
	 * @return mixed Sanitized settings.
	 */
	private function sanitize_banner_settings( $settings ) {
		if ( is_string( $settings ) ) {
			return sanitize_text_field( $settings );
		}
		if ( is_array( $settings ) ) {
			return array_map( array( $this, 'sanitize_banner_settings' ), $settings );
		}
		if ( is_bool( $settings ) || is_int( $settings ) || is_float( $settings ) ) {
			return $settings;
		}
		return null;
	}

} // End the class.
