<?php
/**
 * Script/style registration shared by the frontend and the builder canvas.
 *
 * @package Avro_GSAP
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Registers GSAP, its plugins and the engine; shared by frontend and builder.
 */
class Avro_GSAP_Assets {

	/**
	 * GSAP plugins bundled in assets/js/vendor (file name => global name).
	 */
	const PLUGINS = [ 'ScrollTrigger', 'SplitText', 'TextPlugin', 'ScrambleTextPlugin', 'DrawSVGPlugin', 'CustomEase' ];

	/**
	 * Singleton instance.
	 *
	 * @var Avro_GSAP_Assets|null
	 */
	private static $instance = null;

	/**
	 * Get the singleton instance.
	 *
	 * @return Avro_GSAP_Assets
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
		add_action( 'wp_enqueue_scripts', [ $this, 'register' ], 5 );
	}

	/**
	 * Script handle of a bundled GSAP plugin.
	 *
	 * @param string $plugin Plugin name, e.g. ScrollTrigger.
	 * @return string
	 */
	public static function handle( $plugin ) {
		return 'avro-gsap-' . strtolower( $plugin );
	}

	/**
	 * Register (not enqueue) all scripts; they are enqueued only when used.
	 *
	 * @return void
	 */
	public function register() {
		$load_gsap = (bool) Avro_GSAP_Settings::get( 'load_gsap' );
		$core_deps = [];

		// Footer + defer (WP 6.3+; older versions read the array as in_footer = true).
		// The engine only needs the parsed DOM, so nothing blocks rendering.
		$args = [
			'in_footer' => true,
			'strategy'  => 'defer',
		];

		if ( $load_gsap ) {
			wp_register_script( 'avro-gsap-core', AVRO_GSAP_URL . 'assets/js/vendor/gsap.min.js', [], AVRO_GSAP_GSAP_VERSION, $args );
			$core_deps = [ 'avro-gsap-core' ];
		}

		foreach ( self::PLUGINS as $plugin ) {
			if ( $load_gsap ) {
				wp_register_script( self::handle( $plugin ), AVRO_GSAP_URL . 'assets/js/vendor/' . $plugin . '.min.js', $core_deps, AVRO_GSAP_GSAP_VERSION, $args );
			} else {
				// GSAP is provided by someone else: keep the handles valid but empty.
				wp_register_script( self::handle( $plugin ), false, [], AVRO_GSAP_GSAP_VERSION, true );
			}
		}

		wp_register_script( 'avro-motion', AVRO_GSAP_URL . 'assets/js/avro-motion.js', $core_deps, AVRO_GSAP_VERSION, $args );

		wp_add_inline_script( 'avro-motion', 'window.AvroMotionData=' . wp_json_encode( self::runtime_data() ) . ';', 'before' );
	}

	/**
	 * Data the engine needs at runtime (breakpoints for responsive toggles).
	 */
	public static function runtime_data() {
		$bps          = [];
		$mobile_first = false;

		if ( class_exists( '\Bricks\Breakpoints' ) ) {
			$list = \Bricks\Breakpoints::get_breakpoints();

			foreach ( (array) $list as $bp ) {
				if ( empty( $bp['key'] ) || empty( $bp['width'] ) ) {
					continue;
				}

				$bps[] = [
					'key'   => $bp['key'],
					'label' => isset( $bp['label'] ) ? $bp['label'] : $bp['key'],
					'width' => (int) $bp['width'],
				];
			}

			$mobile_first = ! empty( \Bricks\Breakpoints::$is_mobile_first );
		}

		return [
			'version'       => AVRO_GSAP_VERSION,
			'bps'           => $bps,
			'mobileFirst'   => $mobile_first,
			'reducedMotion' => (bool) Avro_GSAP_Settings::get( 'reduced_motion' ),
		];
	}

	/**
	 * Enqueue the engine plus the given plugins.
	 *
	 * @param string[] $plugins Plugin names.
	 */
	public static function enqueue( $plugins ) {
		foreach ( array_intersect( self::PLUGINS, $plugins ) as $plugin ) {
			wp_enqueue_script( self::handle( $plugin ) );
		}

		wp_enqueue_script( 'avro-motion' );
	}
}
