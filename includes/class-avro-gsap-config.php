<?php
/**
 * Animation config: sanitizing, legacy (v1) conversion and plugin detection.
 *
 * The builder stores one object per element in settings[AVRO_GSAP_SETTING].
 * This class turns it into a clean, compact array that is printed as JSON
 * in the data-avro-motion attribute and read by assets/js/avro-motion.js.
 *
 * @package Avro_GSAP
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Sanitizes animation configs and converts legacy (v1) settings.
 */
class Avro_GSAP_Config {

	const METHODS  = [ 'from', 'to', 'fromTo', 'set' ];
	const TRIGGERS = [ 'load', 'scroll', 'hover', 'click', 'manual' ];

	/**
	 * Property names that must never reach GSAP. GSAP sets any non-CSS name
	 * directly as a DOM property (el.href = 'javascript:…', el.innerHTML …),
	 * which would let builder-only users (no Bricks code execution) store
	 * script on a page. Lower-case; "on*" handlers are blocked separately.
	 * Mirrored in assets/js/avro-motion.js (UNSAFE_PROPS).
	 */
	const UNSAFE_PROPS = [
		'innerhtml',
		'outerhtml',
		'innertext',
		'outertext',
		'textcontent',
		'nodevalue',
		'href',
		'src',
		'srcset',
		'srcdoc',
		'action',
		'formaction',
		'data',
		'xlinkhref',
		'poster',
		'codebase',
		'cite',
		'value',
		'style',
		'csstext',
		'attr',
		'modifiers',
		'keyframes',
		'startat',
		'callbackscope',
		'id',
		'classname',
	];

	const MAX_CONFIG_BYTES = 65536;

	/**
	 * Top-level keys of the editable config shape (see AGENTS.md data model).
	 */
	const CONFIG_KEYS = [ 'v', 'on', 'preset', 'method', 'from', 'to', 'duration', 'delay', 'ease', 'target', 'split', 'trigger', 'scroll', 'hover', 'click', 'stagger', 'adv', 'tl', 'resp' ];

