/**
 * 1.34.4 — what a visitor's browser receives for the consent runtime and the
 * blocked-embed placeholders.
 *
 *  - The external consent runtime is fetched with fetchpriority="high", only
 *    that tag, and faz_runtime_fetchpriority turns it off (fb24d003). A
 *    priority the site registered through WordPress is kept (82b171d1).
 *  - Placeholder buttons meet WCAG AA with white text: video buttons use the
 *    service colour darkened until it passes (fb24d003; YouTube's exact red is
 *    pinned in blocked-video-placeholder.spec.ts, Vimeo here), the hover darkens
 *    the background instead of dimming the whole button with a filter
 *    (79746f06), and the generic button clears 4.6:1 (dbe74283).
 *
 * The fetchpriority cases switch a tiny mu-plugin through an option; both are
 * removed afterwards. Requests to the embedded services are aborted.
 */
import * as fs from 'fs';
import * as path from 'path';
import type { Page } from '@playwright/test';
import { expect, test } from '../fixtures/wp-fixture';
import { acquireSharedWordPressLock } from '../utils/shared-wordpress-lock';
import { restoreSite, runTeardown } from '../utils/teardown';
import { WP_PATH, wpEval } from '../utils/wp-env';

const MODE_OPTION = 'faz_e2e_1344_fetchpriority_mode';
const MU_PLUGIN = 'faz-e2e-1344-runtime-fetchpriority.php';
const PLACEHOLDER_SLUG = 'faz-e2e-1344-placeholders';
const VIMEO_SRC = 'https://player.vimeo.com/video/76979871';
const MAPS_SRC = 'https://www.google.com/maps/embed?pb=!1m18!1m12!1m3!1d2800!2d12.49!3d41.89!2m3!1f0!2f0!3f0!3m2!1i1024!2i768!4f13.1';

function setMode(mode: 'default' | 'off' | 'low'): void {
  wpEval(`update_option( '${MODE_OPTION}', '${mode}', false );`);
}

/** Every FAZ <script> start tag in the HTML an anonymous visitor receives for the home page. */
async function fazScriptTags(page: Page, baseURL: string): Promise<string[]> {
  const ctx = await page.context().browser()!.newContext();
  try {
    const res = await ctx.request.get(`${baseURL}/?faz_e2e_nocache=${Date.now()}`);
    expect(res.status()).toBe(200);
    const html = await res.text();
    return html.match(/<script\b[^>]*\bid=["']faz-[^"']*["'][^>]*>/gi) ?? [];
  } finally {
    await ctx.close();
  }
}

