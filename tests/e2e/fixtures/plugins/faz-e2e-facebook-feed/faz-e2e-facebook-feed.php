<?php
/**
 * Plugin Name: FAZ E2E Facebook Feed
 * Description: Prints a feed shaped like Smash Balloon's Custom Facebook Feed Pro, with made-up content, and enqueues its two assets under their real handles and URLs. The spec answers those URLs itself: neither the plugin nor a Facebook token is needed.
 * Version: 1.0.0
 *
 * @package FazCookie\Tests
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

add_action(
	'wp_enqueue_scripts',
	function () {
		$base = plugins_url( 'custom-facebook-feed-pro/assets/' );
		wp_enqueue_style( 'cff', $base . 'css/cff-style.min.css', array(), '4.5' );
		wp_enqueue_script( 'cffscripts', $base . 'js/cff-scripts.min.js', array(), '4.5', true );
	}
);

add_shortcode(
	'faz_e2e_facebook_feed',
	function ( $atts ) {
		$atts = shortcode_atts( array( 'class' => '' ), $atts );
		$cdn  = 'https://scontent-e2e-1.xx.fbcdn.net/v/';
		$icon = '<svg viewBox="0 0 448 512"><path d="M0 0h448v512H0z"></path></svg>';
		$html = '<div class="cff-wrapper">'
			. '<div id="cff-visual-header-1" class="cff-visual-header"><div class="cff-header-hero"><img src="' . $cdn . 'cover.jpg" data-cover-url="' . $cdn . 'cover.jpg" alt="Cover"></div>'
			. '<div class="cff-header-inner-wrap"><img src="' . $cdn . 'avatar.jpg" data-avatar="' . $cdn . 'avatar.jpg" alt="Page"></div></div>'
			. '<div class="cff-wrapper-ctn"><div id="cff" class="' . esc_attr( trim( 'cff ' . $atts['class'] ) ) . '">';
		foreach ( array( 1, 2, 3 ) as $n ) {
			$html .= '<div id="cff_1_' . $n . '" class="cff-item">'
				. '<div class="cff-author-img" data-avatar="' . $cdn . 'author' . $n . '.jpg"><img src="' . $cdn . 'author' . $n . '.jpg" class="cff-feed-image" alt="Author"></div>'
				. '<p>Post number ' . $n . '</p><div class="cff-photo" style="background-image:url(' . $cdn . 'bg' . $n . '.jpg)"><img src="' . esc_url( includes_url( 'images/blank.gif' ) ) . '" data-orig-source="' . $cdn . 'photo' . $n . '.jpg" alt="Photo"></div>'
				. '<a class="cff-share" href="https://www.linkedin.com/shareArticle?mini=true">' . $icon . '</a></div>';
		}
		return $html . '</div><div id="cff-load-more">' . $icon . 'Load more</div></div></div>'
			. '<script src="https://connect.facebook.net/en_US/fbevents.js"></script><p id="after-feed">After the feed</p>';
	}
);

// Photos of both services on the CDN they share: an image and a background each.
add_shortcode(
	'faz_e2e_meta_photos',
	function () {
		$html = '';
		foreach (
			array(
				'ig' => 'https://instagram.fe2e1-1.fna.fbcdn.net/v/t51.82787-15/',
				'gr' => 'https://scontent-e2e-1.xx.fbcdn.net/v/t51.2885-15/',
				'fb' => 'https://scontent-e2e-1.xx.fbcdn.net/v/t39.30808-6/',
			) as $name => $base
		) {
			$html .= '<img src="' . $base . $name . '-img.jpg?oh=1" width="40" height="40" alt="Photo"><div style="width:40px;height:40px;background-image:url(' . $base . $name . '-bg.jpg)"></div>';
		}
		return $html . '<p id="after-photos">After the photos</p>';
	}
);
