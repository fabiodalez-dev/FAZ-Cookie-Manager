/**
 * 1.34.4 — the bootstrap and the restore path, in a real browser on a generic
 * theme.
 *
 *  - Moving the server's own markup is not held (f179286c). Divi's Salvattore
 *    pulls a WooCommerce gallery out with Range.extractContents() and appends
 *    it back inside column divs while the runtime is still downloading; the
 *    bootstrap held that append because it carried <img>, the column stayed
 *    empty on Divi's next line and the gallery vanished. The same sequence is
 *    replayed here on plain markup. Script-built images are still held.
 *  - The exemption follows the URL the server judged, not the element
 *    (f505b10a): a server <iframe> whose src is rewritten through its Attr node
 *    and inserted back is judged like any other insertion.
 *  - A script inserted dynamically before the runtime arrives is parked in
 *    place (javascript/blocked, no data-fazcookie) and is now restored and run
 *    once on consent (033a9868); before, it stayed dead after Accept.
 *
 * The runtime download is held back with a route delay so the page script
 * runs in the bootstrap's window, as it does on a slow visit. The tracker URL
 * is answered locally and never reaches the network.
 */
import type { Page } from '@playwright/test';
import { expect, test } from '../fixtures/wp-fixture';
import { acquireSharedWordPressLock } from '../utils/shared-wordpress-lock';
import { restoreSite, runTeardown } from '../utils/teardown';
import { wpEval } from '../utils/wp-env';

const GALLERY_SLUG = 'faz-e2e-1344-served-markup';
const PARKED_SLUG = 'faz-e2e-1344-parked-script';
const RUNTIME_RE = /faz-cookie-manager\/frontend\/js\/script(\.min)?\.js/;
const RUNTIME_DELAY_MS = 25_000;

function upsertRawPage(slug: string, title: string, content: string): string {
  const b64 = Buffer.from(content, 'utf8').toString('base64');
  // kses would strip <script>/<iframe>; WP-CLI runs as user 0.
  return wpEval(`
    kses_remove_filters();
    $existing = get_page_by_path( '${slug}', OBJECT, 'page' );
    $data = array( 'post_type' => 'page', 'post_status' => 'publish', 'post_name' => '${slug}', 'post_title' => '${title}', 'post_content' => base64_decode( '${b64}' ) );
    if ( $existing ) { $data['ID'] = $existing->ID; $id = wp_update_post( $data ); } else { $id = wp_insert_post( $data ); }
    echo get_permalink( $id );
  `).trim();
}

/** Open the page with the consent runtime held back, and wait until the parser has built the probes. */
async function openWithRuntimeHeld(page: Page, url: string, ready: string): Promise<void> {
  await page.route(RUNTIME_RE, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, RUNTIME_DELAY_MS));
    await route.continue().catch(() => {});
  });
  void page.goto(url, { waitUntil: 'domcontentloaded' }).catch(() => {});
  await page.waitForFunction((selector) => !!(window as any)._fazBootstrap && !!document.querySelector(selector), ready, { timeout: 30_000 });
}

test.describe('1.34.4 — moving server-rendered markup while the runtime downloads', () => {
  test.describe.configure({ mode: 'serial' });
  let url = '';

  test.beforeAll(async ({}, testInfo) => {
    testInfo.setTimeout(41 * 60_000);
    await acquireSharedWordPressLock();
    const img = '/wp-includes/images/w-logo-blue.png';
    url = upsertRawPage(GALLERY_SLUG, 'FAZ E2E 1.34.4 served markup', [
      `<div id="faz-e2e-gallery" data-columns="2"><img src="${img}?a" alt="first" width="40" height="40"><img src="${img}?b" alt="second" width="40" height="40"></div>`,
      '<div id="faz-e2e-frames">',
      '<iframe id="faz-e2e-frame-same" src="/wp-includes/images/blank.gif" width="20" height="20" title="same"></iframe>',
      '<iframe id="faz-e2e-frame-changed" src="/wp-includes/images/blank.gif?x" width="20" height="20" title="changed"></iframe>',
      '</div><p id="faz-e2e-served-end">end</p>',
    ].join(''));
  });

  test.afterAll(() => runTeardown([['gallery page', () => restoreSite(`$delete_page( '${GALLERY_SLUG}' );`)]]));

  test('regrouping the server gallery into columns keeps the images in place on the next line', async ({ browser }) => {
    test.setTimeout(90_000);
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    try {
      await openWithRuntimeHeld(page, url, '#faz-e2e-served-end');
      const result = await page.evaluate(() => {
        // Salvattore: pull the children out, add the column, append them back,
        // then serialize the gallery on the very next line.
        const gallery = document.getElementById('faz-e2e-gallery')!;
        const range = document.createRange();
        range.selectNodeContents(gallery);
        const children = range.extractContents();
        const column = document.createElement('div');
        column.className = 'column size-1of2';
        gallery.appendChild(column);
        column.appendChild(children);
        const served = {
          inColumn: column.querySelectorAll('img').length,
          html: gallery.outerHTML,
        };
        // Control: an image a script builds is still held until the runtime judges it.
        const built = document.createElement('img');
        built.src = '/wp-includes/images/w-logo-blue.png?built';
        const holder = document.createElement('div');
        holder.id = 'faz-e2e-built-holder';
        document.body.appendChild(holder);
        holder.appendChild(built);
        return { ...served, builtConnected: built.isConnected, runtimeLoaded: document.documentElement.classList.contains('faz-ready') };
      });
      expect(result.runtimeLoaded, 'the operation ran before the runtime arrived').toBe(false);
      expect(result.inColumn, 'both server images are in the column on the next line').toBe(2);
      expect(result.html).toContain('w-logo-blue.png?a');
      expect(result.html).toContain('w-logo-blue.png?b');
      expect(result.builtConnected, 'a script-built image is still held by the bootstrap').toBe(false);

      // Once the runtime arrives the gallery is still complete and visible.
      await page.waitForFunction(() => document.documentElement.classList.contains('faz-ready'), null, { timeout: 40_000 });
      await expect(page.locator('#faz-e2e-gallery .column img')).toHaveCount(2);
      await expect(page.locator('#faz-e2e-gallery .column img').first()).toBeVisible();
    } finally {
      await ctx.close();
    }
  });

  test('a server iframe moved unchanged goes through; one whose src was rewritten through its Attr node is judged first', async ({ browser }) => {
    test.setTimeout(90_000);
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    try {
      await openWithRuntimeHeld(page, url, '#faz-e2e-served-end');
      const result = await page.evaluate(() => {
        const box = document.getElementById('faz-e2e-frames')!;
        const same = document.getElementById('faz-e2e-frame-same') as HTMLIFrameElement;
        same.remove();
        box.appendChild(same);
        const changed = document.getElementById('faz-e2e-frame-changed') as HTMLIFrameElement;
        changed.remove();
        // Reaches the attribute directly, past the src setter and setAttribute.
        changed.getAttributeNode('src')!.value = '/wp-includes/images/blank.gif?rewritten';
        box.appendChild(changed);
        return { same: same.isConnected, changed: changed.isConnected, runtimeLoaded: document.documentElement.classList.contains('faz-ready') };
      });
      expect(result.runtimeLoaded, 'the operation ran before the runtime arrived').toBe(false);
      expect(result.same, 'the unchanged server iframe moves at once').toBe(true);
      expect(result.changed, 'a rewritten URL is not the one the server judged: the insertion waits for a verdict').toBe(false);

      // Same-origin, so the runtime lets it in once it arrives.
      await expect.poll(() => page.evaluate(() => !!document.getElementById('faz-e2e-frame-changed')?.isConnected), { timeout: 40_000 }).toBe(true);
    } finally {
      await ctx.close();
    }
  });
});

