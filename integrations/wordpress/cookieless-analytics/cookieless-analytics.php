<?php
/**
 * Plugin Name:       Cookieless Analytics
 * Description:       Adds the tracking snippet of your self-hosted, cookieless analytics server to your site. No cookies, no personal data.
 * Version:           1.0.0
 * Requires at least: 5.0
 * Requires PHP:      7.2
 * License:           GPL-2.0-or-later
 * License URI:       https://www.gnu.org/licenses/gpl-2.0.html
 * Text Domain:       cookieless-analytics
 * Update URI:        false
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

const COOKIELESS_ANALYTICS_OPTION = 'cookieless_analytics';

/** Settings with their defaults. The server address is pre-filled from defaults.json when the plugin is downloaded from your server. */
function cookieless_analytics_options() {
	$defaults = array(
		'server_url'   => '',
		'domain'       => '',
		'skip_roles'   => array( 'administrator' ),
		'exclude'      => '',
		'track_404'    => 0,
	);
	$file = __DIR__ . '/defaults.json';
	if ( is_readable( $file ) ) {
		$json = json_decode( (string) file_get_contents( $file ), true );
		if ( is_array( $json ) && ! empty( $json['server_url'] ) ) {
			$defaults['server_url'] = (string) $json['server_url'];
		}
	}
	if ( '' === $defaults['domain'] ) {
		$host = wp_parse_url( home_url(), PHP_URL_HOST );
		$defaults['domain'] = $host ? preg_replace( '/^www\./i', '', $host ) : '';
	}
	$saved = get_option( COOKIELESS_ANALYTICS_OPTION, array() );
	return array_merge( $defaults, is_array( $saved ) ? $saved : array() );
}

function cookieless_analytics_should_track( $o ) {
	if ( is_admin() || is_customize_preview() || is_preview() || is_feed() ) {
		return false;
	}
	if ( is_user_logged_in() && ! empty( $o['skip_roles'] ) ) {
		$user = wp_get_current_user();
		if ( array_intersect( (array) $o['skip_roles'], (array) $user->roles ) ) {
			return false;
		}
	}
	return true;
}

function cookieless_analytics_print_snippet() {
	$o = cookieless_analytics_options();
	if ( '' === $o['server_url'] || '' === $o['domain'] || ! cookieless_analytics_should_track( $o ) ) {
		return;
	}
	$attrs = array(
		// Stop optimisation plugins from delaying, combining or moving the script: it needs to run as a plain script tag.
		'defer'              => true,
		'data-cfasync'       => 'false',
		'data-no-optimize'   => '1',
		'data-no-defer'      => '1',
		'data-no-minify'     => '1',
		'data-pagespeed-no-defer' => '',
		'data-domain'        => $o['domain'],
	);
	if ( '' !== trim( (string) $o['exclude'] ) ) {
		$attrs['data-exclude'] = trim( (string) $o['exclude'] );
	}
	if ( ! empty( $o['track_404'] ) ) {
		$attrs['data-404'] = true;
	}
	$html = '<script';
	foreach ( $attrs as $name => $value ) {
		$html .= true === $value ? ' ' . esc_attr( $name ) : ' ' . esc_attr( $name ) . '="' . esc_attr( $value ) . '"';
	}
	$html .= ' src="' . esc_url( untrailingslashit( $o['server_url'] ) . '/js/script.js' ) . '"></script>' . "\n";
	echo $html; // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- every part is escaped above.
}
add_action( 'wp_head', 'cookieless_analytics_print_snippet', 1 );

// ---- settings page ----
function cookieless_analytics_sanitize( $in ) {
	$in    = is_array( $in ) ? $in : array();
	$roles = array_keys( wp_roles()->roles );
	$url   = esc_url_raw( trim( (string) ( $in['server_url'] ?? '' ) ), array( 'http', 'https' ) );
	$domain = strtolower( trim( (string) ( $in['domain'] ?? '' ) ) );
	$domain = preg_replace( '#^https?://|/.*$#i', '', $domain );
	$domain = preg_replace( '/^www\./', '', $domain );
	return array(
		'server_url' => untrailingslashit( $url ),
		'domain'     => preg_match( '/^[a-z0-9.-]+(:\d+)?$/', $domain ) ? $domain : '',
		'skip_roles' => array_values( array_intersect( $roles, array_map( 'sanitize_key', (array) ( $in['skip_roles'] ?? array() ) ) ) ),
		'exclude'    => preg_replace( '/[^\w\-\.\/\*,~%]/', '', (string) ( $in['exclude'] ?? '' ) ),
		'track_404'  => empty( $in['track_404'] ) ? 0 : 1,
	);
}

