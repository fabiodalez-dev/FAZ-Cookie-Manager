/**
 * 1.38.0 — the output buffer judges a response by its Content-Type (#356).
 *
 * Breakdance answers its builder AJAX on any front-end URL with JSON, after
 * template_redirect has already started FAZ's output buffer. The buffer used
 * to rewrite every `<script src>` it found, also inside JSON strings, and the
 * inserted attribute quotes broke the payload, so the editor could not load.
 * Since 1.38.0 a response with one well-formed data media type is left byte
 * for byte, while everything a browser can render as a document keeps the
 * script blocking:
 *
 *   - application/json and text/plain come back exactly as sent (55910031);
 *   - XHTML served as generic XML still has its tracker parked (2d3e0e2f);
 *   - an SVG document served as image/svg+xml still has it parked (3d10eec5);
 *   - a type browsers sniff (`* / *`) is treated as a page (6af07750);
 *   - an XHTML document that binds the namespace to a prefix (`<x:script>`)
 *     is parked too (474d4e88).
 *
 * A must-use plugin answers `?faz_e2e_ct=<case>` on the front end with a fixed
 * body and Content-Type and exits, exactly the way a builder's AJAX handler
 * does. The bodies live in the fixture, never in the request, so the endpoint
 * cannot echo visitor input. Every request is made without a consent cookie,
 * so the tracker's category is blocked.
 */
import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from '../fixtures/wp-fixture';
import { resetDefaultBannerState } from '../utils/seed-defaults';
import { acquireSharedWordPressLock, releaseSharedWordPressLock } from '../utils/shared-wordpress-lock';
import { runTeardown } from '../utils/teardown';

const WP_PATH = process.env.WP_PATH || '';
const FIXTURE = path.join(WP_PATH, 'wp-content', 'mu-plugins', 'faz-e2e-buffer-content-types.php');
const TRACKER = 'https://connect.facebook.net/en_US/fbevents.js';
const TRACKER_HOST = new URL(TRACKER).hostname;

const CASES: Record<string, { type: string; body: string }> = {
  // A builder payload: markup carried inside a JSON string.
  json: { type: 'application/json; charset=UTF-8', body: `{"success":true,"html":"<div class='bd'><script src='${TRACKER}'></script></div>"}` },
  text: { type: 'text/plain; charset=UTF-8', body: `<script src="${TRACKER}"></script>` },
  // The same markup served as a page: the control that proves blocking is on.
  html: { type: 'text/html; charset=UTF-8', body: `<!doctype html><html><head><title>t</title></head><body><script src="${TRACKER}"></script></body></html>` },
  xhtml_xml: {
    type: 'application/xml',
    body: `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>t</title></head><body><script src="${TRACKER}"></script></body></html>`,
  },
  svg: { type: 'image/svg+xml', body: `<svg xmlns="http://www.w3.org/2000/svg"><script href="${TRACKER}"></script></svg>` },
  sniffed: { type: '*/*', body: `<!doctype html><html><head><title>t</title></head><body><script src="${TRACKER}"></script></body></html>` },
  prefixed: {
    type: 'application/xml',
    body: `<?xml version="1.0"?><x:html xmlns:x="http://www.w3.org/1999/xhtml"><x:head><x:title>t</x:title></x:head><x:body><x:script src="${TRACKER}"></x:script></x:body></x:html>`,
  },
};

function phpCases(): string {
  return Object.entries(CASES)
    .map(([key, c]) => `\t'${key}' => array( base64_decode( '${Buffer.from(c.type).toString('base64')}' ), base64_decode( '${Buffer.from(c.body).toString('base64')}' ) ),`)
    .join('\n');
}

/** Whether a script the browser would fetch still points at the tracker's host. */
function trackerLive(body: string): boolean {
  return [...body.matchAll(/<(?:[a-z]+:)?script\b([^>]*)>/gi)].some(([, attributes]) => {
    if (/\stype="text\/plain"/i.test(attributes)) return false;
    return [...attributes.matchAll(/\s(?:src|href)=["']([^"']*)["']/gi)]
      .some(([, url]) => new URL(url, 'https://faz-e2e.invalid/').hostname === TRACKER_HOST);
  });
}

