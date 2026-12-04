/**
 * 1.38.0 — contact addresses in the cookie policy are encoded (#383, by roboes).
 *
 * The privacy contact and DPO addresses are written as HTML character
 * references, so a scraper that reads the page source does not find them,
 * while a visitor reads them as usual (140d1f2d). The administrator can turn
 * it off on the Cookie Policy page ("Obfuscate public email addresses"), and
 * it is on by default. The encoding is derived from the address, so two
 * renders of the same policy are identical and page caches and ETags do not
 * see a change where there is none (ad46e00f).
 *
 * Checked on a public page carrying [faz_cookie_policy_complete], from the
 * raw HTML a scraper would get and from what a visitor's browser shows, and
 * through the admin checkbox as an administrator uses it.
 */
import type { Page } from '@playwright/test';
import { test, expect } from '../fixtures/wp-fixture';
import { wpEval, upsertPage } from '../utils/wp-env';
import { acquireSharedWordPressLock, releaseSharedWordPressLock } from '../utils/shared-wordpress-lock';

const ADMIN_PAGE = '/wp-admin/admin.php?page=faz-cookie-manager-cookie-policy';
const SLUG = 'faz-e2e-email-obfuscation';
const COMPANY_EMAIL = 'privacy@obfuscation-e2e.test';
const DPO_EMAIL = 'dpo@obfuscation-e2e.test';

const DATA = {
  jurisdiction: 'gdpr-strict',
  company: { name: 'Obfuscation E2E S.r.l.', address: 'Via Roma 1, 00100 Roma, Italy', email: COMPANY_EMAIL, registry: 'IT12345678901' },
  dpo: { name: 'Maria Bianchi', email: DPO_EMAIL },
  third_party_services: ['ga4'],
  retention_months: 12,
  privacy_policy_url: 'https://obfuscation-e2e.test/privacy',
};

let snapshot = '';
let lockHeld = false;

/** Runs of HTML character references long enough to be an encoded address. */
const encodedRuns = (html: string): string[] => html.match(/(?:&#x?[0-9a-f]+;){8,}/gi) ?? [];
const decode = (s: string): string =>
  s.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCharCode(parseInt(d, 10)));

async function publicHtml(page: Page, url: string): Promise<string> {
  const res = await page.request.get(url);
  expect(res.status(), 'policy page served').toBe(200);
  return res.text();
}

async function openForm(page: Page): Promise<void> {
  await page.goto(ADMIN_PAGE, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(
    (name) => (document.getElementById('cp-company-name') as HTMLInputElement | null)?.value === name,
    DATA.company.name,
    { timeout: 15_000 },
  );
}

async function setObfuscation(page: Page, on: boolean): Promise<void> {
  await openForm(page);
  const box = page.locator('#cp-obfuscate-emails');
  if (on) await box.check(); else await box.uncheck();
  await page.click('form#faz-cookie-policy-form button[type=submit]');
  await expect(page.locator('#cp-save-status'), 'save reported').toContainText(/Saved/i, { timeout: 10_000 });
}

test.describe.serial('1.38.0 cookie policy contact address encoding (#383)', () => {
  test.beforeAll(async ({}, testInfo) => {
    // The cookie policy specs share faz_cookie_policy_data: serialise with them.
    testInfo.setTimeout(30 * 60_000);
    await acquireSharedWordPressLock();
    lockHeld = true;
    snapshot = wpEval(`
      $sentinel = new stdClass();
      $value = get_option( 'faz_cookie_policy_data', $sentinel );
      echo "\\n" . base64_encode( wp_json_encode( array( 'exists' => $value !== $sentinel, 'value' => $value !== $sentinel ? $value : array() ) ) );
    `).trim().split('\n').pop() as string;
    const seed = Buffer.from(JSON.stringify(DATA), 'utf8').toString('base64');
    wpEval(`update_option( 'faz_cookie_policy_data', json_decode( base64_decode( '${seed}' ), true ) );`);
    upsertPage(SLUG, 'Cookie Policy obfuscation E2E', '[faz_cookie_policy_complete]');
  });

  test.afterAll(async () => {
    try {
      if (!lockHeld) return;
      wpEval(`
        $ids = get_posts( array( 'name' => '${SLUG}', 'post_type' => 'page', 'fields' => 'ids', 'numberposts' => 1, 'post_status' => 'any' ) );
        if ( ! empty( $ids ) ) { wp_delete_post( (int) $ids[0], true ); }
        $snap = json_decode( base64_decode( '${snapshot}' ), true );
        if ( is_array( $snap ) && ! empty( $snap['exists'] ) ) {
          update_option( 'faz_cookie_policy_data', $snap['value'] );
        } elseif ( is_array( $snap ) ) {
          delete_option( 'faz_cookie_policy_data' );
        }
      `);
    } finally {
      if (lockHeld) {
        releaseSharedWordPressLock();
        lockHeld = false;
      }
    }
  });

  test('by default the addresses are not in the page source, and a visitor still reads them', async ({ browser, wpBaseURL }) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    try {
      const url = `${wpBaseURL}/${SLUG}/`;
      const html = await publicHtml(page, url);
      expect(html, 'company address not in clear').not.toContain(COMPANY_EMAIL);
      expect(html, 'DPO address not in clear').not.toContain(DPO_EMAIL);
      const decoded = encodedRuns(html).map(decode);
      expect(decoded, 'the company address is there, encoded').toContain(COMPANY_EMAIL);
      expect(decoded, 'the DPO address is there, encoded').toContain(DPO_EMAIL);

      await page.goto(url, { waitUntil: 'domcontentloaded' });
      const text = await page.locator('.faz-cookie-policy, body').first().innerText();
      expect(text, 'the visitor sees the company address').toContain(COMPANY_EMAIL);
      expect(text, 'the visitor sees the DPO address').toContain(DPO_EMAIL);
      const mailto = page.locator(`a[href="mailto:${COMPANY_EMAIL}"]`);
      if (await mailto.count()) {
        await expect(mailto.first(), 'an email link still targets the real address').toBeVisible();
      }
    } finally {
      await context.close();
    }
  });

  test('two renders of the same policy encode the addresses identically', async ({ page, wpBaseURL }) => {
    const url = `${wpBaseURL}/${SLUG}/`;
    const first = encodedRuns(await publicHtml(page, url));
    const second = encodedRuns(await publicHtml(page, url));
    expect(first.length, 'encoded addresses present').toBeGreaterThan(0);
    expect(second, 'same bytes on every render').toEqual(first);
  });

  test('the administrator can switch the encoding off and on again from the Cookie Policy page', async ({ page, loginAsAdmin, wpBaseURL }) => {
    await loginAsAdmin(page);
    const url = `${wpBaseURL}/${SLUG}/`;

    await openForm(page);
    await expect(page.locator('#cp-obfuscate-emails'), 'on by default').toBeChecked();

    await setObfuscation(page, false);
    await openForm(page);
    await expect(page.locator('#cp-obfuscate-emails'), 'the choice is saved').not.toBeChecked();
    const plain = await publicHtml(page, url);
    expect(plain, 'with the option off the address is in the source').toContain(COMPANY_EMAIL);
    expect(plain).toContain(DPO_EMAIL);

    await setObfuscation(page, true);
    const encoded = await publicHtml(page, url);
    expect(encoded, 'back on: not in clear again').not.toContain(COMPANY_EMAIL);
    expect(encodedRuns(encoded).map(decode)).toContain(COMPANY_EMAIL);
  });
});
