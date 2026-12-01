<?php
/**
 * Builder integration: loads the Motion tab UI in the builder window, the
 * engine + all GSAP plugins in the canvas iframe (for live previews), and
 * stores the site-wide Motion Library.
 *
 * @package Avro_GSAP
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Builder integration and the site-wide Motion Library (AJAX).
 */
class Avro_GSAP_Builder {

	const LIBRARY_OPTION = 'avro_gsap_library';

	const MAX_CONFIG_BYTES = 65536;

	/**
	 * Top-level keys of the editable config shape (see AGENTS.md data model).
	 */
	const CONFIG_KEYS = [ 'v', 'on', 'preset', 'method', 'from', 'to', 'duration', 'delay', 'ease', 'target', 'split', 'trigger', 'scroll', 'hover', 'click', 'stagger', 'adv', 'tl', 'resp' ];

	/**
	 * Allowlist the top-level keys of a library config and drop unsafe
	 * property rows (the builder applies library items to elements as-is).
	 *
	 * @param array $config Decoded config.
	 * @return array
	 */
	private static function clean_config( $config ) {
		$config = array_intersect_key( $config, array_flip( self::CONFIG_KEYS ) );

		$clean_rows = function ( $rows ) {
			if ( ! is_array( $rows ) ) {
				return [];
			}

			return array_values(
				array_filter(
					$rows,
					function ( $row ) {
						return is_array( $row ) && isset( $row['p'] ) && is_string( $row['p'] ) && ! Avro_GSAP_Config::is_unsafe_prop( $row['p'] );
					}
				)
			);
		};

		foreach ( [ 'from', 'to' ] as $side ) {
			if ( isset( $config[ $side ] ) ) {
				$config[ $side ] = $clean_rows( $config[ $side ] );
			}
		}

		if ( isset( $config['tl']['steps'] ) && is_array( $config['tl']['steps'] ) ) {
			foreach ( $config['tl']['steps'] as $i => $step ) {
				if ( ! is_array( $step ) ) {
					unset( $config['tl']['steps'][ $i ] );
					continue;
				}

				foreach ( [ 'from', 'to' ] as $side ) {
					if ( isset( $step[ $side ] ) ) {
						$config['tl']['steps'][ $i ][ $side ] = $clean_rows( $step[ $side ] );
					}
				}
			}

			$config['tl']['steps'] = array_values( $config['tl']['steps'] );
		}

		return $config;
	}

	/**
	 * Singleton instance.
	 *
	 * @var Avro_GSAP_Builder|null
	 */
	private static $instance = null;

	/**
	 * Get the singleton instance.
	 *
	 * @return Avro_GSAP_Builder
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
		add_action( 'wp_enqueue_scripts', [ $this, 'enqueue' ], 20 );
		add_action( 'wp_ajax_avro_motion_library', [ $this, 'ajax_library' ] );
	}

	/**
	 * Whether the current user may use the Bricks builder.
	 *
	 * @return bool
	 */
	private static function can_edit() {
		if ( class_exists( '\Bricks\Capabilities' ) && method_exists( '\Bricks\Capabilities', 'current_user_can_use_builder' ) ) {
			return \Bricks\Capabilities::current_user_can_use_builder();
		}

		return current_user_can( 'edit_posts' );
	}

	/**
	 * Load the engine in the canvas iframe and the Motion panel in the builder.
	 *
	 * @return void
	 */
	public function enqueue() {
		// Canvas iframe: engine + every plugin, so any animation can be previewed.
		if ( function_exists( 'bricks_is_builder_iframe' ) && bricks_is_builder_iframe() ) {
			Avro_GSAP_Assets::enqueue( Avro_GSAP_Assets::PLUGINS );
			return;
		}

		if ( ! function_exists( 'bricks_is_builder_main' ) || ! bricks_is_builder_main() ) {
			return;
		}

		wp_enqueue_style( 'avro-motion-builder', AVRO_GSAP_URL . 'assets/css/builder.css', [], AVRO_GSAP_VERSION );
		// The engine is loaded here too (it does not auto-run in the builder):
		// the UI reuses its compile() for code generation + timeline maths and
		// gsap.parseEase() for the ease curve preview.
		wp_enqueue_script( 'avro-motion-builder', AVRO_GSAP_URL . 'assets/js/builder.js', [ 'avro-motion' ], AVRO_GSAP_VERSION, true );

		wp_add_inline_script(
			'avro-motion-builder',
			'window.AvroMotionBuilder=' . wp_json_encode(
				[
					'ajax'    => admin_url( 'admin-ajax.php' ),
					'nonce'   => wp_create_nonce( 'avro_motion_library' ),
					'setting' => AVRO_GSAP_SETTING,
					'version' => AVRO_GSAP_VERSION,
					'bricks'  => defined( 'BRICKS_VERSION' ) ? BRICKS_VERSION : '',
					'tested'  => AVRO_GSAP_TESTED_BRICKS,
					'runtime' => Avro_GSAP_Assets::runtime_data(),
					'library' => self::get_library(),
				]
			) . ';',
			'before'
		);
	}

