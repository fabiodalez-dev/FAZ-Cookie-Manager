import { completeAdminLogin, expect, test } from '../fixtures/wp-fixture';
import { resetDefaultBannerState } from '../utils/seed-defaults';
import type { Page } from '@playwright/test';
import { fazApiPut } from '../utils/faz-api';
import {
  deactivatePluginsExcept,
  ensureFixturePlugin,
  listActivePluginFiles,
  restoreActivePluginFiles,
  wpEval,
} from '../utils/wp-env';

/* ─── Helpers ──────────────────────────────────────────────── */

const WP_BASE = process.env.WP_BASE_URL ?? 'http://127.0.0.1:9998';

async function getAdminNonce(page: Page): Promise<string> {
  return page.evaluate(() => (window as any).fazConfig?.api?.nonce ?? '');
}

async function getBanner(page: Page, nonce: string, id?: number) {
  const resolvedId = id ?? await page.evaluate(() => Number((window as any).fazConfig?.bannerId) || 0);
  expect(resolvedId, 'banner editor must expose its resolved banner ID').toBeGreaterThan(0);
  const r = await page.request.get(`${WP_BASE}/?rest_route=/faz/v1/banners/${resolvedId}`, {
    headers: { 'X-WP-Nonce': nonce },
  });
  expect(r.status()).toBe(200);
  return r.json();
}

async function updateBanner(page: Page, nonce: string, id: number, payload: Record<string, unknown>) {
  // Delegate to the shared `fazApiPut` helper, which issues POST with
  // `X-HTTP-Method-Override: PUT` — native PUT over `?rest_route=…` returns
  // 405 on several common stacks (php -S, some nginx configs, Apache without
  // mod_rewrite tweaks). Keeping the override logic in one place prevents
  // drift with the other REST helpers.
  const result = await fazApiPut<unknown>(page, nonce, `banners/${id}`, payload);
  expect(result.status, `Banner update failed: ${result.status}`).toBe(200);
  return result.data;
}

/** Open a fresh visitor page (no cookies/session).
 *  Sets Accept-Language to the plugin's default language so that the
 *  frontend renders in the same language the admin saved texts in. */
async function openVisitorPage(browser: any, baseURL: string, path = '/', locale = 'en-US') {
  const ctx = await browser.newContext({ baseURL, locale, extraHTTPHeaders: { 'Accept-Language': locale } });
  const page = await ctx.newPage();
  const separator = path.includes('?') ? '&' : '?';
  // These tests verify the exact banner row edited above, independently of
  // jurisdiction selection. With the production geo runtime default-on, a
  // loopback visitor may resolve to a different law and legitimately suppress
  // that row; use the audit fixture's request-scoped emergency switch so the
  // assertions remain about persistence/rendering rather than geo routing.
  await page.goto(`${path}${separator}faz_e2e_disable_geo_runtime=1`, {
    waitUntil: 'domcontentloaded',
    timeout: 45_000,
  });
  return { page, ctx };
}

/**
 * Switch a banner-admin language selector to a specific locale, but ONLY if
 * the selector + option are actually present. The Content / Preferences
 * tabs have separate `<select>` widgets (`#faz-b-content-lang`,
 * `#faz-b-pref-lang`) that only exist when the site has more than one
 * language configured. A swallow-all `.catch(() => {})` would also hide
 * real regressions (selector renamed, option list misrendered, …) — gate
 * on count() so the only "soft failure" we tolerate is the documented
 * single-language case.
 */
async function selectLangIfPresent(page: Page, selectId: string, lang: string): Promise<void> {
  const select = page.locator(`#${selectId}`);
  if ((await select.count()) === 0) return;
  if ((await select.locator(`option[value="${lang}"]`).count()) === 0) return;
  await select.selectOption(lang);
}

/** Navigate to the Cookie Banner admin page and wait for banner data to fully load.
 *  With REST preloading, the banner API response comes from the middleware cache
 *  (no network request). We wait for populateSettings to fill the form.
 *  Most settings tests exercise the stored baseline independently of the
 *  jurisdiction runtime, so they use the audit fixture's request-scoped off
 *  switch. The dedicated runtime-lock test opts back into production behaviour. */
async function goToBannerPage(page: Page, disableGeoRuntime = true) {
  const runtimeQuery = disableGeoRuntime ? '&faz_e2e_disable_geo_runtime=1' : '';
  await page.goto(`${WP_BASE}/wp-admin/admin.php?page=faz-cookie-manager-banner${runtimeQuery}`, {
    waitUntil: 'domcontentloaded',
    timeout: 45_000,
  });
  // The select has a non-empty HTML default even when the banner GET fails,
  // so it cannot prove populateSettings() ran. The active switcher chip is
  // created only after both the banner and list requests succeeded.
  const resolvedId = await page.evaluate(() => Number((window as any).fazConfig?.bannerId) || 0);
  expect(resolvedId, 'banner page must expose a resolved banner ID').toBeGreaterThan(0);
  await page.locator(
    `.faz-switcher-chip[data-banner-id="${resolvedId}"][aria-pressed="true"]`,
  ).waitFor({ state: 'visible', timeout: 15_000 });
}

/** Click a tab button in the banner admin page. */
async function clickTab(page: Page, tabName: string) {
  await page.click(`#faz-banner-tabs button[data-tab="${tabName}"]`);
  await page.waitForSelector(`#tab-${tabName}.active`, { timeout: 5_000 });
}

/** Set a select value using Playwright's native selectOption. */
async function setSelect(page: Page, id: string, value: string) {
  await page.selectOption(`#${id}`, value);
}

/** Set an input value using Playwright's fill. */
async function setInput(page: Page, id: string, value: string) {
  await page.fill(`#${id}`, value);
}

/** Set a wp_editor value, using TinyMCE when available and textarea fallback otherwise. */
async function setRichText(page: Page, id: string, value: string) {
  await page.evaluate(
    ([editorId, nextValue]) => {
      const textarea = document.getElementById(editorId) as HTMLTextAreaElement | null;
      const editor = (window as any).tinyMCE?.get(editorId);

      if (editor) {
        editor.setContent(nextValue);
        editor.save();
      }

      if (textarea) {
        textarea.value = nextValue;
        textarea.dispatchEvent(new Event('input', { bubbles: true }));
        textarea.dispatchEvent(new Event('change', { bubbles: true }));
      }
    },
    [id, value] as [string, string],
  );
}

/** Set a toggle checkbox. */
async function setToggle(page: Page, toggleId: string, checked: boolean) {
  await page.evaluate(
    ([elId, state]) => {
      const label = document.getElementById(elId);
      const cb = label?.querySelector('input[type="checkbox"]') as HTMLInputElement | null;
      if (cb && cb.checked !== state) {
        cb.checked = state;
        cb.dispatchEvent(new Event('change', { bubbles: true }));
      }
    },
    [toggleId, checked] as [string, boolean],
  );
}

/** Read a toggle checkbox state. */
async function getToggle(page: Page, toggleId: string): Promise<boolean> {
  return page.evaluate((elId) => {
    const label = document.getElementById(elId);
    const cb = label?.querySelector('input[type="checkbox"]') as HTMLInputElement | null;
    return cb?.checked ?? false;
  }, toggleId);
}

/** Set a color input via the hex text field. */
async function setColorHex(page: Page, hexInputId: string, hexValue: string) {
  await page.evaluate(
    ([elId, val]) => {
      const hexEl = document.getElementById(elId) as HTMLInputElement;
      if (hexEl) {
        hexEl.value = val;
        hexEl.dispatchEvent(new Event('input', { bubbles: true }));
        hexEl.dispatchEvent(new Event('change', { bubbles: true }));
      }
      // Also set the paired color picker
      const colorId = elId.replace('-hex', '');
      const colorEl = document.getElementById(colorId) as HTMLInputElement;
      if (colorEl) {
        colorEl.value = val;
        colorEl.dispatchEvent(new Event('input', { bubbles: true }));
      }
    },
    [hexInputId, hexValue],
  );
}

/** Click the Save button and wait for the save to complete. */
async function saveBanner(page: Page) {
  // Wait for the real save; exclude /banners/preview which fires from live preview.
  const responsePromise = page.waitForResponse(
    (r) =>
      r.url().includes('banners') &&
      !r.url().includes('preview') &&
      (r.request().method() === 'PUT' || r.request().method() === 'POST'),
    { timeout: 30_000 },
  );
  await page.click('#faz-b-save');
  const response = await responsePromise;
  if (response.status() !== 200) {
    throw new Error(`Banner save failed (${response.status()}): ${await response.text()}`);
  }
  // Wait for the success toast to confirm save completed
  await page.waitForSelector('.faz-toast-success', { state: 'visible', timeout: 10_000 }).catch(() => {});
}

/** Read a select value. */
async function getSelectValue(page: Page, id: string): Promise<string> {
  return page.evaluate((elId) => {
    const el = document.getElementById(elId) as HTMLSelectElement | null;
    return el?.value ?? '';
  }, id);
}

/** Read an input value. */
async function getInputValue(page: Page, id: string): Promise<string> {
  return page.evaluate((elId) => {
    const el = document.getElementById(elId) as HTMLInputElement | null;
    return el?.value ?? '';
  }, id);
}

/** Read a wp_editor value, preferring TinyMCE content and falling back to the textarea value. */
async function getRichTextValue(page: Page, id: string): Promise<string> {
  return page.evaluate((editorId) => {
    const editor = (window as any).tinyMCE?.get(editorId);
    if (editor) {
      const apiValue = typeof editor.getContent === 'function' ? editor.getContent() : '';
      if (apiValue) {
        return apiValue.trim();
      }

      const body = typeof editor.getBody === 'function' ? editor.getBody() : null;
      if (body?.innerHTML) {
        return body.innerHTML.trim();
      }
    }
    const textarea = document.getElementById(editorId) as HTMLTextAreaElement | null;
    return textarea?.value?.trim() ?? '';
  }, id);
}

