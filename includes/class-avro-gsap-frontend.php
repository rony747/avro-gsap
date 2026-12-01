<?php
/**
 * Frontend output: prints the animation config as a data attribute on the
 * element root and loads GSAP (+ only the plugins the page uses).
 *
 * Nothing here changes element markup, classes or CSS. When the plugin is
 * deactivated the attributes and scripts simply disappear and every element
 * renders in its normal, static layout.
 *
 * @package Avro_GSAP
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Prints animation configs as data attributes and loads the scripts a page needs.
 */
class Avro_GSAP_Frontend {

	const ATTR      = 'data-avro-motion';
	const ATTR_HIDE = 'data-avro-fouc';

	/**
	 * Singleton instance.
	 *
	 * @var Avro_GSAP_Frontend|null
	 */
	private static $instance = null;

	/**
	 * Plugins used on the current page (name => true). Null = engine unused.
	 *
	 * @var array|null
	 */
	private $plugins = null;

	/**
	 * Image elements whose '_root' attributes were filtered in the current
	 * render (element id => true). See render_attributes().
	 *
	 * @var array
	 */
	private $image_roots = [];

	/**
	 * Get the singleton instance.
	 *
	 * @return Avro_GSAP_Frontend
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
		add_filter( 'bricks/element/render_attributes', [ $this, 'render_attributes' ], 10, 3 );
		add_action( 'wp_head', [ $this, 'print_flash_guard' ], 1 );
		add_action( 'wp_footer', [ $this, 'enqueue_if_used' ], 5 );
	}

	/**
	 * Builder canvas & builder AJAX renders never get attributes: previews are
	 * driven by the Motion tab, so editing always shows the static layout.
	 */
	private function is_builder_context() {
		return ( function_exists( 'bricks_is_builder' ) && bricks_is_builder() )
			|| ( function_exists( 'bricks_is_builder_call' ) && bricks_is_builder_call() );
	}

	/**
	 * Add data-avro-motion (and the flash guard flag) to an animated element.
	 *
	 * @param array           $attributes Element attributes.
	 * @param string          $key        Attribute key ('_root', ...).
	 * @param \Bricks\Element $element    Element instance.
	 * @return array
	 */
	public function render_attributes( $attributes, $key, $element ) {
		if ( empty( $element->settings ) || $this->is_builder_context() ) {
			return $attributes;
		}

		// Image element with an external URL and no wrapper: Bricks copies the
		// '_root' attributes onto 'img' without filtering '_root' first, so the
		// 'img' render is the only chance to add ours. When '_root' was already
		// filtered for this render (attachment image, figure/link wrapper) skip.
		if ( 'img' === $key && 'image' === ( $element->name ?? '' ) ) {
			$hash = (string) ( $element->id ?? spl_object_hash( $element ) );

			if ( isset( $this->image_roots[ $hash ] ) ) {
				unset( $this->image_roots[ $hash ] );

				return $attributes;
			}
		} elseif ( '_root' !== $key ) {
			return $attributes;
		} elseif ( 'image' === ( $element->name ?? '' ) ) {
			$this->image_roots[ (string) ( $element->id ?? spl_object_hash( $element ) ) ] = true;
		}

		$config = Avro_GSAP_Config::from_settings( $element->settings );

		if ( ! $config ) {
			return $attributes;
		}

		$attributes[ $key ][ self::ATTR ] = [ wp_json_encode( $config ) ];

		if ( $this->should_hide_initially( $config ) ) {
			$attributes[ $key ][ self::ATTR_HIDE ] = '';
		}

		if ( null === $this->plugins ) {
			$this->plugins = [];
		}

		foreach ( Avro_GSAP_Config::plugins_needed( $config ) as $plugin ) {
			$this->plugins[ $plugin ] = true;
		}

		return $attributes;
	}

	/**
	 * Entrance animations that start invisible are hidden until the engine
	 * applied their start state (no flash of the final state first).
	 *
	 * @param array $c Sanitized config.
	 * @return bool
	 */
	private function should_hide_initially( $c ) {
		if ( ! Avro_GSAP_Settings::get( 'prevent_flash' ) ) {
			return false;
		}

		if ( ! in_array( $c['trigger'], [ 'load', 'scroll' ], true ) ) {
			return false;
		}

		// Any entrance (from / fromTo with a start state) or timeline step paints
		// its final state first and then jumps to the start state once the
		// footer engine builds it — not only opacity 0, but also clip-path,
		// scale 0, counters, typewriter, parallax offsets and "set" steps.
		// Keep it hidden (layout preserved) until the engine has applied it.
		$entrance = in_array( $c['method'], [ 'from', 'fromTo' ], true );

		if ( $entrance && $c['from'] ) {
			return true;
		}

		return ! empty( $c['tl']['steps'] );
	}

	/**
	 * Tiny CSS guard (with a 3s CSS-only safety reveal + noscript fallback).
	 */
	public function print_flash_guard() {
		if ( $this->is_builder_context() || ! Avro_GSAP_Settings::get( 'prevent_flash' ) ) {
			return;
		}

		echo "<style id=\"avro-motion-guard\">[data-avro-fouc]{visibility:hidden;animation:avro-motion-reveal 0s 3s forwards}@keyframes avro-motion-reveal{to{visibility:visible}}</style>\n";
		echo "<noscript><style>[data-avro-fouc]{visibility:visible!important}</style></noscript>\n";
	}

	/**
	 * Enqueue GSAP + only the plugins used on this page (if any element is animated).
	 *
	 * @return void
	 */
	public function enqueue_if_used() {
		if ( null === $this->plugins ) {
			return;
		}

		Avro_GSAP_Assets::enqueue( array_keys( $this->plugins ) );
	}
}
