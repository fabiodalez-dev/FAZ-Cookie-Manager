/**
 * Shared helpers for the PR #418 specs (Web Storage discovery, scan trigger,
 * pre-consent check, review state).
 *
 * The three specs that use these all write to wp_faz_cookies and to a handful
 * of options. Every name they create carries the `_faz418_` prefix (or a
 * per-run token), so cleanup can be exact, and every option they touch is
 * snapshotted byte-for-byte and put back.
 */
import type { Page } from '@playwright/test';
import { expect } from '../fixtures/wp-fixture';
import { fazApiPost } from './faz-api';
import { setOption, upsertPage, wpEval } from './wp-env';

export const LAB_PLUGIN = 'faz-e2e-pr418-lab';
export const STORAGE_PAGE_SLUG = 'faz-pr418-storage';
export const PRECONSENT_PAGE_SLUG = 'faz-pr418-preconsent';
export const TOKEN_OPTION = 'faz_e2e_pr418_token';
export const HOME_COOKIE_OPTION = 'faz_e2e_pr418_home_cookie';
export const PRECONSENT_OPTION = 'faz_preconsent_report';

/** A lower-case token WordPress's sanitize_key() leaves untouched. */
export function makeToken(prefix: string): string {
  const random = Math.random().toString(36).slice(2, 8);
  return `${prefix}${Date.now().toString(36)}${random}`.toLowerCase().replace(/[^a-z0-9]/g, '');
}

export function setLabToken(token: string): void {
  setOption(TOKEN_OPTION, token);
}

export function makeScanId(): string {
  return Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join('');
}

/** Create (or refresh) the lab page and return its permalink. */
export function ensureLabPage(slug: string, title: string, content = ''): string {
  const id = upsertPage(slug, title, content || `FAZ PR418 lab page ${slug}`);
  return wpEval(`echo get_permalink( ${Number(id)} );`).trim();
}

export type OptionSnapshot = Record<string, string | null>;

/**
 * Byte-exact snapshot of options: base64 over the PHP serialization, or null
 * for an option that does not exist (restore then deletes it again).
 */
export function snapshotOptions(names: string[]): OptionSnapshot {
  const encoded = Buffer.from(JSON.stringify(names), 'utf8').toString('base64');
  const raw = wpEval(`
    $names = json_decode( base64_decode( '${encoded}' ), true );
    $out = array();
    foreach ( $names as $name ) {
      $sentinel = new stdClass();
      $value = get_option( $name, $sentinel );
      $out[ $name ] = ( $value === $sentinel ) ? null : base64_encode( maybe_serialize( $value ) );
    }
    echo wp_json_encode( $out );
  `);
  return JSON.parse(raw) as OptionSnapshot;
}

export function restoreOptions(snapshot: OptionSnapshot): void {
  const encoded = Buffer.from(JSON.stringify(snapshot), 'utf8').toString('base64');
  wpEval(`
    $snap = json_decode( base64_decode( '${encoded}' ), true );
    foreach ( (array) $snap as $name => $value ) {
      if ( null === $value ) {
        delete_option( $name );
        continue;
      }
      update_option( $name, maybe_unserialize( base64_decode( $value ) ) );
    }
    wp_cache_flush();
  `);
}

/** Delete every catalogue row this PR's specs create (exact prefix match). */
export function purgeLabCookies(): void {
  wpEval(`
    global $wpdb;
    $t = $wpdb->prefix . 'faz_cookies';
    $wpdb->query( $wpdb->prepare( "DELETE FROM {$t} WHERE name LIKE %s OR name LIKE %s", $wpdb->esc_like( '_faz418_' ) . '%', $wpdb->esc_like( 'faz_418_' ) . '%' ) );
    \\FazCookie\\Admin\\Modules\\Cookies\\Includes\\Cookie_Controller::get_instance()->delete_cache();
    \\FazCookie\\Admin\\Modules\\Cookies\\Includes\\Category_Controller::get_instance()->delete_cache();
    delete_transient( 'faz_detected_cookie_names' );
  `);
}

export type ImportResponse = {
  scan_id?: number;
  total_cookies?: number;
  cookie_names?: string[];
};

/**
 * Open a browser-scan session the way the engine does (discover with a scan
 * id), then post an import body to it. A one-page cap keeps the run partial,
 * so the consecutive-miss tally of every other catalogue row is untouched.
 */
export async function importIntoCatalogue(
  page: Page,
  nonce: string,
  payload: Record<string, unknown>,
): Promise<ImportResponse> {
  const scanId = makeScanId();
  const discover = await fazApiPost<any>(page, nonce, 'scans/discover', { max_pages: 1, fingerprint: '', scan_id: scanId });
  expect(discover.status, 'scans/discover opens the scan session').toBe(200);
  const imported = await fazApiPost<ImportResponse>(page, nonce, 'scans/import', {
    cookies: [],
    pages_scanned: 1,
    ...payload,
    scan_id: scanId,
  });
  expect(imported.status, `scans/import answers 200: ${JSON.stringify(imported.data).slice(0, 300)}`).toBe(200);
  return imported.data;
}

/**
 * The option names a browser or local scan writes besides the catalogue. An
 * import also replaces the set-aside list and opens a visitor-check ledger.
 */
export const SCAN_STATE_OPTIONS = [
  'faz_scan_history',
  'faz_scan_details',
  'faz_scan_counter',
  'faz_scanner_debug_log',
  'faz_scan_set_aside_cookies',
  'faz_scan_visitor_check',
  'faz_httponly_scan_target',
  'faz_httponly_scan_urls',
  PRECONSENT_OPTION,
];
