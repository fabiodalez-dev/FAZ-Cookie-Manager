/**
 * The whole life of a consent decision, as a visitor lives it.
 *
 * Every other spec checks one moment — the banner appears, a click writes the
 * cookie, a probe is blocked. This one follows a single visitor through the
 * sequence the plugin exists for, and after each step asks the two questions
 * that matter: what did the banner do, and what actually RAN.
 *
 *   first visit  → banner shown, the server-rendered tag and a script-built
 *                  tag both held
 *   decide       → accept, reject, the X, or a save from the preference
 *                  center; the banner goes, the revisit button comes, the tags
 *                  run or stay held as decided
 *   return       → a fresh navigation in the same browser: no banner, the
 *                  decision applied from the start of the page
 *   reopen       → the revisit button brings the banner back, Customise opens
 *                  the preference center with the stored choice ticked; closing it without saving changes
 *                  nothing; saving a different choice takes effect
 *
 * Two tags, because the two halves of the client-side enforcement are
 * different code: the server rewrites the GTM tag in the page content to
 * type="text/plain" and the RUNTIME restores it; the dynamic probe is built
 * by page script and held by the inline BOOTSTRAP until the runtime decides.
 * The Google request is answered locally by the route below — nothing leaves
 * the machine — and the answer counts its own executions.
 */
import { randomUUID } from 'node:crypto';
import type { BrowserContext, Page } from '@playwright/test';
import { expect, test } from '../fixtures/wp-fixture';
import { resetDefaultBannerState } from '../utils/seed-defaults';
import { wp, wpEval } from '../utils/wp-env';
import { clickFirstVisible } from '../utils/ui';

let pagePath: string;
const GTM_URL = 'https://www.googletagmanager.com/gtag/js?id=G-FAZLIFECYCLE';
const PAGE_CONTENT = `<p>Consent lifecycle fixture.</p><script async src="${GTM_URL}"></script>`;

type BannerOptions = { closeWithReject?: boolean };

function configureBanner(opts: BannerOptions = {}): void {
  wpEval(`
    $controller = \\FazCookie\\Admin\\Modules\\Banners\\Includes\\Controller::get_instance();
    $banner = $controller->get_active_banner();
    if ( ! $banner ) { throw new RuntimeException( 'no active banner' ); }
    $s = $banner->get_settings();
    $s['settings']['type'] = 'box';
    $s['settings']['preferenceCenterType'] = 'popup';
    $s['settings']['allowCloseButtonWithReject'] = ${opts.closeWithReject ? 'true' : 'false'};
    $s['config']['notice']['elements']['closeButton']['status'] = true;
    $s['config']['notice']['elements']['buttons']['elements']['reject']['status'] = true;
    $s['config']['revisitConsent']['status'] = true;
    $s['behaviours']['reloadBannerOnAccept']['status'] = false;
    $banner->set_settings( $s );
    $banner->save();
    delete_option( 'faz_banner_template' );
    if ( function_exists( 'faz_clear_banner_template_cache' ) ) { faz_clear_banner_template_cache(); }
    $controller->delete_cache();
  `);
}

/** Answer the GTM request locally; the body counts its own executions. */
async function routeGtm(context: BrowserContext): Promise<void> {
  await context.route(/googletagmanager\.com/, (route) => route.fulfill({
    status: 200,
    contentType: 'application/javascript',
    body: new URL(route.request().url()).searchParams.get('id') === 'G-FAZLIFECYCLE'
      ? 'window.__fazLifecycleGtm = (window.__fazLifecycleGtm || 0) + 1;'
      : '',
  }));
}

async function open(page: Page, path = pagePath): Promise<void> {
  await page.goto(path, { waitUntil: 'domcontentloaded' });
  // The runtime is deferred; it flags the page once it has its configuration
  // and has taken over from the bootstrap. Every assertion below is about the
  // runtime's decisions.
  await page.waitForFunction(() => (window as any)._fazRuntimeStarted === true, undefined, { timeout: 15_000 });
}

/** Build an analytics script the way page code does, after load. */
async function injectDynamicProbe(page: Page, category: 'analytics' | 'marketing' = 'analytics'): Promise<void> {
  await page.evaluate((category) => {
    const w = window as any;
    const counter = category === 'analytics' ? '__fazLifecycleDyn' : '__fazLifecycleMarketing';
    w[counter] = w[counter] || 0;
    const s = document.createElement('script');
    s.setAttribute('data-fazcookie', 'fazcookie-' + category);
    s.src = 'data:text/javascript;base64,' + btoa(`window.${counter} = (window.${counter} || 0) + 1;`);
    document.head.appendChild(s);
  }, category);
}

