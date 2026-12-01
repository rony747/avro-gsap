<?php
/**
 * Global plugin settings (Settings > Avro GSAP Motion).
 *
 * @package Avro_GSAP
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Settings > Avro GSAP Motion (Settings API, manage_options).
 */
class Avro_GSAP_Settings {

	const OPTION = 'avro_gsap_settings';

	/**
	 * Singleton instance.
	 *
	 * @var Avro_GSAP_Settings|null
	 */
	private static $instance = null;

	/**
	 * Get the singleton instance.
	 *
	 * @return Avro_GSAP_Settings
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
		add_action( 'admin_menu', [ $this, 'menu' ] );
		add_action( 'admin_init', [ $this, 'register' ] );
		add_filter( 'plugin_action_links_' . plugin_basename( AVRO_GSAP_FILE ), [ $this, 'action_links' ] );
	}

	/**
	 * Default settings.
	 *
	 * @return array
	 */
	public static function defaults() {
		return [
			'reduced_motion' => 1, // Skip animations for prefers-reduced-motion users.
			'prevent_flash'  => 1, // Hide entrance elements until GSAP sets their start state.
			'load_gsap'      => 1, // Load bundled GSAP core (disable if another plugin already loads it).
		];
	}

	/**
	 * Read one setting (with defaults).
	 *
	 * @param string $key Setting key.
	 * @return mixed|null
	 */
	public static function get( $key ) {
		$opts = wp_parse_args( (array) get_option( self::OPTION, [] ), self::defaults() );

		return isset( $opts[ $key ] ) ? $opts[ $key ] : null;
	}

	/**
	 * Add the settings page (manage_options).
	 *
	 * @return void
	 */
	public function menu() {
		add_options_page(
			esc_html__( 'Avro GSAP Motion', 'avro-gsap' ),
			esc_html__( 'Avro GSAP Motion', 'avro-gsap' ),
			'manage_options',
			'avro-gsap',
			[ $this, 'render' ]
		);
	}

	/**
	 * Add a "Settings" link on the Plugins screen.
	 *
	 * @param array $links Action links.
	 * @return array
	 */
	public function action_links( $links ) {
		array_unshift( $links, '<a href="' . esc_url( admin_url( 'options-general.php?page=avro-gsap' ) ) . '">' . esc_html__( 'Settings', 'avro-gsap' ) . '</a>' );

		return $links;
	}

	/**
	 * Register the option with a sanitize callback (booleans only).
	 *
	 * @return void
	 */
	public function register() {
		register_setting(
			'avro_gsap',
			self::OPTION,
			[
				'type'              => 'array',
				'sanitize_callback' => function ( $input ) {
					$out = [];

					foreach ( array_keys( self::defaults() ) as $key ) {
						$out[ $key ] = empty( $input[ $key ] ) ? 0 : 1;
					}

					return $out;
				},
			]
		);
	}

	/**
	 * Render the settings page.
	 *
	 * @return void
	 */
	public function render() {
		$fields = [
			'reduced_motion' => [
				__( 'Respect reduced motion', 'avro-gsap' ),
				__( 'Visitors who enabled "reduce motion" in their OS see the page without animations (in its normal layout).', 'avro-gsap' ),
			],
			'prevent_flash'  => [
				__( 'Prevent flash of content', 'avro-gsap' ),
				__( 'Elements that animate in from hidden are kept invisible until GSAP is ready (with a 3s safety fallback). The small CSS for this is only added to pages that have such animations.', 'avro-gsap' ),
			],
			'load_gsap'      => [
				__( 'Load bundled GSAP', 'avro-gsap' ),
				/* translators: %s: GSAP version. */
				sprintf( __( 'Loads GSAP %s and only the plugins a page actually uses. Turn off only if another plugin or your theme already loads GSAP + its plugins.', 'avro-gsap' ), AVRO_GSAP_GSAP_VERSION ),
			],
		];
		?>
		<div class="wrap">
			<h1><?php esc_html_e( 'Avro GSAP Motion', 'avro-gsap' ); ?></h1>
			<p><?php esc_html_e( 'Animations are created per element in the Bricks builder: select an element and open the "Motion" tab.', 'avro-gsap' ); ?></p>
			<form method="post" action="options.php">
				<?php settings_fields( 'avro_gsap' ); ?>
				<table class="form-table" role="presentation">
					<?php foreach ( $fields as $key => $field ) : ?>
						<tr>
							<th scope="row"><?php echo esc_html( $field[0] ); ?></th>
							<td>
								<label>
									<input type="checkbox" name="<?php echo esc_attr( self::OPTION . '[' . $key . ']' ); ?>" value="1" <?php checked( self::get( $key ) ); ?>>
									<?php echo esc_html( $field[1] ); ?>
								</label>
							</td>
						</tr>
					<?php endforeach; ?>
				</table>
				<?php submit_button(); ?>
			</form>
			<h2><?php esc_html_e( 'JavaScript API', 'avro-gsap' ); ?></h2>
			<p><?php esc_html_e( 'Animations with the "Manual" trigger (or any other) can be controlled from Bricks Interactions or custom code:', 'avro-gsap' ); ?></p>
			<pre style="background:#fff;padding:12px;max-width:720px">AvroMotion.play('brxe-abc123');   // element id (or the element itself)
AvroMotion.reverse('brxe-abc123');
AvroMotion.restart('brxe-abc123');
AvroMotion.get('brxe-abc123');    // the GSAP timeline
AvroMotion.refresh();             // ScrollTrigger.refresh()</pre>
		</div>
		<?php
	}
}
