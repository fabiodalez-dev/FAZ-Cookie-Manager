import { test, expect } from '../fixtures/wp-fixture';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * Regression guard for the non-English banner blanking bug (1.19.0 build).
 *
 * When the banner's default language is a non-English locale (e.g. Italian)
 * but the stored content only has an `en` entry, the banner must render the
 * bundled `{lang}.json` translation — NOT a blank title / blank button labels.
 *
 * The bug: `default.json` carried non-empty optout-success defaults, which made
 * Banner::array_empty_assoc() never report a language as blank, so the
 * get_translations() fallback stopped firing; and
 * apply_runtime_law_content_compatibility() partially filled blank languages
 * (description only), defeating the same fallback. The title and button labels
 * rendered EMPTY on every non-English locale while the description survived.
 *
 * EVERY other E2E + the compliance suite runs in en_US (stored `en` == active
 * `en`), so the translation path was never exercised — this spec closes that gap.
 */

const WP_PATH = process.env.WP_PATH || '';

/** Run PHP through wp-cli without a shell (so `$` / quotes are literal). */
function wpEval(php: string): string {
  return execFileSync('wp', [`--path=${WP_PATH}`, 'eval', php], { encoding: 'utf8' }).trim();
}

/** Expected Italian notice copy straight from the bundled translation. */
function bundledItalianNotice(): { title: string } {
  const p = fileURLToPath(
    new URL('../../../admin/modules/banners/includes/contents/it.json', import.meta.url),
  );
  const d = JSON.parse(readFileSync(p, 'utf8')) as {
    gdpr: { notice: { elements: { title: string } } };
  };
  return { title: d.gdpr.notice.elements.title };
}