async function counters(page: Page): Promise<{ gtm: number; dyn: number }> {
  return page.evaluate(() => ({
    gtm: (window as any).__fazLifecycleGtm || 0,
    dyn: (window as any).__fazLifecycleDyn || 0,
  }));
}

async function expectRan(page: Page, which: 'gtm' | 'dyn'): Promise<void> {
  const name = which === 'gtm' ? '__fazLifecycleGtm' : '__fazLifecycleDyn';
  await page.waitForFunction((n) => ((window as any)[n] || 0) >= 1, name, { timeout: 8_000 });
}

/** Held means: still not run after the runtime has had every chance to. */
async function expectHeld(page: Page): Promise<void> {
  await page.waitForTimeout(1_200);
  expect(await counters(page)).toEqual({ gtm: 0, dyn: 0 });
  // The server-side park is still in place, so a later consent can restore it.
  await expect(page.locator(`script[src*="G-FAZLIFECYCLE"][type="text/plain"], script[data-faz-src*="G-FAZLIFECYCLE"]`).first()).toBeAttached();
}

/**
 * Read from the browser context, not the document: a withdrawal reloads the
 * page so that what already ran stops, and a document read can land on the
 * navigation in between.
 */
async function consentValue(page: Page, category: string): Promise<string> {
  const cookie = (await page.context().cookies()).find((c) => c.name === 'fazcookie-consent');
  const value = cookie ? cookie.value : '';
  let raw = value;
  try { raw = decodeURIComponent(value); } catch { /* keep the raw value */ }
  const hit = raw.match(new RegExp(`(?:^|,)${category}:(yes|no)`));
  return hit ? hit[1] : '';
}

const notice = (page: Page) => page.locator('[data-faz-tag="notice"]');
const revisit = (page: Page) => page.locator('.faz-btn-revisit-wrapper');
const detail = (page: Page) => page.locator('[data-faz-tag="detail"]');

async function expectBannerShown(page: Page): Promise<void> {
  await expect(notice(page)).toBeVisible({ timeout: 10_000 });
  await expect(revisit(page)).toBeHidden();
}

async function expectBannerGone(page: Page): Promise<void> {
  await expect(notice(page)).toBeHidden({ timeout: 10_000 });
  await expect(revisit(page)).toBeVisible({ timeout: 10_000 });
}

async function click(page: Page, selectors: string[], what: string): Promise<void> {
  expect(await clickFirstVisible(page, selectors, 5_000), `${what} should be clickable`).toBeTruthy();
}

const ACCEPT = ['[data-faz-tag="accept-button"]', '.faz-btn-accept'];
const REJECT = ['[data-faz-tag="reject-button"]', '.faz-btn-reject'];
const CLOSE = ['[data-faz-tag="close-button"]', '.faz-banner-btn-close'];
const CUSTOMIZE = ['[data-faz-tag="settings-button"]', '.faz-btn-customize'];
const SAVE = ['[data-faz-tag="detail-save-button"]', '.faz-btn-preferences'];
const DETAIL_ACCEPT = ['[data-faz-tag="detail-accept-button"]'];
const DETAIL_CLOSE = ['[data-faz-tag="detail-close"]', '.faz-btn-close'];

/**
 * The revisit button reopens the BANNER (as a11y-keyboard-revisit.spec.ts
 * pins); the preference center is one click further, through Customise.
 */
async function reopen(page: Page): Promise<void> {
  await click(page, ['.faz-btn-revisit-wrapper button', '.faz-btn-revisit'], 'revisit button');
  await expect(notice(page)).toBeVisible({ timeout: 10_000 });
  await click(page, CUSTOMIZE, 'customize');
  await expect(detail(page)).toBeVisible({ timeout: 10_000 });
}

function analyticsToggle(page: Page) {
  return page.locator('#fazSwitchanalytics, #fazCategoryDirectanalytics').first();
}

async function setAnalytics(page: Page, checked: boolean): Promise<void> {
  const toggle = analyticsToggle(page);
  await expect(toggle).toHaveCount(1);
  if ((await toggle.isChecked()) === checked) return;
  // Through the keyboard, as a visitor without a mouse does: the input sits
  // under the styled switch, where a coordinate click lands on the overlay.
  await toggle.focus();
  await page.keyboard.press('Space');
  await expect(toggle).toBeChecked({ checked });
}

