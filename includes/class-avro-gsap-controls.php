<?php
/**
 * Registers the "GSAP Motion" control group (Content tab) on every Bricks
 * element. It holds one info control whose HTML is the mount point for the
 * Motion panel (assets/js/builder.js). The animation itself is stored in
 * settings[AVRO_GSAP_SETTING] by that panel.
 *
 * Registration timing (learned in v1): 'bricks/builder/elements' is applied
 * on init priority 10, so the filter must be added at plugin load time.
 *
 * @package Avro_GSAP
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Adds the "GSAP Motion" control group to every Bricks element.
 */
class Avro_GSAP_Controls {

	const GROUP   = 'avro_motion';
	const CONTROL = 'avro_motion_ui';

	/**
	 * Singleton instance.
	 *
	 * @var Avro_GSAP_Controls|null
	 */
	private static $instance = null;

	/**
	 * Element names that already have per-name filters.
	 *
	 * @var array
	 */
	private $filter_names = [];

	/**
	 * Get the singleton instance.
	 *
	 * @return Avro_GSAP_Controls
	 */
	public static function instance() {
		if ( null === self::$instance ) {
			self::$instance = new self();
		}

		return self::$instance;
	}

	/**
	 * Must run BEFORE Bricks applies 'bricks/builder/elements' (init:10).
	 */
	public static function early_init() {
		add_filter( 'bricks/builder/elements', [ __CLASS__, 'on_builder_elements' ] );
		self::instance();
	}

	/**
	 * Register hooks for elements registered later.
	 */
	private function __construct() {
		// Elements registered between init and 'wp' (where they are instantiated).
		add_action( 'bricks/load_elements/before', [ $this, 'register_filters_for_registry' ] );

		// Safety net for elements instantiated before our filters existed.
		add_action( 'bricks/load_elements/after', [ $this, 'patch_registry' ] );
	}

	/**
	 * Filter 'bricks/builder/elements': add our filters for every element.
	 *
	 * @param array $element_names Element names.
	 * @return array
	 */
	public static function on_builder_elements( $element_names ) {
		self::instance()->register_element_filters( $element_names );

		return $element_names;
	}

	/**
	 * Add the control group / controls filters for each element name once.
	 *
	 * @param array $element_names Element names.
	 * @return void
	 */
	public function register_element_filters( $element_names ) {
		if ( ! is_array( $element_names ) ) {
			return;
		}

		foreach ( $element_names as $element_name ) {
			if ( isset( $this->filter_names[ $element_name ] ) ) {
				continue;
			}

			$this->filter_names[ $element_name ] = true;

			add_filter( "bricks/elements/{$element_name}/control_groups", [ $this, 'add_control_group' ] );
			add_filter( "bricks/elements/{$element_name}/controls", [ $this, 'add_controls' ] );
		}
	}

	/**
	 * Add filters for every element in the Bricks registry.
	 *
	 * @return void
	 */
	public function register_filters_for_registry() {
		if ( ! class_exists( '\Bricks\Elements' ) || empty( \Bricks\Elements::$elements ) ) {
			return;
		}

		$this->register_element_filters( array_keys( \Bricks\Elements::$elements ) );
	}

	/**
	 * Safety net: add controls to elements instantiated before our filters.
	 *
	 * @return void
	 */
	public function patch_registry() {
		if ( ! class_exists( '\Bricks\Elements' ) || empty( \Bricks\Elements::$elements ) ) {
			return;
		}

		foreach ( \Bricks\Elements::$elements as $element_name => $element ) {
			if ( empty( $element['controls'] ) || isset( $element['controls'][ self::CONTROL ] ) ) {
				continue;
			}

			\Bricks\Elements::$elements[ $element_name ]['controls'] = $this->add_controls( $element['controls'] );

			$groups = isset( $element['controlGroups'] ) ? $element['controlGroups'] : [];
			\Bricks\Elements::$elements[ $element_name ]['controlGroups'] = $this->add_control_group( $groups );
		}
	}

	/**
	 * Add the "GSAP Motion" group (Content tab).
	 *
	 * @param array $control_groups Control groups.
	 * @return array
	 */
	public function add_control_group( $control_groups ) {
		if ( ! is_array( $control_groups ) ) {
			$control_groups = [];
		}

		$control_groups[ self::GROUP ] = [
			'title' => esc_html__( 'GSAP Motion', 'avro-gsap' ),
			'tab'   => 'content',
		];

		return $control_groups;
	}

	/**
	 * Add the hidden config control and the panel mount point.
	 *
	 * @param array $controls Controls.
	 * @return array
	 */
	public function add_controls( $controls ) {
		if ( ! is_array( $controls ) ) {
			$controls = [];
		}

		// Hidden control for the stored config itself. Never rendered (the panel
		// above edits it); registering it makes "avro_motion" a known element
		// setting, so Bricks abilities / MCP clients can add animations directly.
		$controls[ AVRO_GSAP_SETTING ] = [
			'tab'         => 'content',
			'group'       => self::GROUP,
			'type'        => 'text',
			'hidden'      => true,
			// Belt and braces: a condition that is never met also hides it.
			'required'    => [ AVRO_GSAP_SETTING . '_ui_never', '=', 'show' ],
			'label'       => 'GSAP Motion config',
			'description' => 'Object, not a string: { on: true, method: "from|to|fromTo|set", from: [{p, v}], to: [{p, v}], duration, delay, ease, trigger: "load|scroll|hover|click|manual", target, split, scroll, hover, click, stagger, adv, tl: { on, steps: [] } }. Edited by the GSAP Motion panel.',
		];

		$controls[ self::CONTROL ] = [
			'tab'     => 'content',
			'group'   => self::GROUP,
			'type'    => 'info',
			'content' => '<div class="avro-motion-mount">' . esc_html__( 'Loading GSAP Motion… (if this message stays, the Avro GSAP builder script did not load — hard-refresh the builder)', 'avro-gsap' ) . '</div>',
		];

		return $controls;
	}
}
