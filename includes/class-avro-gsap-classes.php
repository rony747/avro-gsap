<?php
/**
 * Class animations: one animation shared by every element that has a
 * Bricks global class (e.g. all ".card" elements).
 *
 * Stored in the plugin's own option (class id => editable config), never in
 * Bricks' global class data, so Bricks' class saving can't drop it. An
 * element's own animation (even one switched off) always wins over its
 * classes.
 *
 * @package Avro_GSAP
 */

defined( 'ABSPATH' ) || exit;

/**
 * Storage, frontend lookup and builder AJAX for class animations.
 */
class Avro_GSAP_Classes {

	const OPTION = 'avro_gsap_class_motion';

	const MAX_CLASSES = 500;

	/**
	 * Singleton instance.
	 *
	 * @var Avro_GSAP_Classes|null
	 */
	private static $instance = null;

	/**
	 * Request cache of the stored map.
	 *
	 * @var array|null
	 */
	private static $map = null;

	/**
	 * Get the singleton instance.
	 *
	 * @return Avro_GSAP_Classes
	 */
	public static function instance() {
		if ( null === self::$instance ) {
			self::$instance = new self();
		}

		return self::$instance;
	}

	/**
	 * Register hooks.
	 */
	private function __construct() {
		add_action( 'wp_ajax_avro_motion_class', [ $this, 'ajax' ] );
	}

	/**
	 * Class id => editable config (well-formed entries only).
	 *
	 * @return array
	 */
	public static function get_map() {
		if ( null !== self::$map ) {
			return self::$map;
		}

		$raw = get_option( self::OPTION, [] );
		$map = [];

		if ( is_array( $raw ) ) {
			foreach ( $raw as $id => $config ) {
				if ( is_string( $id ) && self::valid_id( $id ) && is_array( $config ) ) {
					$map[ $id ] = $config;
				}
			}
		}

		self::$map = $map;

		return $map;
	}

	/**
	 * Raw config of the first animated global class of an element, or null.
	 *
	 * @param array $settings Element settings.
	 * @return array|null
	 */
	public static function config_for_settings( $settings ) {
		if ( empty( $settings['_cssGlobalClasses'] ) || ! is_array( $settings['_cssGlobalClasses'] ) ) {
			return null;
		}

		$map = self::get_map();

		if ( ! $map ) {
			return null;
		}

		foreach ( $settings['_cssGlobalClasses'] as $class_id ) {
			if ( is_string( $class_id ) && isset( $map[ $class_id ] ) && ! empty( $map[ $class_id ]['on'] ) ) {
				return $map[ $class_id ];
			}
		}

		return null;
	}

	/**
	 * Bricks global class ids are short alphanumeric strings.
	 *
	 * @param string $id Class id.
	 * @return bool
	 */
	private static function valid_id( $id ) {
		return (bool) preg_match( '/^[A-Za-z0-9_-]{1,32}$/', $id );
	}

	/**
	 * Whether a global class with this id exists.
	 *
	 * @param string $id Class id.
	 * @return bool
	 */
	private static function class_exists_in_bricks( $id ) {
		$classes = get_option( defined( 'BRICKS_DB_GLOBAL_CLASSES' ) ? BRICKS_DB_GLOBAL_CLASSES : 'bricks_global_classes', [] );

		foreach ( (array) $classes as $class ) {
			if ( is_array( $class ) && isset( $class['id'] ) && $class['id'] === $id ) {
				return true;
			}
		}

		return false;
	}

	/**
	 * Builder access plus Bricks' "Edit global classes" permission: a class
	 * animation changes every element with that class, site-wide.
	 *
	 * @return bool
	 */
	public static function current_user_can_edit() {
		if ( class_exists( '\Bricks\Capabilities' ) && method_exists( '\Bricks\Capabilities', 'current_user_can_use_builder' ) ) {
			if ( ! \Bricks\Capabilities::current_user_can_use_builder() ) {
				return false;
			}
		} elseif ( ! current_user_can( 'edit_posts' ) ) {
			return false;
		}

		if ( class_exists( '\Bricks\Builder_Permissions' ) && method_exists( '\Bricks\Builder_Permissions', 'user_has_permission' ) ) {
			return (bool) \Bricks\Builder_Permissions::user_has_permission( 'edit_global_classes' );
		}

		return current_user_can( 'edit_theme_options' );
	}

	/**
	 * AJAX: save / delete one class animation. Returns the updated map.
	 *
	 * @return void
	 */
	public function ajax() {
		check_ajax_referer( 'avro_motion_class', 'nonce' );

		if ( ! self::current_user_can_edit() ) {
			wp_send_json_error( [ 'message' => 'forbidden' ], 403 );
		}

		if ( ! isset( $_SERVER['REQUEST_METHOD'] ) || 'POST' !== strtoupper( sanitize_text_field( wp_unslash( $_SERVER['REQUEST_METHOD'] ) ) ) ) {
			wp_send_json_error( [ 'message' => 'method_not_allowed' ], 405 );
		}

		$op = isset( $_POST['op'] ) && is_string( $_POST['op'] ) ? sanitize_key( wp_unslash( $_POST['op'] ) ) : '';
		$id = isset( $_POST['classId'] ) && is_string( $_POST['classId'] ) ? sanitize_text_field( wp_unslash( $_POST['classId'] ) ) : '';

		if ( ! in_array( $op, [ 'save', 'delete' ], true ) || ! self::valid_id( $id ) ) {
			wp_send_json_error( [ 'message' => 'invalid' ], 400 );
		}

		$map = self::get_map();

		if ( 'save' === $op ) {
			if ( ! self::class_exists_in_bricks( $id ) ) {
				wp_send_json_error( [ 'message' => 'unknown_class' ], 404 );
			}

			$raw    = isset( $_POST['config'] ) && is_string( $_POST['config'] ) ? wp_unslash( $_POST['config'] ) : ''; // phpcs:ignore WordPress.Security.ValidatedSanitizedInput.InputNotSanitized -- JSON: size-limited, decoded and rebuilt from an allowlist.
			$config = Avro_GSAP_Config::decode_editable( $raw );

			if ( null === $config ) {
				wp_send_json_error( [ 'message' => 'invalid' ], 400 );
			}

			if ( ! isset( $map[ $id ] ) && count( $map ) >= self::MAX_CLASSES ) {
				wp_send_json_error( [ 'message' => 'too_many' ], 400 );
			}

			$map[ $id ] = $config;
		} else {
			unset( $map[ $id ] );
		}

		// Autoloaded: the frontend reads it on every page that renders classes.
		update_option( self::OPTION, $map, true );
		self::$map = $map;

		wp_send_json_success( $map );
	}
}
