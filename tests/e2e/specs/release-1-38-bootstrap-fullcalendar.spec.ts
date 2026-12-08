/**
 * 1.38.0 — two fixes in the inline consent bootstrap.
 *
 * #391, FullCalendar (PowerPack Event Calendar) did not render with FAZ active.
 * Until the deferred consent runtime arrives, the bootstrap holds every CSSOM
 * rule that could fetch (url(, @import, a backslash escape). It answered
 * insertRule() with the index the caller asked for but put nothing in the
 * sheet, so a library that builds a sheet rule by rule (rule i at index i)
 * handed the next native insertRule() an index past the end and got
 * IndexSizeError. FullCalendar's bundle aborts on it. The held rule now keeps
 * its slot with a placeholder that matches nothing and fetches nothing, and
 * the runtime swaps the real rule into that slot (76bd1892).
 *
 * The window is the one a visitor's browser really has: the runtime script is
 * held back by the test for a few seconds, the document is parsed and waiting
 * for its deferred scripts, and the page's own code builds a sheet the way
 * FullCalendar does (a data: icon font and a `\e900` icon escape between
 * plain rules).
 *
 * #361, the readable bootstrap carried a literal closing script tag in a
 * comment. With SCRIPT_DEBUG on, FAZ inlines that file through
 * wp_add_inline_script(), which raises "wp_add_inline_script was called
 * incorrectly" on every page (55910031). The deployed files are passed to
 * wp_add_inline_script() the same way FAZ does, and WordPress is asked
 * whether it complained.
 */
import { test, expect } from '../fixtures/wp-fixture';
import { resetDefaultBannerState } from '../utils/seed-defaults';
import { acquireSharedWordPressLock, releaseSharedWordPressLock } from '../utils/shared-wordpress-lock';
import { wpEval } from '../utils/wp-env';

const RUNTIME = /faz-cookie-manager\/frontend\/js\/script(\.min)?\.js/;