	/**
	 * Allowlist the top-level keys of an editable config and drop unsafe
	 * property rows (library items / class animations are applied as-is).
	 *
	 * @param array $config Decoded config.
	 * @return array
	 */
	public static function clean_editable( $config ) {
		$config = array_intersect_key( $config, array_flip( self::CONFIG_KEYS ) );

		$clean_rows = function ( $rows ) {
			if ( ! is_array( $rows ) ) {
				return [];
			}

			return array_values(
				array_filter(
					$rows,
					function ( $row ) {
						return is_array( $row ) && isset( $row['p'] ) && is_string( $row['p'] ) && ! self::is_unsafe_prop( $row['p'] );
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
	 * Decode an editable config posted by the builder (library, class
	 * animations): size-limited JSON, max depth 8, must sanitize to a valid
	 * animation; returns the cleaned editable shape or null.
	 *
	 * @param string $raw JSON string.
	 * @return array|null
	 */
	public static function decode_editable( $raw ) {
		if ( ! is_string( $raw ) || '' === $raw || strlen( $raw ) > self::MAX_CONFIG_BYTES ) {
			return null;
		}

		$config = json_decode( $raw, true, 8 );

		if ( ! is_array( $config ) || ! self::sanitize( $config + [ 'on' => true ] ) ) {
			return null;
		}

		return self::clean_editable( $config );
	}

	/**
	 * Whether a property name is blocked (event handler or DOM sink).
	 *
	 * @param string $p Property name.
	 * @return bool
	 */
	public static function is_unsafe_prop( $p ) {
		$k = strtolower( str_replace( '-', '', (string) $p ) );

		return 0 === strpos( $k, 'on' ) || in_array( $k, self::UNSAFE_PROPS, true );
	}

	/**
	 * Get the sanitized config for an element, or null when not animated.
	 *
	 * @param array $settings Element settings.
	 * @return array|null
	 */
	public static function from_settings( $settings ) {
		if ( ! is_array( $settings ) ) {
			return null;
		}

		if ( isset( $settings[ AVRO_GSAP_SETTING ] ) && is_array( $settings[ AVRO_GSAP_SETTING ] ) ) {
			$raw = $settings[ AVRO_GSAP_SETTING ];

			if ( empty( $raw['on'] ) ) {
				return null;
			}

			return self::sanitize( $raw );
		}

		// Settings saved by v1 (individual avro_gsap_* controls).
		if ( ! empty( $settings['avro_gsap_enable'] ) ) {
			return self::sanitize( self::convert_legacy( $settings ) );
		}

		// No animation of its own: use its first animated global class.
		$class_config = class_exists( 'Avro_GSAP_Classes' ) ? Avro_GSAP_Classes::config_for_settings( $settings ) : null;

		return $class_config ? self::sanitize( $class_config ) : null;
	}

	/**
	 * Whitelist + type-cast a raw config.
	 *
	 * @param array $raw Raw config from element settings.
	 * @return array|null
	 */
	public static function sanitize( $raw ) {
		$c = [
			'method'   => self::pick( $raw, 'method', self::METHODS, 'fromTo' ),
			'from'     => self::props( $raw['from'] ?? [] ),
			'to'       => self::props( $raw['to'] ?? [] ),
			'duration' => self::num( $raw['duration'] ?? 0.8, 0.8, 0, 600 ),
			'delay'    => self::num( $raw['delay'] ?? 0, 0, -600, 600 ),
			'ease'     => self::ease( $raw['ease'] ?? 'power3.out' ),
			'trigger'  => self::pick( $raw, 'trigger', self::TRIGGERS, 'load' ),
			'target'   => self::target( $raw['target'] ?? [] ),
		];

		// SplitText.
		$split = isset( $raw['split'] ) && is_array( $raw['split'] ) ? $raw['split'] : [];

		if ( ! empty( $split['on'] ) ) {
			$c['split'] = [
				'type' => self::pick( $split, 'type', [ 'chars', 'words', 'lines' ], 'chars' ),
				'mask' => ! empty( $split['mask'] ),
			];
		}

		// Trigger options.
		if ( 'scroll' === $c['trigger'] ) {
			$s = isset( $raw['scroll'] ) && is_array( $raw['scroll'] ) ? $raw['scroll'] : [];

			$c['scroll'] = [
				'el'         => self::pick( $s, 'el', [ 'self', 'parent', 'selector' ], 'self' ),
				'selector'   => self::selector( $s['selector'] ?? '' ),
				'start'      => self::text( $s['start'] ?? 'top 85%', 'top 85%' ),
				'end'        => self::text( $s['end'] ?? '', '' ),
				'scrub'      => ! empty( $s['scrub'] ),
				'smooth'     => self::num( $s['smooth'] ?? 0, 0, 0, 10 ),
				'pin'        => ! empty( $s['pin'] ),
				'pinSpacing' => ! isset( $s['pinSpacing'] ) || ! empty( $s['pinSpacing'] ),
				'markers'    => ! empty( $s['markers'] ),
				'actions'    => self::actions( $s['actions'] ?? '' ),
				'once'       => ! empty( $s['once'] ),
			];
		}

		if ( in_array( $c['trigger'], [ 'hover', 'click' ], true ) ) {
			$i = isset( $raw[ $c['trigger'] ] ) && is_array( $raw[ $c['trigger'] ] ) ? $raw[ $c['trigger'] ] : [];

			$c[ $c['trigger'] ] = [
				'el'       => self::pick( $i, 'el', [ 'self', 'parent', 'selector' ], 'self' ),
				'selector' => self::selector( $i['selector'] ?? '' ),
				'mode'     => self::pick( $i, 'mode', [ 'reverse', 'play', 'toggle', 'restart' ], 'hover' === $c['trigger'] ? 'reverse' : 'toggle' ),
			];
		}

		// Stagger.
		$st = isset( $raw['stagger'] ) && is_array( $raw['stagger'] ) ? $raw['stagger'] : [];

		if ( ! empty( $st['on'] ) ) {
			$c['stagger'] = [
				'each' => self::num( $st['each'] ?? 0.1, 0.1, -10, 10 ),
				'from' => self::pick( $st, 'from', [ 'start', 'center', 'end', 'edges', 'random' ], 'start' ),
				'grid' => ! empty( $st['grid'] ),
				'ease' => isset( $st['ease'] ) && '' !== $st['ease'] ? self::ease( $st['ease'] ) : '',
			];
		}

		// Advanced.
		$a   = isset( $raw['adv'] ) && is_array( $raw['adv'] ) ? $raw['adv'] : [];
		$adv = array_filter(
			[
				'origin'      => self::text( $a['origin'] ?? '', '' ),
				'repeat'      => (int) self::num( $a['repeat'] ?? 0, 0, -1, 1000 ),
				'repeatDelay' => self::num( $a['repeatDelay'] ?? 0, 0, 0, 600 ),
				'yoyo'        => ! empty( $a['yoyo'] ),
				'clearProps'  => ! empty( $a['clearProps'] ),
				'perspective' => self::num( $a['perspective'] ?? 0, 0, 0, 10000 ),
				'overwrite'   => self::pick( $a, 'overwrite', [ '', 'auto', 'true' ], '' ),
			]
		);

		if ( $adv ) {
			$c['adv'] = $adv;
		}

		// Timeline steps.
		$tl = isset( $raw['tl'] ) && is_array( $raw['tl'] ) ? $raw['tl'] : [];

		if ( ! empty( $tl['on'] ) && ! empty( $tl['steps'] ) && is_array( $tl['steps'] ) ) {
			$steps = [];

			foreach ( array_slice( $tl['steps'], 0, 50 ) as $step ) {
				if ( ! is_array( $step ) || ( isset( $step['hidden'] ) && $step['hidden'] ) ) {
					continue;
				}

				$steps[] = [
					'target'   => self::target( $step['target'] ?? [] ),
					'method'   => self::pick( $step, 'method', self::METHODS, 'fromTo' ),
					'from'     => self::props( $step['from'] ?? [] ),
					'to'       => self::props( $step['to'] ?? [] ),
					'duration' => self::num( $step['duration'] ?? 0.6, 0.6, 0, 600 ),
					'ease'     => self::ease( $step['ease'] ?? 'power3.out' ),
					'at'       => self::position( $step['at'] ?? '' ),
					'stagger'  => self::num( $step['stagger'] ?? 0, 0, -10, 10 ),
				];
			}

			$c['tl'] = [
				'steps'  => $steps,
				'mainAt' => self::position( $tl['mainAt'] ?? '0' ),
				'repeat' => (int) self::num( $tl['repeat'] ?? 0, 0, -1, 1000 ),
				'yoyo'   => ! empty( $tl['yoyo'] ),
			];
		}

		// Responsive: breakpoint keys where the animation is disabled.
		if ( ! empty( $raw['resp']['off'] ) && is_array( $raw['resp']['off'] ) ) {
			$c['off'] = array_values( array_filter( array_map( 'sanitize_key', $raw['resp']['off'] ) ) );
		}

		$has_main = $c['from'] || $c['to'];
		$has_tl   = ! empty( $c['tl']['steps'] );

		if ( ! $has_main && ! $has_tl ) {
			return null;
		}

		return $c;
	}

	/**
	 * GSAP plugins (script handles) a config needs.
	 *
	 * @param array $c Sanitized config.
	 * @return string[]
	 */
	public static function plugins_needed( $c ) {
		$needed = [];
		$props  = array_merge( $c['from'], $c['to'] );
		$eases  = [ $c['ease'] ];

		foreach ( $c['tl']['steps'] ?? [] as $step ) {
			$props   = array_merge( $props, $step['from'], $step['to'] );
			$eases[] = $step['ease'];
		}

		$names = wp_list_pluck( $props, 'p' );

		if ( 'scroll' === $c['trigger'] || in_array( 'scrollX', $names, true ) ) {
			$needed[] = 'ScrollTrigger';
		}

		if ( ! empty( $c['split'] ) ) {
			$needed[] = 'SplitText';
		}

		if ( in_array( 'text', $names, true ) ) {
			$needed[] = 'TextPlugin';
		}

		if ( in_array( 'scrambleText', $names, true ) ) {
			$needed[] = 'ScrambleTextPlugin';
		}

		if ( in_array( 'drawSVG', $names, true ) ) {
			$needed[] = 'DrawSVGPlugin';
		}

		foreach ( $eases as $ease ) {
			if ( 0 === strpos( (string) $ease, 'cubic-bezier' ) || 0 === strpos( (string) $ease, 'M' ) ) {
				$needed[] = 'CustomEase';
			}
		}

		return array_values( array_unique( $needed ) );
	}

	// ------------------------------------------------------------------
	// Legacy v1 conversion.
	// ------------------------------------------------------------------

	/**
	 * Convert v1 settings (avro_gsap_* controls) to the v2 config shape.
	 *
	 * @param array $s Element settings.
	 * @return array
	 */
	public static function convert_legacy( $s ) {
		$presets = [
			'fadeIn'     => [ 'opacity' => [ 0, 1 ] ],
			'slideUp'    => [
				'opacity' => [ 0, 1 ],
				'y'       => [ 30, 0 ],
			],
			'slideDown'  => [
				'opacity' => [ 0, 1 ],
				'y'       => [ -30, 0 ],
			],
			'slideLeft'  => [
				'opacity' => [ 0, 1 ],
				'x'       => [ 30, 0 ],
			],
			'slideRight' => [
				'opacity' => [ 0, 1 ],
				'x'       => [ -30, 0 ],
			],
			'zoomIn'     => [
				'opacity' => [ 0, 1 ],
				'scale'   => [ 0.8, 1 ],
			],
			'zoomOut'    => [
				'opacity' => [ 0, 1 ],
				'scale'   => [ 1.15, 1 ],
			],
			'rotateIn'   => [
				'opacity'  => [ 0, 1 ],
				'rotation' => [ -5, 0 ],
				'scale'    => [ 0.95, 1 ],
			],
			'flipX'      => [
				'opacity'   => [ 0, 1 ],
				'rotationX' => [ -90, 0 ],
			],
			'flipY'      => [
				'opacity'   => [ 0, 1 ],
				'rotationY' => [ -90, 0 ],
			],
			'bounceIn'   => [
				'opacity' => [ 0, 1 ],
				'scale'   => [ 0.3, 1 ],
			],
		];

		$get = function ( $key, $fallback = '' ) use ( $s ) {
			return isset( $s[ $key ] ) && '' !== $s[ $key ] ? $s[ $key ] : $fallback;
		};

		$values = [];
		$preset = $get( 'avro_gsap_preset', 'fadeIn' );

		if ( isset( $presets[ $preset ] ) ) {
			$values = $presets[ $preset ];
		}

		if ( ! empty( $s['avro_gsap_properties'] ) && is_array( $s['avro_gsap_properties'] ) ) {
			foreach ( $s['avro_gsap_properties'] as $row ) {
				$p = ( $row['property'] ?? '' ) === 'custom' ? ( $row['customProperty'] ?? '' ) : ( $row['property'] ?? '' );

				if ( '' === $p ) {
					continue;
				}

				$values[ $p ] = [
					$row['from'] ?? ( $values[ $p ][0] ?? '' ),
					$row['to'] ?? ( $values[ $p ][1] ?? '' ),
				];
			}
		}

		$from = [];
		$to   = [];

		foreach ( $values as $p => $pair ) {
			if ( '' !== (string) $pair[0] ) {
				$from[] = [
					'p' => $p,
					'v' => (string) $pair[0],
				];
			}

			if ( '' !== (string) $pair[1] ) {
				$to[] = [
					'p' => $p,
					'v' => (string) $pair[1],
				];
			}
		}

		$method = $get( 'avro_gsap_function', 'from' );
		$type   = $get( 'avro_gsap_type', 'entrance' );

		$c = [
			'on'       => true,
			'method'   => $method,
			'from'     => $from,
			'to'       => $to,
			'duration' => $get( 'avro_gsap_duration', 1 ),
			'delay'    => $get( 'avro_gsap_delay', 0 ),
			'ease'     => 'bounceIn' === $preset ? 'bounce.out' : $get( 'avro_gsap_ease', 'power2.out' ),
			'trigger'  => 'hover' === $type ? 'hover' : 'load',
			'target'   => [
				'type'     => $get( 'avro_gsap_targetType', 'self' ),
				'selector' => $get( 'avro_gsap_targetSelector' ),
			],
			'adv'      => [
				'origin' => $get( 'avro_gsap_transformOrigin' ),
				'repeat' => 'loop' === $type && ! $get( 'avro_gsap_repeat' ) ? -1 : $get( 'avro_gsap_repeat', 0 ),
				'yoyo'   => ! empty( $s['avro_gsap_yoyo'] ),
			],
		];

		if ( ! empty( $s['avro_gsap_stagger_enable'] ) ) {
			$c['stagger'] = [
				'on'   => true,
				'each' => $get( 'avro_gsap_stagger_each', 0.1 ),
				'from' => $get( 'avro_gsap_stagger_from', 'start' ),
				'grid' => '' !== $get( 'avro_gsap_stagger_grid' ),
			];
		}

		if ( ! empty( $s['avro_gsap_st_enable'] ) && 'hover' !== $type ) {
			$source = $get( 'avro_gsap_st_source', 'selector' === $get( 'avro_gsap_st_triggerType' ) ? 'selector' : 'self' );

			$c['trigger'] = 'scroll';
			$c['scroll']  = [
				'el'         => $source,
				'selector'   => $get( 'avro_gsap_st_triggerSelector' ),
				'start'      => $get( 'avro_gsap_st_start', 'top 80%' ),
				'end'        => $get( 'avro_gsap_st_end', 'bottom 20%' ),
				'actions'    => $get( 'avro_gsap_st_toggleActions', 'play none none reverse' ),
				'markers'    => ! empty( $s['avro_gsap_st_markers'] ),
				'scrub'      => ! empty( $s['avro_gsap_st_scrub'] ),
				'smooth'     => $get( 'avro_gsap_st_scrubValue', 0 ),
				'pin'        => ! empty( $s['avro_gsap_st_pin'] ),
				'pinSpacing' => ! isset( $s['avro_gsap_st_pinSpacing'] ) || ! empty( $s['avro_gsap_st_pinSpacing'] ),
			];
		}

		return $c;
	}

	// ------------------------------------------------------------------
	// Helpers.
	// ------------------------------------------------------------------

	/**
	 * Allowlisted string value of an array key.
	 *
	 * @param array  $arr      Source array.
	 * @param string $key      Key to read.
	 * @param array  $allowed  Allowed values.
	 * @param string $fallback Value when missing or not allowed.
	 * @return string
	 */
	private static function pick( $arr, $key, $allowed, $fallback ) {
		$v = isset( $arr[ $key ] ) ? (string) $arr[ $key ] : $fallback;

		return in_array( $v, $allowed, true ) ? $v : $fallback;
	}

	/**
	 * Number clamped to a range ("0,5" accepted).
	 *
	 * @param mixed     $v        Raw value.
	 * @param int|float $fallback Value when not numeric.
	 * @param int|float $min      Minimum.
	 * @param int|float $max      Maximum.
	 * @return int|float
	 */
	private static function num( $v, $fallback, $min, $max ) {
		if ( is_string( $v ) ) {
			$v = trim( str_replace( ',', '.', $v ) );
		}

		if ( '' === $v || ! is_numeric( $v ) ) {
			return $fallback;
		}

		$v = max( $min, min( $max, (float) $v ) );

		return $v == (int) $v ? (int) $v : round( $v, 4 ); // phpcs:ignore Universal.Operators.StrictComparisons
	}

	/**
	 * Plain text without tags, trimmed and length-limited.
	 *
	 * @param mixed  $v        Raw value.
	 * @param string $fallback Value when empty.
	 * @param int    $max      Maximum length.
	 * @return string
	 */
	private static function text( $v, $fallback, $max = 120 ) {
		$v = is_scalar( $v ) ? trim( wp_strip_all_tags( (string) $v ) ) : '';

		return '' === $v ? $fallback : substr( $v, 0, $max );
	}

	/**
	 * CSS selector (tags stripped, length-limited).
	 *
	 * @param mixed $v Raw selector.
	 * @return string
	 */
	private static function selector( $v ) {
		return self::text( str_replace( [ '<', '>' ], [ '', '>' ], (string) $v ), '', 300 );
	}

	/**
	 * GSAP ease name, cubic-bezier() or SVG path; anything else falls back.
	 *
	 * @param mixed $v Raw ease.
	 * @return string
	 */
	private static function ease( $v ) {
		$v = self::text( $v, 'power3.out', 600 );

		// Named eases: power3.out, back.out(1.7), steps(5), none ...
		// Custom: cubic-bezier(.17,.67,.83,.67) or an SVG path (CustomEase).
		if ( preg_match( '/^[a-zA-Z0-9.,()\s\-]+$/', $v ) || preg_match( '/^M[0-9.,\sMLCSQTZmlcsqtz\-]+$/', $v ) ) {
			return $v;
		}

		return 'power3.out';
	}

	/**
	 * GSAP timeline position (seconds, >, <, +=, -=).
	 *
	 * @param mixed $v Raw position.
	 * @return string
	 */
	private static function position( $v ) {
		$v = self::text( $v, '', 40 );

		return preg_match( '/^[<>]?([+\-]=)?-?[0-9.]*%?$/', $v ) ? $v : '';
	}

	/**
	 * ScrollTrigger toggleActions: four allowlisted words.
	 *
	 * @param mixed $v Raw value.
	 * @return string
	 */
	private static function actions( $v ) {
		$v     = self::text( $v, '', 80 );
		$words = preg_split( '/\s+/', $v );
		$valid = [ 'play', 'pause', 'resume', 'reset', 'restart', 'complete', 'reverse', 'none' ];

		if ( 4 !== count( $words ) || array_diff( $words, $valid ) ) {
			return 'play none none none';
		}

		return implode( ' ', $words );
	}

	/**
	 * Animation target: self, children or a selector (with search scope).
	 *
	 * @param mixed $t Raw target.
	 * @return array
	 */
	private static function target( $t ) {
		$t    = is_array( $t ) ? $t : [];
		$type = self::pick( $t, 'type', [ 'self', 'children', 'selector' ], 'self' );
		$out  = [ 'type' => $type ];

		if ( 'selector' === $type ) {
			$out['selector'] = self::selector( $t['selector'] ?? '' );

			// Where the selector is searched: inside the element, the whole page,
			// or 'auto' (inside first, then the page — configs saved before 2.1).
			$scope = self::pick( $t, 'scope', [ 'auto', 'inside', 'page' ], 'auto' );

			if ( 'auto' !== $scope ) {
				$out['scope'] = $scope;
			}

			if ( '' === $out['selector'] ) {
				$out = [ 'type' => 'self' ];
			}
		}

		return $out;
	}

	/**
	 * Property rows: [ ['p' => 'opacity', 'v' => '0'], ... ].
	 *
	 * @param mixed $rows Raw rows.
	 * @return array
	 */
	private static function props( $rows ) {
		$out = [];

		if ( ! is_array( $rows ) ) {
			return $out;
		}

		foreach ( array_slice( $rows, 0, 40 ) as $row ) {
			if ( ! is_array( $row ) || empty( $row['p'] ) ) {
				continue;
			}

			$p = (string) $row['p'];

			// camelCase or kebab-case CSS/GSAP property names only.
			if ( ! preg_match( '/^-{0,2}[a-zA-Z][a-zA-Z0-9\-]*$/', $p ) || self::is_unsafe_prop( $p ) ) {
				continue;
			}

			$v = isset( $row['v'] ) && is_scalar( $row['v'] ) ? (string) $row['v'] : '';

			// Typewriter / scramble text may legitimately be empty; the rest needs a value.
			if ( '' === trim( $v ) && ! in_array( $p, [ 'text', 'scrambleText' ], true ) ) {
				continue;
			}

			$out[] = [
				'p' => $p,
				'v' => substr( wp_strip_all_tags( $v ), 0, 600 ),
			];
		}

		return $out;
	}
}