function runtimeTag(tags: string[]): string {
  const tag = tags.find((t) => /\bid=["']faz-cookie-manager-js["']/i.test(t));
  expect(tag, 'the external consent runtime tag (id="faz-cookie-manager-js") is printed').toBeTruthy();
  expect(tag!, 'the runtime is an external script on this site').toMatch(/\ssrc=/i);
  return tag!;
}

test.describe('1.34.4 — the consent runtime is fetched at high priority', () => {
  test.describe.configure({ mode: 'serial' });
  test.skip(!WP_PATH, 'requires WP_PATH to install the mu-plugin fixture');
  const muFile = WP_PATH ? path.join(WP_PATH, 'wp-content', 'mu-plugins', MU_PLUGIN) : '';

  test.beforeAll(async ({}, testInfo) => {
    if (!muFile) return;
    testInfo.setTimeout(41 * 60_000);
    await acquireSharedWordPressLock();
    fs.mkdirSync(path.dirname(muFile), { recursive: true });
    fs.writeFileSync(muFile, `<?php
// FAZ E2E 1.34.4 fixture: switches the runtime fetch priority cases. Removed by the spec.
add_filter( 'faz_runtime_fetchpriority', function ( $high ) {
	return 'off' === get_option( '${MODE_OPTION}' ) ? false : $high;
} );
$faz_e2e_1344_register = function () {
	if ( 'low' === get_option( '${MODE_OPTION}' ) ) {
		wp_script_add_data( 'faz-cookie-manager', 'fetchpriority', 'low' );
	}
};
add_action( 'wp_enqueue_scripts', $faz_e2e_1344_register, PHP_INT_MAX );
add_action( 'wp_print_scripts', $faz_e2e_1344_register, 0 );
add_action( 'wp_print_footer_scripts', $faz_e2e_1344_register, 0 );
`);
    setMode('default');
  });

  test.afterAll(async () => {
    await runTeardown([
      ['fetch priority mu-plugin', () => fs.rmSync(muFile, { force: true })],
      ['fetch priority mode', () => restoreSite(`$drop_option( '${MODE_OPTION}' );`)],
    ]);
  });

  test('the runtime tag carries fetchpriority="high", and no other FAZ script does', async ({ page, wpBaseURL }) => {
    setMode('default');
    const tags = await fazScriptTags(page, wpBaseURL);
    const runtime = runtimeTag(tags);
    expect(runtime).toMatch(/\sfetchpriority="high"/i);
    // Still deferred: the hint changes the fetch priority, not the execution order.
    expect(runtime).toMatch(/\s(defer|async)\b/i);
    const others = tags.filter((t) => t !== runtime && /fetchpriority=/i.test(t));
    expect(others, 'the config, the bootstrap and the other FAZ scripts keep their default priority').toEqual([]);
  });

  test('faz_runtime_fetchpriority returning false removes the hint', async ({ page, wpBaseURL }) => {
    // The same request without the filter carries the hint, so its absence
    // below is the filter's doing, not a build that never printed one.
    setMode('default');
    expect(runtimeTag(await fazScriptTags(page, wpBaseURL))).toMatch(/\sfetchpriority="high"/i);
    setMode('off');
    const runtime = runtimeTag(await fazScriptTags(page, wpBaseURL));
    expect(runtime).not.toMatch(/fetchpriority=/i);
  });

  test('a fetch priority the site registered through WordPress is kept, not overridden with high', async ({ page, wpBaseURL }) => {
    const wpVersion = wpEval(`echo get_bloginfo( 'version' );`).trim();
    const [major, minor] = wpVersion.split('.').map((n) => parseInt(n, 10));
    test.skip(major < 6 || (major === 6 && minor < 9), `WordPress ${wpVersion} has no registered script fetchpriority (6.9+)`);
    setMode('low');
    const runtime = runtimeTag(await fazScriptTags(page, wpBaseURL));
    expect(runtime).not.toMatch(/\sfetchpriority="high"/i);
    // WordPress prints the registration itself: fetchpriority="low", or, when a
    // dependent lifts it to auto, no fetchpriority and data-wp-fetchpriority="low".
    expect(runtime).toMatch(/\s(?:data-wp-)?fetchpriority="low"/i);
    expect(runtime, 'whatever WordPress printed is left as it is').toMatch(/\sfetchpriority="low"|\sdata-wp-fetchpriority="low"(?![^>]*\sfetchpriority=)/i);
  });
});

/** WCAG contrast of white text on a computed rgb()/rgba() colour. */
function contrastWithWhiteSource(): string {
  return `(function (color) {
    var m = String(color).match(/rgba?\\(([^)]+)\\)/);
    if (!m) return 0;
    var parts = m[1].split(',').map(function (v) { return parseFloat(v); });
    var lin = parts.slice(0, 3).map(function (c) { c = c / 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); });
    var l = 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
    return 1.05 / (l + 0.05);
  })`;
}

test.describe('1.34.4 — placeholder buttons meet WCAG AA contrast', () => {
  test.describe.configure({ mode: 'serial' });
  let url = '';

  test.beforeAll(async ({}, testInfo) => {
    testInfo.setTimeout(41 * 60_000);
    await acquireSharedWordPressLock();
    const content = `<p>placeholder probe</p><iframe width="560" height="315" src="${VIMEO_SRC}" title="Vimeo"></iframe><p>map</p><iframe width="600" height="450" src="${MAPS_SRC}" title="Map"></iframe>`;
    const b64 = Buffer.from(content, 'utf8').toString('base64');
    url = wpEval(`
      kses_remove_filters();
      $existing = get_page_by_path( '${PLACEHOLDER_SLUG}', OBJECT, 'page' );
      $data = array( 'post_type' => 'page', 'post_status' => 'publish', 'post_name' => '${PLACEHOLDER_SLUG}', 'post_title' => 'FAZ E2E 1.34.4 placeholders', 'post_content' => base64_decode( '${b64}' ) );
      if ( $existing ) { $data['ID'] = $existing->ID; $id = wp_update_post( $data ); } else { $id = wp_insert_post( $data ); }
      echo get_permalink( $id );
    `).trim();
  });

  test.afterAll(async () => {
    await runTeardown([
      ['placeholder page', () => restoreSite(`$delete_page( '${PLACEHOLDER_SLUG}' );`)],
    ]);
  });

  async function openFresh(page: Page): Promise<void> {
    await page.route(/vimeo\.com|vimeocdn\.com|google\.com\/maps|gstatic\.com|googleapis\.com/, (route) => route.abort());
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.documentElement.classList.contains('faz-ready'), null, { timeout: 15_000 });
  }

  test('the Vimeo button uses the brand blue darkened to at least 4.5:1 with white text', async ({ browser }) => {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    try {
      await openFresh(page);
      const btn = page.locator('.faz-placeholder--video[data-faz-service="vimeo"] .faz-placeholder-btn').first();
      await expect(btn, 'the blocked Vimeo embed shows a video placeholder').toHaveCount(1);
      const info = await btn.evaluate((el, src) => {
        const contrast = (0, eval)(src);
        const cs = getComputedStyle(el);
        return { bg: cs.backgroundColor, color: cs.color, ratio: contrast(cs.backgroundColor) };
      }, contrastWithWhiteSource());
      expect(info.color).toBe('rgb(255, 255, 255)');
      // The raw brand colour #1ab7ea is about 2.3:1.
      expect(info.bg).not.toBe('rgb(26, 183, 234)');
      expect(info.ratio, `white on ${info.bg}`).toBeGreaterThanOrEqual(4.5);
    } finally {
      await ctx.close();
    }
  });

  test('hovering the video button darkens only the background: no filter, contrast still AA', async ({ browser }) => {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    try {
      await openFresh(page);
      const btn = page.locator('.faz-placeholder--video[data-faz-service="vimeo"] .faz-placeholder-btn').first();
      await btn.scrollIntoViewIfNeeded();
      await btn.hover();
      await page.waitForTimeout(400);
      const info = await btn.evaluate((el, src) => {
        const contrast = (0, eval)(src);
        const cs = getComputedStyle(el);
        return { hovered: el.matches(':hover'), filter: cs.filter, image: cs.backgroundImage, bg: cs.backgroundColor, ratio: contrast(cs.backgroundColor) };
      }, contrastWithWhiteSource());
      expect(info.hovered, 'the pointer is over the button').toBe(true);
      // brightness() dimmed the white text together with the background.
      expect(info.filter).toBe('none');
      expect(info.image).toContain('linear-gradient');
      expect(info.ratio).toBeGreaterThanOrEqual(4.5);
    } finally {
      await ctx.close();
    }
  });

  test('the generic placeholder button clears 4.6:1 with white text', async ({ browser }) => {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    try {
      await openFresh(page);
      const btn = page.locator('.faz-placeholder:not(.faz-placeholder--video) .faz-placeholder-btn').first();
      await expect(btn, 'the blocked map shows a generic (non-video) placeholder').toHaveCount(1);
      const info = await btn.evaluate((el, src) => {
        const contrast = (0, eval)(src);
        const cs = getComputedStyle(el);
        return { bg: cs.backgroundColor, color: cs.color, ratio: contrast(cs.backgroundColor) };
      }, contrastWithWhiteSource());
      expect(info.color).toBe('rgb(255, 255, 255)');
      // #0d6efd was 4.50:1, passing only by rounding.
      expect(info.bg).toBe('rgb(12, 104, 240)');
      expect(info.ratio).toBeGreaterThanOrEqual(4.6);
    } finally {
      await ctx.close();
    }
  });
});