async function getPreviewPalette(page: Page) {
  return page.frameLocator('#faz-b-preview-frame').locator('#faz-b-preview-root .faz-consent-container').evaluate((el) => {
    const notice = el.querySelector('.faz-consent-bar');
    const title = el.querySelector('[data-faz-tag="title"]');
    const desc = el.querySelector('[data-faz-tag="description"]');
    const accept = el.querySelector('[data-faz-tag="accept-button"]');
    const settings = el.querySelector('[data-faz-tag="settings-button"]');
    const read = (node: Element | null) => (node ? getComputedStyle(node) : null);

    return {
      noticeBg: read(notice)?.backgroundColor ?? '',
      titleColor: read(title)?.color ?? '',
      descColor: read(desc)?.color ?? '',
      acceptBg: read(accept)?.backgroundColor ?? '',
      acceptColor: read(accept)?.color ?? '',
      settingsBg: read(settings)?.backgroundColor ?? '',
      settingsColor: read(settings)?.color ?? '',
    };
  });
}

async function getPreviewMetrics(page: Page) {
  return page.evaluate(() => {
    const frame = document.getElementById('faz-b-preview-frame') as HTMLIFrameElement | null;
    const doc = frame?.contentDocument;
    const root = doc?.querySelector('#faz-b-preview-root') as HTMLElement | null;
    const container = doc?.querySelector('#faz-b-preview-root .faz-consent-container') as HTMLElement | null;
    const bar = doc?.querySelector('#faz-b-preview-root .faz-consent-container .faz-consent-bar') as HTMLElement | null;
    const readRect = (el: HTMLElement | null) => {
      if (!el) return null;
      const rect = el.getBoundingClientRect();
      return { width: rect.width, height: rect.height, top: rect.top, bottom: rect.bottom };
    };
    const frameRect = frame?.getBoundingClientRect();
    const containerRect = readRect(container);
    const barRect = readRect(bar);
    return {
      frameHeight: frameRect?.height ?? 0,
      frameWidth: frameRect?.width ?? 0,
      rootType: root?.getAttribute('data-faz-preview-type') ?? '',
      containerWidth: containerRect?.width ?? 0,
      barHeight: barRect?.height ?? 0,
      extraHeight: Math.max(0, (frameRect?.height ?? 0) - (barRect?.height ?? 0)),
    };
  });
}

async function getPreviewStructureState(page: Page) {
  return page.evaluate(() => {
    const frame = document.getElementById('faz-b-preview-frame') as HTMLIFrameElement | null;
    const host = document.getElementById('faz-b-preview-host') as HTMLElement | null;
    const doc = frame?.contentDocument;
    const root = doc?.querySelector('#faz-b-preview-root') as HTMLElement | null;
    const overlay = doc?.querySelector('#faz-b-preview-root .faz-overlay') as HTMLElement | null;
    const revisit = doc?.querySelector('#faz-b-preview-root [data-faz-tag="revisit-consent"]') as HTMLElement | null;
    const modal = doc?.querySelector('#faz-b-preview-root .faz-modal') as HTMLElement | null;
    const notice = doc?.querySelector('#faz-b-preview-root .faz-consent-bar') as HTMLElement | null;
    return {
      rootChildCount: root?.children.length ?? 0,
      rootChildClasses: root ? Array.from(root.children).map((el) => el.className) : [],
      hasOverlay: Boolean(overlay),
      hasRevisit: Boolean(revisit),
      hasModal: Boolean(modal),
      frameBg: frame ? getComputedStyle(frame).backgroundColor : '',
      hostBg: host ? getComputedStyle(host).backgroundColor : '',
      noticeBg: notice ? getComputedStyle(notice).backgroundColor : '',
    };
  });
}

async function getPreviewRootState(page: Page) {
  return page.evaluate(() => {
    const frame = document.getElementById('faz-b-preview-frame') as HTMLIFrameElement | null;
    const root = frame?.contentDocument?.querySelector('#faz-b-preview-root') as HTMLElement | null;
    return {
      type: root?.getAttribute('data-faz-preview-type') ?? '',
      position: root?.getAttribute('data-faz-preview-position') ?? '',
    };
  });
}

async function expectPreviewMode(
  page: Page,
  expected: {
    rootType: 'box' | 'banner' | 'classic';
    compact: boolean;
    position?: string;
  },
) {
  await expect.poll(async () => (await getPreviewRootState(page)).type).toBe(expected.rootType);
  if (expected.position) {
    await expect.poll(async () => (await getPreviewRootState(page)).position).toBe(expected.position);
  }
  if (expected.compact) {
    await expect.poll(async () => {
      const m = await getPreviewMetrics(page);
      return m.frameWidth - m.containerWidth;
    }).toBeGreaterThan(100);
  } else {
    await expect.poll(async () => {
      const m = await getPreviewMetrics(page);
      return Math.abs(m.frameWidth - m.containerWidth);
    }).toBeLessThan(40);
  }
  await expect.poll(async () => (await getPreviewMetrics(page)).extraHeight).toBeLessThan(24);
  await expect.poll(async () => (await getPreviewStructureState(page)).rootChildCount).toBe(1);
  await expect.poll(async () => (await getPreviewStructureState(page)).hasOverlay).toBe(false);
  await expect.poll(async () => (await getPreviewStructureState(page)).hasRevisit).toBe(false);
  await expect.poll(async () => (await getPreviewStructureState(page)).hasModal).toBe(false);
}

/* ─── Tests ────────────────────────────────────────────────── */

let suiteActivePluginFiles: string[] | null = null;
let suiteBannerStatuses: Array<{ banner_id: number; status: number }> = [];

test.beforeAll(() => {
  // Self-provision the default box+popup GDPR banner so this spec is immune
  // to a prior full-suite spec leaving the shared banner in classic/pushdown
  // or CCPA mode (see utils/seed-defaults.ts).
  resetDefaultBannerState();

  // Layout, timing and cache assertions must not inherit styles, sessions or
  // admin hooks from the large third-party compatibility fixture installed on
  // the shared WordPress site. Keep the request-scoped audit fixture so generic
  // banner tests explicitly run without the jurisdictional overlay.
  suiteActivePluginFiles = listActivePluginFiles();
  ensureFixturePlugin('faz-e2e-audit-lab');
  deactivatePluginsExcept(['faz-cookie-manager', 'faz-e2e-audit-lab']);

  // This file edits the default banner and then verifies that exact row on the
  // frontend. Other active geo-targeted banners left by multi-banner specs can
  // legitimately win for the machine's simulated country, making the browser
  // inspect a different row. Snapshot their status and isolate the subject.
  suiteBannerStatuses = JSON.parse(wpEval(`
    global $wpdb;
    echo wp_json_encode( $wpdb->get_results(
      "SELECT banner_id, status FROM {$wpdb->prefix}faz_banners ORDER BY banner_id ASC",
      ARRAY_A
    ) );
  `)) as Array<{ banner_id: number; status: number }>;
  wpEval(`
    global $wpdb;
    $wpdb->query( "UPDATE {$wpdb->prefix}faz_banners SET status = 0 WHERE banner_default <> 1" );
    \\FazCookie\\Admin\\Modules\\Banners\\Includes\\Controller::get_instance()->delete_cache();
    delete_option( 'faz_banner_template' );
    if ( function_exists( 'faz_clear_banner_template_cache' ) ) { faz_clear_banner_template_cache(); }
  `);
});

test.afterAll(() => {
  try {
    if (suiteBannerStatuses.length > 0) {
      const encoded = Buffer.from(JSON.stringify(suiteBannerStatuses), 'utf8').toString('base64');
      wpEval(`
        global $wpdb;
        $rows = json_decode( base64_decode( '${encoded}' ), true );
        foreach ( (array) $rows as $row ) {
          $wpdb->update(
            $wpdb->prefix . 'faz_banners',
            array( 'status' => ! empty( $row['status'] ) ? 1 : 0 ),
            array( 'banner_id' => absint( $row['banner_id'] ) ),
            array( '%d' ),
            array( '%d' )
          );
        }
        \\FazCookie\\Admin\\Modules\\Banners\\Includes\\Controller::get_instance()->delete_cache();
        delete_option( 'faz_banner_template' );
        if ( function_exists( 'faz_clear_banner_template_cache' ) ) { faz_clear_banner_template_cache(); }
      `);
    }
  } finally {
    if (suiteActivePluginFiles !== null) {
      restoreActivePluginFiles(suiteActivePluginFiles);
    }
  }
});