test.describe('1.38.0 consent bootstrap', () => {
  test.beforeAll(async ({}, testInfo) => {
    testInfo.setTimeout(41 * 60_000);
    await acquireSharedWordPressLock();
    resetDefaultBannerState();
  });

  test.afterAll(releaseSharedWordPressLock);

  test('#391: a sheet built rule by rule keeps its indexes while a fetching rule is held, and gets the rule once the runtime arrives', async ({ browser, wpBaseURL }) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    let released = false;
    await page.route(RUNTIME, async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 12_000));
      released = true;
      await route.continue();
    });
    try {
      void page.goto(`${wpBaseURL}/`, { waitUntil: 'domcontentloaded' }).catch(() => {});
      // Parsed and waiting for the deferred runtime: DOMContentLoaded has not
      // fired, so the bootstrap is still holding (it releases at DCL at the latest).
      await expect.poll(() => page.evaluate(() => document.readyState).catch(() => 'loading'), { timeout: 10_000 }).toBe('interactive');

      const during = await page.evaluate(() => {
        const style = document.createElement('style');
        document.head.appendChild(style);
        const sheet = style.sheet as CSSStyleSheet;
        (window as any).__fazE2E391 = style;
        const rules = [
          '.faz-e2e-391-a{color:red}',
          '@font-face{font-family:"faz-e2e-391";src:url("data:application/x-font-ttf;charset=utf-8;base64,AAEAAAALAIAAAwAw") format("truetype")}',
          '.faz-e2e-391-icon:before{content:"\\e900"}',
          '.faz-e2e-391-b{color:blue}',
        ];
        const returned: number[] = [];
        try {
          rules.forEach((rule, i) => { returned.push(sheet.insertRule(rule, i)); });
        } catch (e) {
          return { error: `${(e as Error).name}: ${(e as Error).message}`, returned, count: sheet.cssRules.length, kinds: [] as string[] };
        }
        return {
          error: '',
          returned,
          count: sheet.cssRules.length,
          kinds: Array.from(sheet.cssRules).map((r) => r.constructor.name),
        };
      });
      expect(released, 'the runtime was still on its way while the page built its sheet').toBe(false);
      expect(during.error, 'no insertRule threw (FullCalendar aborts on IndexSizeError)').toBe('');
      expect(during.returned, 'each insert answered the index it was asked for').toEqual([0, 1, 2, 3]);
      expect(during.count, 'four slots, so the next library insert lands where it expects').toBe(4);
      // The data: font is a rule that could fetch: it is held, its slot
      // carries a placeholder. Without this the test would be measuring a page
      // where the bootstrap was not holding at all.
      expect(during.kinds[1], 'the fetching rule is held, not inserted live').not.toBe('CSSFontFaceRule');
      expect(during.kinds[3]).toBe('CSSStyleRule');

      // When the runtime arrives the held rule (a data: font, which fetches
      // nothing) is put in its own slot, between the rules around it.
      await expect.poll(
        () => page.evaluate(() => {
          const sheet = ((window as any).__fazE2E391 as HTMLStyleElement).sheet as CSSStyleSheet;
          return Array.from(sheet.cssRules).map((r) => r.constructor.name).join(',');
        }),
        { timeout: 30_000, message: 'the held @font-face replaces its placeholder' },
      ).toBe('CSSStyleRule,CSSFontFaceRule,CSSStyleRule,CSSStyleRule');
      const selectors = await page.evaluate(() => {
        const sheet = ((window as any).__fazE2E391 as HTMLStyleElement).sheet as CSSStyleSheet;
        return Array.from(sheet.cssRules).map((r) => (r as CSSStyleRule).selectorText || '');
      });
      expect(selectors[0]).toBe('.faz-e2e-391-a');
      expect(selectors[3]).toBe('.faz-e2e-391-b');
    } finally {
      await context.close();
    }
  });

  test('#361: the bootstrap FAZ inlines raises no wp_add_inline_script() notice', () => {
    const raw = wpEval(`
      $faz_e2e_notices = array();
      add_action( 'doing_it_wrong_run', function ( $function_name, $message ) use ( &$faz_e2e_notices ) {
        $faz_e2e_notices[] = $function_name;
      }, 10, 2 );
      $out = array();
      foreach ( array( 'bootstrap.js', 'bootstrap.min.js' ) as $file ) {
        $path = FAZ_PLUGIN_BASEPATH . 'frontend/js/' . $file;
        if ( ! is_readable( $path ) ) {
          $out[ $file ] = array( 'readable' => false );
          continue;
        }
        $code   = file_get_contents( $path );
        $handle = 'faz-e2e-361-' . sanitize_key( $file );
        wp_register_script( $handle, false, array(), '1', false );
        $before = count( $faz_e2e_notices );
        $added  = wp_add_inline_script( $handle, $code, 'before' );
        $inline = wp_scripts()->get_data( $handle, 'before' );
        $out[ $file ] = array(
          'readable' => true,
          'size'     => strlen( $code ),
          'notices'  => array_slice( $faz_e2e_notices, $before ),
          'added'    => (bool) $added,
          'intact'   => is_array( $inline ) && in_array( $code, $inline, true ),
        );
      }
      echo "\\n" . wp_json_encode( $out );
    `).trim().split('\n').pop() as string;
    const result = JSON.parse(raw) as Record<string, { readable: boolean; size?: number; notices?: string[]; added?: boolean; intact?: boolean }>;
    for (const file of ['bootstrap.js', 'bootstrap.min.js']) {
      const r = result[file];
      expect(r?.readable, `${file} is deployed`).toBe(true);
      expect(r.size, `${file} is not empty`).toBeGreaterThan(1000);
      expect(r.notices, `${file}: WordPress raised no "called incorrectly" notice`).toEqual([]);
      expect(r.added, `${file}: accepted as an inline script`).toBe(true);
      // WordPress strips a <script> wrapper it finds in the data; the code
      // must reach the page exactly as shipped.
      expect(r.intact, `${file}: inlined byte for byte`).toBe(true);
    }
  });
});
