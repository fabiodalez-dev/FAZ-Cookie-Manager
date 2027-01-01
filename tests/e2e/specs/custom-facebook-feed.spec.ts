/**
 * E2E — Custom Facebook Feed (Smash Balloon) is hidden whole until it may load.
 *
 * The plugin prints the feed on the server. Its stylesheet was held before
 * consent while the markup stayed, so every icon grew to the width of the
 * column and the page to several times its height; and the images on Meta's
 * CDN were requested regardless. For a browser that sends Global Privacy
 * Control the placeholder would not have helped either: with per-service
 * consent off its button did nothing.
 *
 * The real stack is needed because the fault lies between its layers: the
 * loader filters, the output buffer, the runtime and the next request. The feed
 * is a fixture with made-up content, and every URL off the test site is
 * answered here. The stylesheet is answered late on purpose, so a feed shown
 * before it arrives is caught: a sampler in the page records the tallest icon
 * ever visible, not just the one there when the test looks.
 */
import type { Browser, BrowserContext, Page } from '@playwright/test';
import { test, expect } from '../fixtures/wp-fixture';
import { ensureFixturePlugin, wp, wpEval, WP_PATH } from '../utils/wp-env';

const SERVICE = 'custom-facebook-feed';
const FIXTURE = 'faz-e2e-facebook-feed';
const PIXEL_GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
// What matters of the real files: the size of the icons, and the photos the
// script puts in place of the local stand-in.
const CSS = '.cff-wrapper svg{width:16px;height:16px}';
const JS = `window.__cffRuns=(window.__cffRuns||0)+1;document.querySelectorAll('.cff-wrapper [data-orig-source]').forEach(function(i){i.src=i.getAttribute('data-orig-source');});`;

type Visit = { ctx: BrowserContext; page: Page; cdn: string[]; pixel: string[] };

function lastLine(out: string): string {
  return out.trim().split('\n').pop() || '';
}

async function visit(browser: Browser, { gpc = false, phone = false } = {}): Promise<Visit> {
  const ctx = await browser.newContext({
    ...(gpc ? { extraHTTPHeaders: { 'Sec-GPC': '1' } } : {}),
    viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 900 },
  });
  if (gpc) {
    await ctx.addInitScript(() => {
      Object.defineProperty(navigator, 'globalPrivacyControl', { get: () => true, configurable: true });
    });
  }
  await ctx.addInitScript(() => {
    const w = window as unknown as { __tallestIcon: number };
    w.__tallestIcon = 0;
    const sample = () => {
      document.querySelectorAll('.cff-wrapper svg').forEach((svg) => {
        w.__tallestIcon = Math.max(w.__tallestIcon, svg.getBoundingClientRect().height);
      });
      requestAnimationFrame(sample);
    };
    sample();
  });
  const cdn: string[] = [];
  const pixel: string[] = [];
  await ctx.route(/^https:\/\/[^/]*\.fbcdn\.net\//, (route) => {
    cdn.push(route.request().url());
    return route.fulfill({ status: 200, contentType: 'image/gif', body: PIXEL_GIF });
  });
  await ctx.route(/^https:\/\/connect\.facebook\.net\//, (route) => {
    pixel.push(route.request().url());
    return route.fulfill({ status: 200, contentType: 'text/javascript', body: '' });
  });
  await ctx.route(/custom-facebook-feed-pro\/assets\/css\//, async (route) => {
    await new Promise((done) => setTimeout(done, 400));
    await route.fulfill({ status: 200, contentType: 'text/css', body: CSS });
  });
  await ctx.route(/custom-facebook-feed-pro\/assets\/js\//, (route) => route.fulfill({ status: 200, contentType: 'text/javascript', body: JS }));
  return { ctx, page: await ctx.newPage(), cdn, pixel };
}

async function open(v: Visit, url: string): Promise<string> {
  v.cdn.length = 0;
  v.pixel.length = 0;
  const response = await v.page.goto(`${url}${url.includes('?') ? '&' : '?'}n=${Date.now()}`, { waitUntil: 'domcontentloaded' });
  await v.page.waitForFunction(() => document.documentElement.classList.contains('faz-ready'), undefined, { timeout: 20_000 });
  return (await response?.text()) || '';
}