test.describe.serial('Banner consent lifecycle: close, return, reopen', () => {
  let fixtureId = 0;

  test.beforeAll(() => {
    resetDefaultBannerState();
    const slug = `faz-e2e-consent-lifecycle-${randomUUID()}`;
    fixtureId = Number(wp([
      'post', 'create', '--post_type=page', '--post_status=publish',
      '--post_title=Consent lifecycle', `--post_name=${slug}`, `--post_content=${PAGE_CONTENT}`, '--porcelain',
    ], { allowRetry: false }));
    if (!fixtureId) throw new Error('Could not create the consent lifecycle fixture.');
    pagePath = `/${slug}/`;
    configureBanner();
  });

  test.afterAll(() => {
    if (fixtureId) wpEval(`wp_trash_post( ${fixtureId} );`);
    resetDefaultBannerState();
  });

  test('accept → return visit → reopen, withdraw analytics → return visit', async ({ browser }) => {
    const context = await browser.newContext();
    await routeGtm(context);
    const page = await context.newPage();
    try {
      // First visit: nothing optional runs before a decision.
      await open(page);
      await expectBannerShown(page);
      await injectDynamicProbe(page);
      await expectHeld(page);

      // Accept all: both held tags run without a reload.
      await click(page, ACCEPT, 'accept');
      await expectBannerGone(page);
      await expectRan(page, 'gtm');
      await expectRan(page, 'dyn');
      expect(await consentValue(page, 'analytics')).toBe('yes');

      // Return visit: no banner, and the decision applies from the start.
      await open(page);
      await expectBannerGone(page);
      await expectRan(page, 'gtm');
      await injectDynamicProbe(page);
      await expectRan(page, 'dyn');

      // Reopen: the stored choice is what the preference center shows.
      await reopen(page);
      await expect(analyticsToggle(page)).toBeChecked();
      // Withdraw analytics and save.
      await setAnalytics(page, false);
      await click(page, SAVE, 'save preferences');
      await expect(detail(page)).toBeHidden({ timeout: 10_000 });
      await expect(revisit(page)).toBeVisible();
      await expect.poll(() => consentValue(page, 'analytics')).toBe('no');

      // Return visit after withdrawal: no banner, analytics held again.
      await open(page);
      await expectBannerGone(page);
      await injectDynamicProbe(page);
      await expectHeld(page);
    } finally {
      await context.close();
    }
  });

  test('reject → return visit → reopen, close without saving → accept from the preference center', async ({ browser }) => {
    const context = await browser.newContext();
    await routeGtm(context);
    const page = await context.newPage();
    try {
      await open(page);
      await expectBannerShown(page);

      await click(page, REJECT, 'reject');
      await expectBannerGone(page);
      expect(await consentValue(page, 'analytics')).toBe('no');
      await injectDynamicProbe(page);
      await expectHeld(page);

      // Return visit: the refusal is remembered — no banner, nothing runs.
      await open(page);
      await expectBannerGone(page);
      await injectDynamicProbe(page);
      await expectHeld(page);

      // Reopen, flip the toggle, then CLOSE without saving: nothing changes.
      await reopen(page);
      await expect(analyticsToggle(page)).not.toBeChecked();
      await setAnalytics(page, true);
      await click(page, DETAIL_CLOSE, 'preference center close');
      await expect(detail(page)).toBeHidden({ timeout: 10_000 });
      expect(await consentValue(page, 'analytics')).toBe('no');
      expect(await counters(page)).toEqual({ gtm: 0, dyn: 0 });

      // Reopen once more. What the switch shows after an unsaved flip is the
      // next test; here only the consent itself matters.
      await reopen(page);
      // Accept all from inside the preference center: the held tags run now.
      await click(page, DETAIL_ACCEPT, 'accept from preference center');
      await expect(detail(page)).toBeHidden({ timeout: 10_000 });
      await expectRan(page, 'gtm');
      await expectRan(page, 'dyn');
      await expect.poll(() => consentValue(page, 'analytics')).toBe('yes');

      // And the change survives the next navigation.
      await open(page);
      await expectBannerGone(page);
      await expectRan(page, 'gtm');
    } finally {
      await context.close();
    }
  });

  // The switches are a draft until a save (#432). Closing the preference
  // center is a cancel: the next time it opens every switch shows the stored
  // consent, and a later save cannot record a choice that was abandoned.
  test('closing the preference center without saving discards the unsaved switch', async ({ browser }) => {
    const context = await browser.newContext();
    await routeGtm(context);
    const page = await context.newPage();
    try {
      await open(page);
      await click(page, REJECT, 'reject');
      await expectBannerGone(page);

      // The close button.
      await reopen(page);
      await setAnalytics(page, true);
      await click(page, DETAIL_CLOSE, 'preference center close');
      await expect(detail(page)).toBeHidden({ timeout: 10_000 });
      await reopen(page);
      await expect(analyticsToggle(page)).not.toBeChecked();

      // Escape.
      await setAnalytics(page, true);
      await page.keyboard.press('Escape');
      await expect(detail(page)).toBeHidden({ timeout: 10_000 });
      await reopen(page);
      await expect(analyticsToggle(page)).not.toBeChecked();

      // A save from the reopened panel records what it shows: the refusal.
      await click(page, SAVE, 'save preferences');
      await expect(detail(page)).toBeHidden({ timeout: 10_000 });
      expect(await consentValue(page, 'analytics')).toBe('no');
      expect(await counters(page)).toEqual({ gtm: 0, dyn: 0 });

      // And the return visit agrees.
      await open(page);
      await expectBannerGone(page);
      expect(await consentValue(page, 'analytics')).toBe('no');
      expect(await counters(page)).toEqual({ gtm: 0, dyn: 0 });
    } finally {
      await context.close();
    }
  });

  test('customize → save a partial choice → return visit applies it', async ({ browser }) => {
    const context = await browser.newContext();
    await routeGtm(context);
    const page = await context.newPage();
    const marketingExecutions = () => page.evaluate(() => (window as any).__fazLifecycleMarketing || 0);
    try {
      await open(page);
      await expectBannerShown(page);
      await injectDynamicProbe(page, 'marketing');

      // Open the preference center from the banner, opt into analytics only.
      await click(page, CUSTOMIZE, 'customize');
      await expect(detail(page)).toBeVisible({ timeout: 10_000 });
      await expect(analyticsToggle(page)).not.toBeChecked();
      await setAnalytics(page, true);
      await click(page, SAVE, 'save preferences');
      await expectBannerGone(page);
      await expectRan(page, 'gtm');
      expect(await consentValue(page, 'analytics')).toBe('yes');
      expect(await consentValue(page, 'marketing')).toBe('no');
      await page.waitForTimeout(1_200);
      expect(await marketingExecutions()).toBe(0);

      await open(page);
      await expectBannerGone(page);
      await injectDynamicProbe(page, 'marketing');
      await expectRan(page, 'gtm');
      await reopen(page);
      await expect(analyticsToggle(page)).toBeChecked();
      await expect(page.locator('#fazSwitchmarketing, #fazCategoryDirectmarketing').first()).not.toBeChecked();
      await page.waitForTimeout(1_200);
      expect(await marketingExecutions()).toBe(0);

      await click(page, DETAIL_ACCEPT, 'accept from preference center');
      await expect.poll(marketingExecutions).toBe(1);
    } finally {
      await context.close();
    }
  });

  test('close (X) counts as a refusal, is remembered, and the choice can be reopened', async ({ browser }) => {
    // The X next to a Reject button is hidden by default (EDPB 03/2022,
    // Garante 10/06/2021); the per-banner override puts it back.
    configureBanner({ closeWithReject: true });
    const closePath = pagePath + '?faz-e2e-close=1';
    const context = await browser.newContext();
    await routeGtm(context);
    const page = await context.newPage();
    try {
      await open(page, closePath);
      await expectBannerShown(page);
      await expect(page.locator(CLOSE.join(', ')).first()).toBeVisible();

      await click(page, CLOSE, 'close (X)');
      await expectBannerGone(page);
      expect(await consentValue(page, 'analytics')).toBe('no');
      await injectDynamicProbe(page);
      await expectHeld(page);

      // Return visit: closed is a decision, not a postponement.
      await open(page, closePath);
      await expectBannerGone(page);
      await injectDynamicProbe(page);
      await expectHeld(page);

      // Reopen and accept: everything that was held runs.
      await reopen(page);
      await click(page, DETAIL_ACCEPT, 'accept from preference center');
      await expectRan(page, 'gtm');
      await expectRan(page, 'dyn');
    } finally {
      await context.close();
      configureBanner();
    }
  });
});