	/**
	 * Well-formed Motion Library items (stored data is treated as untrusted).
	 *
	 * @return array
	 */
	private static function get_library() {
		$lib = get_option( self::LIBRARY_OPTION, [] );

		if ( ! is_array( $lib ) ) {
			return [];
		}

		// Treat stored data as untrusted: keep well-formed items only.
		return array_values(
			array_filter(
				$lib,
				function ( $item ) {
					return is_array( $item ) && isset( $item['id'], $item['name'], $item['config'] )
						&& is_string( $item['id'] ) && is_string( $item['name'] ) && is_array( $item['config'] );
				}
			)
		);
	}

	/**
	 * Motion Library: list / save / delete user presets (site-wide).
	 */
	public function ajax_library() {
		check_ajax_referer( 'avro_motion_library', 'nonce' );

		if ( ! self::can_edit() ) {
			wp_send_json_error( [ 'message' => 'forbidden' ], 403 );
		}

		// State-changing requests only over POST (nonce in a GET URL leaks via logs/referrers).
		if ( ! isset( $_SERVER['REQUEST_METHOD'] ) || 'POST' !== strtoupper( sanitize_text_field( wp_unslash( $_SERVER['REQUEST_METHOD'] ) ) ) ) {
			wp_send_json_error( [ 'message' => 'method_not_allowed' ], 405 );
		}

		$op  = isset( $_POST['op'] ) && is_string( $_POST['op'] ) ? sanitize_key( wp_unslash( $_POST['op'] ) ) : 'list';
		$lib = self::get_library();

		if ( ! in_array( $op, [ 'list', 'save', 'delete' ], true ) ) {
			wp_send_json_error( [ 'message' => 'invalid' ], 400 );
		}

		if ( 'save' === $op ) {
			$name = isset( $_POST['name'] ) && is_string( $_POST['name'] ) ? sanitize_text_field( wp_unslash( $_POST['name'] ) ) : '';
			$raw  = isset( $_POST['config'] ) && is_string( $_POST['config'] ) ? wp_unslash( $_POST['config'] ) : ''; // phpcs:ignore WordPress.Security.ValidatedSanitizedInput.InputNotSanitized -- JSON: size-limited, decoded and rebuilt from an allowlist below.

			// Bounded payload + name (the option is autoloaded into every builder session).
			if ( '' === $name || strlen( $name ) > 100 || '' === $raw || strlen( $raw ) > self::MAX_CONFIG_BYTES ) {
				wp_send_json_error( [ 'message' => 'invalid' ], 400 );
			}

			$config = json_decode( $raw, true, 8 );

			if ( ! is_array( $config ) || ! Avro_GSAP_Config::sanitize( $config + [ 'on' => true ] ) ) {
				wp_send_json_error( [ 'message' => 'invalid' ], 400 );
			}

			// Store only known top-level keys, with unsafe property rows removed.
			$config = self::clean_config( $config );

			$lib = array_values(
				array_filter(
					$lib,
					function ( $item ) use ( $name ) {
						return $item['name'] !== $name;
					}
				)
			);

			$lib[] = [
				'id'     => 'u' . substr( md5( $name . microtime() ), 0, 8 ),
				'name'   => $name,
				'config' => $config,
			];

			update_option( self::LIBRARY_OPTION, array_slice( $lib, -200 ), false );
		} elseif ( 'delete' === $op ) {
			$id  = isset( $_POST['id'] ) ? sanitize_key( wp_unslash( $_POST['id'] ) ) : '';
			$lib = array_values(
				array_filter(
					$lib,
					function ( $item ) use ( $id ) {
						return $item['id'] !== $id;
					}
				)
			);

			update_option( self::LIBRARY_OPTION, $lib, false );
		}

		wp_send_json_success( self::get_library() );
	}
}