test.describe('1.34.4 — a script parked in place is restored on consent', () => {
  test.describe.configure({ mode: 'serial' });
  let url = '';

  test.beforeAll(async ({}, testInfo) => {
    testInfo.setTimeout(41 * 60_000);
    await acquireSharedWordPressLock();
    // The tracker URL is split so the server-side blocker does not read this
    // inline loader as a tracker of its own: what is under test is the script
    // it inserts at runtime.
    const loader = "(function(){var s=document.createElement('script');s.id='faz-e2e-1344-dyn';"
      + "s.src='https://connect.'+'face'+'book.net/en_US/fbev'+'ents.js?faz_e2e_1344=1';"
      + 'document.head.appendChild(s);})();';
    url = upsertRawPage(PARKED_SLUG, 'FAZ E2E 1.34.4 parked script', `<p>parked script probe</p><script id="faz-e2e-1344-loader">${loader}</script>`);
  });

  test.afterAll(() => runTeardown([['parked script page', () => restoreSite(`$delete_page( '${PARKED_SLUG}' );`)]]));

  test('a tracker inserted by a page script before the runtime arrives runs once after Accept, never before', async ({ browser }) => {
    test.setTimeout(60_000);
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    const hits: string[] = [];
    await page.route(/connect\.facebook\.net\/en_US\/fbevents\.js/, async (route) => {
      hits.push(route.request().url());
      await route.fulfill({
        status: 200,
        contentType: 'application/javascript',
        body: 'window.__fazE2E1344Runs = (window.__fazE2E1344Runs || 0) + 1;',
      });
    });
    try {
      await page.goto(url, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => document.documentElement.classList.contains('faz-ready'), null, { timeout: 20_000 });

      const parked = page.locator('script#faz-e2e-1344-dyn');
      await expect(parked, 'the inserted script is in the document, parked in place').toHaveCount(1);
      await expect(parked).toHaveAttribute('type', 'javascript/blocked');
      await expect(parked).toHaveAttribute('data-faz-blocked-by-us', '1');
      expect(await parked.getAttribute('data-fazcookie'), 'parked with no category tag: the case the restore used to skip').toBeNull();
      await page.waitForTimeout(500);
      expect(hits, 'no tracker request before consent').toEqual([]);
      expect(await page.evaluate(() => (window as any).__fazE2E1344Runs)).toBeUndefined();

      await page.locator('[data-faz-tag="accept-button"]').first().click();

      await expect.poll(() => page.evaluate(() => (window as any).__fazE2E1344Runs ?? 0), { message: 'the parked tracker ran after Accept', timeout: 15_000 }).toBe(1);
      // Runs once: the restored copy replaced the parked one and no marker is left.
      await page.waitForTimeout(1_000);
      expect(await page.evaluate(() => (window as any).__fazE2E1344Runs)).toBe(1);
      expect(hits).toHaveLength(1);
      expect(await page.locator('script[src*="faz_e2e_1344=1"][type="javascript/blocked"]').count()).toBe(0);
      expect(await page.locator('script[src*="faz_e2e_1344=1"][data-faz-blocked-by-us]').count()).toBe(0);
    } finally {
      await ctx.close();
    }
  });
});
