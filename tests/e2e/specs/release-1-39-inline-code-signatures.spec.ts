/**
 * 1.39.0 — dotted code signatures are matched against inline scripts (#396).
 *
 * The catalogue names trackers by their call as well as their URL
 * (`mixpanel.init(`, `hbspt.forms.create(`, Adobe's `s.t()`). Until 1.39.0 a
 * pattern with a dot was taken for a URL fragment and never compared with an
 * inline body, so the call ran before consent. The follow-up commits refined
 * where a signature may start and what it tolerates:
 *
 *  - a4fb9ecd: a dotted signature starts where an identifier starts, so
 *    `fazCharts.t()` is not Adobe's `s.t()`;
 *  - 24fbced7: whitespace before the call parenthesis still matches, and a
 *    short owner behind another object (`obj.s.t()`) is not the tracker;
 *  - aed0eea3: a distinctive owner behind any object (`w.mixpanel.init(`,
 *    a minified alias of window) still matches, and whitespace around the
 *    member dots (`hbspt . forms . create(`) too.
 *
 * Each inline script below sets its own flag the moment it runs. The visitor
 * sees the effect: a tracker call that is held has not run before consent and
 * runs after Accept, in the same document; an unrelated script runs at once.
 * The HubSpot library case of af902157 is covered by hubspot-inline-embed.
 */
import type { Browser, Page } from '@playwright/test';
import { test, expect } from '../fixtures/wp-fixture';
import { wp } from '../utils/wp-env';

const FLAG = 'window.__fazSig=window.__fazSig||{};';

/** Inline bodies, keyed by the flag each one sets when it runs. */
const SCRIPTS: Record<string, string> = {
  // af902157: the plain dotted call.
  plainCall: `${FLAG}window.__fazSig.plainCall=1;window.mixpanel&&mixpanel.init("e2e");`,
  // 24fbced7: whitespace before the call parenthesis.
  spacedCall: `${FLAG}window.__fazSig.spacedCall=1;window.mixpanel&&mixpanel.init ("e2e");`,
  // aed0eea3: a distinctive owner reached through a minified alias of window.
  aliasOwner: `${FLAG}(function(w){w.__fazSig.aliasOwner=1;w.mixpanel&&w.mixpanel.init("e2e");})(window);`,
  // aed0eea3: whitespace around the member dots.
  spacedDots: `${FLAG}window.__fazSig.spacedDots=1;window.hbspt&&hbspt . forms . create({});`,
  // a4fb9ecd: the tail of another identifier is not Adobe's s.t().
  identifierTail: `${FLAG}window.__fazSig.identifierTail=1;var fazCharts={t:function(){}};fazCharts.t();`,
  // 24fbced7: a one-letter owner behind another object is not Adobe's s.t().
  shortOwnerProperty: `${FLAG}window.__fazSig.shortOwnerProperty=1;var fazObj={s:{t:function(){}}};fazObj.s.t();`,
};

const HELD = ['plainCall', 'spacedCall', 'aliasOwner', 'spacedDots'];
const UNRELATED = ['identifierTail', 'shortOwnerProperty'];

let postId = '';
let pageUrl = '';

async function freshVisit(browser: Browser): Promise<{ page: Page; close: () => Promise<void> }> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(`${pageUrl}${pageUrl.includes('?') ? '&' : '?'}n=${Date.now()}`, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('[data-faz-tag="accept-button"]').first()).toBeVisible({ timeout: 15_000 });
  return { page, close: () => context.close() };
}

async function ran(page: Page): Promise<Record<string, number>> {
  return page.evaluate(() => ({ ...((window as unknown as { __fazSig?: Record<string, number> }).__fazSig || {}) }));
}

async function scriptState(page: Page, key: string): Promise<{ type: string; category: string | null }> {
  return page.locator(`script#faz-sig-${key}`).evaluate((s) => ({
    type: (s as HTMLScriptElement).type,
    category: s.getAttribute('data-faz-category'),
  }));
}

test.describe('1.39.0 inline code signatures (#396 follow-ups)', () => {
  test.beforeAll(() => {
    const content = [
      '<!-- wp:html -->',
      ...Object.entries(SCRIPTS).map(([key, body]) => `<script id="faz-sig-${key}">${body}</script>`),
      '<!-- /wp:html -->',
    ].join('\n');
    const raw = wp([
      'post', 'create', '--post_type=page', '--post_status=publish',
      '--post_title=FAZ E2E inline code signatures', `--post_content=${content}`,
      `--user=${process.env.WP_ADMIN_USER || 'admin'}`, '--porcelain',
    ], { allowRetry: false }).trim();
    if (!/^\d+$/.test(raw)) throw new Error(`Expected a post ID, got ${JSON.stringify(raw)}`);
    postId = raw;
    pageUrl = wp(['post', 'get', postId, '--field=url']).trim();
  });

  test.afterAll(() => {
    if (postId) wp(['post', 'delete', postId, '--force'], { allowRetry: false });
  });

  for (const key of HELD) {
    test(`a tracker call (${key}) is held until Accept and then runs`, async ({ browser }) => {
      const { page, close } = await freshVisit(browser);
      try {
        await page.waitForTimeout(500);
        expect((await ran(page))[key], 'the tracker call has not run before consent').toBeUndefined();
        const state = await scriptState(page, key);
        expect(state.type, 'the server parked the inline call').toBe('text/plain');
        expect(state.category, 'under the tracker category').toMatch(/^(analytics|marketing)$/);

        await page.locator('[data-faz-tag="accept-button"]').first().click();
        await expect.poll(async () => (await ran(page))[key], { message: 'the call runs after Accept, without a reload', timeout: 10_000 }).toBe(1);
      } finally {
        await close();
      }
    });
  }

  for (const key of UNRELATED) {
    test(`an unrelated script ("${key}") is not taken for Adobe's s.t() and runs before consent`, async ({ browser }) => {
      const { page, close } = await freshVisit(browser);
      try {
        await expect.poll(async () => (await ran(page))[key], { message: 'the unrelated script ran on load', timeout: 10_000 }).toBe(1);
        const state = await scriptState(page, key);
        expect(state.category, 'nothing parked it').toBeNull();
        // The banner is still waiting for a choice: nothing was granted.
        await expect(page.locator('[data-faz-tag="accept-button"]').first()).toBeVisible();
      } finally {
        await close();
      }
    });
  }
});
