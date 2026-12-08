/**
 * 1.40.0 — string-built copies of the page's own markup are not held while
 * the consent runtime downloads, so Owl Carousel loop clones appear.
 *
 * wp.org forum, "Logo Slider in Signify Pro": the slider stayed empty until
 * the window was resized. Owl Carousel 2.3.4 builds its loop clones as
 * $(item.outerHTML + …): jQuery.parseHTML() parses the string in an inert
 * document, moves the nodes into a fragment and returns the fragment's
 * children on the next line. While the runtime was still downloading, the
 * inline bootstrap held that move because the slides carry <img>, so the
 * parse returned nothing.
 *
 *  - d74603df: an insertion into a document with no browsing context is never
 *    held, and a copy of an image the parser served on this page inherits its
 *    verdict.
 *  - 9a667673: the DOM backstop keeps such copies too, so a slide whose image
 *    is on a CDN host (Photon, Cloudflare, BunnyCDN) keeps its src.
 *
 * As in divi-menu-clone.spec.ts, the runtime is kept on its way so the page
 * runs inside the bootstrap's window, and the carousel's own DOM calls are
 * performed at that moment, reduced to what jQuery does.
 */
import * as fs from 'fs';
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';
import { test, expect } from '../fixtures/wp-fixture';
import { wp, wpEval } from '../utils/wp-env';

const CDN_IMAGE = 'https://cdn.faz-e2e.example/uploads/partner-logo.png';
const PNG = fs.readFileSync(fileURLToPath(new URL('../../../frontend/images/cookie.png', import.meta.url)));

let postId = '';
let pageUrl = '';

/** jQuery 3.7's parseHTML() + appendTo(), reduced to the DOM calls they make. */
async function owlClone(page: Page, itemSelector: string) {
  return page.evaluate((selector) => {
    const item = document.querySelector(selector) as HTMLElement;
    const stage = item.parentElement as HTMLElement;
    const before = stage.children.length;
    const context = document.implementation.createHTMLDocument('');
    const fragment = context.createDocumentFragment();
    const tmp = fragment.appendChild(context.createElement('div'));
    tmp.innerHTML = item.outerHTML;
    const nodes = Array.prototype.slice.call(tmp.childNodes) as Node[];
    (fragment.firstChild as HTMLElement).textContent = '';
    fragment.textContent = '';
    nodes.forEach((node) => fragment.appendChild(node));
    const parsed = Array.prototype.slice.call(fragment.childNodes) as HTMLElement[];
    const target = document.createDocumentFragment();
    parsed.forEach((node) => target.appendChild(node));
    stage.appendChild(target);
    // When the insertion was held the last child is still an original slide:
    // mark a clone only if one really landed.
    const added = stage.children.length - before;
    const clone = added === 1 ? stage.lastElementChild as HTMLElement : null;
    clone?.setAttribute('data-faz-e2e-clone', '1');
    return {
      runtimeArrived: document.documentElement.classList.contains('faz-ready'),
      parsed: parsed.length,
      added,
      cloneHasImage: !!clone?.querySelector('img'),
    };
  }, itemSelector);
}

async function openDuringDownload(page: Page) {
  await page.context().route(/^https:\/\/cdn\.faz-e2e\.example\//, (route) =>
    route.fulfill({ status: 200, contentType: 'image/png', body: PNG }));
  // Keep the deferred runtime on its way: the bootstrap holds insertions only
  // until it arrives.
  await page.route(/faz-cookie-manager\/frontend\/js\/script(\.min)?\.js/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 12_000));
    await route.continue().catch(() => {});
  });
  void page.goto(`${pageUrl}${pageUrl.includes('?') ? '&' : '?'}n=${Date.now()}`, { waitUntil: 'domcontentloaded' }).catch(() => {});
  await expect(page.locator('#faz-e2e-owl .owl-item').nth(1)).toBeAttached({ timeout: 10_000 });
}

