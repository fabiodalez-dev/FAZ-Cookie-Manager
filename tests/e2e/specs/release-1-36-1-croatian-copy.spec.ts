import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Browser } from '@playwright/test';
import { expect, test } from '../fixtures/wp-fixture';
import { acquireSharedWordPressLock } from '../utils/shared-wordpress-lock';
import { runTeardown } from '../utils/teardown';
import { clearAllFazCookieCaches, wpEval } from '../utils/wp-env';

/**
 * 1.36.1 — Croatian banner and category copy (635a9c73, a5b0a802).
 *
 * A site set to Croatian showed the banner in English: the copy a visitor sees
 * comes from the JSON catalogues, and Croatian had none. Saving the banner
 * also stored the English fallback in the hr slot, so shipping the catalogue
 * alone would not have reached those sites. The stored copy that still equals
 * the shipped English default is now shown in Croatian, and anything the
 * administrator changed stays as written — markup included (a5b0a802: the
 * first version compared with tags stripped, so a default sentence the
 * administrator had put in bold was replaced by the bare translation).
 *
 * The site state reproduces the report: banner languages set to hr only, the
 * hr slot of the banner and of the Necessary category holding the English
 * copy a save wrote there.
 */

type Snapshot = { languages: string; contents: string; necessary: string };

const contentsDir = fileURLToPath(new URL('../../../admin/modules/banners/includes/contents/', import.meta.url));
const HR = JSON.parse(fs.readFileSync(`${contentsDir}hr.json`, 'utf8')) as {
  gdpr: { notice: { elements: { title: string; buttons: { elements: { accept: string; reject: string; settings: string } } } } };
};
const EN = JSON.parse(fs.readFileSync(`${contentsDir}en.json`, 'utf8')) as {
  gdpr: { notice: { elements: { title: string; description: string } } };
};

const FLUSH =
  `\\FazCookie\\Admin\\Modules\\Banners\\Includes\\Controller::get_instance()->delete_cache();` +
  `delete_option('faz_banner_template');` +
  `if(function_exists('faz_clear_banner_template_cache')){faz_clear_banner_template_cache();}` +
  `wp_cache_flush();`;

function snapshot(): Snapshot {
  const out = wpEval(
    `global $wpdb;$o=get_option('faz_settings',array());` +
      `$l=isset($o['languages'])?wp_json_encode($o['languages']):'__none__';` +
      `$c=(string)$wpdb->get_var("SELECT contents FROM {$wpdb->prefix}faz_banners WHERE banner_default=1 LIMIT 1");` +
      `$n=(string)$wpdb->get_var("SELECT name FROM {$wpdb->prefix}faz_cookie_categories WHERE slug='necessary' LIMIT 1");` +
      `echo "\\n".wp_json_encode(array('languages'=>base64_encode($l),'contents'=>base64_encode($c),'necessary'=>base64_encode($n)));`,
  );
  return JSON.parse(out.trim().split('\n').pop() ?? '') as Snapshot;
}

function restore(snap: Snapshot | null): void {
  if (!snap) return;
  wpEval(
    `global $wpdb;$failed=array();$o=get_option('faz_settings',array());if(!is_array($o)){$o=array();}` +
      `$l=base64_decode('${snap.languages}');if('__none__'===$l){unset($o['languages']);}else{$o['languages']=json_decode($l,true);}update_option('faz_settings',$o);` +
      `if(''!=='${snap.contents}'&&false===$wpdb->update($wpdb->prefix.'faz_banners',array('contents'=>base64_decode('${snap.contents}')),array('banner_default'=>1))){$failed[]='banner contents: '.$wpdb->last_error;}` +
      `if(''!=='${snap.necessary}'&&false===$wpdb->update($wpdb->prefix.'faz_cookie_categories',array('name'=>base64_decode('${snap.necessary}')),array('slug'=>'necessary'))){$failed[]='category name: '.$wpdb->last_error;}` +
      FLUSH +
      `if($failed){WP_CLI::error('Not restored: '.implode('; ',$failed));}`,
  );
  clearAllFazCookieCaches();
}

/**
 * Languages: hr only. The hr slot of the default banner gets the shipped
 * English GDPR copy (what a save stored there), with `descriptionOverride`
 * written over the description when given; the Necessary category's hr name
 * gets the English name.
 */
