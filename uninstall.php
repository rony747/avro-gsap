<?php
/**
 * Uninstall: remove only this plugin's own options.
 *
 * Animation configs stored in Bricks element settings ("avro_motion") are
 * page content and are intentionally kept: without the plugin they render
 * nothing, so the static layout is unchanged.
 *
 * @package Avro_GSAP
 */

// Only WordPress may run this, and only for this plugin's uninstall.
defined( 'WP_UNINSTALL_PLUGIN' ) || exit;

/**
 * Delete the plugin options of the current site.
 */
function avro_gsap_uninstall_site() {
	delete_option( 'avro_gsap_settings' );
	delete_option( 'avro_gsap_library' );
	delete_option( 'avro_gsap_class_motion' );
}

if ( is_multisite() ) {
	$avro_gsap_site_ids = get_sites(
		[
			'fields' => 'ids',
			'number' => 0,
		]
	);

	foreach ( $avro_gsap_site_ids as $avro_gsap_site_id ) {
		switch_to_blog( (int) $avro_gsap_site_id );
		avro_gsap_uninstall_site();
		restore_current_blog();
	}
} else {
	avro_gsap_uninstall_site();
}