const placeholder = (page: Page) => page.locator(`.faz-social-placeholder[data-faz-service="${SERVICE}"]`);
const feed = (page: Page) => page.locator('.cff-wrapper');
const tallestIcon = (page: Page) => page.evaluate(() => (window as unknown as { __tallestIcon: number }).__tallestIcon);

async function expectClosed(v: Visit, when: string): Promise<void> {
  await expect(placeholder(v.page), `${when}: one placeholder`).toHaveCount(1);
  await expect(placeholder(v.page), `${when}: which can be seen`).toBeVisible();
  await expect(feed(v.page), `${when}: the feed is hidden, header included`).toBeHidden();
  // Long enough for the restore retries and for the late stylesheet.
  await v.page.waitForTimeout(1_200);
  await expect(feed(v.page), `${when}: and stays hidden`).toBeHidden();
  expect(await tallestIcon(v.page), `${when}: no icon was ever visible`).toBe(0);
  expect(v.cdn, `${when}: no request to fbcdn.net`).toEqual([]);
  expect(v.pixel, `${when}: no request to connect.facebook.net`).toEqual([]);
}

async function expectOpen(v: Visit, when: string): Promise<void> {
  await expect(feed(v.page), `${when}: the feed is shown`).toBeVisible({ timeout: 15_000 });
  await expect(placeholder(v.page), `${when}: the placeholder is gone`).toHaveCount(0);
  await expect.poll(() => new Set(v.cdn.map((u) => u.replace(/.*\/v\//, ''))).size, { message: `${when}: cover, avatars, backgrounds and photos load`, timeout: 15_000 }).toBe(11);
  // The sampler runs once a frame: the feed can be visible before it has.
  await expect.poll(() => tallestIcon(v.page), { message: `${when}: the icons are drawn` }).toBeGreaterThan(0);
  expect(await tallestIcon(v.page), `${when}: and were never larger than their stylesheet makes them`).toBeLessThanOrEqual(16);
}

function setPerService(on: boolean): void {
  wpEval(
    `$o=get_option('faz_settings',array());$o['banner_control']['per_service_consent']=${on ? 'true' : 'false'};update_option('faz_settings',$o);` +
    `delete_option('faz_banner_template');`,
  );
}

test.describe('Custom Facebook Feed waits for consent as a whole', () => {
  test.skip(!WP_PATH, 'requires WP_PATH to install the fixture and set the options');
  let snapshot = '';
  let url = '';
  let postId = '';

  test.beforeAll(() => {
    if (!WP_PATH) return;
    snapshot = lastLine(wpEval(
      `global $wpdb;$t=$wpdb->prefix.'faz_cookie_categories';` +
      `$r=$wpdb->get_row("SELECT sell_personal_data s,share_personal_data h FROM $t WHERE slug='marketing'");` +
      `$o=get_option('faz_settings',array());` +
      `echo wp_json_encode(array('s'=>(int)$r->s,'h'=>(int)$r->h,'ps'=>!empty($o['banner_control']['per_service_consent'])));`,
    ));
    wpEval(
      `global $wpdb;$t=$wpdb->prefix.'faz_cookie_categories';` +
      `$wpdb->update($t,array('sell_personal_data'=>1,'share_personal_data'=>1),array('slug'=>'marketing'));` +
      `\\FazCookie\\Admin\\Modules\\Cookies\\Includes\\Category_Controller::get_instance()->delete_cache();`,
    );
    setPerService(false);
    ensureFixturePlugin(FIXTURE);
    postId = lastLine(wpEval(
      `echo wp_insert_post(array('post_type'=>'page','post_status'=>'publish','post_title'=>'FAZ E2E Facebook feed','post_content'=>'[faz_e2e_facebook_feed]'));`,
    )).replace(/\D/g, '');
    url = lastLine(wpEval(`echo get_permalink(${postId});`));
  });

  test.afterAll(() => {
    if (!WP_PATH) return;
    if (postId) wpEval(`wp_delete_post(${postId}, true);`);
    wp(['plugin', 'deactivate', FIXTURE]);
    if (!snapshot) return;
    const s = JSON.parse(snapshot) as { s: number; h: number; ps: boolean };
    wpEval(
      `global $wpdb;$t=$wpdb->prefix.'faz_cookie_categories';` +
      `$wpdb->update($t,array('sell_personal_data'=>${s.s},'share_personal_data'=>${s.h}),array('slug'=>'marketing'));` +
      `\\FazCookie\\Admin\\Modules\\Cookies\\Includes\\Category_Controller::get_instance()->delete_cache();`,
    );
    setPerService(s.ps);
  });

  for (const phone of [false, true]) {
    test(`no choice yet, ${phone ? 'phone' : 'desktop'}: one placeholder and nothing else`, async ({ browser }) => {
      const v = await visit(browser, { phone });
      try {
        await open(v, url);
        await expectClosed(v, 'first visit');
        const width = await v.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(width, 'and the page does not scroll sideways').toBeLessThanOrEqual(0);
        await open(v, url);
        await expectClosed(v, 'after a reload');
      } finally {
        await v.ctx.close();
      }
    });
  }

  test('Accept All opens it, and it stays open', async ({ browser }) => {
    const v = await visit(browser);
    try {
      await open(v, url);
      await v.page.locator('[data-faz-tag="accept-button"]').first().click();
      await expectOpen(v, 'after Accept All');
      await open(v, url);
      await expectOpen(v, 'after a reload');
    } finally {
      await v.ctx.close();
    }
  });

  test('Reject keeps it closed', async ({ browser }) => {
    const v = await visit(browser);
    try {
      await open(v, url);
      await v.page.locator('[data-faz-tag="reject-button"]').first().click();
      await expect(v.page.locator('[data-faz-tag="notice"]')).toBeHidden({ timeout: 10_000 });
      await expectClosed(v, 'after Reject');
      await open(v, url);
      await expectClosed(v, 'after a reload');
    } finally {
      await v.ctx.close();
    }
  });

  test('the placeholder button opens it', async ({ browser, getConsentCookie, parseConsentCookie }) => {
    const v = await visit(browser);
    try {
      await open(v, url);
      await placeholder(v.page).locator('[data-faz-accept]').click();
      await expectOpen(v, 'after the click');
      const parsed = parseConsentCookie((await getConsentCookie(v.ctx))!.value);
      expect(parsed.marketing, 'without per-service consent the button accepts the category it names').toBe('yes');
      await open(v, url);
      await expectOpen(v, 'after a reload');
    } finally {
      await v.ctx.close();
    }
  });

  for (const how of ['faz-skip', 'a whitelist entry']) test(`a feed exempted with ${how} works before consent, posts added later included`, async ({ browser }) => {
    const listed = how !== 'faz-skip';
    const before = lastLine(wpEval(`$o=get_option('faz_settings',array());echo base64_encode(wp_json_encode($o['script_blocking']['whitelist_patterns']??null));`));
    let id = '';
    let v: Awaited<ReturnType<typeof visit>> | undefined;
    try {
      if (listed) wpEval(`$o=get_option('faz_settings',array());$o['script_blocking']['whitelist_patterns'][]='plugins/custom-facebook-feed';update_option('faz_settings',$o);`);
      id = lastLine(wpEval(
        `echo wp_insert_post(array('post_type'=>'page','post_status'=>'publish','post_title'=>'FAZ E2E Facebook feed','post_content'=>'[faz_e2e_facebook_feed${listed ? '' : ' class="faz-skip"'}]'));`,
      )).replace(/\D/g, '');
      v = await visit(browser);
      const { cdn, pixel } = v;
      await open(v, lastLine(wpEval(`echo get_permalink(${id});`)));
      await expectOpen(v, 'no choice yet');
      // The ways a script adds posts: parsed in a detached element and then
      // moved, as jQuery's append() does, written in place, and built around an
      // image that already has its address.
      await v.page.evaluate(() => {
        const post = (n: string) => `<div class="cff-item"><img src="https://scontent-e2e-1.xx.fbcdn.net/v/late-${n}.jpg" alt="Late"></div>`;
        const box = document.createElement('div');
        box.innerHTML = post('moved');
        document.getElementById('cff')!.appendChild(box.firstChild!);
        document.getElementById('cff')!.insertAdjacentHTML('beforeend', post('in-place'));
        document.getElementById('after-feed')!.insertAdjacentHTML('beforeend', post('elsewhere'));
        for (const [n, into] of [['built', 'cff'], ['built-elsewhere', 'after-feed']]) {
          const img = document.createElement('img');
          img.src = `https://scontent-e2e-1.xx.fbcdn.net/v/late-${n}.jpg`;
          document.getElementById(into)!.appendChild(img);
        }
      });
      await expect.poll(() => cdn.filter((u) => /late-(moved|in-place|built)\.jpg/.test(u)).length, { message: 'every new post has its photo' }).toBe(3);
      await v.page.waitForTimeout(500);
      expect(cdn.filter((u) => u.includes('elsewhere')), 'an image outside the feed is still held').toEqual([]);
      expect(pixel, 'and so is the Meta Pixel').toEqual([]);
    } finally {
      // The whitelist first: every later test depends on it.
      if (listed) wpEval(`$o=get_option('faz_settings',array());$w=json_decode(base64_decode('${before}'),true);if(null===$w){unset($o['script_blocking']['whitelist_patterns']);}else{$o['script_blocking']['whitelist_patterns']=$w;}update_option('faz_settings',$o);`);
      await v?.ctx.close();
      if (id) wpEval(`wp_delete_post(${id}, true);`);
    }
  });

  // Instagram serves part of its photos from the same CDN. `photos` lists
  // whose may be requested in each case, and all of those have to be.
  for (const { name, marketing, choices, whitelist, photos } of [
    { name: 'no choice yet: none', marketing: '', choices: '', whitelist: '', photos: [] },
    { name: 'a yes to Instagram: its own only', marketing: 'no', choices: 'svc.instagram:yes,svc.smash-balloon-instagram:yes', whitelist: '', photos: ['gr', 'ig'] },
    { name: 'a yes to the Facebook feed: its own only', marketing: 'no', choices: `svc.${SERVICE}:yes`, whitelist: '', photos: ['fb'] },
    { name: 'marketing accepted, the Facebook feed refused: Instagram\'s only', marketing: 'yes', choices: `svc.${SERVICE}:no`, whitelist: '', photos: ['gr', 'ig'] },
    { name: 'cdninstagram.com on the whitelist: Instagram\'s, before any choice', marketing: '', choices: '', whitelist: 'cdninstagram.com', photos: ['gr', 'ig'] },
  ]) test(`photos of Instagram and of Facebook on the same host, ${name}`, async ({ browser }) => {
    const before = lastLine(wpEval(`$o=get_option('faz_settings',array());echo base64_encode(wp_json_encode(array('w'=>$o['script_blocking']['whitelist_patterns']??null,'r'=>$o['general']['consent_revision']??1)));`));
    const { r: revision } = JSON.parse(Buffer.from(before, 'base64').toString()) as { r: number };
    let id = '';
    let v: Visit | undefined;
    try {
      setPerService(true);
      if (whitelist) wpEval(`$o=get_option('faz_settings',array());$o['script_blocking']['whitelist_patterns'][]='${whitelist}';update_option('faz_settings',$o);`);
      id = lastLine(wpEval(
        `echo wp_insert_post(array('post_type'=>'page','post_status'=>'publish','post_title'=>'FAZ E2E Meta photos','post_content'=>'[faz_e2e_meta_photos]'));`,
      )).replace(/\D/g, '');
      const target = lastLine(wpEval(`echo get_permalink(${id});`));
      v = await visit(browser);
      if (marketing) {
        await v.ctx.addCookies([{
          name: 'fazcookie-consent',
          value: encodeURIComponent(`consentid:e2emetaphotos,consent:${marketing},action:yes,necessary:yes,functional:no,analytics:no,marketing:${marketing},rev:${revision},${choices}`),
          url: new URL(target).origin,
        }]);
      }
      await open(v, target);
      // The same three once the page is there, from a script.
      await v.page.evaluate(() => {
        for (const [name, base] of [
          ['ig', 'https://instagram.fe2e1-1.fna.fbcdn.net/v/t51.82787-15/'],
          ['gr', 'https://scontent-e2e-1.xx.fbcdn.net/v/t51.2885-15/'],
          ['fb', 'https://scontent-e2e-1.xx.fbcdn.net/v/t39.30808-6/'],
        ]) {
          const built = document.createElement('img');
          built.src = `${base}${name}-built.jpg?oh=1`;
          const attr = document.createElement('img');
          attr.setAttribute('src', `${base}${name}-attr.jpg?oh=1`);
          document.getElementById('after-photos')!.append(built, attr);
        }
      });
      const wanted = photos.flatMap((p) => ['attr', 'bg', 'built', 'img'].map((k) => `${p}-${k}`)).sort();
      const { cdn } = v;
      const seen = () => [...new Set(cdn.map((u) => u.replace(/^.*\/([a-z-]+)\.jpg.*$/, '$1')))].sort();
      await expect.poll(seen, { timeout: 10_000 }).toEqual(wanted);
      await v.page.waitForTimeout(800);
      expect(seen(), 'and nothing else afterwards').toEqual(wanted);
    } finally {
      // The whitelist first: every later test depends on it.
      if (whitelist) wpEval(`$o=get_option('faz_settings',array());$w=json_decode(base64_decode('${before}'),true)['w'];if(null===$w){unset($o['script_blocking']['whitelist_patterns']);}else{$o['script_blocking']['whitelist_patterns']=$w;}update_option('faz_settings',$o);`);
      setPerService(false);
      await v?.ctx.close();
      if (id) wpEval(`wp_delete_post(${id}, true);`);
    }
  });

  for (const perService of [false, true]) {
    test.describe(`Global Privacy Control, per-service consent ${perService ? 'on' : 'off'}`, () => {
      test.beforeAll(() => { if (WP_PATH) setPerService(perService); });
      test.afterAll(() => { if (WP_PATH) setPerService(false); });

      test('Accept All does not open it', async ({ browser, getConsentCookie, parseConsentCookie }) => {
        const v = await visit(browser, { gpc: true });
        try {
          await open(v, url);
          await v.page.locator('[data-faz-tag="accept-button"]').first().click();
          await expect(v.page.locator('[data-faz-tag="notice"]')).toBeHidden({ timeout: 10_000 });
          await expectClosed(v, 'after Accept All');
          const parsed = parseConsentCookie((await getConsentCookie(v.ctx))!.value);
          expect(parsed.marketing).toBe('no');
          await open(v, url);
          await expectClosed(v, 'after a reload');
        } finally {
          await v.ctx.close();
        }
      });

      test('its own button opens it alone, until Reject', async ({ browser, getConsentCookie, parseConsentCookie }) => {
        const v = await visit(browser, { gpc: true });
        try {
          await open(v, url);
          await placeholder(v.page).locator('[data-faz-accept]').click();
          await expectOpen(v, 'after the click');
          const parsed = parseConsentCookie((await getConsentCookie(v.ctx))!.value);
          expect(parsed.marketing, 'the category stays denied').toBe('no');
          expect(parsed[`svc.${SERVICE}`]).toBe('yes');
          expect(parsed[`gpcx.${SERVICE}`]).toBe('1');
          expect(v.pixel, 'and with it the Meta Pixel').toEqual([]);

          const html = await open(v, url);
          expect(html, 'the server recognises the exception').not.toContain(`data-faz-accept-service="${SERVICE}"`);
          expect(html, 'and prints the stylesheet live').not.toMatch(/<link[^>]*data-faz-href[^>]*cff-style/);
          await expectOpen(v, 'after a reload');
          expect(v.pixel, 'with the Pixel still held').toEqual([]);

          await v.page.locator('[data-faz-tag="revisit-consent"]').first().click();
          // A running script cannot be unloaded: withdrawing reloads the page.
          await Promise.all([
            v.page.waitForEvent('domcontentloaded', { timeout: 20_000 }),
            v.page.locator('[data-faz-tag="reject-button"]').first().click(),
          ]);
          await open(v, url);
          await expectClosed(v, 'after Reject');
          expect((await getConsentCookie(v.ctx))!.value, 'nothing of the exception is left').not.toContain(SERVICE);
        } finally {
          await v.ctx.close();
        }
      });

      test('a Do Not Sell request closes it again', async ({ browser }) => {
        const v = await visit(browser, { gpc: true });
        try {
          await open(v, url);
          await placeholder(v.page).locator('[data-faz-accept]').click();
          await expectOpen(v, 'after the click');
          await v.ctx.addCookies([{ name: 'fazcookie-dnsmpi', value: '1', url: new URL(url).origin }]);
          await open(v, url);
          await expectClosed(v, 'with a Do Not Sell request');
          await placeholder(v.page).locator('[data-faz-accept]').click();
          await expectClosed(v, 'whatever is clicked');
        } finally {
          await v.ctx.close();
        }
      });
    });
  }
});