test.describe.serial('1.38.0 output buffer and response Content-Type (#356)', () => {
  test.beforeAll(async ({}, testInfo) => {
    test.skip(!WP_PATH, 'WP_PATH is required to install the response fixture');
    testInfo.setTimeout(41 * 60_000);
    await acquireSharedWordPressLock();
    resetDefaultBannerState();
    fs.mkdirSync(path.dirname(FIXTURE), { recursive: true });
    fs.writeFileSync(
      FIXTURE,
      `<?php
/* E2E fixture (release-1-38-buffer-content-types.spec.ts): fixed responses with a fixed Content-Type. Removed by the spec. */
if ( isset( $_GET['faz_e2e_ct'] ) ) {
	add_action( 'template_redirect', function () {
		$cases = array(
${phpCases()}
		);
		$key = sanitize_key( wp_unslash( $_GET['faz_e2e_ct'] ) );
		if ( ! isset( $cases[ $key ] ) ) {
			return;
		}
		header( 'X-Faz-E2E-Case: ' . $key );
		header( 'Content-Type: ' . $cases[ $key ][0] );
		echo $cases[ $key ][1]; // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- fixed fixture body.
		exit;
	}, 99 );
}
`,
    );
  });

  test.afterAll(async () => {
    await runTeardown([
      ['response fixture', () => { if (WP_PATH) fs.rmSync(FIXTURE, { force: true }); }],
      // A no-op when this worker never got the lock.
      ['shared WordPress lock', releaseSharedWordPressLock],
    ]);
  });

  async function fetchCase(request: import('@playwright/test').APIRequestContext, wpBaseURL: string, key: string): Promise<string> {
    const res = await request.get(`${wpBaseURL}/?faz_e2e_ct=${key}`);
    expect(res.status()).toBe(200);
    // Any other page of the site also has no live tracker in it.
    expect(res.headers()['x-faz-e2e-case'], `${key}: the fixture answered`).toBe(key);
    return res.text();
  }

  test('an HTML response with the tracker has it parked (premise for the cases below)', async ({ request, wpBaseURL }) => {
    const body = await fetchCase(request, wpBaseURL, 'html');
    expect(body, 'the page was rewritten').not.toBe(CASES.html.body);
    expect(trackerLive(body), 'the tracker is not left fetchable in an HTML page').toBe(false);
  });

  test('a JSON response (Breakdance builder AJAX) comes back byte for byte and still parses', async ({ request, wpBaseURL }) => {
    const body = await fetchCase(request, wpBaseURL, 'json');
    expect(body, 'JSON body unchanged').toBe(CASES.json.body);
    expect(() => JSON.parse(body), 'the payload is valid JSON').not.toThrow();
    expect(JSON.parse(body).html).toContain(TRACKER);
  });

  test('a text/plain response comes back byte for byte', async ({ request, wpBaseURL }) => {
    expect(await fetchCase(request, wpBaseURL, 'text')).toBe(CASES.text.body);
  });

  test('XHTML served as application/xml keeps its tracker parked', async ({ request, wpBaseURL }) => {
    const body = await fetchCase(request, wpBaseURL, 'xhtml_xml');
    expect(body).not.toBe(CASES.xhtml_xml.body);
    expect(trackerLive(body), 'no live tracker script in an XHTML document').toBe(false);
  });

  test('an SVG document served as image/svg+xml keeps its tracker parked', async ({ request, wpBaseURL }) => {
    const body = await fetchCase(request, wpBaseURL, 'svg');
    expect(body).not.toBe(CASES.svg.body);
    expect(trackerLive(body), 'no live tracker script in an active SVG document').toBe(false);
  });

  test('a sniffed Content-Type (*/*) is blocked like a page', async ({ request, wpBaseURL }) => {
    const body = await fetchCase(request, wpBaseURL, 'sniffed');
    expect(body).not.toBe(CASES.sniffed.body);
    expect(trackerLive(body), 'no live tracker script under a sniffed type').toBe(false);
  });

  test('XHTML that binds its namespace to a prefix has the prefixed script parked', async ({ request, wpBaseURL }) => {
    const body = await fetchCase(request, wpBaseURL, 'prefixed');
    expect(body).not.toBe(CASES.prefixed.body);
    expect(trackerLive(body), 'no live <x:script> tracker').toBe(false);
  });
});
