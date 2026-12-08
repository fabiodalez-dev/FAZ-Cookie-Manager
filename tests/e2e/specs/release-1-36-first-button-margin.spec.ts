import type { Browser } from '@playwright/test';
import { expect, test } from '../fixtures/wp-fixture';
import { acquireSharedWordPressLock } from '../utils/shared-wordpress-lock';
import { restoreSite, runTeardown } from '../utils/teardown';
import { wpEval } from '../utils/wp-env';

/**
 * 1.36.0 — the 16px top margin of the first notice button on phones (#368,
 * #369 review, commit 0714fa7b).
 *
 * When the phone layout stopped reordering the notice buttons with CSS, the
 * 16px top margin the templates gave Accept (the first button under the
 * description) moved to "whichever button is first". The first version did
 * that with one generic rule at 440px for every template, which handed 16px to
 * the Classic template (which never had it, it keeps 10px) and to the
 * Full-width banner between 426px and 440px (its own breakpoint is 425px).
 *
 * What a visitor's phone shows is asserted through the computed margin of the
 * first visible notice button:
 *  - Box at 390px: 16px (the template's look is kept);
 *  - Classic at 390px: not 16px;
 *  - Full-width banner at 432px: not 16px; at 390px: 16px.
 */

type Snapshot = { settings: string; layout: string };

const DELETE_CACHED_CSS = `$wpdb->query("DELETE FROM {$wpdb->options} WHERE option_name LIKE '%faz_boosted_css%'")`;
const FLUSH =
  `\\FazCookie\\Admin\\Modules\\Banners\\Includes\\Controller::get_instance()->delete_cache();` +
  `delete_option('faz_banner_template');` +
  `if(function_exists('faz_clear_banner_template_cache')){faz_clear_banner_template_cache();}` +
  `global $wpdb;${DELETE_CACHED_CSS};`;

function snapshot(): Snapshot {
  const out = wpEval(
    `global $wpdb;$s=(string)$wpdb->get_var("SELECT settings FROM {$wpdb->prefix}faz_banners WHERE banner_default=1 LIMIT 1");` +
      `$o=get_option('faz_settings',array());$l=isset($o['banner_control']['mobile_layout'])?$o['banner_control']['mobile_layout']:'';` +
      `echo "\\n".wp_json_encode(array('settings'=>base64_encode($s),'layout'=>$l));`,
  );
  return JSON.parse(out.trim().split('\n').pop() ?? '') as Snapshot;
}

function restore(snap: Snapshot | null): void {
  if (!snap) return;
  const layout = JSON.stringify(snap.layout || '');
  restoreSite(
    `if(''!=='${snap.settings}'){$check('banner settings',$wpdb->update($wpdb->prefix.'faz_banners',array('settings'=>base64_decode('${snap.settings}')),array('banner_default'=>1)));}` +
      `$o=get_option('faz_settings',array());if(!is_array($o)){$o=array();}` +
      `if(!isset($o['banner_control'])||!is_array($o['banner_control'])){$o['banner_control']=array();}` +
      `$l=${layout};if(''===$l){unset($o['banner_control']['mobile_layout']);}else{$o['banner_control']['mobile_layout']=$l;}$set_option('faz_settings',$o);` +
      `$drop_option('faz_banner_template');$check('cached banner CSS',${DELETE_CACHED_CSS});` +
      FLUSH,
  );
}

function setBanner(type: string, position: string, ptype: string): void {
  wpEval(
    `global $wpdb;$t=$wpdb->prefix.'faz_banners';` +
      `$s=json_decode($wpdb->get_var("SELECT settings FROM $t WHERE banner_default=1 LIMIT 1"),true);` +
      `$s['settings']['type']='${type}';$s['settings']['position']='${position}';$s['settings']['preferenceCenterType']='${ptype}';` +
      `$s['settings']['applicableLaw']='gdpr';$s['settings']['buttonOrder']='settings-reject-accept';` +
      `$wpdb->update($t,array('settings'=>wp_json_encode($s)),array('banner_default'=>1));` +
      `$o=get_option('faz_settings',array());if(!is_array($o)){$o=array();}` +
      `if(!isset($o['banner_control'])||!is_array($o['banner_control'])){$o['banner_control']=array();}` +
      `$o['banner_control']['mobile_layout']='comfortable';update_option('faz_settings',$o);` +
      FLUSH,
  );
}

/** Container class and the computed top margin of the first visible notice button. */
async function firstButtonMargin(browser: Browser, width: number) {
  const context = await browser.newContext({ viewport: { width, height: 844 } });
  const page = await context.newPage();
  try {
    await page.goto(`/?faz_margin_e2e=${Date.now()}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.faz-consent-container .faz-notice-btn-wrapper .faz-btn', { state: 'visible', timeout: 20_000 });
    const result = await page.evaluate(() => {
      const container = document.querySelector('#faz-consent');
      const buttons = [...document.querySelectorAll('.faz-consent-container .faz-notice-btn-wrapper .faz-btn')].filter(
        (el) => (el as HTMLElement).offsetParent !== null,
      );
      const first = buttons[0] as HTMLElement | undefined;
      return {
        containerClass: container ? container.className : '',
        firstIsFirstChild: !!first && first.parentElement?.firstElementChild === first,
        marginTop: first ? getComputedStyle(first).marginTop : '',
      };
    });
    // Two cases below expect "not 16px", which a missing button would satisfy.
    expect(result.marginTop, `a first button was measured at ${width}px`).toMatch(/px$/);
    return result;
  } finally {
    await context.close();
  }
}

test.describe.serial('1.36.0 — first notice button margin on phones (#368, #369 review)', () => {
  let snap: Snapshot | null = null;

  test.beforeAll(async ({}, testInfo) => {
    testInfo.setTimeout(41 * 60_000);
    await acquireSharedWordPressLock();
    snap = snapshot();
  });

  test.afterAll(async () => {
    await runTeardown([
      ['banner settings and mobile layout', () => restore(snap)],
    ]);
  });

  test('Box on a 390px phone keeps the 16px above the first button', async ({ browser }) => {
    setBanner('box', 'bottom-left', 'popup');
    const r = await firstButtonMargin(browser, 390);
    expect(r.containerClass).toContain('faz-box-bottom-left');
    expect(r.firstIsFirstChild).toBe(true);
    expect(r.marginTop).toBe('16px');
  });

  test('Classic on a 390px phone does not get the 16px it never had', async ({ browser }) => {
    setBanner('classic', 'bottom', 'pushdown');
    const r = await firstButtonMargin(browser, 390);
    expect(r.containerClass).toContain('faz-classic-bottom');
    expect(r.marginTop, 'Classic keeps its own first-button margin').not.toBe('16px');
  });

  test('Full-width banner: 16px only from its own 425px breakpoint down', async ({ browser }) => {
    setBanner('banner', 'bottom', 'popup');
    const between = await firstButtonMargin(browser, 432);
    expect(between.containerClass).toContain('faz-banner-bottom');
    expect(between.marginTop, 'at 432px the banner is above its 425px breakpoint').not.toBe('16px');

    const phone = await firstButtonMargin(browser, 390);
    expect(phone.marginTop).toBe('16px');
  });
});