test.describe('Banner i18n — non-English locale renders translated copy', () => {
  test.skip(!WP_PATH, 'requires WP_PATH for the wp-cli language switch');

  test.beforeAll(() => {
    // Back up the current language config in a transient (no fragile shell
    // round-trip of JSON), then force default=it / selected=[en,it].
    wpEval(
      'set_transient("faz_e2e_lang_backup", wp_json_encode((get_option("faz_settings", array())["languages"] ?? "__none__")), 3600);',
    );
    wpEval(
      '$s = get_option("faz_settings", array()); $s["languages"] = array("selected" => array("en","it"), "default" => "it"); update_option("faz_settings", $s); delete_option("faz_banner_template");',
    );
  });

  test.afterAll(() => {
    wpEval(
      '$b = get_transient("faz_e2e_lang_backup"); $d = json_decode($b, true); $s = get_option("faz_settings", array()); if ("__none__" === $d) { unset($s["languages"]); } else { $s["languages"] = $d; } update_option("faz_settings", $s); delete_transient("faz_e2e_lang_backup"); delete_option("faz_banner_template");',
    );
  });

  test('server-rendered banner copy is the bundled Italian, not blank', async ({ request }) => {
    // Test the RAW server HTML, not the post-JS DOM: the banner uses
    // client-side language resolution (the script swaps text to the visitor's
    // BROWSER language), but the regression was in the SERVER render for the
    // non-English default. Reading the response body targets exactly that and
    // is deterministic (no browser-locale / timing dependence). Cache-bust so
    // no page cache masks the freshly-regenerated template.
    const res = await request.get(`/?faz_i18n_e2e=${Date.now()}`);
    expect(res.ok()).toBeTruthy();
    // Undo the banner template's end-tag escaping before scanning, as
    // _fazReadBannerTemplate() does in the browser for the legacy script form.
    // The template is a <template> element now and carries real end tags, so
    // this is a no-op on a current page. From 1.34.0 to 1.35.0 the server
    // wrote `</` as `<\/` inside #fazBannerTemplate so that an HTML4 page
    // rewriter (WPSpeed's image optimiser parses through DOMDocument, and
    // libxml ends a <script> at any `</` + letter) cannot truncate it. Scanning
    // the raw body for `</` therefore walks straight past the whole template:
    // the title's own `<\/p>` sits 22 characters away, the first unescaped
    // `</` more than 22,000, so every field read back as the entire banner.
    const html = (await res.text()).replace(/<\\\//g, '</');

    // String-scan (no dynamic RegExp → no ReDoS surface): find the tagged
    // element's opening `>` and read up to the next closing tag.
    const read = (tag: string): string | null => {
      const at = html.indexOf(`data-faz-tag="${tag}"`);
      if (at < 0) return null;
      const open = html.indexOf('>', at);
      if (open < 0) return null;
      const close = html.indexOf('</', open);
      let inner = close < 0 ? html.slice(open + 1) : html.slice(open + 1, close);
      // Strip nested tags, looping until stable so a crafted `<<a>script>`
      // can't survive a single pass (satisfies CodeQL
      // js/incomplete-multi-character-sanitization — the input is trusted
      // server HTML, but a complete strip is cheap and correct).
      let prev = '';
      while (prev !== inner) {
        prev = inner;
        inner = inner.replace(/<[^>]*>/g, '');
      }
      return inner.trim();
    };
    const title = read('title');
    const description = read('description');
    const settings = read('settings-button');

    // The regression rendered these EMPTY on a non-English locale.
    expect(title, 'banner title must not be blank on a non-English locale').toBeTruthy();
    expect(description, 'banner description must not be blank').toBeTruthy();
    expect(settings, 'Customize button label must not be blank').toBeTruthy();

    // And the bundled translation actually applied (not the English default,
    // not an empty string) — proves the get_translations() fallback fired.
    expect(title).toBe(bundledItalianNotice().title);
    expect(title).not.toBe('We value your privacy');
  });

  test('REST language swap carries every dynamically rendered Italian string', async ({ request, wpBaseURL }) => {
    const res = await request.get(
      `${wpBaseURL}/?rest_route=/faz/v1/banner/it&faz_i18n_e2e=${Date.now()}`,
      { headers: { Accept: 'application/json' } },
    );
    expect(res.status()).toBe(200);
    const payload = await res.json();

    // _fazApplyBannerPayload merges this object into the server-default store.
    // Missing keys therefore remain in the old locale instead of falling back;
    // keep the complete client-rendered set pinned here so the two PHP payload
    // builders cannot silently drift apart again.
    expect(Object.keys(payload.i18n)).toEqual([
      'privacy_region_label',
      'consent_id',
      'consent_saved',
      'optout_preferences_label',
      'customise_consent_preferences_label',
      'service_consent_label',
      'cookies',
      'cookie_consent_label',
      'vendor_consent_label',
      'third_party_cookie_note',
      'age_confirm_label',
      'age_confirm_error',
      'optout_autoclose_countdown',
      'gpc_notice',
      'gpc_notice_accept',
      'gpc_notice_close',
      'iab_consent',
      'iab_cookie_retention',
      'iab_features',
      'iab_legitimate_interest',
      'iab_legitimate_interest_note',
      'iab_vendor_consent',
      'iab_vendor_legitimate_interest_label',
      'a11y_checkbox_enabled',
      'a11y_checkbox_disabled',
    ]);
    // The IAB section is rendered client-side too, so its labels have to ride
    // the same payload or a swapped banner shows them in the old language.
    expect(payload.i18n.iab_legitimate_interest).toBe('Legittimo interesse');
    expect(payload.i18n.optout_autoclose_countdown).toBe(
      'Il banner si chiude automaticamente tra 0 s...',
    );
    expect(payload.i18n.cookie_consent_label).toBe('Consenso ai cookie');
    // The %s stays: script.js puts the category names there.
    expect(payload.i18n.gpc_notice).toMatch(/^Il tuo browser invia il segnale Global Privacy Control.*%s/);
    expect(payload.i18n.gpc_notice_accept).toBe('Attivali comunque');
    expect(payload.i18n.gpc_notice_close).toBe('Chiudi');
    // #327: the consent ID shown in the preferences rides the payload as well.
    expect(payload.i18n.consent_id).toBe('ID consenso');
    // #424: the switch label templates a11y.js reads, so a swapped banner does
    // not mix a translated category name into a server-language label.
    expect(payload.i18n.a11y_checkbox_enabled).toBe('{name} abilitato, disabilita {name}');
    // #424: the text direction of the requested language travels with it.
    expect(payload.rtl).toBe(false);
    expect(payload.i18n.third_party_cookie_note).toContain('non possono essere rimossi singolarmente');
  });
});