add_action(
	'admin_init',
	function () {
		register_setting( 'cookieless_analytics', COOKIELESS_ANALYTICS_OPTION, array( 'sanitize_callback' => 'cookieless_analytics_sanitize' ) );
	}
);

add_action(
	'admin_menu',
	function () {
		add_options_page( 'Cookieless Analytics', 'Cookieless Analytics', 'manage_options', 'cookieless-analytics', 'cookieless_analytics_page' );
	}
);

add_filter(
	'plugin_action_links_' . plugin_basename( __FILE__ ),
	function ( $links ) {
		array_unshift( $links, '<a href="' . esc_url( admin_url( 'options-general.php?page=cookieless-analytics' ) ) . '">Settings</a>' );
		return $links;
	}
);

function cookieless_analytics_page() {
	if ( ! current_user_can( 'manage_options' ) ) {
		return;
	}
	$o = cookieless_analytics_options();
	$n = COOKIELESS_ANALYTICS_OPTION;
	?>
	<div class="wrap">
		<h1>Cookieless Analytics</h1>
		<?php if ( '' === $o['server_url'] ) : ?>
			<div class="notice notice-warning"><p>Enter the address of your analytics server below. Nothing is tracked until you do.</p></div>
		<?php endif; ?>
		<form method="post" action="options.php">
			<?php settings_fields( 'cookieless_analytics' ); ?>
			<table class="form-table" role="presentation">
				<tr>
					<th scope="row"><label for="ca_server">Server address</label></th>
					<td><input id="ca_server" class="regular-text" type="url" name="<?php echo esc_attr( $n ); ?>[server_url]" value="<?php echo esc_attr( $o['server_url'] ); ?>" placeholder="https://analytics.example.com">
					<p class="description">Where your analytics server runs, without a path.</p></td>
				</tr>
				<tr>
					<th scope="row"><label for="ca_domain">Site domain</label></th>
					<td><input id="ca_domain" class="regular-text" type="text" name="<?php echo esc_attr( $n ); ?>[domain]" value="<?php echo esc_attr( $o['domain'] ); ?>">
					<p class="description">Must match the domain of the site you added in the analytics dashboard.</p></td>
				</tr>
				<tr>
					<th scope="row">Do not track logged-in</th>
					<td>
						<?php foreach ( wp_roles()->roles as $slug => $role ) : ?>
							<label style="display:block"><input type="checkbox" name="<?php echo esc_attr( $n ); ?>[skip_roles][]" value="<?php echo esc_attr( $slug ); ?>" <?php checked( in_array( $slug, (array) $o['skip_roles'], true ) ); ?>> <?php echo esc_html( translate_user_role( $role['name'] ) ); ?></label>
						<?php endforeach; ?>
						<p class="description">Visits by users with these roles are not counted, so your own browsing does not show up.</p>
					</td>
				</tr>
				<tr>
					<th scope="row"><label for="ca_exclude">Excluded paths</label></th>
					<td><input id="ca_exclude" class="regular-text" type="text" name="<?php echo esc_attr( $n ); ?>[exclude]" value="<?php echo esc_attr( $o['exclude'] ); ?>" placeholder="/cart*,/checkout*">
					<p class="description">Comma-separated, <code>*</code> is a wildcard.</p></td>
				</tr>
				<tr>
					<th scope="row">404 pages</th>
					<td><label><input type="checkbox" name="<?php echo esc_attr( $n ); ?>[track_404]" value="1" <?php checked( ! empty( $o['track_404'] ) ); ?>> Record a "404" event for pages that are not found</label></td>
				</tr>
			</table>
			<?php submit_button(); ?>
		</form>
		<p>To exclude an IP address (your office, for example), use <b>Settings → Excluded IP addresses</b> of the site in your analytics dashboard.</p>
	</div>
	<?php
}
