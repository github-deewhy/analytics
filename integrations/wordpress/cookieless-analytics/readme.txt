=== Cookieless Analytics ===
Tags: analytics, privacy, cookieless, statistics
Requires at least: 5.0
Tested up to: 6.8
Requires PHP: 7.2
Stable tag: 1.0.0
License: GPLv2 or later
License URI: https://www.gnu.org/licenses/gpl-2.0.html

Adds the tracking snippet of your own analytics server to your WordPress site. No cookies, no personal data.

== Description ==

Connects WordPress to a self-hosted or hosted Cookieless Analytics server. The plugin prints the tracking snippet on every page. It sets no cookies and sends nothing anywhere except to the server address you enter.

* Choose which logged-in roles are not tracked (administrators by default)
* Exclude paths such as `/cart*`
* Optional 404 tracking
* Works with caching and optimisation plugins: the script is marked so it is not delayed or combined

== Installation ==

1. Add your site in the analytics dashboard.
2. In WordPress open Plugins > Add New > Upload Plugin and choose the zip.
3. Activate it, then open Settings > Cookieless Analytics and check the server address and domain.

== Changelog ==

= 1.0.0 =
* First release.
