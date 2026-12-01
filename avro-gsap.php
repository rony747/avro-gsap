<?php
/**
 * Plugin Name:       Avro GSAP Motion
 * Plugin URI:        https://github.com/avro/avro-gsap
 * Description:       Adds a "GSAP Motion" panel (Content tab) to every Bricks Builder element: presets, from/to animations, ScrollTrigger, hover/click triggers, SplitText, stagger, timelines and more. Powered by GSAP 3.15.
 * Version:           2.2.0
 * Requires at least: 6.0
 * Requires PHP:      7.4
 * Author:            Avro
 * License:           GPL-2.0-or-later
 * License URI:       https://www.gnu.org/licenses/gpl-2.0.html
 * Text Domain:       avro-gsap
 *
 * @package Avro_GSAP
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

define( 'AVRO_GSAP_VERSION', '2.2.0' );
define( 'AVRO_GSAP_GSAP_VERSION', '3.15.1' );
// Bricks version the builder panel was last verified against (it hooks into
// the builder's internal Vue state, which can change between Bricks releases).
define( 'AVRO_GSAP_TESTED_BRICKS', '2.5' );
define( 'AVRO_GSAP_FILE', __FILE__ );
define( 'AVRO_GSAP_PATH', plugin_dir_path( __FILE__ ) );
define( 'AVRO_GSAP_URL', plugin_dir_url( __FILE__ ) );

/**
 * Element setting key that stores the whole animation config (one object).
 * Bricks keeps unknown setting keys untouched, and nothing is rendered from
 * it when this plugin is inactive, so the layout is never affected.
 */
define( 'AVRO_GSAP_SETTING', 'avro_motion' );

require_once AVRO_GSAP_PATH . 'includes/class-avro-gsap-config.php';
require_once AVRO_GSAP_PATH . 'includes/class-avro-gsap-classes.php';
require_once AVRO_GSAP_PATH . 'includes/class-avro-gsap-controls.php';
require_once AVRO_GSAP_PATH . 'includes/class-avro-gsap-settings.php';
require_once AVRO_GSAP_PATH . 'includes/class-avro-gsap-assets.php';
require_once AVRO_GSAP_PATH . 'includes/class-avro-gsap-frontend.php';
require_once AVRO_GSAP_PATH . 'includes/class-avro-gsap-builder.php';

/**
 * Plugin bootstrap: wires the builder controls, settings, assets, frontend
 * output and builder integration.
 */
final class Avro_GSAP {

	/**
	 * Singleton instance.
	 *
	 * @var Avro_GSAP|null
	 */
	private static $instance = null;

	/**
	 * Get the singleton instance.
	 *
	 * @return Avro_GSAP
	 */
	public static function instance() {
		if ( null === self::$instance ) {
			self::$instance = new self();
		}

		return self::$instance;
	}

	/**
	 * Register hooks. Controls must be registered at plugin load time.
	 */
	private function __construct() {
		// MUST run at plugin load time (before Bricks applies 'bricks/builder/elements'
		// on 'init' priority 10) so the builder picks up the "GSAP Motion" group.
		Avro_GSAP_Controls::early_init();

		add_action( 'init', [ $this, 'boot' ], 20 );
		add_action( 'admin_notices', [ $this, 'bricks_missing_notice' ] );

		Avro_GSAP_Settings::instance();
	}

	/**
	 * Start the runtime parts once Bricks is known to be active (init:20).
	 *
	 * @return void
	 */
	public function boot() {
		if ( ! self::bricks_active() ) {
			return;
		}

		Avro_GSAP_Assets::instance();
		Avro_GSAP_Frontend::instance();
		Avro_GSAP_Builder::instance();
		Avro_GSAP_Classes::instance();
	}

	/**
	 * Whether the Bricks theme (or a child theme of it) is active.
	 *
	 * @return bool
	 */
	public static function bricks_active() {
		$theme = wp_get_theme();

		$is_bricks = ( 'bricks' === $theme->get_template() ) || defined( 'BRICKS_VERSION' );

		return $is_bricks && class_exists( '\Bricks\Elements' );
	}

	/**
	 * Admin notice when Bricks is not active (plugin stays idle).
	 *
	 * @return void
	 */
	public function bricks_missing_notice() {
		if ( ! current_user_can( 'activate_plugins' ) || self::bricks_active() ) {
			return;
		}

		echo '<div class="notice notice-warning"><p>';
		echo esc_html__( 'Avro GSAP Motion requires the Bricks Builder theme to be active. The plugin is currently idle.', 'avro-gsap' );
		echo '</p></div>';
	}
}

Avro_GSAP::instance();