test.describe('Owl Carousel loop clones while the runtime downloads', () => {
  test.beforeAll(() => {
    const local = lastLine(wpEval(`echo plugins_url( 'frontend/images/cookie.png', WP_PLUGIN_DIR . '/faz-cookie-manager/faz-cookie-manager.php' );`));
    const content = [
      '<!-- wp:html -->',
      '<div class="owl-carousel" id="faz-e2e-owl"><div class="owl-stage">',
      `<div class="owl-item" id="faz-e2e-local"><a href="${new URL(local).origin}/"><img src="${local}" alt="Local partner" width="64" height="64"></a></div>`,
      `<div class="owl-item" id="faz-e2e-cdn"><img src="${CDN_IMAGE}" srcset="${CDN_IMAGE}?w=400 400w" alt="CDN partner" width="64" height="64"></div>`,
      '</div></div>',
      '<div id="faz-e2e-elsewhere"></div>',
      '<!-- /wp:html -->',
    ].join('');
    const raw = wp([
      'post', 'create', '--post_type=page', '--post_status=publish',
      '--post_title=FAZ E2E Owl Carousel clones', `--post_content=${content}`,
      `--user=${process.env.WP_ADMIN_USER || 'admin'}`, '--porcelain',
    ], { allowRetry: false }).trim();
    if (!/^\d+$/.test(raw)) throw new Error(`Expected a post ID, got ${JSON.stringify(raw)}`);
    postId = raw;
    pageUrl = wp(['post', 'get', postId, '--field=url']).trim();
  });

  test.afterAll(() => {
    if (postId) wp(['post', 'delete', postId, '--force'], { allowRetry: false });
  });

  test('a clone built from a slide\'s outerHTML is returned by the parse and lands in the stage at once', async ({ browser }) => {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    try {
      await openDuringDownload(page);
      const result = await owlClone(page, '#faz-e2e-local');
      expect(result.runtimeArrived, 'the runtime is still downloading').toBe(false);
      expect(result.parsed, 'the string parse returns the slide it was given').toBe(1);
      expect(result.added, 'the clone is in the stage on the same turn').toBe(1);
      expect(result.cloneHasImage, 'with its logo').toBe(true);
    } finally {
      await ctx.close();
    }
  });

  test('a clone of a CDN-hosted slide keeps its image after the backstop has seen it', async ({ browser }) => {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    try {
      await openDuringDownload(page);
      const result = await owlClone(page, '#faz-e2e-cdn');
      expect(result.runtimeArrived).toBe(false);
      expect(result.parsed).toBe(1);
      expect(result.added, 'the clone is in the stage, so what is read below is the clone').toBe(1);
      // Let the bootstrap's observer look at the inserted clone.
      await page.waitForTimeout(500);
      const img = page.locator('[data-faz-e2e-clone] img').first();
      await expect(img, 'the CDN image keeps its src').toHaveAttribute('src', CDN_IMAGE);
      await expect(img, 'and its srcset').toHaveAttribute('srcset', `${CDN_IMAGE}?w=400 400w`);
      await expect(img, 'nothing is parked on it').not.toHaveAttribute('data-faz-src', /.*/);

      // Control: a string-built image the server never served is still not live.
      const foreign = await page.evaluate(() => {
        const context = document.implementation.createHTMLDocument('');
        const holder = context.createElement('div');
        holder.innerHTML = '<img id="faz-e2e-foreign" src="https://tracker.faz-e2e.example/pixel.gif">';
        const target = document.getElementById('faz-e2e-elsewhere') as HTMLElement;
        target.appendChild(holder.firstChild as Node);
        return new Promise<string | null>((resolve) => setTimeout(() => {
          const el = document.getElementById('faz-e2e-foreign');
          resolve(el ? el.getAttribute('src') : null);
        }, 300));
      });
      expect(foreign, 'an unserved cross-origin copy is held or parked').not.toBe('https://tracker.faz-e2e.example/pixel.gif');
    } finally {
      await ctx.close();
    }
  });
});

function lastLine(out: string): string {
  return out.trim().split('\n').pop() || '';
}