function seedCroatianSite(descriptionOverride = ''): void {
  const desc = JSON.stringify(descriptionOverride);
  wpEval(
    `global $wpdb;$o=get_option('faz_settings',array());if(!is_array($o)){$o=array();}` +
      `$o['languages']=array('selected'=>array('hr'),'default'=>'hr');update_option('faz_settings',$o);` +
      `$en=json_decode(file_get_contents(FAZ_PLUGIN_BASEPATH.'admin/modules/banners/includes/contents/en.json'),true);` +
      `$slot=$en['gdpr'];$d=${desc};if(''!==$d){$slot['notice']['elements']['description']=$d;}` +
      `$t=$wpdb->prefix.'faz_banners';$c=json_decode((string)$wpdb->get_var("SELECT contents FROM $t WHERE banner_default=1 LIMIT 1"),true);` +
      `if(!is_array($c)){$c=array();}$c['hr']=$slot;` +
      `$wpdb->update($t,array('contents'=>wp_json_encode($c)),array('banner_default'=>1));` +
      `$ct=$wpdb->prefix.'faz_cookie_categories';$n=json_decode((string)$wpdb->get_var("SELECT name FROM $ct WHERE slug='necessary' LIMIT 1"),true);` +
      `if(!is_array($n)){$n=array();}$n['hr']='Necessary';` +
      `$wpdb->update($ct,array('name'=>wp_json_encode($n)),array('slug'=>'necessary'));` +
      FLUSH,
  );
  clearAllFazCookieCaches();
}

async function croatianVisit(browser: Browser) {
  const context = await browser.newContext({ locale: 'hr-HR' });
  const page = await context.newPage();
  await page.goto(`/?faz_hr_e2e=${Date.now()}`, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('.faz-consent-container [data-faz-tag="accept-button"]').first()).toBeVisible({ timeout: 20_000 });
  return { context, page };
}

test.describe.serial('1.36.1 — Croatian banner copy and stored English defaults', () => {
  test.skip(!process.env.WP_PATH, 'WP_PATH is required to seed the Croatian site state');
  let snap: Snapshot | null = null;

  test.beforeAll(async ({}, testInfo) => {
    testInfo.setTimeout(41 * 60_000);
    await acquireSharedWordPressLock();
    snap = snapshot();
  });

  test.afterAll(async () => {
    await runTeardown([
      ['site state', () => restore(snap)],
    ]);
  });

  test('English defaults saved in the hr slot are shown in Croatian, categories too', async ({ browser }) => {
    seedCroatianSite();
    const { context, page } = await croatianVisit(browser);
    try {
      const notice = HR.gdpr.notice.elements;
      const container = page.locator('.faz-consent-container').first();
      await expect(container.locator('[data-faz-tag="title"]').first()).toHaveText(notice.title);
      await expect(container.locator('[data-faz-tag="accept-button"]').first()).toHaveText(notice.buttons.elements.accept);
      await expect(container.locator('[data-faz-tag="reject-button"]').first()).toHaveText(notice.buttons.elements.reject);
      await expect(container.locator('[data-faz-tag="settings-button"]').first()).toHaveText(notice.buttons.elements.settings);
      await expect(container).not.toContainText(EN.gdpr.notice.elements.title);

      // Preference centre: the category name stored as English is Croatian.
      await container.locator('[data-faz-tag="settings-button"]').first().click();
      const necessaryTitle = page.locator('#fazDetailCategorynecessary [data-faz-tag="detail-category-title"]').first();
      await expect(necessaryTitle).toBeVisible({ timeout: 10_000 });
      await expect(necessaryTitle).toContainText('Nužni');
    } finally {
      await context.close();
    }
  });

  test('a default sentence the administrator put in bold stays as written', async ({ browser }) => {
    const english = EN.gdpr.notice.elements.description;
    // Same words, with the administrator's emphasis around them.
    const edited = english.replace(/^<p>/, '<p><strong>').replace(/<\/p>$/, '</strong></p>');
    expect(edited).not.toBe(english);
    seedCroatianSite(edited);
    const { context, page } = await croatianVisit(browser);
    try {
      const container = page.locator('.faz-consent-container').first();
      // The untouched title is still translated…
      await expect(container.locator('[data-faz-tag="title"]').first()).toHaveText(HR.gdpr.notice.elements.title);
      // …while the edited description keeps both its words and its markup.
      const description = container.locator('[data-faz-tag="description"]').first();
      await expect(description).toContainText('We use cookies to enhance your browsing experience');
      await expect(description.locator('strong').first()).toContainText('We use cookies to enhance');
    } finally {
      await context.close();
    }
  });
});