test.describe('Banner settings: persistence and frontend reflection', () => {
  test.describe.configure({ mode: 'serial' });

  let originalBanner: any;
  let nonce: string;

  test.beforeAll(async ({ browser }) => {
    // Capture original banner data so we can restore it after all tests
    const baseURL = process.env.WP_BASE_URL ?? 'http://127.0.0.1:9998';
    const ctx = await browser.newContext({ baseURL });
    const page = await ctx.newPage();
    await completeAdminLogin(
      page,
      baseURL,
      process.env.WP_ADMIN_USER ?? 'admin',
      process.env.WP_ADMIN_PASS ?? 'admin',
    );

    await page.goto('/wp-admin/admin.php?page=faz-cookie-manager-banner', {
      waitUntil: 'domcontentloaded',
    });
    nonce = await getAdminNonce(page);
    originalBanner = await getBanner(page, nonce);
    await ctx.close();
  });

  test.afterAll(async ({ browser }) => {
    if (!originalBanner) return;
    const baseURL = process.env.WP_BASE_URL ?? 'http://127.0.0.1:9998';
    const ctx = await browser.newContext({ baseURL });
    try {
      const page = await ctx.newPage();
      await completeAdminLogin(
        page,
        baseURL,
        process.env.WP_ADMIN_USER ?? 'admin',
        process.env.WP_ADMIN_PASS ?? 'admin',
      );

      await page.goto('/wp-admin/admin.php?page=faz-cookie-manager-banner', {
        waitUntil: 'domcontentloaded',
      });
      const n = await getAdminNonce(page);
      await updateBanner(page, n, originalBanner.id, {
        name: originalBanner.name,
        status: originalBanner.status,
        default: originalBanner.default,
        properties: originalBanner.properties,
        contents: originalBanner.contents,
      });
    } finally {
      await ctx.close();
    }
  });

  // ─── General Tab ───────────────────────────────────────

  test('Runtime: mandatory controls display their effective ON state as locked', async ({ page, loginAsAdmin }) => {
    await loginAsAdmin(page);
    await goToBannerPage(page, false);
    await clickTab(page, 'buttons');

    for (const toggleId of ['faz-b-accept-toggle', 'faz-b-reject-toggle']) {
      const checkbox = page.locator(`#${toggleId} input[type="checkbox"]`);
      await expect(checkbox).toBeChecked();
      await expect(checkbox).toBeDisabled();
      await expect(checkbox).toHaveAttribute('data-faz-runtime-locked', '1');
    }

    await clickTab(page, 'advanced');
    const revisit = page.locator('#faz-b-revisit-toggle input[type="checkbox"]');
    await expect(revisit).toBeChecked();
    await expect(revisit).toBeDisabled();
    await expect(revisit).toHaveAttribute('data-faz-runtime-locked', '1');
  });

  test('General: banner type persists and reflects on frontend', async ({ page, browser, loginAsAdmin, wpBaseURL }) => {
    await loginAsAdmin(page);
    await goToBannerPage(page);

    // Set to Full-width Banner
    await setSelect(page, 'faz-b-type', 'banner');
    await setSelect(page, 'faz-b-position', 'bottom');
    await saveBanner(page);

    // Reload admin and verify persistence
    await goToBannerPage(page);
    expect(await getSelectValue(page, 'faz-b-type')).toBe('banner');
    expect(await getSelectValue(page, 'faz-b-position')).toBe('bottom');

    // Check frontend
    const visitor = await openVisitorPage(browser, wpBaseURL);
    try {
      const banner = visitor.page.locator('.faz-consent-container');
      await expect(banner).toBeVisible({ timeout: 10_000 });
      // Full-width banner uses faz-classic-bottom or faz-bottom position class
      const classes = await banner.getAttribute('class') ?? '';
      expect(classes).toMatch(/bottom/i);
    } finally {
      await visitor.ctx.close();
    }

    // Switch to Box type
    await setSelect(page, 'faz-b-type', 'box');
    await setSelect(page, 'faz-b-position', 'bottom-right');
    await saveBanner(page);

    const visitor2 = await openVisitorPage(browser, wpBaseURL);
    try {
      const banner = visitor2.page.locator('.faz-consent-container');
      await expect(banner).toBeVisible({ timeout: 10_000 });
      const classes = await banner.getAttribute('class') ?? '';
      expect(classes).toMatch(/bottom-right/i);
    } finally {
      await visitor2.ctx.close();
    }
  });

  test('General: admin preview renders inside a real frontend iframe', async ({ page, loginAsAdmin }) => {
    await loginAsAdmin(page);
    await goToBannerPage(page);

    const previewFrame = page.locator('#faz-b-preview-frame');
    await expect(previewFrame).toBeVisible();
    await expect(previewFrame).toHaveAttribute('src', /faz_banner_preview=1/);

    await page.waitForFunction(() => {
      const frame = document.getElementById('faz-b-preview-frame') as HTMLIFrameElement | null;
      if (!frame || !frame.contentWindow) return false;
      try {
        const href = frame.contentWindow.location.href || '';
        return href.includes('faz_banner_preview=1') && !href.includes('/wp-admin/');
      } catch (_unused) {
        return false;
      }
    }, { timeout: 15_000 });

    await page.waitForFunction(() => {
      const frame = document.getElementById('faz-b-preview-frame') as HTMLIFrameElement | null;
      const doc = frame?.contentDocument;
      if (!doc?.body) return false;
      const extraVisibleChildren = Array.from(doc.body.children).filter((el) => {
        if (el.id === 'faz-b-preview-root') return false;
        const style = window.getComputedStyle(el);
        return style.display !== 'none' && style.visibility !== 'hidden';
      });
      return extraVisibleChildren.length === 0
        && !doc.getElementById('wpadminbar');
    }, { timeout: 15_000 });

    await expect(
      page.frameLocator('#faz-b-preview-frame').locator('#faz-b-preview-root .faz-consent-container'),
    ).toBeVisible({ timeout: 15_000 });

    await expect.poll(async () => (await getPreviewMetrics(page)).extraHeight).toBeLessThan(24);

    await setSelect(page, 'faz-b-type', 'box');
    await setSelect(page, 'faz-b-position', 'bottom-right');
    await expect.poll(async () => (await getPreviewMetrics(page)).extraHeight).toBeLessThan(24);
    await expect.poll(async () => (await getPreviewMetrics(page)).rootType).toBe('box');
    await expect.poll(async () => {
        const m = await getPreviewMetrics(page);
        return m.containerWidth < m.frameWidth - 100;
    }).toBe(true);

    await page.locator('.faz-preset-card', { hasText: 'Dark Professional' }).click();
    await expect.poll(async () => (await getPreviewStructureState(page)).rootChildCount).toBe(1);
    await expect.poll(async () => (await getPreviewStructureState(page)).rootChildClasses[0] ?? '').toContain('faz-consent-container');
    await expect.poll(async () => (await getPreviewStructureState(page)).hasOverlay).toBe(false);
    await expect.poll(async () => (await getPreviewStructureState(page)).hasRevisit).toBe(false);
    await expect.poll(async () => (await getPreviewStructureState(page)).hasModal).toBe(false);
    await expect.poll(async () => (await getPreviewStructureState(page)).noticeBg).toBe('rgb(31, 41, 55)');
  });

  test('General: design preset updates backend fields and preview layout', async ({ page, loginAsAdmin }) => {
    await loginAsAdmin(page);
    await goToBannerPage(page);

    // Design presets intentionally change layout and colours only. Pin the
    // GDPR precondition so a leaked CCPA/Both banner cannot silently make the
    // compatibility guard rewrite the preset's pushdown preference centre.
    await expect.poll(async () => getSelectValue(page, 'faz-b-law')).toBe('gdpr');

    await page.locator('.faz-preset-card', { hasText: 'Light Minimal' }).click();

    await expect.poll(async () => getSelectValue(page, 'faz-b-type')).toBe('box');
    await expect.poll(async () => getSelectValue(page, 'faz-b-position')).toBe('bottom-left');
    await expect.poll(async () => getSelectValue(page, 'faz-b-theme')).toBe('light');
    await expect.poll(async () => getSelectValue(page, 'faz-b-pref-type')).toBe('popup');
    await expect.poll(async () => getInputValue(page, 'faz-b-notice-bg-hex')).toBe('#ffffff');
    await expect.poll(async () => getInputValue(page, 'faz-b-title-color-hex')).toBe('#111827');
    await expect.poll(async () => getInputValue(page, 'faz-b-accept-bg-hex')).toBe('#111827');
    await expect.poll(async () => getInputValue(page, 'faz-b-reject-border-hex')).toBe('#111827');
    await expect.poll(async () => (await getPreviewMetrics(page)).extraHeight).toBeLessThan(24);
    await expect.poll(async () => (await getPreviewStructureState(page)).rootChildCount).toBe(1);
    await expect.poll(async () => (await getPreviewStructureState(page)).hasOverlay).toBe(false);
    await expect.poll(async () => (await getPreviewStructureState(page)).hasRevisit).toBe(false);
    await expect.poll(async () => (await getPreviewStructureState(page)).frameBg).toBe('rgba(0, 0, 0, 0)');
    await expect.poll(async () => (await getPreviewStructureState(page)).hostBg).toBe('rgba(0, 0, 0, 0)');

    await page.locator('.faz-preset-card', { hasText: 'GDPR Strict' }).click();

    await expect.poll(async () => getSelectValue(page, 'faz-b-type')).toBe('banner');
    await expect.poll(async () => getSelectValue(page, 'faz-b-position')).toBe('bottom');
    await expect.poll(async () => getSelectValue(page, 'faz-b-theme')).toBe('light');
    await expect.poll(async () => getSelectValue(page, 'faz-b-pref-type')).toBe('pushdown');
    // 1.17.2 (EDPB 03/2022): the "GDPR Strict" preset no longer uses a
    // green-accept / red-reject traffic-light scheme — both primary buttons are
    // a neutral, equally-weighted blue so colour can't nudge the choice.
    await expect.poll(async () => getInputValue(page, 'faz-b-accept-bg-hex')).toBe('#1863DC');
    await expect.poll(async () => getInputValue(page, 'faz-b-reject-bg-hex')).toBe('#1863DC');
    await expect.poll(async () => getInputValue(page, 'faz-b-settings-bg-hex')).toBe('#1e40af');
  });

  // A Box keeps Pushdown since #392 (the preferences open inside the box).
  test('General: switching from pushdown to box keeps pushdown and a box preview', async ({ page, loginAsAdmin }) => {
    await loginAsAdmin(page);
    await goToBannerPage(page);

    await setSelect(page, 'faz-b-type', 'banner');
    await setSelect(page, 'faz-b-pref-type', 'pushdown');
    await setSelect(page, 'faz-b-type', 'box');

    await expect.poll(async () => getSelectValue(page, 'faz-b-pref-type')).toBe('pushdown');
    await expect.poll(async () => (await getPreviewMetrics(page)).rootType).toBe('box');
    await expect.poll(async () => {
        const m = await getPreviewMetrics(page);
        return m.containerWidth < m.frameWidth - 100;
    }).toBe(true);
  });

  test('General: backend preview covers all valid layout combinations', async ({ page, loginAsAdmin }) => {
    await loginAsAdmin(page);
    await goToBannerPage(page);

    const cases = [
      { type: 'box', position: 'bottom-left', prefType: 'popup', rootType: 'box' as const, compact: true },
      { type: 'box', position: 'bottom-right', prefType: 'popup', rootType: 'box' as const, compact: true },
      { type: 'box', position: 'bottom-left', prefType: 'sidebar', rootType: 'box' as const, compact: true },
      { type: 'box', position: 'bottom-right', prefType: 'sidebar', rootType: 'box' as const, compact: true },
      { type: 'box', position: 'bottom-left', prefType: 'pushdown', rootType: 'box' as const, compact: true },
      { type: 'box', position: 'bottom-right', prefType: 'pushdown', rootType: 'box' as const, compact: true },
      { type: 'banner', position: 'top', prefType: 'popup', rootType: 'banner' as const, compact: false },
      { type: 'banner', position: 'bottom', prefType: 'popup', rootType: 'banner' as const, compact: false },
      { type: 'banner', position: 'top', prefType: 'sidebar', rootType: 'banner' as const, compact: false },
      { type: 'banner', position: 'bottom', prefType: 'sidebar', rootType: 'banner' as const, compact: false },
      { type: 'banner', position: 'top', prefType: 'pushdown', rootType: 'classic' as const, compact: false },
      { type: 'banner', position: 'bottom', prefType: 'pushdown', rootType: 'classic' as const, compact: false },
      { type: 'classic', position: 'top', prefType: 'pushdown', rootType: 'classic' as const, compact: false },
      { type: 'classic', position: 'bottom', prefType: 'pushdown', rootType: 'classic' as const, compact: false },
    ];

    for (const c of cases) {
      await setSelect(page, 'faz-b-type', c.type);
      await page.waitForTimeout(150);
      if (c.type !== 'classic') {
        await setSelect(page, 'faz-b-pref-type', c.prefType);
      }
      await setSelect(page, 'faz-b-position', c.position);
      await expectPreviewMode(page, {
        rootType: c.rootType,
        compact: c.compact,
        position: c.position,
      });
      // Every type but Classic keeps the preference centre it was given;
      // Box + Pushdown is valid since #392.
      if (c.type !== 'classic') {
        await expect.poll(async () => getSelectValue(page, 'faz-b-pref-type')).toBe(c.prefType);
      }
    }
  });

  test('General: classic type forces pushdown and persists', async ({ page, loginAsAdmin }) => {
    await loginAsAdmin(page);
    await goToBannerPage(page);

    await expect.poll(async () => getSelectValue(page, 'faz-b-law')).toBe('gdpr');
    await setSelect(page, 'faz-b-type', 'classic');
    await saveBanner(page);

    const saved = await getBanner(page, await getAdminNonce(page));
    expect(saved.properties?.settings?.applicableLaw).toBe('gdpr');
    expect(saved.properties?.settings?.type).toBe('classic');
    expect(saved.properties?.settings?.preferenceCenterType).toBe('pushdown');
    expect(saved.properties?.config?.notice?.elements?.buttons?.elements?.donotSell?.status).toBe(false);

    // Reload and verify
    await goToBannerPage(page);
    expect(await getSelectValue(page, 'faz-b-type')).toBe('classic');
    // Classic forces pushdown
    expect(await getSelectValue(page, 'faz-b-pref-type')).toBe('pushdown');

    // Restore to box
    await setSelect(page, 'faz-b-type', 'box');
    await saveBanner(page);
  });

  test('General: theme switch persists', async ({ page, loginAsAdmin }) => {
    await loginAsAdmin(page);
    await goToBannerPage(page);

    await setSelect(page, 'faz-b-theme', 'dark');
    await expect.poll(async () => (await getPreviewPalette(page)).noticeBg).toBe('rgb(18, 18, 18)');
    await expect.poll(async () => (await getPreviewPalette(page)).titleColor).toBe('rgb(208, 208, 208)');
    await expect.poll(async () => (await getPreviewPalette(page)).acceptBg).toBe('rgb(21, 120, 247)');
    await saveBanner(page);

    await goToBannerPage(page);
    expect(await getSelectValue(page, 'faz-b-theme')).toBe('dark');

    // Restore light
    await setSelect(page, 'faz-b-theme', 'light');
    await saveBanner(page);
  });

  test('General: preference center type persists', async ({ page, loginAsAdmin }) => {
    await loginAsAdmin(page);
    await goToBannerPage(page);

    await setSelect(page, 'faz-b-pref-type', 'sidebar');
    await saveBanner(page);

    await goToBannerPage(page);
    expect(await getSelectValue(page, 'faz-b-pref-type')).toBe('sidebar');

    await setSelect(page, 'faz-b-pref-type', 'popup');
    await saveBanner(page);
  });

  test('General: regulation setting persists', async ({ page, loginAsAdmin }) => {
    await loginAsAdmin(page);
    await goToBannerPage(page);

    // CCPA is stored directly as applicableLaw
    await setSelect(page, 'faz-b-law', 'ccpa');
    await saveBanner(page);

    await goToBannerPage(page);
    expect(await getSelectValue(page, 'faz-b-law')).toBe('ccpa');

    // Restore GDPR
    await setSelect(page, 'faz-b-law', 'gdpr');
    await saveBanner(page);

    await goToBannerPage(page);
    expect(await getSelectValue(page, 'faz-b-law')).toBe('gdpr');
  });

  test('General: consent expiry persists', async ({ page, loginAsAdmin }) => {
    await loginAsAdmin(page);
    await goToBannerPage(page);

    await setInput(page, 'faz-b-expiry', '90');
    await saveBanner(page);

    await goToBannerPage(page);
    expect(await getInputValue(page, 'faz-b-expiry')).toBe('90');

    // Restore
    await setInput(page, 'faz-b-expiry', '180');
    await saveBanner(page);
  });

  // ─── Content Tab ───────────────────────────────────────

  test('Content: text fields persist and reflect on frontend', async ({ page, browser, loginAsAdmin, wpBaseURL }) => {
    await loginAsAdmin(page);
    await goToBannerPage(page);
    await clickTab(page, 'content');

    const testTitle = 'E2E Test Privacy Title';
    const testAcceptLabel = 'Allow Cookies';
    const testRejectLabel = 'Deny Cookies';
    const testSettingsLabel = 'Preferences';

    // The admin form's "current language" defaults to the site's default
    // language — which on this test site is `it`. The visitor below opens
    // the frontend with locale=`en-US`, so unless we switch the admin form
    // to the EN tab the values get stored under contents.it.* and the
    // visitor's banner keeps reading the unchanged contents.en.* defaults.
    await selectLangIfPresent(page, 'faz-b-content-lang', 'en');

    await setInput(page, 'faz-b-notice-title', testTitle);
    await setInput(page, 'faz-b-btn-accept-label', testAcceptLabel);
    await setInput(page, 'faz-b-btn-reject-label', testRejectLabel);
    await setInput(page, 'faz-b-btn-settings-label', testSettingsLabel);
    await saveBanner(page);

    // Verify persistence
    await goToBannerPage(page);
    await clickTab(page, 'content');
    // Re-switch the content tab to EN (default may be IT on this test site).
    await selectLangIfPresent(page, 'faz-b-content-lang', 'en');
    expect(await getInputValue(page, 'faz-b-notice-title')).toBe(testTitle);
    expect(await getInputValue(page, 'faz-b-btn-accept-label')).toBe(testAcceptLabel);
    expect(await getInputValue(page, 'faz-b-btn-reject-label')).toBe(testRejectLabel);
    expect(await getInputValue(page, 'faz-b-btn-settings-label')).toBe(testSettingsLabel);

    // Verify on frontend
    const visitor = await openVisitorPage(browser, wpBaseURL);
    try {
      await expect(visitor.page.locator('[data-faz-tag="notice"]')).toBeVisible({ timeout: 10_000 });

      // Retrying assertions, not one-shot textContent() reads. The banner is
      // rendered from the server template first and then REPLACED by the
      // localized one once language detection resolves, so a single read taken
      // the moment the notice becomes visible can land before the swap and see
      // the default-language copy — which on this install is Italian. That race
      // is what made this test intermittently red for months.
      await expect(visitor.page.locator('[data-faz-tag="title"]')).toHaveText(testTitle);
      await expect(visitor.page.locator('[data-faz-tag="accept-button"]')).toHaveText(testAcceptLabel);
      await expect(visitor.page.locator('[data-faz-tag="reject-button"]')).toHaveText(testRejectLabel);
      await expect(visitor.page.locator('[data-faz-tag="settings-button"]')).toHaveText(testSettingsLabel);
    } finally {
      await visitor.ctx.close();
    }

    // Restore defaults
    await setInput(page, 'faz-b-notice-title', 'We value your privacy');
    await setInput(page, 'faz-b-btn-accept-label', 'Accept All');
    await setInput(page, 'faz-b-btn-reject-label', 'Reject All');
    await setInput(page, 'faz-b-btn-settings-label', 'Customize');
    await saveBanner(page);
  });

  test('Content: text survives tab switch (issue #18 regression)', async ({ page, loginAsAdmin }) => {
    await loginAsAdmin(page);
    await goToBannerPage(page);
    await clickTab(page, 'content');

    const draftTitle = 'Draft tab switch title';
    const draftDesc = '<p>Draft tab switch description that should survive the tab change.</p>';

    await setInput(page, 'faz-b-notice-title', draftTitle);
    await setRichText(page, 'faz-b-notice-desc', draftDesc);

    // Switch to General tab and change type (triggers change event)
    await clickTab(page, 'general');
    await setSelect(page, 'faz-b-type', 'banner');
    // Switch back to Content
    await clickTab(page, 'content');

    // Verify unsaved content was preserved across tab switches.
    expect(await getInputValue(page, 'faz-b-notice-title')).toBe(draftTitle);
    expect(await getRichTextValue(page, 'faz-b-notice-desc')).toBe(draftDesc);
  });

  // ─── Colours Tab ───────────────────────────────────────

  test('Colours: notice colours persist and reflect on frontend', async ({ page, browser, loginAsAdmin, wpBaseURL }) => {
    await loginAsAdmin(page);
    await goToBannerPage(page);
    await clickTab(page, 'colours');

    const testBg = '#2d3748';
    const testTitleColor = '#e2e8f0';
    const testDescColor = '#a0aec0';

    await setColorHex(page, 'faz-b-notice-bg-hex', testBg);
    await setColorHex(page, 'faz-b-title-color-hex', testTitleColor);
    await setColorHex(page, 'faz-b-desc-color-hex', testDescColor);
    await expect.poll(async () => (await getPreviewPalette(page)).noticeBg).toBe('rgb(45, 55, 72)');
    await expect.poll(async () => (await getPreviewPalette(page)).titleColor).toBe('rgb(226, 232, 240)');
    await expect.poll(async () => (await getPreviewPalette(page)).descColor).toBe('rgb(160, 174, 192)');
    await saveBanner(page);

    // Verify persistence
    await goToBannerPage(page);
    await clickTab(page, 'colours');
    expect(await getInputValue(page, 'faz-b-notice-bg-hex')).toBe(testBg);
    expect(await getInputValue(page, 'faz-b-title-color-hex')).toBe(testTitleColor);
    expect(await getInputValue(page, 'faz-b-desc-color-hex')).toBe(testDescColor);

    // Verify on frontend
    const visitor = await openVisitorPage(browser, wpBaseURL);
    try {
      const notice = visitor.page.locator('[data-faz-tag="notice"]');
      await expect(notice).toBeVisible({ timeout: 10_000 });

      const bgColor = await notice.evaluate((el) => getComputedStyle(el).backgroundColor);
      // #2d3748 = rgb(45, 55, 72)
      expect(bgColor).toContain('45');

      const title = visitor.page.locator('[data-faz-tag="title"]');
      const titleColor = await title.evaluate((el) => getComputedStyle(el).color);
      // #e2e8f0 = rgb(226, 232, 240)
      expect(titleColor).toContain('226');
    } finally {
      await visitor.ctx.close();
    }

    // Restore via theme reset (light) — theme select is on the General tab
    await clickTab(page, 'general');
    await setSelect(page, 'faz-b-theme', 'light');
    await page.evaluate(() => {
      const el = document.getElementById('faz-b-theme');
      el?.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await saveBanner(page);
  });

  test('Colours: button colours persist', async ({ page, loginAsAdmin }) => {
    await loginAsAdmin(page);
    await goToBannerPage(page);
    await clickTab(page, 'colours');

    const testAcceptBg = '#10b981';
    const testRejectBg = '#ef4444';
    const testSettingsBg = '#6366f1';

    await setColorHex(page, 'faz-b-accept-bg-hex', testAcceptBg);
    await setColorHex(page, 'faz-b-reject-bg-hex', testRejectBg);
    await setColorHex(page, 'faz-b-settings-bg-hex', testSettingsBg);
    await saveBanner(page);

    // Verify persistence
    await goToBannerPage(page);
    await clickTab(page, 'colours');
    expect(await getInputValue(page, 'faz-b-accept-bg-hex')).toBe(testAcceptBg);
    expect(await getInputValue(page, 'faz-b-reject-bg-hex')).toBe(testRejectBg);
    expect(await getInputValue(page, 'faz-b-settings-bg-hex')).toBe(testSettingsBg);

    // Restore light theme — theme select is on the General tab
    await clickTab(page, 'general');
    await setSelect(page, 'faz-b-theme', 'light');
    await page.evaluate(() => {
      document.getElementById('faz-b-theme')?.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await saveBanner(page);
  });

  test('Colours: preference-center link + modal toggle colours persist and reflect on frontend', async ({ page, browser, loginAsAdmin, wpBaseURL }) => {
    await loginAsAdmin(page);
    await goToBannerPage(page);
    await clickTab(page, 'colours');

    const showDesc = '#e3000f';     // red — Show More / Show Less link
    const readMore = '#1a8a00';     // green — Read More / Cookie Policy link
    const toggleActive = '#ff7a00'; // orange — category toggle active (inline + modal)

    await setColorHex(page, 'faz-b-showdesc-color-hex', showDesc);
    await setColorHex(page, 'faz-b-readmore-color-hex', readMore);
    await setColorHex(page, 'faz-b-catprev-toggle-active-hex', toggleActive);
    await saveBanner(page);

    // Persistence
    await goToBannerPage(page);
    await clickTab(page, 'colours');
    expect(await getInputValue(page, 'faz-b-showdesc-color-hex')).toBe(showDesc);
    expect(await getInputValue(page, 'faz-b-readmore-color-hex')).toBe(readMore);
    expect(await getInputValue(page, 'faz-b-catprev-toggle-active-hex')).toBe(toggleActive);

    // The Show More control is BUILT AT RUNTIME, from the preference centre's
    // own description ([data-faz-tag="detail-description"]): script.js walks
    // its paragraphs and adds the control where they pass 300 characters — but
    // never on the last one, so the limit has to be crossed before it. Short of
    // that the control is never built and the colour assertion below times out
    // against a healthy banner. This test used to seed a CATEGORY description instead, which that
    // code never reads, so it passed only while the banner happened to carry the
    // long shipped text. Seed it on the
    // banner the visitor is served — after saveBanner(), which would otherwise
    // write back the contents the admin page loaded before the seed.
    const seededBanner = JSON.parse(wpEval(`
      global $wpdb;
      $banner = \\FazCookie\\Admin\\Modules\\Banners\\Includes\\Controller::get_instance()->get_active_banner();
      if ( ! $banner ) { echo wp_json_encode( array( 'id' => 0 ) ); return; }
      $id   = (int) $banner->get_id();
      $prev = (string) $wpdb->get_var( $wpdb->prepare( "SELECT contents FROM {$wpdb->prefix}faz_banners WHERE banner_id = %d", $id ) );
      $contents = json_decode( $prev, true );
      if ( ! is_array( $contents ) ) { echo wp_json_encode( array( 'id' => 0 ) ); return; }
      $long = '<p>' . str_repeat( 'We use cookies to help you navigate efficiently and perform certain functions. ', 3 ) . '</p>'
            . '<p>' . str_repeat( 'Each consent category below lists the cookies it covers and what they do. ', 3 ) . '</p>'
            . '<p>' . str_repeat( 'You can change these choices at any time from the preferences icon. ', 3 ) . '</p>';
      foreach ( $contents as $lang => $content ) {
        if ( is_array( $content ) ) {
          $contents[ $lang ]['preferenceCenter']['elements']['description'] = $long;
        }
      }
      $wpdb->update( $wpdb->prefix . 'faz_banners', array( 'contents' => wp_json_encode( $contents ) ), array( 'banner_id' => $id ) );
      \\FazCookie\\Admin\\Modules\\Banners\\Includes\\Controller::get_instance()->delete_cache();
      if ( function_exists( 'faz_clear_banner_template_cache' ) ) { faz_clear_banner_template_cache(); }
      echo wp_json_encode( array( 'id' => $id, 'prev' => base64_encode( $prev ) ) );
    `).trim().split('\n').pop() || '{}');
    expect(seededBanner.id, 'the active banner must exist').toBeGreaterThan(0);

    // Frontend reflection
    const visitor = await openVisitorPage(browser, wpBaseURL);
    try {
      const notice = visitor.page.locator('[data-faz-tag="notice"]');
      await expect(notice).toBeVisible({ timeout: 10_000 });

      // Read-more / cookie-policy link lives in the notice bar.
      const readMoreColor = await visitor.page.locator('[data-faz-tag="readmore-button"]').first()
        .evaluate((el) => getComputedStyle(el).color);
      expect(readMoreColor).toBe('rgb(26, 138, 0)'); // #1a8a00

      // Open the preference center for the modal-only show-more link + toggle.
      await visitor.page.locator('[data-faz-tag="settings-button"]').first().click();
      await visitor.page.locator('[data-faz-tag="detail"]').first().waitFor({ state: 'visible', timeout: 8_000 });

      const showDescColor = await visitor.page.locator('[data-faz-tag="show-desc-button"]').first()
        .evaluate((el) => getComputedStyle(el).color);
      expect(showDescColor).toBe('rgb(227, 0, 15)'); // #e3000f — proves modal-scoped CSS var fix

      // Scope to an ENABLED modal toggle: the first ":checked" switch can be the
      // disabled "necessary" toggle (different style), which makes the colour
      // assertion flaky. Pick an enabled one in the modal and tick it explicitly.
      const modalEnabledToggle = visitor.page
        .locator('.faz-modal .faz-switch input[type="checkbox"]:not([disabled])')
        .first();
      await modalEnabledToggle.check();
      const toggleBg = await modalEnabledToggle.evaluate((el) => getComputedStyle(el).backgroundColor);
      expect(toggleBg).toBe('rgb(255, 122, 0)'); // #ff7a00 — modal toggle driven by the catprev picker
    } finally {
      await visitor.ctx.close();
      if (seededBanner.id) {
        wpEval(`
          global $wpdb;
          $wpdb->update( $wpdb->prefix . 'faz_banners', array( 'contents' => base64_decode( '${seededBanner.prev}' ) ), array( 'banner_id' => ${seededBanner.id} ) );
          \\FazCookie\\Admin\\Modules\\Banners\\Includes\\Controller::get_instance()->delete_cache();
          if ( function_exists( 'faz_clear_banner_template_cache' ) ) { faz_clear_banner_template_cache(); }
        `);
      }
    }

    // Restore light theme — theme select is on the General tab.
    await clickTab(page, 'general');
    await setSelect(page, 'faz-b-theme', 'light');
    await page.evaluate(() => {
      document.getElementById('faz-b-theme')?.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await saveBanner(page);
  });

  test('Colours: revisit widget colours persist', async ({ page, loginAsAdmin }) => {
    await loginAsAdmin(page);
    await goToBannerPage(page);
    await clickTab(page, 'colours');

    await setColorHex(page, 'faz-b-revisit-bg-hex', '#1e40af');
    await setColorHex(page, 'faz-b-revisit-icon-hex', '#fbbf24');
    await saveBanner(page);

    await goToBannerPage(page);
    await clickTab(page, 'colours');
    expect(await getInputValue(page, 'faz-b-revisit-bg-hex')).toBe('#1e40af');
    expect(await getInputValue(page, 'faz-b-revisit-icon-hex')).toBe('#fbbf24');

    // Restore
    await setColorHex(page, 'faz-b-revisit-bg-hex', '#0056a7');
    await setColorHex(page, 'faz-b-revisit-icon-hex', '#ffffff');
    await saveBanner(page);
  });

  test('Colours: link text colour persists and reflects on frontend', async ({ page, browser, loginAsAdmin, wpBaseURL }) => {
    await loginAsAdmin(page);
    await goToBannerPage(page);
    const nonce = await getAdminNonce(page);
    const testLinkColor = '#ff0000';

    // Seed a deterministic <a> in the banner description so the computed-style
    // check always has a target element on the frontend.
    const banner = await getBanner(page, nonce);
    const origDesc = banner.contents?.description ?? '';
    banner.contents = banner.contents ?? {};
    banner.contents.description = origDesc.replace(
      /<\/p>\s*$/,
      ' <a href="#">link-color-probe</a></p>',
    ) || origDesc + ' <a href="#">link-color-probe</a>';
    await updateBanner(page, nonce, banner.id, {
      name: banner.name, status: banner.status, default: banner.default,
      properties: banner.properties, contents: banner.contents,
    });

    // Exercise the admin UI flow: set colour via the colour picker, then save
    await goToBannerPage(page);
    await clickTab(page, 'colours');
    await setColorHex(page, 'faz-b-link-color-hex', testLinkColor);
    await saveBanner(page);

    // Verify persistence: reload and check the input still has our value
    await goToBannerPage(page);
    await clickTab(page, 'colours');
    expect(await getInputValue(page, 'faz-b-link-color-hex')).toBe(testLinkColor);

    // Also verify via API that the full path was saved
    const updated = await getBanner(page, nonce);
    const savedColor = updated.properties?.config?.accessibilityOverrides?.elements?.manualLinks?.styles?.color;
    expect(savedColor).toBe(testLinkColor);

    // Verify on frontend
    const visitor = await openVisitorPage(browser, wpBaseURL);
    try {
      const notice = visitor.page.locator('[data-faz-tag="notice"]');
      await expect(notice).toBeVisible({ timeout: 10_000 });

      // Check the page source contains the manualLinks config with our color
      const html = await visitor.page.content();
      expect(html).toContain('"manualLinks"');
      expect(html.toLowerCase()).toContain(testLinkColor);

      // Verify JS applied the computed color to links in the notice
      const link = visitor.page.locator('[data-faz-tag="notice"] a:not([data-faz-tag="readmore-button"])').first();
      if (await link.count() > 0) {
        const computedColor = await link.evaluate((el) => getComputedStyle(el).color);
        // #ff0000 = rgb(255, 0, 0)
        expect(computedColor).toContain('255');
      }
    } finally {
      await visitor.ctx.close();
    }

    // Restore original description and theme
    const restoreBanner = await getBanner(page, nonce);
    restoreBanner.contents.description = origDesc;
    await updateBanner(page, nonce, restoreBanner.id, {
      name: restoreBanner.name, status: restoreBanner.status,
      default: restoreBanner.default, properties: restoreBanner.properties,
      contents: restoreBanner.contents,
    });
    await clickTab(page, 'general');
    await setSelect(page, 'faz-b-theme', 'light');
    await page.evaluate(() => {
      document.getElementById('faz-b-theme')?.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await saveBanner(page);
  });

  test('Colours: Do Not Sell text colour persists and reflects on frontend (issue #34)', async ({ page, browser, loginAsAdmin, wpBaseURL }) => {
    await loginAsAdmin(page);
    await goToBannerPage(page);
    const nonce = await getAdminNonce(page);
    const testDnsColor = '#00cc66';

    // 1. Switch regulation to CCPA so the Do Not Sell button + colour row appear
    await setSelect(page, 'faz-b-law', 'ccpa');
    await saveBanner(page);

    // 2. Set custom Do Not Sell colour via the admin UI (CCPA law auto-enables the button)
    await goToBannerPage(page);
    await clickTab(page, 'colours');
    // Wait for the DNS colour row to be visible (depends on law=ccpa)
    await page.waitForSelector('#faz-donotsell-color-row', { state: 'visible', timeout: 5_000 });
    await setColorHex(page, 'faz-b-donotsell-text-hex', testDnsColor);
    await saveBanner(page);

    // 3. Verify persistence: reload and check the input still has our value
    await goToBannerPage(page);
    await clickTab(page, 'colours');
    await page.waitForSelector('#faz-donotsell-color-row', { state: 'visible', timeout: 5_000 });
    expect(await getInputValue(page, 'faz-b-donotsell-text-hex')).toBe(testDnsColor);

    // 4. Verify via API that the config path was saved
    const updated = await getBanner(page, nonce);
    const savedColor = updated.properties?.config?.notice?.elements?.buttons?.elements?.donotSell?.styles?.color;
    expect(savedColor).toBe(testDnsColor);

    // 5. Verify on frontend: the Do Not Sell button should have the custom colour
    const visitor = await openVisitorPage(browser, wpBaseURL);
    try {
      const banner = visitor.page.locator('[data-faz-tag="notice"]');
      await expect(banner).toBeVisible({ timeout: 10_000 });

      const dnsButton = visitor.page.locator('[data-faz-tag="donotsell-button"]');
      await expect(dnsButton).toBeVisible({ timeout: 5_000 });
      const computedColor = await dnsButton.evaluate((el) => getComputedStyle(el).color);
      // #00cc66 = rgb(0, 204, 102)
      expect(computedColor).toBe('rgb(0, 204, 102)');
    } finally {
      await visitor.ctx.close();
    }

    // 6. Restore to GDPR
    await goToBannerPage(page);
    await setSelect(page, 'faz-b-law', 'gdpr');
    await saveBanner(page);
  });

  // ─── Buttons Tab ───────────────────────────────────────

  test('Buttons: visibility toggles persist and reflect on frontend', async ({ page, browser, loginAsAdmin, wpBaseURL }) => {
    await loginAsAdmin(page);
    await goToBannerPage(page);
    await clickTab(page, 'buttons');

    // Disable reject button
    await setToggle(page, 'faz-b-reject-toggle', false);
    await saveBanner(page);

    // Verify persistence
    await goToBannerPage(page);
    await clickTab(page, 'buttons');
    expect(await getToggle(page, 'faz-b-reject-toggle')).toBe(false);
    expect(await getToggle(page, 'faz-b-accept-toggle')).toBe(true);

    // Verify on frontend: reject button should be hidden
    const visitor = await openVisitorPage(browser, wpBaseURL);
    try {
      await expect(visitor.page.locator('[data-faz-tag="notice"]')).toBeVisible({ timeout: 10_000 });
      await expect(visitor.page.locator('[data-faz-tag="accept-button"]')).toBeVisible();
      // Reject button should not be visible
      const rejectCount = await visitor.page.locator('[data-faz-tag="reject-button"]').count();
      if (rejectCount > 0) {
        await expect(visitor.page.locator('[data-faz-tag="reject-button"]')).toBeHidden();
      }
    } finally {
      await visitor.ctx.close();
    }

    // Re-enable reject button
    await clickTab(page, 'buttons');
    await setToggle(page, 'faz-b-reject-toggle', true);
    await saveBanner(page);

    // Verify restored on frontend
    const visitor2 = await openVisitorPage(browser, wpBaseURL);
    try {
      await expect(visitor2.page.locator('[data-faz-tag="notice"]')).toBeVisible({ timeout: 10_000 });
      await expect(visitor2.page.locator('[data-faz-tag="reject-button"]')).toBeVisible();
    } finally {
      await visitor2.ctx.close();
    }
  });

  test('Buttons: close button toggle persists', async ({ page, loginAsAdmin }) => {
    await loginAsAdmin(page);
    await goToBannerPage(page);
    await clickTab(page, 'buttons');

    await setToggle(page, 'faz-b-close-toggle', false);
    await saveBanner(page);

    await goToBannerPage(page);
    await clickTab(page, 'buttons');
    expect(await getToggle(page, 'faz-b-close-toggle')).toBe(false);

    // Restore
    await setToggle(page, 'faz-b-close-toggle', true);
    await saveBanner(page);
  });

  test('Buttons: read more toggle persists', async ({ page, loginAsAdmin }) => {
    await loginAsAdmin(page);
    await goToBannerPage(page);
    await clickTab(page, 'buttons');

    const original = await getToggle(page, 'faz-b-readmore-toggle');
    await setToggle(page, 'faz-b-readmore-toggle', !original);
    await saveBanner(page);

    await goToBannerPage(page);
    await clickTab(page, 'buttons');
    expect(await getToggle(page, 'faz-b-readmore-toggle')).toBe(!original);

    // Restore
    await setToggle(page, 'faz-b-readmore-toggle', original);
    await saveBanner(page);
  });

  // ─── Preference Center Tab ─────────────────────────────

  test('Preferences: text fields persist and reflect on frontend', async ({ page, browser, loginAsAdmin, wpBaseURL }) => {
    await loginAsAdmin(page);
    await goToBannerPage(page);
    await clickTab(page, 'preferences');
    // The Preferences tab has its OWN language selector (separate from the
    // Content tab) — see banner.js populateLangSelects() which targets both
    // #faz-b-content-lang and #faz-b-pref-lang. The default lang on this
    // test site is `it`, but openVisitorPage() below loads the frontend with
    // locale=`en-US`, so unless we switch the Preferences lang tab to `en`
    // the new values land in contents.it.preferenceCenter while the visitor
    // keeps reading contents.en.preferenceCenter.
    await selectLangIfPresent(page, 'faz-b-pref-lang', 'en');

    const testPrefTitle = 'E2E Preference Title';
    const testPrefAccept = 'Allow Everything';
    const testPrefSave = 'Save Choices';
    const testPrefReject = 'Deny Everything';

    await setInput(page, 'faz-b-pref-title', testPrefTitle);
    await setInput(page, 'faz-b-pref-accept', testPrefAccept);
    await setInput(page, 'faz-b-pref-save', testPrefSave);
    await setInput(page, 'faz-b-pref-reject', testPrefReject);
    await saveBanner(page);

    // Verify persistence
    await goToBannerPage(page);
    await clickTab(page, 'preferences');
    await selectLangIfPresent(page, 'faz-b-pref-lang', 'en');
    expect(await getInputValue(page, 'faz-b-pref-title')).toBe(testPrefTitle);
    expect(await getInputValue(page, 'faz-b-pref-accept')).toBe(testPrefAccept);
    expect(await getInputValue(page, 'faz-b-pref-save')).toBe(testPrefSave);
    expect(await getInputValue(page, 'faz-b-pref-reject')).toBe(testPrefReject);

    // Verify on frontend: open preference center and check title
    const visitor = await openVisitorPage(browser, wpBaseURL);
    try {
      await expect(visitor.page.locator('[data-faz-tag="notice"]')).toBeVisible({ timeout: 10_000 });

      // Click the settings/customize button to open preference center
      const settingsBtn = visitor.page.locator('[data-faz-tag="settings-button"]');
      if (await settingsBtn.isVisible()) {
        await settingsBtn.click();
        await visitor.page.waitForSelector('[data-faz-tag="detail-title"]', { state: 'visible', timeout: 5_000 });

        const prefTitle = visitor.page.locator('[data-faz-tag="detail-title"]');
        if (await prefTitle.count() > 0) {
          const text = await prefTitle.textContent();
          expect(text?.trim()).toBe(testPrefTitle);
        }
      }
    } finally {
      await visitor.ctx.close();
    }

    // Restore — same EN tab so we don't leave the EN copy with the test values.
    await clickTab(page, 'preferences');
    await selectLangIfPresent(page, 'faz-b-pref-lang', 'en');
    await setInput(page, 'faz-b-pref-title', 'Customize consent preferences');
    await setInput(page, 'faz-b-pref-accept', 'Accept All');
    await setInput(page, 'faz-b-pref-save', 'Save My Preferences');
    await setInput(page, 'faz-b-pref-reject', 'Reject All');
    await saveBanner(page);
  });

  test('Preferences: audit table toggle persists', async ({ page, loginAsAdmin }) => {
    await loginAsAdmin(page);
    await goToBannerPage(page);
    await clickTab(page, 'preferences');

    const original = await getToggle(page, 'faz-b-audit-toggle');
    await setToggle(page, 'faz-b-audit-toggle', !original);
    await saveBanner(page);

    await goToBannerPage(page);
    await clickTab(page, 'preferences');
    expect(await getToggle(page, 'faz-b-audit-toggle')).toBe(!original);

    // Restore
    await setToggle(page, 'faz-b-audit-toggle', original);
    await saveBanner(page);
  });

  // ─── Advanced Tab ──────────────────────────────────────

  test('Advanced: revisit consent settings persist and reflect on frontend', async ({ page, browser, loginAsAdmin, wpBaseURL }) => {
    await loginAsAdmin(page);
    await goToBannerPage(page);
    await clickTab(page, 'advanced');

    // Enable revisit + set position
    await setToggle(page, 'faz-b-revisit-toggle', true);
    await setSelect(page, 'faz-b-revisit-position', 'bottom-right');
    await setInput(page, 'faz-b-revisit-title', 'E2E Consent Widget');
    await saveBanner(page);

    // Verify persistence
    await goToBannerPage(page);
    await clickTab(page, 'advanced');
    expect(await getToggle(page, 'faz-b-revisit-toggle')).toBe(true);
    expect(await getSelectValue(page, 'faz-b-revisit-position')).toBe('bottom-right');
    expect(await getInputValue(page, 'faz-b-revisit-title')).toBe('E2E Consent Widget');

    // Verify on frontend: accept consent first, then check revisit widget
    const visitor = await openVisitorPage(browser, wpBaseURL);
    try {
      await expect(visitor.page.locator('[data-faz-tag="notice"]')).toBeVisible({ timeout: 20_000 });
      // Accept to dismiss banner and show revisit widget
      const acceptBtn = visitor.page.locator('[data-faz-tag="accept-button"]');
      if (await acceptBtn.isVisible()) {
        await acceptBtn.click();
        // Wait for the banner to hide after accept
        await visitor.page.waitForSelector('[data-faz-tag="notice"]', { state: 'hidden', timeout: 5_000 }).catch(() => {});
      }
      const revisitWidget = visitor.page.locator('[data-faz-tag="revisit-consent"]');
      if (await revisitWidget.count() > 0) {
        await expect(revisitWidget).toBeVisible({ timeout: 5_000 });
      }
    } finally {
      await visitor.ctx.close();
    }

    // Restore
    await setInput(page, 'faz-b-revisit-title', 'Consent Preferences');
    await setSelect(page, 'faz-b-revisit-position', 'bottom-left');
    await saveBanner(page);
  });

  test('Advanced: behaviour toggles persist', async ({ page, loginAsAdmin }) => {
    await loginAsAdmin(page);
    await goToBannerPage(page);
    await clickTab(page, 'advanced');

    const origReload = await getToggle(page, 'faz-b-reload-toggle');
    const origGPC = await getToggle(page, 'faz-b-gpc-toggle');

    await setToggle(page, 'faz-b-reload-toggle', !origReload);
    await setToggle(page, 'faz-b-gpc-toggle', !origGPC);
    await saveBanner(page);

    await goToBannerPage(page);
    await clickTab(page, 'advanced');
    expect(await getToggle(page, 'faz-b-reload-toggle')).toBe(!origReload);
    expect(await getToggle(page, 'faz-b-gpc-toggle')).toBe(!origGPC);

    // Restore
    await setToggle(page, 'faz-b-reload-toggle', origReload);
    await setToggle(page, 'faz-b-gpc-toggle', origGPC);
    await saveBanner(page);
  });

  // ─── Cross-tab Integration ─────────────────────────────

  test('Cross-tab: changing all settings in one session persists correctly', async ({ page, browser, loginAsAdmin, wpBaseURL }) => {
    await loginAsAdmin(page);
    await goToBannerPage(page);

    // General
    await setSelect(page, 'faz-b-type', 'banner');
    await setSelect(page, 'faz-b-position', 'top');
    await setSelect(page, 'faz-b-pref-type', 'sidebar');
    await setInput(page, 'faz-b-expiry', '30');

    // Content
    await clickTab(page, 'content');
    // The admin form's "current language" defaults to the site's default
    // language (`it` on this test site). The visitor below opens the
    // frontend with locale=`en-US`, so without this switch the test
    // values land in contents.it.notice.* while the visitor keeps reading
    // contents.en.notice.* defaults → assertion fails with "Received: We
    // value your privacy". Mirrors the existing `selectLangIfPresent`
    // pattern used by every other "verify on frontend" test in this file.
    // Without this call the test passed in full-suite runs only because a
    // prior test had already saved the language to `en` — an order-of-
    // tests dependency that broke as soon as the test ran in isolation.
    await selectLangIfPresent(page, 'faz-b-content-lang', 'en');
    await setInput(page, 'faz-b-notice-title', 'Cross-tab Test Title');
    await setInput(page, 'faz-b-btn-accept-label', 'CT Accept');

    // Colours
    await clickTab(page, 'colours');
    await setColorHex(page, 'faz-b-notice-bg-hex', '#1a202c');

    // Buttons
    await clickTab(page, 'buttons');
    await setToggle(page, 'faz-b-settings-toggle', true);

    // Preferences
    await clickTab(page, 'preferences');
    // Same language-switch rationale as the Content tab above — the
    // Preferences tab carries its own `faz-b-pref-lang` selector and the
    // pref-title field is stored under contents.<lang>.preferenceCenter.
    await selectLangIfPresent(page, 'faz-b-pref-lang', 'en');
    await setInput(page, 'faz-b-pref-title', 'CT Preferences');

    // Advanced
    await clickTab(page, 'advanced');
    await setToggle(page, 'faz-b-revisit-toggle', true);

    // Save once
    await saveBanner(page);

    // Reload and verify ALL settings across ALL tabs
    await goToBannerPage(page);

    // General tab (active by default)
    expect(await getSelectValue(page, 'faz-b-type')).toBe('banner');
    expect(await getSelectValue(page, 'faz-b-position')).toBe('top');
    expect(await getSelectValue(page, 'faz-b-pref-type')).toBe('sidebar');
    expect(await getInputValue(page, 'faz-b-expiry')).toBe('30');

    // Content — re-switch to the same `en` tab used at save time;
    // populateSettings() repaints the inputs from contents.<currentLang>.*
    // and the admin defaults the language to `it` again on each page load.
    await clickTab(page, 'content');
    await selectLangIfPresent(page, 'faz-b-content-lang', 'en');
    expect(await getInputValue(page, 'faz-b-notice-title')).toBe('Cross-tab Test Title');
    expect(await getInputValue(page, 'faz-b-btn-accept-label')).toBe('CT Accept');

    // Colours
    await clickTab(page, 'colours');
    expect(await getInputValue(page, 'faz-b-notice-bg-hex')).toBe('#1a202c');

    // Buttons
    await clickTab(page, 'buttons');
    expect(await getToggle(page, 'faz-b-settings-toggle')).toBe(true);

    // Preferences — same re-switch as Content above.
    await clickTab(page, 'preferences');
    await selectLangIfPresent(page, 'faz-b-pref-lang', 'en');
    expect(await getInputValue(page, 'faz-b-pref-title')).toBe('CT Preferences');

    // Advanced
    await clickTab(page, 'advanced');
    expect(await getToggle(page, 'faz-b-revisit-toggle')).toBe(true);

    // Verify frontend reflects cross-tab changes
    const visitor = await openVisitorPage(browser, wpBaseURL);
    try {
      const notice = visitor.page.locator('[data-faz-tag="notice"]');
      await expect(notice).toBeVisible({ timeout: 10_000 });

      // Check title text
      const titleText = await visitor.page.locator('[data-faz-tag="title"]').textContent();
      expect(titleText?.trim()).toBe('Cross-tab Test Title');

      // Check accept button text
      const acceptText = await visitor.page.locator('[data-faz-tag="accept-button"]').textContent();
      expect(acceptText?.trim()).toBe('CT Accept');

      // Check background colour (rgb(26, 32, 44) = #1a202c)
      const bgColor = await notice.evaluate((el) => getComputedStyle(el).backgroundColor);
      expect(bgColor).toContain('26');
    } finally {
      await visitor.ctx.close();
    }
  });

  // ─── API-level verification ────────────────────────────

  test('API: banner data round-trips correctly via REST', async ({ page, loginAsAdmin }) => {
    await loginAsAdmin(page);
    await goToBannerPage(page);
    const n = await getAdminNonce(page);

    const banner = await getBanner(page, n);
    expect(banner.id).toBeDefined();
    expect(banner.properties).toBeDefined();
    expect(banner.contents).toBeDefined();
    expect(banner.properties.settings).toBeDefined();
    expect(banner.properties.settings.type).toBeDefined();

    // Update via API and read back
    const updatedType = banner.properties.settings.type === 'box' ? 'banner' : 'box';
    const modified = JSON.parse(JSON.stringify(banner));
    modified.properties.settings.type = updatedType;

    const result = await updateBanner(page, n, banner.id, {
      name: modified.name,
      status: modified.status,
      default: modified.default,
      properties: modified.properties,
      contents: modified.contents,
    });

    expect(result.properties.settings.type).toBe(updatedType);

    // Read back independently
    const readBack = await getBanner(page, n);
    expect(readBack.properties.settings.type).toBe(updatedType);

    // Restore original
    await updateBanner(page, n, banner.id, {
      name: banner.name,
      status: banner.status,
      default: banner.default,
      properties: banner.properties,
      contents: banner.contents,
    });
  });

  // ─── Intentionally empty text fields ──────────────────────

  test('Empty banner title stays empty on frontend (no en.json fallback)', async ({ page, browser, loginAsAdmin, wpBaseURL }) => {
    await loginAsAdmin(page);
    await goToBannerPage(page);
    const n = await getAdminNonce(page);
    const banner = await getBanner(page, n);

    // Deep-copy and clear the notice title in base and all language layers
    const modified = JSON.parse(JSON.stringify(banner));
    if (modified.contents?.notice?.elements) {
      modified.contents.notice.elements.title = '';
    }
    for (const lang of Object.keys(modified.contents || {})) {
      if (modified.contents[lang]?.notice?.elements) {
        modified.contents[lang].notice.elements.title = '';
      }
    }

    await updateBanner(page, n, banner.id, {
      name: modified.name,
      status: modified.status,
      default: modified.default,
      properties: modified.properties,
      contents: modified.contents,
    });

    try {
      const visitor = await openVisitorPage(browser, wpBaseURL);
      try {
        await expect(visitor.page.locator('[data-faz-tag="notice"]')).toBeVisible({ timeout: 10_000 });

        // The title element should either be absent or empty — NOT the en.json default
        const titleEl = visitor.page.locator('[data-faz-tag="title"]');
        const titleCount = await titleEl.count();
        if (titleCount > 0) {
          const titleText = await titleEl.textContent();
          expect(titleText?.trim(), 'Title should be empty, not filled by en.json fallback').toBe('');
        }
        // If count is 0, the template correctly omitted the empty element — also valid
      } finally {
        await visitor.ctx.close();
      }
    } finally {
      // Restore original
      await updateBanner(page, n, banner.id, {
        name: banner.name,
        status: banner.status,
        default: banner.default,
        properties: banner.properties,
        contents: banner.contents,
      });
    }
  });
});

// ── Banner Status toggle (loadBannerEnabledToggle) ──────────────────────────
//
// Covers:
//   - admin/views/banner.php   — "Banner Status" card + #faz-b-enabled toggle
//   - admin/assets/js/pages/banner.js::loadBannerEnabledToggle()
//
// The toggle mirrors banner_control.status from the /settings REST endpoint.
// Changing it must write back to the same setting (optimistic UI + FAZ.post).
test.describe('Banner page: banner status toggle', () => {
  test('toggle reflects banner_control.status and persists changes via settings API', async ({
    page,
    wpBaseURL,
    loginAsAdmin,
  }) => {
    await loginAsAdmin(page);

    // Navigate to the Settings page first to obtain a nonce and prime a known
    // state (banner enabled).
    await page.goto(`${WP_BASE}/wp-admin/admin.php?page=faz-cookie-manager-settings`, {
      waitUntil: 'domcontentloaded',
      timeout: 45_000,
    });
    await page.waitForFunction(
      () => {
        const cfg = (window as any).fazConfig;
        return typeof cfg?.api?.nonce === 'string' && cfg.api.nonce.length > 0;
      },
      { timeout: 15_000 },
    );
    const nonce = await getAdminNonce(page);

    // Ensure a known initial state: banner enabled.
    await page.request.post(`${WP_BASE}/?rest_route=/faz/v1/settings/`, {
      headers: { 'X-WP-Nonce': nonce, 'Content-Type': 'application/json' },
      data: JSON.stringify({ banner_control: { status: true } }),
    });

    // Navigate to the Banner admin page and wait for banner data to load.
    await goToBannerPage(page);
    const bannerNonce = await getAdminNonce(page);

    // Wait for loadBannerEnabledToggle() to complete its FAZ.get('settings')
    // call and reflect the state we set above (status: true → checked).
    const toggle = page.locator('#faz-b-enabled');
    await expect(toggle).toBeVisible({ timeout: 10_000 });
    await expect(toggle).toBeChecked({ timeout: 10_000 });

    // The faz-toggle-track span overlays the input and intercepts Playwright's
    // native click, so we use page.evaluate to fire the change event (same
    // pattern as setToggle used elsewhere in this spec).
    const setToggleChecked = (checked: boolean) =>
      page.evaluate((state) => {
        const cb = document.getElementById('faz-b-enabled') as HTMLInputElement | null;
        if (cb && cb.checked !== state) {
          cb.checked = state;
          cb.dispatchEvent(new Event('change', { bubbles: true }));
        }
      }, checked);

    try {
      // ── Uncheck: banner_control.status must become false ──
      await setToggleChecked(false);

      await expect.poll(
        async () => {
          const r = await page.request.get(`${WP_BASE}/?rest_route=/faz/v1/settings/`, {
            headers: { 'X-WP-Nonce': bannerNonce },
          });
          const s = (await r.json()) as Record<string, any>;
          return (s?.banner_control as Record<string, unknown>)?.status;
        },
        {
          timeout: 8_000,
          message: 'banner_control.status must be false after unchecking the toggle',
        },
      ).toBe(false);

      // ── Re-check: banner_control.status must become true ──
      await setToggleChecked(true);

      await expect.poll(
        async () => {
          const r = await page.request.get(`${WP_BASE}/?rest_route=/faz/v1/settings/`, {
            headers: { 'X-WP-Nonce': bannerNonce },
          });
          const s = (await r.json()) as Record<string, any>;
          return (s?.banner_control as Record<string, unknown>)?.status;
        },
        {
          timeout: 8_000,
          message: 'banner_control.status must be true after re-checking the toggle',
        },
      ).toBe(true);
    } finally {
      // Restore: ensure the banner is always enabled after this test.
      await page.request.post(`${WP_BASE}/?rest_route=/faz/v1/settings/`, {
        headers: { 'X-WP-Nonce': bannerNonce, 'Content-Type': 'application/json' },
        data: JSON.stringify({ banner_control: { status: true } }),
      });
    }
  });
});
