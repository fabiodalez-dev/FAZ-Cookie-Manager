/**
 * WordPress localize object mapped to a constant.
 */
// Only a plain object counts as the configuration. When the localize block is
// missing (an optimiser dropped or delayed it) the name is answered by the
// document instead: `<a id="_fazConfig">` in a post makes window._fazConfig an
// element, which is truthy, so the runtime would start on it. Anything else is
// treated as absent; the own property this writes also shadows the element
// for every script that runs later. _fazIsPlainObject is hoisted from below.
if ( !_fazIsPlainObject( window._fazConfig ) ) {
    if ( _fazIsPlainObject( window._fazCfg ) ) {
        window._fazConfig = window._fazCfg;
    } else if ( window._fazConfig ) {
        window._fazConfig = undefined;
    }
}
// Build marker — bump when shipping behavioural changes to this file. Lets
// `fazcookie._diag().build` reveal at a glance whether a cache (CDN / optimizer)
// is serving a stale bundle after a plugin update. #auto-show-hardening
// Declared up here, ahead of everything that can stand the runtime down,
// because the version-skew check below must run on exactly the page views
// where the runtime never starts. See the longer note above `_fazRef._diag`.
const _FAZ_BUILD = '1.44.0+static-config-recovery-and-proxy-hosts';
// Version skew between this bundle and the PHP side that printed _fazConfig.
// `_version` is FAZ_VERSION from the main plugin file (it is also the `?ver=`
// of this script's own URL), and the numeric prefix of _FAZ_BUILD is the
// release this file shipped with. They differ in two situations, and the
// direction tells them apart:
//   - the bundle is NEWER than the page: the HTML was generated before an
//     update and is still served by a page, CDN or host cache that was not
//     purged, while the script URL already returns the new file;
//   - the bundle is OLDER: a cached previous script.min.js, or a plugin
//     directory that mixes two releases (an update interrupted half-way, a
//     partial deployment or staging sync, a second copy of the plugin whose
//     main file defines FAZ_VERSION first). A 1.34 runtime under a 1.28
//     header reads configuration keys that PHP never prints, and the
//     breakage looks like anything but a version problem.
// So say it, once, and change nothing else: this is diagnostic only.
function _fazCompareVersions(a, b) {
    var pa = String(a).split(/[.-]/), pb = String(b).split(/[.-]/);
    for (var i = 0; i < 3; i++) {
        var d = (parseInt(pa[i], 10) || 0) - (parseInt(pb[i], 10) || 0);
        if (d) return d > 0 ? 1 : -1;
    }
    return 0;
}
(function () {
    try {
        var serverVersion = window._fazConfig && window._fazConfig._version;
        var bundleVersion = String(_FAZ_BUILD).split('+')[0];
        if (typeof serverVersion === 'string' && serverVersion !== '' && serverVersion !== bundleVersion) {
            var head = '[FAZ Cookie Manager] The runtime bundle is ' + bundleVersion + ' but the PHP side reports ' + serverVersion + ': ';
            window.console.warn(_fazCompareVersions(bundleVersion, serverVersion) > 0
                ? head + 'this page\'s HTML was generated before the update and is still being served by a page, CDN or host cache '
                    + 'that was not purged. Purge those caches; nothing needs reinstalling if this disappears afterwards. '
                    + 'System Status -> Runtime Bundle reads the file on disk: if it matches the plugin version there, the cache is the cause.'
                : head + 'either a page, CDN or optimiser cache is still serving the previous script.min.js (purge '
                    + 'those caches first), or the plugin directory mixes files from two versions (an interrupted update, a partial '
                    + 'deployment or staging sync, or a second copy of the plugin). If purging does not clear this, reinstall the plugin '
                    + 'from Plugins -> Add New -> Upload Plugin or through the wp-admin updater, and check wp-content/plugins for '
                    + 'duplicate FAZ Cookie Manager folders. System Status -> Runtime Bundle reads the file on disk and tells the two apart.');
        }
    } catch (e) { /* diagnostic only */ }
})();
// The static configuration file (uploads/faz-cookie-manager/assets/
// config-<md5>.js) is a deferred dependency of this script, printed before
// it, and it defines window._fazStaticConfig. When it arrives empty, is not
// executed, or executes after this file, the runtime must not start without
// the provider rules (see `_fazStaticConfigMissing` below) — and until now it
// simply stood down for the page view, which on a WooCommerce checkout parks
// every PayPal / Google Pay / gateway iframe for good. The field cases behind
// a "200 (disk cache)" that still leaves the global undefined:
//   - a zero-byte or truncated copy: the name is a content hash, so a copy
//     that was cut once (a staging clone, a full disk, a bad sync) is cached
//     by the browser as immutable and stays broken on every reload;
//   - a non-JS Content-Type with `X-Content-Type-Options: nosniff`: the
//     browser refuses to execute it and the Network row still reads 200;
//   - a login or staging-protection layer answering static files with HTML;
//   - an optimiser (Delay/Defer JS) that re-typed the tag or moved it after
//     this one.
// So recover, once, before the merge below: fetch the file again with a
// cache-busting query and SYNCHRONOUSLY, because everything after this point
// decides from the merged store and a deferred script cannot wait. The sync
// request only ever runs on a page that is already broken. The body is
// exactly `window._fazStaticConfig=<json>;` (Frontend::enqueue_scripts()), so
// it is parsed with JSON.parse — never eval or new Function, which a strict
// CSP forbids and which would execute whatever a proxy put in its place.
// Fail-closed and never throwing: any doubt leaves the store missing and the
// runtime stands down exactly as it did before, with a precise reason (the
// `!_fazStore` branch below reads this report).
const _FAZ_STATIC_CONFIG_PREFIX = 'window._fazStaticConfig=';
// A global the runtime trusts must be a plain object this realm's scripts
// made. A name that no script has defined is answered by the document instead
// (named-property access on window): `<a id="_fazStaticConfig">` in a post
// makes window._fazStaticConfig an element, two elements sharing an id make it
// an HTMLCollection, an <iframe name> makes it a WindowProxy, and each is
// truthy and typeof 'object'. Their class tag says what they are
// ([object HTMLAnchorElement], [object HTMLCollection], [object Window]); a
// JSON object or `{}` says [object Object]. The tag, not the prototype, so an
// object another realm built (a test harness, a same-origin frame) still
// counts. Reads nothing but its argument (see the old-WebKit note below).
function _fazIsPlainObject(value) {
    if (!value || typeof value !== 'object') return false;
    try { return Object.prototype.toString.call(value) === '[object Object]'; } catch (e) { return false; }
}
// The static configuration counts as applied only when it is a plain object;
// anything else is treated as absent, so recovery runs and the fail-closed
// guard holds. Its keys are not checked against the three PHP offloads today:
// a newer PHP side may offload more, and a cached older runtime must not stand
// down over that (the recovery path, which parses an untrusted body, does
// check them in _fazIsRecoveredStaticConfig()).
function _fazStaticConfigApplied() {
    return _fazIsPlainObject(window._fazStaticConfig);
}
// Matched on the file name only: an uploads offload or CDN rewrite may move
// the directory, and the recovery below validates whatever it fetches.
const _FAZ_STATIC_CONFIG_FILE_RE = /\/config-[0-9a-f]{32}\.js(?:[?#]|$)/;
const _FAZ_STATIC_CONFIG_NAME_RE = /\/config-[0-9a-f]{32}\.js$/;
function _fazIsStaticConfigUrl(value) {
    try {
        var parsed = new URL(value, document.baseURI);
        return /^(?:http:|https:)$/.test(parsed.protocol) && _FAZ_STATIC_CONFIG_NAME_RE.test(parsed.pathname);
    } catch (e) { return false; }
}
// The recovery request is always made to this page's own origin. The inline
// URL is absolute on the uploads host, which on a translation proxy, a mirror
// or a CDN-rewritten page is another origin: a synchronous cross-origin GET is
// refused by the bootstrap before consent, and uploads send no CORS headers
// anyway, so it could only ever fail. The page's own tag is preferred when it
// is already same-origin (a proxy rewrote it); otherwise the content-hashed
// path is requested from this origin, which a proxy forwards to the site and
// a CDN-rewritten page still serves. Never a third-party host.
function _fazStaticConfigRecoveryUrl(candidates) {
    var origin = window.location && window.location.origin;
    var valid = [];
    for (var i = 0; i < candidates.length; i++) {
        if (!candidates[i] || !_fazIsStaticConfigUrl(candidates[i].url)) continue;
        var parsed = new URL(candidates[i].url, document.baseURI);
        if (origin && parsed.origin === origin) return { url: parsed.href, source: candidates[i].source };
        valid.push({ parsed: parsed, source: candidates[i].source });
    }
    if (!valid.length || !origin || 'null' === origin) return null;
    // Rebase the server's own URL first: its path is the real uploads path,
    // while a tag rewritten to a CDN may carry the CDN's layout.
    valid.sort(function (a, b) { return ('inline' === b.source) - ('inline' === a.source); });
    return { url: origin + valid[0].parsed.pathname + valid[0].parsed.search, source: 'rebased' };
}
// JSON syntax alone is not enough: an empty object (or a different cached
// payload) would start the runtime without its blocking rules. Only the three
// keys offloaded by PHP belong here; the remaining settings must stay inline.
function _fazIsRecoveredStaticConfig(value, cfg) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    if (Object.keys(value).some(function (key) {
        return ['_providersToBlock', '_cookieCategoryMap', '_serviceCatalogue'].indexOf(key) === -1;
    })) return false;
    if (!Array.isArray(value._providersToBlock) || value._providersToBlock.some(function (provider) {
        return !provider || typeof provider.re !== 'string' || !Array.isArray(provider.categories)
            || provider.categories.some(function (category) { return typeof category !== 'string'; });
    })) return false;
    var map = value._cookieCategoryMap;
    if (!map || typeof map !== 'object' || (Array.isArray(map) && map.length !== 0)
        || Object.keys(map).some(function (key) { return typeof map[key] !== 'string'; })) return false;
    var catalogue = value._serviceCatalogue;
    if ((cfg._perServiceConsent || catalogue !== undefined)
        && (!catalogue || typeof catalogue !== 'object' || (Array.isArray(catalogue) && catalogue.length !== 0))) return false;
    return true;
}
// window.fazcookie, made a plain object of this runtime's own when it is not
// one. Post content is parsed before this deferred script runs, so
// `<a id="fazcookie"></a><a id="fazcookie" name="_fazInitDone"></a>` would
// otherwise hand every `window.fazcookie || {}` an HTMLCollection whose
// `_fazInitDone` item is truthy, and the banner would never initialise. An
// own property on window shadows the document's named properties, so one
// assignment is enough for the rest of the page view.
function _fazOwnPublicObject() {
    if (!_fazIsPlainObject(window.fazcookie)) window.fazcookie = {};
    return window.fazcookie;
}
// Where an optimiser parks a delayed script's URL instead of `src`
// (Perfmatters, WP Rocket, LiteSpeed, generic lazy loaders).
const _FAZ_STATIC_CONFIG_SRC_ATTRS = ['src', 'data-src', 'data-pmdelayedscript', 'data-rocket-src', 'data-litespeed-src', 'data-lazy-src'];
const _fazStaticConfigRecovery = (function () {
    var report = { attempted: false, ok: false, url: '', source: '', status: 0, contentType: '', nosniff: false, bytes: 0, verdict: '', tag: '' };
    try {
        var cfg = window._fazConfig;
        if (!cfg || !cfg._staticConfigRequired) return report;
        if (_fazStaticConfigApplied()) return report;
        var doc = window.document;
        var tagSrc = function (el) {
            for (var i = 0; i < _FAZ_STATIC_CONFIG_SRC_ATTRS.length; i++) {
                var v = el.getAttribute(_FAZ_STATIC_CONFIG_SRC_ATTRS[i]);
                if (v) return { url: v, attr: _FAZ_STATIC_CONFIG_SRC_ATTRS[i] };
            }
            return null;
        };
        // How the page's own tag looks says which cause is likely: no tag at
        // all (removed or combined), a URL parked in a data-* attribute or a
        // non-JS `type` (delayed by an optimiser), or an ordinary tag (the
        // copy the browser executed was empty, refused or out of order).
        var tag = doc ? (doc.getElementById('faz-cookie-manager-static-config-js') || doc.getElementById('faz-fw-static-config-js')) : null;
        var found = tag ? tagSrc(tag) : null;
        if (!found && doc) {
            var scripts = doc.getElementsByTagName('script');
            for (var s = 0; s < scripts.length && !found; s++) {
                var candidate = tagSrc(scripts[s]);
                if (candidate && _FAZ_STATIC_CONFIG_FILE_RE.test(candidate.url)) { tag = scripts[s]; found = candidate; }
            }
        }
        if (tag && found) {
            var type = (tag.getAttribute('type') || '').toLowerCase();
            report.tag = ('src' !== found.attr || (type && !/^(?:text\/javascript|application\/javascript)$/.test(type))) ? 'delayed' : 'present';
        } else {
            report.tag = 'absent';
        }
        // The inline URL is the server's own word and survives an optimiser
        // that rewrote or removed the tag; the tag is the fallback for a page
        // cached before the inline key existed, and the one used when a proxy
        // rewrote it to this host while the inline URL stayed cross-origin
        // (the scan matches any config-<hash>.js, so it never outranks a
        // same-origin inline URL). Either must name a content-hashed
        // config file: this path fetches nothing else, and only from this
        // page's origin (_fazStaticConfigRecoveryUrl).
        var chosen = _fazStaticConfigRecoveryUrl([
            typeof cfg._staticConfigUrl === 'string' ? { url: cfg._staticConfigUrl, source: 'inline' } : null,
            found ? { url: found.url, source: 'tag' } : null
        ]);
        if (!chosen || typeof window.XMLHttpRequest !== 'function') return report;
        var url = chosen.url;
        report.source = chosen.source;
        report.attempted = true;
        report.url = url;
        // A fresh query string bypasses a poisoned (empty, truncated) entry
        // in the browser's cache for this immutable, content-hashed name.
        var bare = url.split('#')[0];
        var xhr = new window.XMLHttpRequest();
        try {
            xhr.open('GET', bare + (bare.indexOf('?') === -1 ? '?' : '&') + 'faz-recover=' + Date.now(), false);
            xhr.send(null);
        } catch (e) {
            report.verdict = 'network';
            return report;
        }
        report.status = xhr.status || 0;
        report.contentType = String(xhr.getResponseHeader('Content-Type') || '');
        report.nosniff = /nosniff/i.test(String(xhr.getResponseHeader('X-Content-Type-Options') || ''));
        var body = String(xhr.responseText || '');
        report.bytes = body.length;
        if (!report.status) { report.verdict = 'network'; return report; }
        if (404 === report.status || 410 === report.status) { report.verdict = 'not-found'; return report; }
        if (report.status < 200 || report.status >= 300) { report.verdict = 'http'; return report; }
        var text = body.replace(/^﻿/, '').trim();
        if ('' === text) { report.verdict = 'empty'; return report; }
        if ('<' === text.charAt(0) || /text\/html/i.test(report.contentType)) { report.verdict = 'html'; return report; }
        if (text.indexOf(_FAZ_STATIC_CONFIG_PREFIX) !== 0) { report.verdict = 'malformed'; return report; }
        var parsed;
        try { parsed = JSON.parse(text.slice(_FAZ_STATIC_CONFIG_PREFIX.length).replace(/;\s*$/, '')); } catch (e) { report.verdict = 'malformed'; return report; }
        if (!_fazIsRecoveredStaticConfig(parsed, cfg)) { report.verdict = 'malformed'; return report; }
        window._fazStaticConfig = parsed;
        report.ok = true;
        // A fresh copy that is valid narrows the cause down: its own response
        // headers, then the shape of the page's tag.
        var likely = (report.contentType && !/javascript|ecmascript/i.test(report.contentType))
            ? 'the file is served as "' + report.contentType + '"' + (report.nosniff ? ' with X-Content-Type-Options: nosniff' : '')
                + ', which a browser refuses to execute as a script: map .js to application/javascript for wp-content/uploads in the web server or CDN'
            : ('delayed' === report.tag
                ? 'a script optimiser delayed or re-typed the configuration tag: exclude faz-cookie-manager from its Delay/Defer JavaScript options'
                : ('absent' === report.tag
                    ? 'the configuration tag is missing from the page, so an optimiser removed or combined it: exclude faz-cookie-manager from JavaScript combine/minify'
                    : 'the copy the browser executed was empty or truncated (a cached copy of a once-truncated file), or a script optimiser ran it after this runtime: if this repeats after a hard reload, exclude faz-cookie-manager from Delay/Defer JavaScript'));
        window.console.info('[FAZ Cookie Manager] The static configuration file had not been applied when the consent runtime ran, so it was fetched again and the banner continues normally. Likely cause: '
            + likely + '. File: ' + url);
    } catch (e) {
        if (!report.verdict && !report.ok) report.verdict = 'error';
    }
    return report;
})();
// Optimisers may delay the small inline merge while the external configuration
// and runtime are already available. Merge before any blocking decisions.
if (window._fazConfig && _fazStaticConfigApplied()) {
    Object.keys(window._fazStaticConfig).forEach(function (key) {
        if (!(key in window._fazConfig)) window._fazConfig[key] = window._fazStaticConfig[key];
    });
}
// A failed static dependency must never release the bootstrap without its
// provider rules. Keep resources parked and let a reload retry the asset.
const _fazStaticConfigMissing = window._fazConfig && window._fazConfig._staticConfigRequired && !_fazStaticConfigApplied();
const _fazStore = _fazStaticConfigMissing ? null : window._fazConfig;
// Announce the runtime before anything else runs. An optimiser that turns the
// inline bootstrap into a deferred script can execute it AFTER this file; it
// then reads this flag and stands down instead of installing its interceptors
// on top of the runtime's gates and releasing itself as if no runtime existed.
// Only a runtime that has its store claims it: without one the bootstrap is
// still the only thing protecting the page.
if (_fazStore) window._fazRuntimeStarted = true;
// Must stay above `_fazRef._fazConsentStore = new Map()`: the bootstrap reads a
// consent store created before start() as a runtime that predates the handoff
// and steps aside for it (adoptStale() in bootstrap.js).
if (_fazStore && window._fazBootstrap) window._fazBootstrap.start();

// Opt-out success message (US state laws / CCPA): after the visitor confirms an
// opt-out, the popup shows a confirmation message and auto-closes after a short
// countdown instead of disappearing immediately.
const _FAZ_OPTOUT_SUCCESS_SECONDS = 15;
const _FAZ_OPTOUT_SUCCESS_DISMISS_MS = _FAZ_OPTOUT_SUCCESS_SECONDS * 1000;

// Every binding that a function of the runtime reads is declared HERE, at the
// top of the script, and never as a const/let of the `else` block below.
// JavaScriptCore before September 2023 (WebKit 268553@main: iOS/Safari 16 and
// early 17) did not implement Annex B block-level function hoisting for global
// code: a function declared inside a top-level block was created in the global
// scope, so it could not see that block's own let/const. Every read threw
// "ReferenceError: Can't find variable: ref", _fazInit() swallowed it, and
// the banner never appeared — the visitor could neither accept nor reject.
// tests/unit/js/old-webkit-block-functions.test.mjs enforces the rule; the
// values are still assigned where they always were, inside the block.
// `_fazRef` is `window.fazcookie` (it was the block's `ref`): a global lexical
// binding collides with any other script's top-level name, hence the prefix.
let _fazRef, fazcookieConsentMap, _fazHasConsentCookie, _fazCreateElementBackup, _fazNodeListObserver;
// Scope-tracking keys of the consent cookie; see _fazReadScopedCookieValue().
const _FAZ_SCOPE_BANNER_KEY = "__scope.banner";
const _FAZ_SCOPE_LAW_KEY = "__scope.law";
const _FAZ_SCOPE_FP_KEY = "__scope.fp";

/**
 * The Domain attribute a consent cookie may carry on `hostname`.
 *
 * `_rootDomain` is computed by PHP from the WordPress Address
 * (faz_get_cookie_domain(), `.example.com` when subdomain sharing is on), and
 * the page is not always served on that host. A translation proxy such as
 * GTranslate's paid tier serves machine-translated copies of the same pages on
 * OTHER registrable domains (example.de, example.pl): it rewrites every full
 * URL in the HTML to the translated domain, but `_rootDomain` is a bare domain,
 * not a URL, and arrives untouched. `document.cookie = "…; domain=.example.com"`
 * on example.de is then silently rejected by the browser (RFC 6265 §5.3 step
 * 6), so the consent was never stored there: the banner came back on every
 * page, server-side blocking never saw a consent cookie and nothing was ever
 * released. The same holds for a mirror, a CDN host or a staging copy that
 * kept the production settings.
 *
 * Returns `rootDomain` unchanged when `hostname` is that domain or one of its
 * subdomains (label boundary, so `badexample.com` does not match
 * `.example.com`), and '' otherwise — a host-only cookie, which is what a page
 * outside the configured scope can actually store. The choice is then made per
 * domain, which is all a browser lets a site do across registrable domains.
 * Declared here, at the top of the script and outside the runtime's block,
 * for the old-WebKit rule described above; it reads nothing but its arguments.
 *
 * @param {string} rootDomain Configured cookie domain (`_rootDomain`), may be ''.
 * @param {string} hostname   Host the page is served on (location.hostname).
 * @returns {string}
 */
function _fazCookieDomainForHost(rootDomain, hostname) {
    var root = String(rootDomain || '').trim().toLowerCase().replace(/\.$/, '');
    var host = String(hostname || '').trim().toLowerCase().replace(/\.$/, '');
    var bare = root.charAt(0) === '.' ? root.slice(1) : root;
    if (!bare || !host) return '';
    if (host === bare || host.slice(-(bare.length + 1)) === '.' + bare) return String(rootDomain).trim();
    return '';
}

/**
 * A value made safe to put inside a double-quoted CSS attribute selector,
 * `[data-x="` + _fazCssAttrValue(v) + `"]`. Service ids and category slugs
 * reach these selectors from markup (a placeholder's data-faz-accept and
 * data-faz-accept-service) and from configuration; one quote or backslash in
 * them made querySelector throw a SyntaxError and the click did nothing.
 * CSS.escape where the browser has it; otherwise the characters that can end
 * or break a quoted string are escaped by hand (CSSOM's serialize-a-string).
 * Reads nothing but its argument (old-WebKit rule above).
 *
 * @param {*} value
 * @returns {string}
 */
function _fazCssAttrValue(value) {
    var text = String(value == null ? '' : value);
    if (typeof CSS !== 'undefined' && CSS && typeof CSS.escape === 'function') return CSS.escape(text);
    return text.replace(/[\u0000-\u001f\u007f"\\]/g, function (ch) {
        if (ch === '\u0000') return '\ufffd';
        if (ch === '"' || ch === '\\') return '\\' + ch;
        return '\\' + ch.charCodeAt(0).toString(16) + ' ';
    });
}

if ( ! _fazStore ) {
    // _fazConfig is injected by wp_localize_script. If it is missing (e.g. a
    // JS-defer plugin scoped the localize block inside a DOMContentLoaded
    // callback instead of emitting it at global scope), abort gracefully so
    // the rest of the page continues to work.
    // Precision matters here: the bootstrap's own DOMContentLoaded fallback is
    // what runs next, and it releases SAME-ORIGIN work while keeping everything
    // cross-origin parked for the rest of the page view. Saying "resources
    // remain blocked" without that distinction described a state the code does
    // not produce, and the banner is gone for this page view either way.
    // When the recovery above re-fetched the static file and still found no
    // usable configuration, its answer names the cause: a support thread that
    // only has "failed to load" and a 200 from disk cache in the Network tab
    // cannot tell an empty file from a MIME problem from a login page.
    var _fazStaticVerdict = '';
    if ( _fazStaticConfigMissing && _fazStaticConfigRecovery.attempted ) {
        var _fazR = _fazStaticConfigRecovery;
        var _fazCauses = {
            'empty': 'the file is EMPTY (a truncated config-*.js on disk, or an empty cached copy): delete wp-content/uploads/faz-cookie-manager/assets/ and reload, the plugin regenerates it',
            'html': 'the server answered with an HTML page instead of the script: a login, maintenance or staging-protection layer is intercepting static files under wp-content/uploads',
            'malformed': 'the file does not hold the expected configuration (truncated, or rewritten by a minifier or proxy): delete wp-content/uploads/faz-cookie-manager/assets/ and reload, and exclude faz-cookie-manager from JavaScript minify/combine',
            'not-found': 'the file does not exist (404): a full-page cache is serving HTML older than the generated assets, or the uploads directory was not copied; purge the page cache',
            'http': 'the server refused the file: check the web server, CDN or security rules for wp-content/uploads',
            'network': 'the request did not complete (a network error, an ad-blocker rule, or a proxy or CDN that does not serve wp-content/uploads/faz-cookie-manager/ on this host)',
            'error': 'the recovery could not run in this browser'
        };
        _fazStaticVerdict = ' A fresh request for ' + _fazR.url + ' returned HTTP ' + _fazR.status
            + ', Content-Type "' + ( _fazR.contentType || 'none' ) + '"' + ( _fazR.nosniff ? ' (nosniff)' : '' )
            + ', ' + _fazR.bytes + ' bytes: ' + ( _fazCauses[ _fazR.verdict ] || _fazCauses.error ) + '.';
        // Only when the server actually returned the file: a 404 or 403 page
        // is usually text/html, and a MIME remedy there would mislead.
        if ( 'malformed' === _fazR.verdict && _fazR.status >= 200 && _fazR.status < 300
            && _fazR.contentType && ! /javascript|ecmascript/i.test( _fazR.contentType ) ) {
            _fazStaticVerdict += ' The Content-Type is not JavaScript either: map .js to application/javascript for wp-content/uploads, or a browser will refuse to execute the file.';
        }
    }
    console.warn( _fazStaticConfigMissing
        ? '[FAZ Cookie Manager] The static configuration file failed to load, so the provider rules this runtime needs are missing and the consent banner is disabled for this page view. Third-party resources stay parked and same-origin requests are released; reload to retry.'
            + ( _fazStaticVerdict || ' Check the Network tab for wp-content/uploads/faz-cookie-manager/assets/config-*.js.' )
        : '[FAZ Cookie Manager] _fazConfig is not defined — banner disabled. If you use a JS optimisation plugin (WP Rocket, LiteSpeed, etc.), exclude _fazConfig from deferral.' );
    // Expose a no-op stub so any external callers (GTM, etc.) do not crash.
    _fazOwnPublicObject();
} else {

_fazStore._backupNodes = [];

// One queue across consent updates: a second click must not overtake a pending
// download or execute an inline payload twice. Originals stay inert until their
// turn so a consent withdrawal can still leave them blocked and recoverable.
var _fazScriptRestoreQueue = [];
var _fazScriptRestorePending = new WeakSet();
var _fazScriptRestoreBusy = false;


_fazStore._resetConsentID = false;
_fazStore._bannerState = false;
_fazStore._preferenceOriginTag = false;
_fazStore._optoutSuccessCountdownInterval = null;
_fazStore._optoutSuccessAutoCloseTimer = null;
_fazStore._optoutSuccessSubtextTemplate = "";

_fazRef = _fazOwnPublicObject();
_fazRef._fazConsentStore = new Map();

// Build marker `_FAZ_BUILD` — declared at the top of this file (the version
// skew check there must run even when the runtime stands down).
// Diagnostic only: the one comparison against the server is that console
// warning, and it changes no behaviour. The cache buster is
// the `?ver=` on the enqueued script, which follows FAZ_VERSION, so a change
// that couples this file to new server output (like the `<\/` escape in the
// banner template, which an older script.js does not undo) only reaches
// visitors safely once FAZ_VERSION is bumped at release.
// The suffix after the version is deliberate and is NOT a version bump: the
// `?ver=` cache buster follows FAZ_VERSION, which this string cannot change. It
// exists so a support session can see at a glance which bundle a cache is
// serving. A stale bundle is survivable: one that predates the bootstrap never
// calls _fazBootstrap.start()/finish(), and the bootstrap recognises it by the
// consent store it creates (`_fazRef._fazConsentStore` below) and hands over to it
// before it installs its gates (adoptStale() in bootstrap.js). It used to be
// survivable only on paper — that runtime's _fazRenderBanner() looped forever
// on the bootstrap's held insertions, which never left their source.

/**
 * One-call frontend self-diagnosis for support: paste
 * `copy(fazcookie._diag())` (or just `fazcookie._diag()`) from the console.
 * Read-only — touches no consent state. Answers the two field questions:
 * "why isn't the banner showing?" (ready/bannerHidden/action/hasConsentCookie/
 * build) and "why don't my service toggles appear?" (perServiceConsent /
 * services / catalogue counts). #auto-show-hardening
 */
_fazRef._diag = function () {
    var notice = null;
    try { notice = _fazGetBanner(); } catch (e) { /* not ready */ }
    var hasConsentCookie = false;
    try { hasConsentCookie = document.cookie.split(';').some(function(part){return part.trim().indexOf(_fazCookieName('fazcookie-consent') + '=') === 0;}); } catch (e) { /* noop */ }
    var store = (typeof _fazStore === 'object' && _fazStore) ? _fazStore : {};
    return {
        build: _FAZ_BUILD,
        ready: document.documentElement.classList.contains('faz-ready'),
        bannerFound: !!notice,
        bannerHidden: notice ? notice.classList.contains('faz-hide') : null,
        action: _fazRef._fazGetFromStore('action') || '',
        hasConsentCookie: hasConsentCookie,
        swapResolved: !!store._swapResolved,
        geoBootstrap: !!store._geoBootstrap,
        geoBootstrapResolved: store._geoBootstrapResolved || '',
        perServiceConsent: !!store._perServiceConsent,
        perCookieConsent: !!store._perCookieConsent,
        services: Array.isArray(store._services) ? store._services.map(function (s) { return s && s.id; }) : null,
        catalogueCount: (store._serviceCatalogue && typeof store._serviceCatalogue === 'object') ? Object.keys(store._serviceCatalogue).length : 0,
        // The configured scope and the one this host actually writes: they
        // differ on a translation-proxy / mirror domain, where '' (host-only)
        // is correct and a non-empty value would be rejected by the browser.
        rootDomain: store._rootDomain || '',
        cookieDomain: _fazCookieDomainForHost(store._rootDomain, location.hostname)
    };
};

function _fazCookieName(name) {
    return (_fazStore._cookieNames || {})[name] || name;
}
function _fazIsConsentCookieName(name) {
    return /^(?:fazcookie-consent|fazVendorConsent|fazVendorLI|euconsent-v2|fazcookie-dnsmpi|fazVendorSource)(?:-n[0-9]+-b[0-9]+)?$/.test(name);
}

_fazRef._fazGetCookieMap = function () {
    const cookieMap = {};
    try {
        document.cookie.split(";").forEach((cookie) => {
            const sep = cookie.indexOf("=");
            if (sep < 1) return;
            cookieMap[cookie.slice(0, sep).trim()] = cookie.slice(sep + 1);
        });
    } catch (_unused) { /* malformed cookie string */ }
    Object.keys(_fazStore._cookieNames || {}).forEach(function(base) {
        cookieMap[base] = cookieMap[_fazCookieName(base)] || "";
    });
    return cookieMap;
};

const currentCookieMap = _fazRef._fazGetCookieMap();
_fazRef._fazGetFromStore = function (key) {
    return _fazRef._fazConsentStore.get(key) || "";
};

_fazRef._fazSetInStore = function (key, value) {
    _fazRef._fazConsentStore.set(key, value);
    _fazRef._fazPersistConsentCookie();
};

/**
 * Serialise the consent store into the fazcookie-consent cookie.
 *
 * Split out of _fazSetInStore because a DELETION has to persist as well: the
 * cookie is rebuilt from the store on every write, so a key removed from the
 * store with nothing written afterwards stayed in the cookie and came back on
 * the next load. That is how a pruned GPC exception marker survived the signal
 * it documents (see _fazPruneGpcExceptions).
 *
 * @returns {void}
 */
_fazRef._fazPersistConsentCookie = function () {
    _fazUpdateConsentId();
    // Build a service-id → category-slug map so we can skip redundant
    // `svc.<id>:<category-value>` entries below. On installs with many
    // registered services (the default shipped catalog has ~160), the
    // fully-serialized consent cookie can exceed the 4 KB per-cookie
    // limit enforced by every major browser — at which point the browser
    // silently discards every subsequent write and the visitor's consent
    // choices never reach the frontend on reload. Persisting only the
    // service entries whose value *diverges* from their category keeps
    // the cookie under the limit while preserving the fallback contract
    // already used by the frontend (an absent `svc.<id>` entry inherits
    // the category consent — see `_fazUpdateServiceToggleStates` and
    // `_fazShouldBlockProvider`).
    const svcCatMap = {};
    if (_fazStore && Array.isArray(_fazStore._services)) {
        _fazStore._services.forEach(function (svc) {
            if (svc && svc.id) svcCatMap[svc.id] = svc.category;
        });
    }

    let cookieStringArray = [];
    for (const [k, v] of _fazRef._fazConsentStore) {
        if (typeof k === 'string' && k.indexOf('svc.') === 0) {
            const svcId = k.substring(4);
            const cat = svcCatMap[svcId];
            if (cat) {
                const catValue = _fazRef._fazConsentStore.get(cat);
                // Category exists in store AND service value matches it —
                // the entry is redundant, drop it. The frontend loader
                // already falls back to the category when `svc.<id>` is
                // absent from the cookie.
                if (typeof catValue === 'string' && catValue === v) continue;
            }
        }
        // Per-cookie overrides (`ck.<service-id>.<cookie-index>`) follow the same
        // size-saving contract: persist only the cookies whose value diverges
        // from their service's effective consent (the explicit `svc.<id>` entry
        // if present, otherwise the category). An absent `ck.` entry inherits the
        // service on reload — see the restore block and _fazCookieEffectiveConsent.
        // The service id is sanitize_key()'d server-side (no dots), so the FIRST
        // dot separates it from the cookie name — the name itself may contain
        // dots (e.g. `_pk_ses.*`), so indexOf (not lastIndexOf) is required.
        if (typeof k === 'string' && k.indexOf('ck.') === 0) {
            const ckRest = k.substring(3);
            const ckFirstDot = ckRest.indexOf('.');
            if (ckFirstDot > 0) {
                const ckSvcId = ckRest.substring(0, ckFirstDot);
                const ckSvcVal = _fazRef._fazConsentStore.get('svc.' + ckSvcId);
                let ckSvcEff = '';
                if (typeof ckSvcVal === 'string' && ckSvcVal) {
                    ckSvcEff = ckSvcVal;
                } else {
                    const ckCat = svcCatMap[ckSvcId];
                    if (ckCat) {
                        const ckCatVal = _fazRef._fazConsentStore.get(ckCat);
                        ckSvcEff = typeof ckCatVal === 'string' ? ckCatVal : '';
                    }
                }
                if (ckSvcEff && ckSvcEff === v) continue;
            }
        }
        cookieStringArray.push(`${k}:${v}`);
    }

    // P1-4: hard size cap. The redundant-entry filter above already trims
    // the cookie, but a site with very many active services can still push
    // the per-service (`svc.*`) and per-cookie (`ck.*`) overrides past the
    // 4 KB per-cookie limit every major browser enforces. A browser over the
    // limit silently DROPS the whole cookie write, corrupting even the core
    // category consent. So if the URL-encoded value would exceed the budget
    // we deterministically drop the lowest-priority entries — `ck.*` first,
    // then service grants. Explicit service denials are fail-closed: when a
    // denial cannot fit, the parent category is downgraded to "no" so a
    // granular opt-out never becomes an allow after reload.
    const FAZ_COOKIE_VALUE_BUDGET = 3500; // encoded bytes; headroom under 4096
    const _fazEncodedLen = function (arr) {
        return encodeURIComponent(arr.join(",")).length;
    };
    if (_fazEncodedLen(cookieStringArray) > FAZ_COOKIE_VALUE_BUDGET) {
        const coreEntries = [];
        const coreIndex = {};
        const svcDeniedEntries = [];
        const svcAllowedEntries = [];
        // Per-cookie entries are split by decision, like the service ones above.
        // They used to be one undifferentiated list appended purely by size, so
        // a `ck.x.y:no` could be crowded out by an earlier `:yes` and simply
        // vanish — after reload that cookie inherits its service or category,
        // which may well be "yes". A recorded denial coming back as an allow is
        // the one outcome this budget logic must never produce.
        const ckDeniedEntries = [];
        const ckAllowedEntries = [];
        cookieStringArray.forEach(function (entry) {
            if (entry.indexOf("ck.") === 0) {
                (/:no$/.test(entry) ? ckDeniedEntries : ckAllowedEntries).push(entry);
            } else if (entry.indexOf("svc.") === 0) {
                const sep = entry.indexOf(":");
                const svcId = sep > 4 ? entry.substring(4, sep) : "";
                const svcEntry = {
                    entry: entry,
                    id: svcId,
                    category: svcCatMap[svcId] || "",
                };
                if (/:no$/.test(entry)) {
                    svcDeniedEntries.push(svcEntry);
                } else {
                    svcAllowedEntries.push(svcEntry);
                }
            } else {
                const sep = entry.indexOf(":");
                if (sep > 0) {
                    coreIndex[entry.substring(0, sep)] = coreEntries.length;
                }
                coreEntries.push(entry);
            }
        });
        const downgradedCategories = {};
        const setCoreEntry = function (coreKey, coreValue) {
            const next = coreKey + ":" + coreValue;
            if (Object.prototype.hasOwnProperty.call(coreIndex, coreKey)) {
                coreEntries[coreIndex[coreKey]] = next;
            } else {
                coreIndex[coreKey] = coreEntries.length;
                coreEntries.push(next);
            }
        };
        const rebuildKept = function (serviceEntries) {
            const rebuilt = coreEntries.slice();
            serviceEntries.forEach(function (svcEntry) {
                if (svcEntry.category && downgradedCategories[svcEntry.category] && /:no$/.test(svcEntry.entry)) return;
                rebuilt.push(svcEntry.entry);
            });
            return rebuilt;
        };
        // Core entries are always kept. Explicit service denials have the
        // highest granular priority, followed by service allows. If an explicit
        // denial still cannot fit, fail closed by downgrading its category to
        // "no"; this may block extra services, but it never turns a granular
        // opt-out into an allow after reload.
        const kept = coreEntries.slice();
        const keptServices = [];
        let dropped = 0;
        let serviceDropped = false;
        svcDeniedEntries.forEach(function (svcEntry) {
            if (svcEntry.category && downgradedCategories[svcEntry.category]) return;
            keptServices.push(svcEntry);
            kept.push(svcEntry.entry);
            if (_fazEncodedLen(kept) > FAZ_COOKIE_VALUE_BUDGET) {
                kept.pop();
                keptServices.pop();
                dropped++;
                serviceDropped = true;
                if (svcEntry.category) {
                    downgradedCategories[svcEntry.category] = true;
                    setCoreEntry(svcEntry.category, "no");
                    const rebuilt = rebuildKept(keptServices);
                    kept.length = 0;
                    rebuilt.forEach(function (entry) {
                        kept.push(entry);
                    });
                }
            }
        });
        svcAllowedEntries.forEach(function (svcEntry) {
            // Defence in depth: never emit an svc.<id>:yes for a category that
            // was fail-closed to "no" in the denial pass above. The serializer
            // cannot currently produce such an entry (a downgraded category was
            // "yes" at serialize time, so its surviving overrides are all :no),
            // but skipping it keeps the invariant explicit and robust against
            // future changes to the divergence filter.
            if (svcEntry.category && downgradedCategories[svcEntry.category]) return;
            keptServices.push(svcEntry);
            kept.push(svcEntry.entry);
            if (_fazEncodedLen(kept) > FAZ_COOKIE_VALUE_BUDGET) {
                kept.pop();
                keptServices.pop();
                dropped++;
                serviceDropped = true;
            }
        });
        // Per-cookie entries are considered only when every service decision
        // fitted. serviceDropped is set whenever ANY svc.* entry (a denial OR
        // an allow) overflowed the budget, so a shorter ck.* key can never
        // displace a higher-priority svc.* key.
        // A per-cookie DENIAL that cannot be stored is escalated to a denial of
        // its whole service, which is both shorter and stricter — the visitor
        // refused one of that service's cookies, so refusing the service cannot
        // grant them anything they did not ask for. Only when even that will not
        // fit does the category downgrade take over. Escalation is what makes
        // the "fail closed" claim in the warning below true for ck.* too; before
        // it, only svc.* denials had any fallback at all.
        const escalateCkDenial = function (entry) {
            const dot = entry.indexOf(".", 3);
            const svcId = dot > 3 ? entry.substring(3, dot) : "";
            if (!svcId) return false;
            const substitute = "svc." + svcId + ":no";
            if (kept.indexOf(substitute) !== -1) return true; // already covered
            kept.push(substitute);
            if (_fazEncodedLen(kept) > FAZ_COOKIE_VALUE_BUDGET) {
                kept.pop();
                const cat = svcCatMap[svcId] || "";
                if (cat && !downgradedCategories[cat]) {
                    downgradedCategories[cat] = true;
                    setCoreEntry(cat, "no");
                }
                return false;
            }
            return true;
        };

        // Denials first, and independently of serviceDropped: a service entry
        // that did not fit must not also discard every per-cookie REFUSAL, which
        // is what `dropped += ckEntries.length` did — it threw away denials
        // belonging to services that were still allowed.
        ckDeniedEntries.forEach(function (entry) {
            kept.push(entry);
            if (_fazEncodedLen(kept) > FAZ_COOKIE_VALUE_BUDGET) {
                kept.pop();
                dropped++;
                escalateCkDenial(entry);
            }
        });
        // Allows are the only entries safe to lose outright: falling back to the
        // service or category decision can only ever be equally or more
        // restrictive. Still gated on serviceDropped so a short ck.* allow never
        // displaces a higher-priority svc.* key.
        if (!serviceDropped) {
            ckAllowedEntries.forEach(function (entry) {
                kept.push(entry);
                if (_fazEncodedLen(kept) > FAZ_COOKIE_VALUE_BUDGET) {
                    kept.pop();
                    dropped++;
                }
            });
        } else {
            dropped += ckAllowedEntries.length;
        }
        if (dropped > 0 && typeof console !== "undefined" && console.warn) {
            console.warn(
                "[FAZ Cookie Manager] consent cookie exceeded " +
                    FAZ_COOKIE_VALUE_BUDGET +
                    " encoded bytes; dropped " +
                    dropped +
                    " per-service/per-cookie override(s) to avoid browser truncation. " +
                    "Denials that could not fit fail closed: a per-cookie refusal " +
                    "escalates to its service, and a service refusal to its category."
            );
        }
        cookieStringArray = kept;
    }

    const scriptExpiry =
        _fazStore && _fazStore._expiry
            ? _fazStore._expiry
            : 180;
    _fazRef._fazSetCookie(
        "fazcookie-consent",
        cookieStringArray.join(","),
        scriptExpiry
    );
};

fazcookieConsentMap = (currentCookieMap["fazcookie-consent"] || "")
    .split(",")
    .reduce((prev, curr) => {
        if (!curr) return prev;
        // Match PHP's faz_parse_consent_cookie() which uses
        // explode(':', $pair, 2) — first colon is the separator.
        const sepIdx = curr.indexOf(":");
        if (sepIdx === -1) return prev;
        const key = curr.substring(0, sepIdx);
        const value = curr.substring(sepIdx + 1);
        prev[key] = value;
        return prev;
    }, {});

if (currentCookieMap["fazcookie-consent"]) {
    try {
        Object.assign(
            fazcookieConsentMap,
            decodeURIComponent(currentCookieMap["fazcookie-consent"])
                .split(",")
                .reduce((prev, curr) => {
                    if (!curr) return prev;
                    const sepIdx = curr.indexOf(":");
                    if (sepIdx === -1) return prev;
                    const key = curr.substring(0, sepIdx);
                    const value = curr.substring(sepIdx + 1);
                    prev[key] = value;
                    return prev;
                }, {})
        );
    } catch (_unused) { /* raw legacy cookie, keep original parse */ }
}

// Consent revision check: if the admin has bumped the server-side revision
// (via Settings → "Invalidate all consents") and the stored cookie has a
// lower revision (or none at all), discard the stored consent so the banner
// is shown again. Cookies from plugin versions < 1.11.0 have no `rev` key
// and are therefore always treated as valid to avoid breaking upgrades —
// they are only invalidated once the admin explicitly bumps the revision.
// wp_localize_script frequently stringifies integers (depending on the
// underlying json encoder and PHP int→string coercion), so do not trust
// `typeof === "number"` here. Coerce explicitly and fall back to 1.
const _fazServerRevisionRaw = _fazStore && _fazStore._consentRevision;
const _fazServerRevisionParsed = parseInt(_fazServerRevisionRaw, 10);
const _fazServerRevision = isNaN(_fazServerRevisionParsed) || _fazServerRevisionParsed < 1
    ? 1
    : _fazServerRevisionParsed;
_fazHasConsentCookie = typeof currentCookieMap["fazcookie-consent"] === "string"
    && currentCookieMap["fazcookie-consent"] !== "";
function _fazCurrentBannerSlug() {
    return _fazStore && _fazStore._bannerSlug ? String(_fazStore._bannerSlug) : "";
}
function _fazCurrentLaw() {
    if (_fazStore && _fazStore._activeLaw) return String(_fazStore._activeLaw);
    if (_fazStore && _fazStore._bannerConfig && _fazStore._bannerConfig.settings) {
        return String(_fazStore._bannerConfig.settings.applicableLaw || "");
    }
    return "";
}
/**
 * Set only while _fazInit() waits for the page-language request before it
 * mounts a notice (#424), and only for a visitor who has a stored record. The
 * record's grants are in the store since start-up but have not been reconciled
 * yet: a GPC signal switched on since the last visit, a Do Not Sell request,
 * the administrator's banner test. Nothing they allow may run during the wait,
 * so the wait is read like the geo bootstrap below: fail-closed for everything
 * optional. What is parked meanwhile is restored by _fazInitOperations() once
 * the record has been reconciled. A network request a tracker sends in that
 * window is refused, not replayed.
 */
var _fazPreMountHold = false;
function _fazGeoBootstrapPending() {
    return !!(
        _fazStore && (
            (_fazStore._geoBootstrap && !_fazStore._geoBootstrapResolved) ||
            _fazPreMountHold
        )
    );
}
// Scope-tracking keys live under a `__scope.` prefix to avoid colliding
// with category slugs (which the admin can rename freely, e.g. a category
// literally called "banner" or "law"). Without the prefix, the
// invalidation iterator below would also zero out the category's consent
// value, and _fazConsentScopeChanged() would compare against the wrong
// store entry.
// _FAZ_SCOPE_BANNER_KEY and _FAZ_SCOPE_LAW_KEY are declared at the top of the
// file (old Safari, see the note there).
// __scope.fp carries an HMAC-style fingerprint of (banner|law) keyed by
// wp_salt('auth'). Defends against a visitor hand-editing __scope.banner
// / __scope.law to match the current scope to avoid the re-prompt — they
// cannot also forge a matching fp without the salt, so the mismatch
// triggers invalidation. Cosmetic defense-in-depth (the visitor harms
// only themselves), but cheap to implement once and adds accountability
// integrity for controllers running in scrutinised compliance contexts.
// _FAZ_SCOPE_FP_KEY is declared at the top of the file.
function _fazStrictScopeFp() {
    return !!(_fazStore && _fazStore._strictScopeFp);
}
function _fazReadScopedCookieValue(key, legacyKey) {
    // Pre-CR-10-fix cookies wrote the unprefixed key. Honour them on read
    // so a returning visitor isn't invalidated just because we renamed
    // the storage slot — UNLESS the admin has opted into strict-
    // fingerprint mode (issue #106 / 1.16.0 planned default flip), in
    // which case the legacy fallback is bypassed and any cookie missing
    // __scope.fp is treated as an upgrade case (handled below).
    if (_fazStrictScopeFp()) {
        return fazcookieConsentMap[key] || "";
    }
    const primary = fazcookieConsentMap[key];
    if (primary) return primary;
    if (!legacyKey) return "";
    // F005 fix: the unprefixed legacy keys ("banner", "law") can collide
    // with a category slug — `sanitize_title()` permits both names. A
    // returning visitor whose install has a category exactly named
    // "banner" or "law" would read that category's consent value ("yes"
    // / "no" / "yes:<timestamp>") here instead of a banner slug. The
    // scope-change comparison would then ALWAYS fire (e.g. "yes" !=
    // "gdpr-1"), invalidating the consent cookie on every page load and
    // re-prompting indefinitely — a serious privacy regression.
    //
    // Guard: a real banner slug is a sanitize_title() output of the
    // banner name (typically "gdpr-1", "ccpa-2", "new-banner-42") and
    // ALWAYS ends with "-N" where N is the banner_id integer. A
    // category consent value is "yes" / "no" / "yes:1234567890" or
    // similar. Reject values that look like category consent values.
    const legacyValue = fazcookieConsentMap[legacyKey] || "";
    if (!legacyValue) return "";
    // Reject pure "yes" / "no" and any value starting with "yes:" / "no:"
    // (the timestamped form). Banner slugs never match.
    if (/^(yes|no)(:.*)?$/i.test(legacyValue)) return "";
    return legacyValue;
}
function _fazCurrentScopeFingerprint() {
    return (_fazStore && typeof _fazStore._scopeFingerprint === 'string') ? _fazStore._scopeFingerprint : "";
}
function _fazConsentScopeChanged() {
    if (!_fazHasConsentCookie || !_fazStore) return false;
    // The PMP membership alternative is a server-refreshed, necessary-only
    // privacy state, not consent. It is safe across every banner/law scope and
    // deliberately carries no user identifier or scope fingerprint. Requiring
    // a fingerprint here would invalidate action:auto under strict geo mode and
    // reopen the notice, defeating the paid no-tracking alternative. Keep the
    // exception narrow: a forged source marker cannot preserve action:yes or
    // consent:yes, so it can never manufacture permission.
    if (
        fazcookieConsentMap.source === "pmp" &&
        fazcookieConsentMap.action === "auto" &&
        fazcookieConsentMap.consent === "no" &&
        !Object.keys(fazcookieConsentMap).some(function(key){return key !== "necessary" && /^yes(?::|$)/.test(fazcookieConsentMap[key]);})
    ) return false;
    const currentBannerSlug = _fazCurrentBannerSlug();
    const currentLaw = _fazCurrentLaw();
    // Read directly from fazcookieConsentMap — this function runs at module
    // init, BEFORE the _fazRef._fazConsentStore Map is populated from the
    // cookie (the populate loop is below this call site). The primary
    // lookup via _fazRef._fazGetFromStore() would always return "" at this
    // point, leaving only the fallback path.
    const storedBannerSlug = _fazReadScopedCookieValue(_FAZ_SCOPE_BANNER_KEY, "banner");
    const storedLaw = _fazReadScopedCookieValue(_FAZ_SCOPE_LAW_KEY, "law");
    const storedFp = fazcookieConsentMap[_FAZ_SCOPE_FP_KEY] || "";
    const currentFp = _fazCurrentScopeFingerprint();
    // Strict mode (issue #106): when the admin has opted in via
    // `faz_strict_scope_fingerprint`, treat a missing __scope.fp as
    // "no integrity signal" → invalidate so the visitor is re-prompted
    // with a freshly-signed cookie. Pre-1.14.0 visitors get re-prompted
    // ONE TIME after enabling strict mode, then never again.
    if ((_fazStrictScopeFp() || _fazStore._siteScopeBound) && !storedFp) return true;
    // Pre-1.14.0 cookies have no scope keys — treat that as
    // "upgrade case, no scope info known" and let the existing consent
    // stand. Without this guard, every returning visitor on an install
    // that enables _geoRouting would be invalidated on first page load
    // after upgrade — a UX regression and an unnecessary GDPR-
    // accountability dent (the prior valid consent gets discarded).
    if (!storedBannerSlug && !storedLaw && !storedFp) return false;
    // Without geographic routing (no country-dependent output and no cached
    // jurisdiction shell) every visitor is served the same banner, so the
    // record only stops answering the current question when the LAW changes.
    // A new banner slug — an A/B test that ended, a banner deleted and
    // re-created — or a new fingerprint after the AUTH salts were rotated is
    // not a different regime and must not re-prompt every visitor. Twin rule
    // in faz_consent_cookie_scope_changed(), gcm.js and tcf-cmp.js.
    if (!(_fazStore._geoRouting || _fazStore._geoBootstrap)) {
        // Multisite site binding still holds where this layer can verify it: a
        // record naming the banner and law served here must carry exactly the
        // published fingerprint (the HMAC the server checks). A record from an
        // older banner slug is verified by the server
        // (faz_is_consent_cookie_stale); the cookie name carries the site ids.
        if (
            _fazStore._siteScopeBound &&
            fazcookieConsentMap[_FAZ_SCOPE_BANNER_KEY] === currentBannerSlug &&
            fazcookieConsentMap[_FAZ_SCOPE_LAW_KEY] === currentLaw &&
            storedFp !== currentFp
        ) return true;
        return !!(currentLaw && storedLaw && storedLaw !== currentLaw);
    }
    // F-SEC-03 fingerprint check: when the cookie carries __scope.fp AND
    // the server publishes a fingerprint for the active scope, a
    // mismatch means either (a) the scope actually changed and the
    // banner/law check below would catch it anyway, or (b) the cookie
    // was tampered. Either way, invalidate. When __scope.fp is absent
    // (legacy pre-fingerprint cookie) we fall back to the banner/law
    // string compare for backward compatibility.
    if (storedFp && currentFp && storedFp !== currentFp) return true;
    return !!(
        (currentBannerSlug && storedBannerSlug && storedBannerSlug !== currentBannerSlug) ||
        (currentLaw && storedLaw && storedLaw !== currentLaw)
    );
}
function _fazInvalidateStoredConsent() {
    // Delete all consent-tracking cookies immediately. This runtime is deferred,
    // so gcm.js (synchronous in <head>) has already read the cookie and may
    // have restored its grants. This function dispatches no event: gcm.js
    // reconciles on the first fazcookie_consent_ready of the page load, finds
    // the cookie gone and falls back to the region baseline. TCF and consent
    // forwarding run after this point and never see the stale state.
    ["fazcookie-consent", "fazVendorConsent", "fazVendorLI", "euconsent-v2"].forEach(_fazDeleteCookie);
    // Wipe the entries that gate the banner so showBanner() logic triggers.
    // We keep `consentid` so cross-session analytics can still correlate if
    // the visitor re-consents. The __scope.* keys cannot collide with any
    // category slug (slugs are kebab/snake-case identifiers; the dot is
    // not a legal character in slug regex), so this list is collision-safe.
    ["consent", "action", "__scope.saleOptOut", _FAZ_SCOPE_BANNER_KEY, _FAZ_SCOPE_LAW_KEY, _FAZ_SCOPE_FP_KEY, "banner", "law"].forEach((k) => {
        fazcookieConsentMap[k] = "";
        _fazRef._fazConsentStore.set(k, "");
    });
    _fazStore._categories.concat(_fazStore._hiddenCategories || []).forEach((cat) => {
        if (!cat || !cat.slug) return;
        fazcookieConsentMap[cat.slug] = "";
        _fazRef._fazConsentStore.set(cat.slug, "");
    });
    _fazClearStoredServiceConsent();
    _fazClearGpcExceptions();
    _fazRef._fazConsentStore.delete("undecided");
    _fazRef._fazConsentStore.delete("gpc_override");
}
const _fazStoredRevision = parseInt(fazcookieConsentMap.rev, 10);
const _fazConsentRevisionInvalidated =
    _fazHasConsentCookie &&
    _fazServerRevision > 1 &&
    (isNaN(_fazStoredRevision) || _fazStoredRevision < _fazServerRevision);
// A cached jurisdiction shell deliberately advertises the strict GDPR scope,
// not the returning visitor's final scope. Comparing a stored CCPA consent to
// that placeholder here would delete a perfectly valid consent on every page
// load. Defer only the scope check until the no-store payload has installed the
// real banner/law; revision invalidation remains immediate.
// The TCF vendor list is checked at the same point and with the same deferral:
// it decides by the active law, which the cached shell only advertises.
const _fazConsentInvalidated = _fazConsentRevisionInvalidated ||
    (!_fazGeoBootstrapPending() && (
        _fazConsentScopeChanged() ||
        (_fazHasConsentCookie && _fazVendorRecordStale(fazcookieConsentMap.action, fazcookieConsentMap.undecided))
    ));
if (_fazConsentInvalidated) {
    _fazInvalidateStoredConsent();
}

// Populate the consent store. Scope keys use the __scope. prefix; the
// legacy unprefixed cookie values are honoured as a fallback at read
// time via _fazReadScopedCookieValue() so a returning visitor with the
// older cookie shape is not invalidated by the rename.
["consentid", "consent", "action", _FAZ_SCOPE_BANNER_KEY, _FAZ_SCOPE_LAW_KEY, _FAZ_SCOPE_FP_KEY]
    .concat(_fazStore._categories.map(({ slug }) => slug))
    .forEach((item) => {
        let value = fazcookieConsentMap[item] || "";
        if (!value && item === _FAZ_SCOPE_BANNER_KEY) value = fazcookieConsentMap.banner || "";
        if (!value && item === _FAZ_SCOPE_LAW_KEY) value = fazcookieConsentMap.law || "";
        _fazRef._fazConsentStore.set(item, value);
    });
// The visitor turned on categories Global Privacy Control closes (see
// _fazOverrideGpc). Restored first: the checks below ask whether the signal
// closes a category. Only while the signal is asserted and no Do Not Sell
// request stands, and only for slugs that are sale/share categories here.
if (!_fazConsentInvalidated && fazcookieConsentMap.gpc_override &&
    _fazGpcSignalled() && !_fazDnsmpiCookieActive()) {
    const named = fazcookieConsentMap.gpc_override.split(".").filter(function (slug) {
        return _fazSaleShareSlugs().indexOf(slug) !== -1;
    });
    if (named.length) _fazRef._fazConsentStore.set("gpc_override", named.join("."));
}
// A category may have been hidden since this choice. Only restore grants
// for real categories supplied by the server, never arbitrary cookie keys.
// A binding opt-out overrides the cookie just as it does on the server.
if (!_fazConsentInvalidated) {
    (_fazStore._hiddenCategories || []).forEach(function (cat) {
        if (!cat || !cat.slug) return;
        if (cat.ccpaDoNotSell && (_fazGpcCloses(cat.slug) || _fazDnsmpiCookieActive())) return;
        var storedValue = fazcookieConsentMap[cat.slug];
        // A cookie written before `advertisement` was renamed grants Marketing
        // under the old key. The server reads that key when `marketing` is
        // missing, for a hidden category too; so does this restore.
        if (!storedValue && cat.slug === "marketing") storedValue = fazcookieConsentMap.advertisement;
        if (storedValue === "yes") _fazRef._fazConsentStore.set(cat.slug, "yes");
    });
}
// Signal markers. The store is re-serialised into the cookie on every write,
// and anything not loaded here is dropped by the next write — so `gpc` and
// `dnsmpi` used to vanish after a reload, _fazApplyGpcOptOut() then reported a
// change on EVERY page, and fazcookie_consent_update (consent-log POST, GCM
// update, TCF useractioncomplete) fired once per page view for every GPC
// visitor. `undecided` marks a record a privacy signal created before the
// visitor answered the banner. Restored only when present, so a cookie that
// never carried them keeps its shape; the two signal markers only while their
// signal is still asserted, so a visitor who switches GPC off loses the marker
// on the next write exactly as before (_fazUnblock reads it).
if (!_fazConsentInvalidated) {
    if (fazcookieConsentMap.gpc && _fazGpcActive()) _fazRef._fazConsentStore.set("gpc", fazcookieConsentMap.gpc);
    if (fazcookieConsentMap.dnsmpi && _fazDnsmpiCookieActive()) _fazRef._fazConsentStore.set("dnsmpi", fazcookieConsentMap.dnsmpi);
    if (["yes", "gpc"].indexOf(fazcookieConsentMap["__scope.saleOptOut"]) !== -1) {
        _fazRef._fazConsentStore.set("__scope.saleOptOut", fazcookieConsentMap["__scope.saleOptOut"]);
    }
    if (fazcookieConsentMap.undecided === "1") _fazRef._fazConsentStore.set("undecided", "1");
}
// Always track the revision currently in effect so next _fazSetInStore()
// persists it into the cookie.
_fazRef._fazConsentStore.set("rev", String(_fazServerRevision));
// Remember discarded markers even when no consent UI is used on this visit.
// Dropping them only from memory resurrected an exception on GPC off → on.
const _fazDiscardedGpcMarkers = !_fazConsentInvalidated && (
    (!!fazcookieConsentMap.gpc_override && !_fazRef._fazConsentStore.has("gpc_override")) ||
    (!_fazGpcSignalled() && Object.keys(fazcookieConsentMap).some(function (key) { return key.indexOf('gpcx.') === 0; }))
);
// Restore per-service consent keys (svc.service-id) from existing cookie.
if (!_fazConsentInvalidated && _fazStore._perServiceConsent && _fazStore._services) {
    _fazStore._services.forEach(function(svc) {
        const svcKey = "svc." + svc.id;
        if (fazcookieConsentMap[svcKey]) {
            _fazRef._fazConsentStore.set(svcKey, fazcookieConsentMap[svcKey]);
        }
        // Restore per-cookie overrides (ck.<service-id>.<cookie-name>) — only
        // the entries that diverged from their service are persisted, so an
        // absent key correctly inherits the service's effective consent.
        // Keyed by cookie NAME (not array index) so a catalogue re-order can't
        // silently remap a stored choice onto a different cookie.
        if (_fazStore._perCookieConsent && Array.isArray(svc.cookies)) {
            svc.cookies.forEach(function(cookieName) {
                const ckKey = _fazCkKey(svc.id, cookieName);
                if (fazcookieConsentMap[ckKey]) {
                    _fazRef._fazConsentStore.set(ckKey, fazcookieConsentMap[ckKey]);
                }
            });
        }
    });
    // Also restore svc.<id> tokens for providers NOT in the scanner-detected
    // _services list. The server enforces the broad enforceable set (every
    // Known_Provider in an active category), so on a block-first site a visitor
    // can hold an explicit svc.<id> for a provider whose cookie was never
    // detected. Without this the token is dropped from the in-memory store on
    // reload and a dynamically-injected embed of that provider is re-blocked
    // despite consent. The cookie only holds svc.* tokens the visitor actually
    // chose, so this is bounded. #134/#146.
    Object.keys(fazcookieConsentMap).forEach(function (k) {
        // gpcx.* travels with its svc.* grant: without the marker the grant
        // reads as a GPC bypass on reload and the init path removes it. It is
        // restored ONLY while GPC is still asserted — a marker that outlived
        // its signal would pre-excuse the service from a GPC opt-out asserted
        // later, with no new act from the visitor. The bootstrap below persists
        // this omission even when the visitor does not save another choice.
        if (k.indexOf('gpcx.') === 0 && !_fazGpcSignalled()) return;
        if ((k.indexOf('svc.') === 0 || k.indexOf('gpcx.') === 0) && !_fazRef._fazConsentStore.has(k)) {
            _fazRef._fazConsentStore.set(k, fazcookieConsentMap[k]);
        }
    });
}
// With per-service consent off a svc.* token is a leftover from when the option
// was on, and the category decides. The exception is an embed the visitor opened
// from its own placeholder while GPC closed the category: that pair is the only
// record of the choice. Read as the server reads it (get_gpc_exceptions()):
// both tokens, the signal still asserted, no Do Not Sell request.
if (!_fazConsentInvalidated && !_fazStore._perServiceConsent && _fazGpcSignalled() && !_fazDnsmpiCookieActive()) {
    Object.keys(fazcookieConsentMap).forEach(function (k) {
        const id = k.indexOf('gpcx.') === 0 ? k.substring(5) : "";
        if (!id || fazcookieConsentMap[k] !== "1" || fazcookieConsentMap["svc." + id] !== "yes") return;
        _fazRef._fazConsentStore.set("svc." + id, "yes");
        _fazRef._fazConsentStore.set(k, "1");
    });
}


/**
 * Get the value of cookie by it's name.
 *
 * @param {string} name Name of the cookie
 * @returns {string}
 */
_fazRef._fazGetCookie = function (name) {
    const prefix = _fazCookieName(name) + '=';
    const cookies = document.cookie.split('; ');
    for (var i = 0; i < cookies.length; i++) {
        if (cookies[i].indexOf(prefix) === 0) {
            var val = cookies[i].substring(prefix.length);
            try { return decodeURIComponent(val); } catch (_) { return val; }
        }
    }
    return null;
}

/**
 * Set a cookie on document.cookie object.
 *
 * @param {*} name Name of the cookie.
 * @param {*} value Value to be set.
 * @param {*} days Expiry in days.
 * @param {*} domain Cookie domain. Omitted, it is the configured consent scope
 *                   (`_rootDomain`) as far as THIS host can store it — see
 *                   _fazCookieDomainForHost(). An explicit value is used as
 *                   given (the dead-cookie sweep passes each declared domain).
 */
_fazRef._fazSetCookie = function (name, value, days = 0, domain) {
    const date = new Date();
    if (domain === undefined) {
        domain = _fazCookieDomainForHost(_fazStore._rootDomain, location.hostname);
        // Say once per page view why the cookie is host-only here: a support
        // session otherwise sees `domain=.example.com` in the configuration
        // and a cookie without it in the jar, and has to work out the proxy.
        if (!domain && _fazStore._rootDomain && !_fazRef._fazCookieScopeNoted) {
            _fazRef._fazCookieScopeNoted = true;
            if (typeof console !== "undefined" && console.info) {
                console.info(
                    "[FAZ Cookie Manager] This page is served on " + location.hostname +
                    ", outside the configured cookie domain " + _fazStore._rootDomain +
                    " (a translation proxy such as GTranslate, a mirror or a CDN host). " +
                    "Consent cookies are stored for this host only, so the choice made here applies to this domain."
                );
            }
        }
    }
    if (!!domain) {
        domain = `domain=${domain}`;
    }
    const toSetTime =
        days === 0 ? 0 : date.setTime(date.getTime() + days * 24 * 60 * 60 * 1000);
    const secure = location.protocol === 'https:' ? ' Secure;' : '';
    const cookieValue = name === "fazcookie-consent" ? encodeURIComponent(value) : value;
    const cookieStr = `${_fazCookieName(name)}=${cookieValue}; expires=${new Date(
        toSetTime
    ).toUTCString()}; path=/;${domain}; SameSite=Lax;${secure}`;
    // Issue #112: warn when the encoded consent cookie grows past 3.5 KB
    // (browsers enforce a 4 KB per-cookie limit; ~3500 bytes leaves head-
    // room for the attribute envelope). Triggered by very large category
    // sets (>40 categories) combined with many active locales. Console-
    // only — the cookie is still written; this is an observability
    // signal for the publisher to consider chunking / server-side scope
    // storage (tracked in issue #112).
    if (name === "fazcookie-consent" && cookieValue.length > 3500 && typeof console !== "undefined" && console.warn) {
        console.warn(
            "[FAZ Cookie Manager] fazcookie-consent cookie is " + cookieValue.length +
            " bytes (URL-encoded), approaching the 4096-byte browser limit. " +
            "Consider reducing the active category count or splitting localized banners."
        );
    }
    document.cookie = cookieStr;
}

// _fazSetCookie is now installed and the store has been completely restored.
// Do not create a consent record on a first visit or after invalidation.
if (_fazDiscardedGpcMarkers && _fazRef._fazGetFromStore("action")) {
    _fazRef._fazPersistConsentCookie();
}

function _fazSetConsentID() {
    const fazcookieID = _fazRef._fazGetFromStore("consentid");
    if (fazcookieID) return;
    const consentID = _fazRef._fazRandomString(32);
    _fazRef._fazSetInStore("consentid", consentID);
    _fazStore._resetConsentID = true;
}

var _fazDoRevisitConsent = function () {
    // CCPA 1-click revisit (1.14.4+): when the visitor has already made
    // an opt-out choice in CCPA mode, skip the banner and open the
    // opt-out preferences popup DIRECTLY. Matches the modern CCPA UX
    // pattern (Termly / Iubenda / Cookiebot / CookieYes 2024+) where
    // revisit = "change my opt-out decision" rather than "see the
    // initial notice again".
    //
    // Guarded on:
    //   - active law is ccpa (otherwise GDPR-style preference center)
    //   - `action` is already recorded (first-time visitors MUST see
    //     the full banner for compliance — the proposed shortcut only
    //     kicks in after a previous choice)
    //   - the optout-popup container actually exists in the DOM. The
    //     `classic` template type does NOT include the optout-popup
    //     element (verified across templates/6.2.0/template.json: box /
    //     banner / banner-sidebar / box-sidebar all carry it, classic
    //     does not). The server-side runtime migration normally rewrites a
    //     classic + CCPA banner to a popup-capable layout before render, but
    //     if one still reaches here without the popup, fall back to the legacy
    //     `_fazShowBanner()` path so the user never lands on a non-existent popup.
    //
    // _fazGetLaw() resolves the active law for THIS visitor (multi-
    // banner geo-routing aware), so an EU visitor on a CCPA+GDPR
    // install still gets the GDPR banner on revisit.
    var activeLaw = (typeof _fazGetLaw === "function") ? _fazGetLaw() : "";
    var actionRecorded = _fazRef && _fazRef._fazGetFromStore && _fazRef._fazGetFromStore("action");
    var hasOptoutPopup = !!document.querySelector('[data-faz-tag="optout-popup"]');
    var openedBanner = false;
    if (activeLaw === "ccpa" && actionRecorded && hasOptoutPopup) {
        _fazSetPreferenceAction("donotsell-button");
    } else {
        _fazShowBanner();
        openedBanner = true;
    }
    _fazHideRevisit();
    _fazUpdateVendorCheckboxStates();
    // The widget that was just activated is now hidden, and a focused element
    // that disappears drops focus on <body>: a keyboard user was left behind
    // the dialog they had opened (wp.org "accessibility-97"). Move focus into
    // the banner, as for any dialog that opens. The opt-out popup path above
    // already does this through _fazShowPreferenceCenter().
    if (openedBanner) _fazFocusFirstControl(_fazGetBanner());
};
// Every reopen route (revisit widget, .faz-consent-trigger, placeholders,
// window.revisitFazConsent) lands here. In "follow the page language" mode a
// visitor with a stored decision mounts the hidden UI in the server's language
// without waiting (#424), so it is localized first; anywhere else the gate
// runs the reopen synchronously, as before.
var _revisitFazConsent = function (control) {
    _fazWhenHiddenUiLocalized(_fazDoRevisitConsent, control);
};
/**
 * Search an element by it's data-faz-tag attribute
 *
 * @param {string} tag data-faz-tag of an element.
 * @returns {object}
 */
function _fazGetElementByTag(tag) {
    const item = document.querySelector('[data-faz-tag=' + tag + ']');
    return item ? item : false;
}

/**
 * Parse a trusted HTML string into a DocumentFragment.
 *
 * Used to convert server-rendered shortcode HTML (buttons, links) into DOM
 * nodes for safe insertion without innerHTML/insertAdjacentHTML.  The HTML
 * originates from PHP wp_kses-sanitized shortcodes and template JSON.
 *
 * @param {string} html  Trusted HTML string from server shortcodes.
 * @returns {DocumentFragment}
 */
function _fazParseHTML(html) {
    var tpl = document.createElement('template');
    tpl.innerHTML = html;
    return tpl.content.cloneNode(true);
}

/**
 * Bind click event to banner elements.
 *
 * @param {string} tag data-faz-tag of the element
 * @param {function} fn callback function
 */
function _fazAttachListener(selector, fn) {
    const item = _fazFindElement(selector);
    item && item.addEventListener("click", fn);
}

function _fazClassAdd() {
    return _fazClassAction("add", ...arguments);
}

function _fazClassRemove() {
    return _fazClassAction("remove", ...arguments);
}

function _fazClassToggle() {
    return _fazClassAction("toggle", ...arguments);
}

function _fazClassAction(action, selector, className, forParent = true) {
    const item = _fazFindElement(selector, forParent);
    return item && item.classList[action](className);
}

function _fazFindElement(selector, forParent) {
    let createdSelector = selector;
    switch (true) {
        case selector.startsWith("="):
            createdSelector = `[data-faz-tag="${selector.substring(1)}"]`;
            break;
        default:
            break;
    }
    const element = document.querySelector(createdSelector);
    if (!element || (forParent && !element.parentElement)) return null;
    return forParent ? element.parentElement : element;
}
/**
 * Remove an element from the DOM.
 *
 * @param {string} tag data-faz-tag of the element.
 */
function _fazRemoveElement(tag) {    const item = _fazGetElementByTag(tag);
    item && item.remove();
}

function _fazFireEvent(responseCategories) {
    const consentUpdate = new CustomEvent("fazcookie_consent_update", {
        detail: responseCategories
    });
    document.dispatchEvent(consentUpdate);
}

var _fazBannerCssWaitMs = 2000;

/**
 * Apply the banner stylesheet and call back once it can style the banner.
 *
 * The server prints the compiled banner CSS as `<link media="print"
 * data-faz-banner-css>` so it never blocks the page's first paint (PageSpeed
 * "Render-blocking requests"): nothing that exists before this script runs
 * needs it, and the rules that style server-rendered page content are printed
 * inline. Loaded sheets switch to "all"; pending ones remain non-blocking so
 * WebKit can still paint if the timeout reveals the prompt. When the sheet has already
 * arrived — the usual case, since the link sits in <head> and this script is
 * deferred — the callback runs synchronously, exactly as before. Otherwise it
 * waits for load or error, with a short fail-open timeout so a stalled CDN
 * can never keep the consent prompt hidden.
 *
 * @param {Function} callback Receives the stylesheet link, if present, on load, error or timeout.
 */
function _fazWhenBannerCssReady(callback) {
    var link = null;
    try { link = document.querySelector('link[data-faz-banner-css]'); } catch (e) { link = null; }
    if (!link) { callback(); return; }
    if (link.sheet) { link.media = 'all'; callback(link); return; }
    // Keep the pending sheet non-blocking until load, including after the
    // bounded fail-open callback. A late load must still apply the styles.
    link.media = 'print';
    if (!link._fazApplyLoadedCss) {
        var applyLoadedCss = function () {
            link.media = 'all';
            link.removeEventListener('load', applyLoadedCss);
            link._fazApplyLoadedCss = null;
        };
        link._fazApplyLoadedCss = applyLoadedCss;
        link.addEventListener('load', applyLoadedCss);
    }
    var done = false;
    var finish = function () {
        if (done) return;
        done = true;
        link.removeEventListener('load', finish);
        link.removeEventListener('error', finish);
        callback(link);
    };
    link.addEventListener('load', finish);
    link.addEventListener('error', finish);
    window.setTimeout(finish, _fazBannerCssWaitMs);
}

/**
 * Remove styles by it's id.
 */
function _fazRemoveStyles() {
    // Reveal only once the banner stylesheet applies, or the first visible
    // frame would be an unstyled banner.
    _fazWhenBannerCssReady(function (link) {
        _fazRevealBanner();
        const enableHover = function () {
            // Let the browser paint the initial colours before arming hover.
            // On a timeout, wait for the sheet to apply before starting this.
            window.requestAnimationFrame(function () {
                window.requestAnimationFrame(function () {
                    // Read at fire time: a language swap may have rebuilt
                    // the banner while the stylesheet was pending.
                    _fazRenderedNodes.forEach(function (node) {
                        if (node.nodeType === 1) node.classList.add('faz-hover-ready');
                    });
                });
            });
        };
        if (link && link.media !== 'all') {
            link.addEventListener('load', enableHover, { once: true });
        } else {
            enableHover();
        }
    });
}

function _fazRevealBanner() {
    const item = document.getElementById('faz-style-inline');
    item && item.remove();
    // Belt-and-suspenders for CSS-optimizer plugins (LiteSpeed / WP Rocket /
    // Autoptimize) that hoist the inline #faz-style-inline block into a
    // combined stylesheet: the removal above then no-ops and the anti-FOUC
    // `visibility:hidden` rule survives, leaving the banner permanently hidden
    // while its fixed container keeps eating clicks. The rule is scoped to
    // `html:not(.faz-ready)`, so adding the class reveals the banner no matter
    // where the rule ended up. Mirrors the server-side gate in
    // class-frontend.php::insert_styles().
    document.documentElement.classList.add('faz-ready');
}

/**
 * Generate a random string for logging purposes.
 *
 * @param {integer} length Length of the string to be generated.
 * @returns
 */
_fazRef._fazRandomString = function (length, allChars = true) {
    const chars = `${allChars ? `0123456789` : ""
        }ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz`;
    const response = [];
    var rng;
    if (typeof crypto !== "undefined" && crypto.getRandomValues) {
        var u32 = new Uint32Array(1);
        var limit = Math.floor(0x100000000 / chars.length) * chars.length;
        rng = function() {
            var v;
            do {
                crypto.getRandomValues(u32);
                v = u32[0];
            } while (v >= limit);
            return v % chars.length;
        };
    } else {
        rng = function() { return Math.floor(Math.random() * chars.length); };
    }
    for (let i = 0; i < length; i++)
        response.push(chars[rng()]);
    if (!allChars) return response.join("");
    return btoa(response.join("")).replace(/\=+$/, "");
}

/**
 * Remove banner if necessary.
 */
function _fazRemoveBanner() {
    // Read before hiding: once the container is display:none the focused
    // button no longer says where the visitor was.
    const focusWasInConsentUi = _fazConsentUiHasFocus();
    _fazHideBanner();
    _fazRemoveCookieWall();
    if (_fazStore._bannerConfig.config.revisitConsent.status === true ||
        _fazStore._bannerConfig.config.revisitConsent.verifiedAlternative === true) {
        _fazShowRevisit();
    }
    _fazFocusRevisitIfFocusLost(focusWasInConsentUi);
}

/**
 * Whether a stored record is one a privacy signal wrote and the visitor has
 * not answered, so the notice keeps being offered. The reasoning lives where
 * _fazInitOperations() reads it.
 *
 * @param {string|null} storedAction The stored "action", after invalidation.
 * @returns {boolean}
 */
function _fazIsUndecidedRecord(storedAction) {
    return !!storedAction &&
        _fazRef._fazGetFromStore("undecided") === "1" &&
        _fazGetLaw() !== "ccpa" &&
        _fazRef._fazGetFromStore("dnsmpi") !== "1";
}

/**
 * Whether the notice is withheld because of the logged-in person's role (#240).
 *
 * Only the notice. The rest of the consent UI is rendered and stays reachable
 * (the revisit widget where the banner has one or a jurisdiction rule forces
 * it, a settings link, the preference center), so a choice can still be made
 * or withdrawn. The server sets the flag on a response it has kept out of
 * shared caches.
 *
 * @returns {boolean}
 */
function _fazNoticeHiddenForRole() {
    // wp_localize_script() prints a top-level boolean as "1" or "".
    var flag = _fazStore ? _fazStore._noticeHiddenForRole : false;
    return (flag === true || flag === "1" || flag === 1) &&
        !_fazStore._adminBannerTest && !_fazPreviewEnabled();
}

/**
 * Put the notice on screen because the page, not the visitor, asks for it:
 * a first visit, an undecided record, a preference center closed without a
 * choice, the watchdog. For a role the notice is hidden for, the notice stays
 * hidden and the revisit control is shown in its place, as after a decision.
 */
function _fazOfferBanner() {
    if (_fazNoticeHiddenForRole()) {
        _fazRemoveBanner();
        return;
    }
    _fazShowBanner();
}

/**
 * Whether _fazInitOperations() will put the notice on screen for this page
 * load. Reads the same inputs in the same order and changes nothing: no
 * stored action, a record it is about to invalidate, preview, or an undecided
 * record show the notice; any other stored decision keeps it hidden behind
 * the revisit widget. Every branch of _fazInitOperations() (Do Not Sell, GPC,
 * default) reduces to this, so keep the two in step.
 *
 * @returns {boolean}
 */
function _fazNoticeShownOnLoad() {
    if (_fazNoticeHiddenForRole()) return false;
    var storedAction = _fazRef._fazGetFromStore("action");
    if (!storedAction) return true;
    if (_fazConsentScopeChanged() ||
        _fazVendorRecordStale(storedAction, _fazRef._fazGetFromStore("undecided"))) return true;
    if (_fazPreviewEnabled()) return true;
    return _fazIsUndecidedRecord(storedAction);
}

/**
 * Initialize the plugin front-end operations.
 *
 * @returns {boolean}
 */
function _fazInitOperations() {
    // Bind the banner-independent [faz_cookie_settings] trigger FIRST, before
    // _fazRenderBanner() can early-return on a suppressed/absent banner template
    // — otherwise the in-page shortcode button would never get its click handler.
    _fazRegisterShortcodeTriggers();
    _fazAttachNoticeStyles();
    _fazRenderBanner();
    // _fazAttachShortCodeStyles must run after _fazRenderBanner so that
    // #faz-consent exists in the DOM when CSS custom properties are set.
    _fazAttachShortCodeStyles();
    _fazSetShowMoreLess();
    var _fazStoredAction = _fazRef._fazGetFromStore("action");
    if (_fazStoredAction && (
        _fazConsentScopeChanged() ||
        _fazVendorRecordStale(_fazStoredAction, _fazRef._fazGetFromStore("undecided"))
    )) {
        _fazInvalidateStoredConsent();
        _fazStoredAction = null;
    }
    // A record a privacy signal (GPC, a Do Not Sell request) created before the
    // visitor answered the banner. It must persist — it holds the binding
    // opt-out and the audit trail — but it is not the visitor's decision, so
    // the banner keeps being offered on every page until they make one.
    // Without this, the record read as a decision from the second page on:
    // the banner vanished and only the revisit icon was left, even though
    // every comment below says the notice must stay available.
    // Opt-out laws are the exception to re-offering the banner. Under CCPA/CPRA
    // the signal IS the consumer's decision, and 11 CCR §7026(k) tells a
    // business to wait twelve months before asking someone who has opted out to
    // opt back in — so re-showing the notice on every page would be the
    // soliciting that rule forbids. Under an opt-in law the visitor has
    // answered nothing yet, and the notice must stay available.
    // Two conditions, and both are about who decided what.
    // An opt-out law: the signal IS the consumer's decision (11 CCR 7026(k)
    // asks a business to wait twelve months before inviting an opted-out
    // consumer back), so the notice is not re-offered there.
    // A Do Not Sell request: the visitor filled in a form. That is an explicit
    // act even on an opt-in site — re-offering the banner to them on every
    // page would be nagging someone who has already answered. GPC alone is
    // different: the browser sent it, the visitor answered nothing.
    var _fazUndecided = _fazIsUndecidedRecord(_fazStoredAction);
    // Read before any branch: the mark is for this load only.
    var _fazGpcNoticeDue = _fazTakeKeptGpcNotice();
    // Honour a standing [faz_do_not_sell] opt-out before anything unblocks.
    // Runs regardless of a stored action — the form opt-out postdates the
    // stored consent — and no-ops once the store already reflects it.
    var _fazDnsmpiActive = !_fazPreviewEnabled() && _fazDnsmpiCookieActive();
    if (_fazDnsmpiActive) {
        // A fresh visitor has no category state yet. Seed jurisdiction defaults
        // in memory first, then let DNSMPI deny every sell/share category before
        // any unblock pass can run. Returning below prevents _fazSetInitialState
        // from overwriting that deny with opt-out-family defaults.
        if (!_fazStoredAction) {
            _fazSeedInitialState();
        }
        var _fazDnsmpiChanged = _fazApplyDnsmpiOptOut();
        if (!_fazStoredAction && !_fazGpcActive()) {
            // DNSMPI is targeted, not blanket consent: keep the banner available
            // for choices outside sale/sharing while preserving the opt-out.
            _fazOfferBanner();
            _fazFireConsentReadyEvent(_fazDnsmpiChanged ? 'dnsmpi' : 'init');
            return;
        }
    }
    _fazCloseUnnamedUnderGpc();
    // GPC is a binding browser signal and therefore overrides conflicting
    // sale/share grants even when the visitor consented previously. On a first
    // visit seed the jurisdiction defaults in memory before applying the
    // targeted opt-out; unlike _fazSetInitialState this seed cannot temporarily
    // unblock a sold/shared tracker before GPC is written.
    if (!_fazPreviewEnabled() && _fazGpcActive()) {
        if (!_fazStoredAction) {
            _fazSeedInitialState();
        }
        var _fazGpcChanged = _fazApplyGpcOptOut();
        // A returning GPC visitor can now hold a service grant (the embed
        // exception), and this branch returns before the shared restore pass.
        // Without the delayed retries a theme or lazy-loader that rewrites the
        // region after DOMContentLoaded leaves the embed dead — the very
        // symptom the exception exists to fix.
        if (_fazStoredAction) _fazScheduleRestoreUnblock();
        if (_fazStoredAction && !_fazUndecided) {
            _fazRemoveBanner();
            if (_fazGpcNoticeDue) _fazShowGpcNotice();
        } else {
            // GPC is not blanket consent. Keep the notice/preferences visible
            // so separate sensitive or ordinary opt-in choices remain possible.
            _fazOfferBanner();
        }
        _fazFireConsentReadyEvent(_fazGpcChanged ? 'gpc' : (_fazStoredAction ? 'restore' : 'init'));
        // The GPC opt-out above has already denied the sale/share categories in
        // the store, so only the categories still accepted replay (#360).
        if (_fazStoredAction) _fazRunPersistentOptInScripts();
        return;
    }
    if (!_fazStoredAction || _fazPreviewEnabled()) {
        _fazOfferBanner();
        _fazSetInitialState();
        // Fire on the first visit too, so a listener binds ONE event and is
        // told the state on every page load — pre-consent defaults here, the
        // stored choice in the branch below.
        _fazFireConsentReadyEvent('init');
        // Do NOT call _fazSetConsentID() here — the consentid is a stable
        // 32-char random tracker written into fazcookie-consent. Generating it
        // before the user acts creates a persistent fingerprint before consent,
        // violating ePrivacy Art. 5(3). It is generated lazily inside
        // _fazAcceptCookies() on the first user action.
    } else {
        // An undecided record whose signal is gone (GPC switched off, the Do
        // Not Sell cookie expired) still has not been answered: offer the
        // banner, but keep the stored state rather than re-seeding defaults.
        if (_fazUndecided) {
            _fazOfferBanner();
        } else {
            _fazRemoveBanner();
            // Next to an override the signal can still close other categories.
            if (_fazGpcNoticeDue) _fazShowGpcNotice();
        }
        _fazFireConsentReadyEvent('restore');
        _fazScheduleRestoreUnblock();
        _fazRunPersistentOptInScripts();
    }
}

/**
 * Replay the opt-in scripts flagged "run on every page load" (#360) for the
 * categories the returning visitor has accepted.
 *
 * _fazExecuteConsentScripts() fires an opt-in script once, on the accept
 * transition. A booking widget or chat loader declared that way worked on the
 * page where the visitor clicked Accept and was dead on every page after it, so
 * operators had to keep a second copy of the snippet behind a getFazConsent()
 * check. The admin flag puts the same script in `opt_in_persistent`; this runs
 * that list on the stored-consent bootstrap paths only (never on a first visit,
 * never in preview, never on a record a signal wrote that the visitor has not
 * answered), once per page load, for the categories accepted AND — with
 * per-service consent on — only when the owning declared service is not denied.
 * The accept-click page is covered by the transition path, so the script never
 * fires twice there.
 */
var _fazPersistentOptInRan = false;
function _fazRunPersistentOptInScripts() {
    if (_fazPersistentOptInRan) return;
    _fazPersistentOptInRan = true;
    // A record nobody answered is not a consent to replay (#365 review): GPC or
    // a Do Not Sell form writes one with the jurisdiction defaults — analytics
    // still "yes" on a CCPA site — and those pages never ran an opt-in script,
    // so replaying here would make the opt-out signal start tracking from page
    // two. Raw marker, not _fazUndecided: that one is about re-offering the
    // banner and is false under CCPA, the very case this guards.
    if (_fazRef._fazGetFromStore('undecided') === '1') return;
    var scripts = _fazStore._cookieScripts;
    if (!scripts || typeof scripts !== 'object') return;
    var cats = _fazStore._categories || [];
    for (var i = 0; i < cats.length; i++) {
        var slug  = cats[i].slug;
        var entry = scripts[slug];
        // A map cached before this key existed has no opt_in_persistent: treat
        // it as empty rather than throw.
        if (!entry || !Array.isArray(entry.opt_in_persistent) || !entry.opt_in_persistent.length) continue;
        if (_fazRef._fazGetFromStore(slug) !== 'yes') continue;
        // Then the owner: a declared service the visitor turned off (svc.<id>:no)
        // must not get its widget back on every page just because the category
        // stayed granted (#360 review).
        entry.opt_in_persistent.forEach(function (item) {
            if (_fazConsentScriptAllowed(item, slug)) _fazRunScript(_fazConsentScriptCode(item));
        });
    }
}

/**
 * Bootstrap unblock pass for a returning visitor.
 *
 * Returning visitors with a stored consent cookie still need the unblock pass
 * for server-side blocked scripts/iframes. Delay it so later synchronous DOM
 * mutations cannot remove the restored nodes before they get a chance to
 * execute.
 *
 * @returns {void}
 */
function _fazScheduleRestoreUnblock() {
    [250, 1000, 2000].forEach((delay) => {
        window.setTimeout(_fazUnblock, delay);
    });
    if (document.readyState !== 'complete') {
        window.addEventListener('load', _fazUnblock, { once: true });
    }
}

/**
 * Announce the consent state in force on THIS page load.
 *
 * Why a separate event and not fazcookie_consent_update:
 *
 * fazcookie_consent_update means "the consent just changed". Its listeners act
 * on that meaning — inside this plugin alone, the consent logger POSTs a row to
 * wp_faz_consent_logs, the pageview tracker records a banner interaction, the
 * TCF stub signals `useractioncomplete`, and GCM pushes a `consent update`.
 * Firing it on every page load would make the logger write one accountability
 * record per page view per returning visitor, the tracker invent a banner
 * interaction that never happened, and GCM emit the duplicate update that
 * issue #149 exists to prevent. Third-party listeners are written against the
 * same meaning and cannot be audited. So the state-on-load signal gets its own
 * name and breaks nothing.
 *
 * fazcookie_consent_ready announces the initial state once per page load,
 * before the unblock pass, and fires again with `action: 'update'` if the
 * visitor changes consent on that page. It carries the same
 * {accepted, rejected, action} shape. `action` is 'init' on a first visit,
 * 'gpc' when a Global Privacy Control signal was auto-applied, and 'restore'
 * for a visitor whose choice was already stored — the
 * case that previously emitted no signal at all, leaving an integration that
 * starts a map or a chat widget on consent working on the page where the
 * visitor clicked Accept and silently dead on every page after it.
 *
 * Reads the hydrated consent store — the same source getFazConsent() reads — so
 * the payload and the query API can never disagree.
 *
 * The payload lists category slugs only. A per-service choice (a category
 * accepted with one service inside it declined) is not in it: a listener that
 * needs that level reads getFazConsent().services or getFazCookieConsent().
 *
 * @param {string} action 'init' on a first visit, 'gpc' on an auto-applied Global
 *                        Privacy Control signal, 'restore' for a stored choice.
 */
function _fazFireConsentReadyEvent(action) {
    const detail = { accepted: [], rejected: [], action: action };
    const categories = (_fazStore && _fazStore._categories) || [];
    for (const category of categories) {
        if (_fazRef._fazGetFromStore(category.slug) === 'yes') {
            detail.accepted.push(category.slug);
        } else {
            detail.rejected.push(category.slug);
        }
    }
    // Recorded BEFORE dispatch, so a listener that arrives late can still find
    // out what it missed. wca.js and microsoft-consent.js are separate files
    // outside the minification pipeline: a page optimiser that defers or
    // reorders them, or simply a slower network for one file, lands them after
    // this fires — and an event nobody was listening for is gone. That returns
    // the visitor to exactly the state this event exists to fix: a returning
    // visitor who accepted, reported to every downstream integration as denied.
    // A one-line read at load is a much cheaper contract than event ordering.
    try {
        window._fazConsentReady = detail;
    } catch (e) { /* no window (SSR-style harness) — the dispatch below still runs. */ }
    try {
        document.dispatchEvent(new CustomEvent('fazcookie_consent_ready', { detail: detail }));
    } catch (e) { /* CustomEvent unavailable — nothing to announce to. */ }
}

/**
 * Whether the browser sends a Global Privacy Control (GPC) signal.
 *
 * GPC is a browser-level opt-out preference exposed as
 * navigator.globalPrivacyControl === true (the client mirror of the
 * `Sec-GPC: 1` request header). Under CCPA/CPRA §7025 it is a legally
 * binding opt-out of the sale/sharing of personal information and is
 * recognised by the California Attorney General; honouring it is also good
 * practice under the GDPR/ePrivacy. A binding user-agent preference is not
 * conditional on a publisher-side toggle.
 *
 * What decides if something is closed asks _fazGpcActive() or _fazGpcCloses().
 *
 * @returns {boolean}
 */
function _fazGpcSignalled() {
    try {
        return !!(
            typeof navigator !== 'undefined' &&
            navigator.globalPrivacyControl === true
        );
    } catch (e) {
        return false;
    }
}

/** Categories the visitor turned on despite the signal (_fazOverrideGpc). */
function _fazGpcOverriddenSlugs() {
    const stored = _fazRef._fazConsentStore.get("gpc_override");
    return stored ? stored.split(".") : [];
}

/**
 * Whether the signal binds as a whole: sent, and nothing overridden here.
 *
 * @returns {boolean}
 */
function _fazGpcActive() {
    return _fazGpcSignalled() && !_fazGpcOverriddenSlugs().length;
}

/**
 * Whether the signal closes this sale/share category.
 *
 * @param {string} slug
 * @returns {boolean}
 */
function _fazGpcCloses(slug) {
    return _fazGpcSignalled() && _fazGpcOverriddenSlugs().indexOf(slug) === -1;
}

/** Slugs of the sale/share categories, the hidden ones included. */
function _fazSaleShareSlugs() {
    return (_fazStore._categories || []).concat(_fazStore._hiddenCategories || []).filter(function (cat) {
        return cat && cat.slug && !cat.isNecessary && cat.ccpaDoNotSell;
    }).map(function (cat) { return cat.slug; });
}

/**
 * Sale/share categories that stay closed next to an override, because the
 * notice did not name them: hidden, with an opt-in of their own, or marked
 * Sale or Sharing since. Empty while the signal binds as a whole.
 *
 * @returns {string[]}
 */
function _fazGpcUnnamedSlugs() {
    if (_fazPreviewEnabled() || !_fazGpcOverriddenSlugs().length) return [];
    return _fazSaleShareSlugs().filter(_fazGpcCloses);
}

/**
 * On a page load, close a category an override does not cover but the stored
 * choice still has on. While the signal binds as a whole _fazApplyGpcOptOut()
 * does it.
 *
 * @returns {void}
 */
function _fazCloseUnnamedUnderGpc() {
    const unnamed = _fazGpcUnnamedSlugs();
    if (!unnamed.length) return;
    const outcome = { accepted: [], rejected: [], action: "custom" };
    let changed = _fazClearStoredServiceConsent(unnamed, true) > 0;
    (_fazStore._categories || []).forEach(function (category) {
        const on = _fazRef._fazGetFromStore(category.slug) === "yes";
        const close = on && unnamed.indexOf(category.slug) !== -1;
        if (close) {
            changed = true;
            _fazRef._fazConsentStore.set(category.slug, "no");
            _fazRemoveDeadCookies(category);
        }
        outcome[on && !close ? "accepted" : "rejected"].push(category.slug);
    });
    if (!changed) return;
    _fazRef._fazPersistConsentCookie();
    _fazFireEvent(outcome);
}

/**
 * Record that the visitor turned on categories the signal closes.
 *
 * 11 CCR 7025(c)(3) lets a site ignore the signal for a visitor it has told
 * about the conflict and who then consents. The notice after Accept All says
 * it and names the categories; only its button gets here. An Accept All on its
 * own never does. Laws differ by state: where asking again is limited the
 * notice has no button (_fazStore._gpcNoticeOnly).
 *
 * The consent covers what the notice named and nothing else, so the slugs are
 * stored: gpc_override:<slug>.<slug>, read by the server and by AMP too. It
 * ends with a Reject, a save that leaves none of those categories on, a Do Not
 * Sell request, a consent that has to be asked again, or the signal itself.
 *
 * @param {string[]} slugs Categories the notice named.
 * @returns {void}
 */
function _fazOverrideGpc(slugs) {
    const named = _fazGpcOverriddenSlugs();
    slugs.forEach(function (slug) { if (named.indexOf(slug) === -1) named.push(slug); });
    if (!named.length) return;
    _fazRef._fazConsentStore.set("gpc_override", named.join("."));
    _fazRef._fazConsentStore.delete("gpc");
    // The signal had ticked and locked the opt-out box. Under an opt-out law
    // the box is read as the answer, or the stored one where there is no box.
    _fazRef._fazConsentStore.set("consent", "no");
    const optOut = document.getElementById("fazCCPAOptOut");
    if (!optOut) return;
    optOut.checked = false;
    optOut.disabled = false;
    _fazClassRemove("=optout-option", "faz-disabled", false);
    document.querySelectorAll('[data-faz-tag="optout-gpc-option"]').forEach(function (note) { note.remove(); });
}

/**
 * Let the signal bind again once an answer leaves nothing on that it closes.
 *
 * @param {string[]} saleShareSlugs Sale/share categories, hidden ones included.
 * @returns {boolean} Whether the override ended with this answer.
 */
function _fazEndUnusedGpcOverride(saleShareSlugs) {
    const store = _fazRef._fazConsentStore;
    const named = _fazGpcOverriddenSlugs();
    if (!named.length) return false;
    let used = named.some(function (slug) { return store.get(slug) === "yes"; });
    store.forEach(function (value, key) {
        if (used || value !== "yes" || key.indexOf("svc.") !== 0) return;
        const id = key.substring(4);
        used = named.indexOf(_fazServiceCategory(id)) !== -1;
    });
    if (used) return false;
    store.delete("gpc_override");
    // What the signal does on a page load (_fazApplyGpcOptOut), done here so
    // the next page finds nothing left to correct and to record.
    _fazClearStoredServiceConsent(saleShareSlugs, true);
    _fazRef._fazSetInStore("gpc", "1");
    return true;
}

/**
 * Whether the visitor carries the [faz_do_not_sell] opt-out cookie.
 *
 * Set (non-httponly, value '1') by the DNSMPI form handler and cleared on
 * rescission. The server blocks sell/share scripts when it sees the cookie;
 * this read is what lets the CLIENT honour the same opt-out — without it,
 * a stale stored consent ("marketing: yes" from before the opt-out) made
 * _fazUnblockServerSide restore exactly the scripts the server had blocked.
 *
 * @returns {boolean}
 */
function _fazDnsmpiCookieActive() {
    return document.cookie.split(";").some(function (part) {
        return part.trim() === _fazCookieName("fazcookie-dnsmpi") + "=1";
    });
}

/**
 * Reconcile the stored consent with a standing [faz_do_not_sell] opt-out.
 *
 * Denies every sell/share category the store still grants, shreds their
 * cookies, and fires a normal consent event so downstream integrations
 * (GCM, UET, TCF) see the revocation. Unlike the GPC path this MUST run even
 * when a stored action exists: the form opt-out was expressed AFTER the
 * stored consent, so it is the later, controlling choice (Cal. Civ. Code
 * §1798.120 — a business must honor the opt-out over a prior consent).
 * No-ops when nothing is left to revoke, so it is idempotent across loads.
 *
 * @returns {boolean} Whether the stored state changed.
 */
function _fazApplyDnsmpiOptOut() {
    var categories = _fazStore._categories || [];
    var responseCategories = { accepted: [], rejected: [], action: "custom", dnsmpi: true };
    var saleShareSlugs = _fazHiddenSaleShareSlugs();
    var changed = _fazRef._fazGetFromStore("dnsmpi") !== "1";
    if (_fazRef._fazConsentStore.delete("gpc_override")) changed = true;
    for (var i = 0; i < categories.length; i++) {
        var category = categories[i];
        var sellShare = !category.isNecessary && !!category.ccpaDoNotSell;
        if (sellShare) {
            saleShareSlugs.push(category.slug);
            if (_fazRef._fazGetFromStore(category.slug) !== "no") changed = true;
        }
    }
    if (_fazClearStoredServiceConsent(saleShareSlugs)) changed = true;
    if (!changed) return false;

    // A DNSMPI cookie can arrive without a consent record (for example after a
    // consent-cookie cleanup). Persist a real opt-out action and scope so the
    // category denies below survive reload and remain auditable.
    if (!_fazRef._fazGetFromStore("action")) {
        _fazSetConsentID();
        _fazRef._fazSetInStore("action", "yes");
        _fazRef._fazSetInStore(_FAZ_SCOPE_BANNER_KEY, _fazCurrentBannerSlug());
        _fazRef._fazSetInStore(_FAZ_SCOPE_LAW_KEY, _fazCurrentLaw());
        _fazRef._fazSetInStore(_FAZ_SCOPE_FP_KEY, _fazCurrentScopeFingerprint());
        _fazRef._fazSetInStore("consent", "no");
        // The signal created this record, not the visitor: they have not
        // answered the banner yet. _fazInitOperations() keeps showing it
        // until they do; _fazAcceptCookies() clears the flag.
        _fazRef._fazSetInStore("undecided", "1");
        // The record is new: what the request does not opt out of keeps its
        // pre-consent default instead of reading as denied from here on.
        _fazCarryHiddenCategoryDefaults(saleShareSlugs);
    }
    // Audit marker, mirroring the gpc:1 marker: the recorded state says WHY it
    // changed without a banner interaction.
    _fazRef._fazSetInStore("dnsmpi", "1");
    // Targeted overrides were cleared before this audit write so a stale
    // svc.<id>:yes cannot bypass the category opt-out.
    for (var r = 0; r < categories.length; r++) {
        if (saleShareSlugs.indexOf(categories[r].slug) === -1) continue;
        _fazRef._fazSetInStore(categories[r].slug, "no");
        _fazRemoveDeadCookies(categories[r]);
    }
    for (var j = 0; j < categories.length; j++) {
        if (_fazRef._fazGetFromStore(categories[j].slug) === "yes") {
            responseCategories.accepted.push(categories[j].slug);
        } else {
            responseCategories.rejected.push(categories[j].slug);
        }
    }
    _fazUnblock();
    _fazFireEvent(responseCategories);
    return true;
}

/**
 * Record an automatic opt-out in response to a GPC signal.
 *
 * Applies only the sale/sharing opt-out represented by GPC. It does not turn
 * the signal into blanket GDPR rejection and does not erase unrelated choices.
 * The choice is persisted with a `gpc:1` marker so the recorded state is
 * self-describing, and a normal consent event is fired so downstream
 * integrations react exactly as they would to a manual targeted withdrawal.
 *
 * @returns {boolean} Whether the stored state changed.
 */
function _fazApplyGpcOptOut() {
    var responseCategories = { accepted: [], rejected: [], action: "custom", gpc: true };
    var categories = _fazStore._categories || [];
    var saleShareSlugs = _fazHiddenSaleShareSlugs();
    var changed = _fazRef._fazGetFromStore("gpc") !== "1";

    for (var i = 0; i < categories.length; i++) {
        var category = categories[i];
        if (!category.isNecessary && !!category.ccpaDoNotSell) {
            saleShareSlugs.push(category.slug);
            if (_fazRef._fazGetFromStore(category.slug) !== "no") changed = true;
        }
    }

    // Clear only overrides belonging to sale/share categories. GPC must not
    // erase an unrelated functional preference; an unknown override is removed
    // fail-closed because it cannot be proven exempt. A service the visitor
    // explicitly accepted on its own blocked embed is the one exception (see
    // _fazIsGpcException); without honouring it here the init-time
    // re-application wipes the grant and the embed re-blocks on the next load.
    // _fazApplyDnsmpiOptOut deliberately does NOT pass the flag: a Do Not Sell
    // request is itself a later explicit act and keeps winning.
    if (_fazClearStoredServiceConsent(saleShareSlugs, true)) changed = true;

    // Every _fazSetInStore() call below rewrites the consent cookie, and a
    // rewrite re-issues it with `expires` = now + lifetime. This function runs
    // on EVERY page load of a GPC browser, so writing unconditionally turned
    // the configured lifetime (182 days under the GDPR family) into a sliding
    // window: a returning Brave visitor's day-0 consent was renewed on each
    // visit and never re-collected, while the same choice in a non-GPC browser
    // expired on schedule. Like _fazApplyDnsmpiOptOut(), the store is written
    // only when the signal actually changes something; the restore pass still
    // runs, and dead cookies of a denied sale/share category are still shredded.
    if (changed) {
        // First signal-driven action: create the strictly-necessary audit
        // record now, never before the signal is actually processed.
        if (!_fazRef._fazGetFromStore("action")) {
            _fazSetConsentID();
            _fazRef._fazSetInStore("action", "yes");
            _fazRef._fazSetInStore(_FAZ_SCOPE_BANNER_KEY, _fazCurrentBannerSlug());
            _fazRef._fazSetInStore(_FAZ_SCOPE_LAW_KEY, _fazCurrentLaw());
            _fazRef._fazSetInStore(_FAZ_SCOPE_FP_KEY, _fazCurrentScopeFingerprint());
            _fazRef._fazSetInStore("consent", "no");
            // The signal created this record, not the visitor: they have not
            // answered the banner yet. _fazInitOperations() keeps showing it
            // until they do; _fazAcceptCookies() clears the flag.
            _fazRef._fazSetInStore("undecided", "1");
            // As for a Do Not Sell request: see _fazCarryHiddenCategoryDefaults.
            _fazCarryHiddenCategoryDefaults(saleShareSlugs);
        }
        _fazRef._fazSetInStore("gpc", "1");
    }

    for (var j = 0; j < categories.length; j++) {
        var current = categories[j];
        if (saleShareSlugs.indexOf(current.slug) !== -1) {
            if (changed) _fazRef._fazSetInStore(current.slug, "no");
            _fazRemoveDeadCookies(current);
        }
        if (_fazRef._fazGetFromStore(current.slug) === "yes") responseCategories.accepted.push(current.slug);
        else responseCategories.rejected.push(current.slug);
    }

    // Vendor grants can represent advertising/sale processing, so the GPC
    // signal revokes them even though unrelated category choices are retained.
    // Written only when there is a grant left to revoke: the vendor cookie
    // carries its own `expires` and rewriting it on every load slid the same way.
    if (saleShareSlugs.length && (changed || _fazAnyVendorGranted())) _fazSaveVendorConsent("reject");

    _fazUnblock();
    if (changed) _fazFireEvent(responseCategories);
    return changed;
}

/**
 * Whether the fazVendorConsent cookie still grants at least one TCF vendor.
 *
 * @returns {boolean}
 */
function _fazAnyVendorGranted() {
    var granted = _fazReadVendorConsent();
    for (var id in granted) {
        if (Object.prototype.hasOwnProperty.call(granted, id) && granted[id] === true) return true;
    }
    return false;
}

function _fazPreviewEnabled() {
    let params = (new URL(document.location)).searchParams;
    return params.get("faz_preview") && params.get("faz_preview") === 'true';
}
function _fazToggleAriaExpandStatus(selector, forceDefault = null) {
    const element = _fazFindElement(selector);

    if (!element) return;

    if (element.classList.contains('faz-accordion-btn')) {
        const accordionItem = element.closest('.faz-accordion');
        if (accordionItem) {
            const accordionBody = accordionItem.querySelector('.faz-accordion-body');
            if (accordionBody) {
                // Generate unique ID for the accordion body if it doesn't have one
                let bodyId = accordionBody.id;
                if (!bodyId) {
                    bodyId = `fazDetailCategory${accordionItem.id.replace('fazDetailCategory', '')}Body`;
                    accordionBody.id = bodyId;
                }
                // Always set aria-controls - the relationship is permanent
                element.setAttribute("aria-controls", bodyId);
            }
        }
    }

    const currentExpanded = element.getAttribute("aria-expanded");
    const newExpandedValue = forceDefault || (currentExpanded === "true" ? "false" : "true");
    element.setAttribute("aria-expanded", newExpandedValue);
}
/**
 * Sets the initial state of the plugin.
 */
function _fazSetInitialState() {
    const responseCategories = _fazSeedInitialState();
    _fazUnblock();
    _fazFireEvent(responseCategories);
}

/**
 * Seed jurisdiction defaults in memory without executing any newly-allowed
 * scripts. This separation lets GPC apply its sale/share override first.
 *
 * @returns {{accepted: string[], rejected: string[], action: string}}
 */
function _fazSeedInitialState() {
    const activeLaw = _fazGetLaw();
    // Write only to the in-memory Map — do NOT call _fazSetInStore() here.
    // _fazSetInStore() serialises and writes fazcookie-consent on every call,
    // which would set a stable tracker (consentid) before the user takes any
    // action — a violation of ePrivacy Directive Art. 5(3). The cookie is
    // written for the first time only when the user clicks Accept / Reject
    // (inside _fazAcceptCookies via _fazSetInStore).
    _fazRef._fazConsentStore.set("consent", "no");
    const ccpaCheckBoxValue = _fazFindCheckBoxValue();
    // When a runtime geo ruleset is active (_runtimeGeo), the per-category
    // defaultConsent values are jurisdiction-authoritative: derive the
    // pre-consent state straight from them, independent of the binary law.
    // This is what keeps a denied-until-action category blocked on the very
    // first visit even when the shown banner is an opt-out (CCPA) banner —
    // otherwise the ccpa branch below would leave it "yes" until the visitor
    // ticks the opt-out box, and _fazUnblock() would run the blocked scripts.
    const runtimeGeo = !!(_fazStore && _fazStore._runtimeGeo);
    const responseCategories = { accepted: [], rejected: [], action: 'init' };
    for (const category of _fazStore._categories) {
        let valueToSet = "yes";
        // Only categories the ruleset actually NAMES are jurisdiction-authoritative
        // here. Custom categories absent from the ruleset fall through to the
        // effective-law branch below — matching the server's get_blocked_categories
        // split — so a custom category is never recorded "no" on the client while
        // the (opt-out) server runs it.
        if (runtimeGeo && category.defaultFromRuleset) {
            if (!category.isNecessary && !category.defaultConsent.gdpr) {
                valueToSet = "no";
            }
        } else if (
            (activeLaw === "gdpr" &&
                !category.isNecessary &&
                !category.defaultConsent[activeLaw]) ||
            (activeLaw === "ccpa" &&
                ccpaCheckBoxValue &&
                !category.defaultConsent.ccpa)
        ) {
            valueToSet = "no";
        }
        if (valueToSet === "no") responseCategories.rejected.push(category.slug);
        else responseCategories.accepted.push(category.slug);
        _fazRef._fazConsentStore.set(category.slug, valueToSet);
    }
    return responseCategories;
}

/**
 * Add a class based on the banner type and position. Eg: 'faz-banner-top'
 *
 * @returns {boolean}
 */
function _fazAddPositionClass() {
    const notice = _fazGetElementByTag('notice');
    if (!notice) return false;
    const container = notice.closest('.faz-consent-container');
    if (!container) return false;

    container.setAttribute("aria-label", _fazTranslate("privacy_region_label", "We value your privacy"));
    container.setAttribute("role", "region");

    const type = _fazStore._bannerConfig.settings.type;
    let position = _fazStore._bannerConfig.settings.position;
    let bannerType = type;
    if (bannerType === 'popup') {
        // Centered box: always center, no positional class needed beyond the type
        position = 'center';
    } else {
        // Banner + pushdown uses classic template (for pushdown expansion support).
        // The CSS position classes are .faz-classic-*, so match the class name.
        if (bannerType === 'banner' && _fazGetPtype() === 'pushdown') {
            bannerType = 'classic';
        }
        // Non-box types use simplified top/bottom positioning
        if (bannerType !== 'box') {
            position = position.startsWith('top') ? 'top' : 'bottom';
        }
    }
    const noticeClass = `faz-${bannerType}-${position}`;
    container.classList.add(noticeClass);

    // Soft cookie wall: inject a full-screen backdrop behind the banner
    if (_fazStore._bannerConfig.settings.softCookieWall) {
        _fazInjectCookieWall();
    }
    const revisitConsent = _fazGetElementByTag('revisit-consent');
    if (!revisitConsent) return false;
    const revisitPosition = 'faz-revisit-' + _fazStore._bannerConfig.config.revisitConsent.position;
    revisitConsent.classList.add(revisitPosition);

    const revisitBtn = revisitConsent.querySelector('.faz-btn-revisit');
    const revisitImg = revisitConsent.querySelector('.faz-btn-revisit img[src*="revisit"]:not(.faz-revisit-custom-image)');
    if (revisitImg) {
        const svgMarkup = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 50 50" fill="currentColor" aria-hidden="true">'
            + '<circle cx="23.5" cy="11.5" r="2.6"/><circle cx="27" cy="25" r="2.6"/>'
            + '<circle cx="14" cy="29.8" r="2.6"/><circle cx="14" cy="18.4" r="2.6"/>'
            + '<circle cx="20.9" cy="39" r="2.6"/><circle cx="36" cy="36.3" r="2.6"/>'
            + '<path d="M25.2,48.9c-12.6,0-23-9.8-23.8-22.4-.4-6.9,2.2-13.6,7.1-18.5C13.5,3.1,20.3.7,27.2,1.2c2.3.2,4.5.7,6.6,1.5.4.2.6.5.7.8s-.1.7-.4,1c-.7.6-1.2,1.5-1.2,2.5s.4,1.9,1.2,2.5c.2.2.4.5.4.7s0,.6-.3.8c-.5.6-.8,1.4-.8,2.1s.5,1.9,1.3,2.6c.3.2.4.5.4.8s-.2.6-.4.8c-.8.6-1.3,1.6-1.3,2.6,0,1.8,1.4,3.2,3.2,3.2h.1c.5,0,.9.3,1,.7.4,1.4,1.7,2.3,3,2.3s1.6-.3,2.3-.9c.3-.3.7-.4,1-.3s.6.4.7.7c.4,1.3,1.5,2.3,2.9,2.4.3,0,.6.2.8.4.2.2.3.5.2.8-2,11.3-11.9,19.5-23.4,19.5ZM25.3,3.2c-5.7,0-11.2,2.3-15.2,6.3-4.6,4.5-7,10.6-6.5,16.9.7,11.4,10.3,20.4,21.7,20.4s19-7,21.2-16.8c-1.3-.4-2.4-1.2-3-2.4-.8.4-1.6.6-2.6.6-2.1,0-3.9-1.3-4.8-3.1-2.7-.3-4.7-2.5-4.7-5.2s.4-2.5,1.3-3.4c-.8-.9-1.3-2.1-1.3-3.4s.3-1.9.8-2.7c-.8-.9-1.3-2.1-1.3-3.4s.3-2,.8-2.8c-1.5-.5-3-.8-4.6-.9-.6,0-1.2-.1-1.7-.1Z"/>'
            + '</svg>';
        const doc = new DOMParser().parseFromString(svgMarkup, 'image/svg+xml');
        const svg = doc.documentElement;
        if (revisitImg.parentNode) revisitImg.parentNode.replaceChild(document.importNode(svg, true), revisitImg);
    }
}

/**
 * Add a class based on the preference center type and position. Eg: 'faz-sidebar-left'
 *
 * @returns {boolean}
 */
function _fazAddPreferenceCenterClass() {
    const detail = _fazGetLaw() === 'ccpa' ? _fazGetElementByTag("optout-popup") : _fazGetElementByTag("detail");
    if (!detail) return false;
    const modal = detail.closest('.faz-modal');
    if (!modal) return false;
    if (_fazGetPtype() !== "pushdown" && _fazGetPtype() !== "popup") {
        const pType = _fazStore._bannerConfig.settings.preferenceCenterType;
        const modalClass = `faz-${pType}`;
        modal.classList.add(modalClass);
        // Sidebar needs a directional class for CSS positioning (faz-sidebar-left / faz-sidebar-right)
        if (pType === 'sidebar') {
            const pos = _fazStore._bannerConfig.settings.position || '';
            const dir = pos.includes('left') ? 'left' : 'right';
            modal.classList.add(`faz-sidebar-${dir}`);
        }
    }

    // Ensure ARIA attributes are always present on the preference center div
    const preferenceCenter = modal.querySelector('.faz-preference-center');
    _fazSetPreferenceCenterAccessibility(preferenceCenter);
}

/**
 * Resolve the visitor's preferred language from navigator.languages and
 * return the closest match in `available`. Mirrors the PHP logic in
 * faz_detect_browser_language() but runs client-side so full-page/CDN
 * caches cannot poison the choice. See GitHub issue #67.
 *
 * @param {string[]} available Selected plugin languages (e.g. ["en","it"]).
 * @param {Object}   langMap   Code normalization map (e.g. {"pt-pt":"pt"}).
 * @returns {string|null} Matched language or null if no match was found.
 */
function _fazResolveBrowserLanguage(available, langMap) {
    if (!Array.isArray(available) || available.length < 2) return null;
    if (typeof navigator === 'undefined') return null;
    var preferred = Array.isArray(navigator.languages) && navigator.languages.length
        ? navigator.languages
        : (navigator.language ? [navigator.language] : []);
    if (!preferred.length) return null;
    for (var i = 0; i < preferred.length; i++) {
        var match = _fazMatchLanguage(preferred[i], available, langMap);
        if (match) return match;
    }
    return null;
}

/**
 * The language in `available` that a language tag stands for: the exact
 * form first ("pt-br"), then ever shorter prefixes as in the RFC 4647 lookup
 * ("pt-BR-x-site" → "pt-br" → "pt"; "de-DE" → "de"). A prefix ending in a
 * singleton ("pt-br-x") is skipped: the singleton only introduces the
 * extension or private-use subtags after it. Accepts the WordPress locale
 * form too ("de_DE"). Same rules as the PHP faz_match_selected_language(),
 * so server and client pick the same translation.
 *
 * @param {string}   code      Language tag or locale.
 * @param {string[]} available Selected plugin languages.
 * @param {Object}   langMap   Code normalization map.
 * @returns {string|null}
 */
function _fazMatchLanguage(code, available, langMap) {
    var map = (langMap && typeof langMap === 'object') ? langMap : {};
    code = String(code || '').trim().toLowerCase().replace(/_/g, '-');
    if (!code || !Array.isArray(available)) return null;
    var parts = code.split('-');
    while (parts.length) {
        if (parts.length > 1 && parts[parts.length - 1].length === 1) {
            parts.pop();
            continue;
        }
        var candidate = parts.join('-');
        if (Object.prototype.hasOwnProperty.call(map, candidate)) candidate = map[candidate];
        if (available.indexOf(candidate) !== -1) return candidate;
        parts.pop();
    }
    return null;
}

/**
 * "Follow the page language" (#424): the page's own <html lang>, for sites
 * translated by a plugin the server does not detect (URL-prefix languages).
 * The attribute is part of the cached document, so reading it is as
 * cache-safe as the URL itself. An unconfigured tag uses the default
 * language. A missing tag leaves the server-rendered language in place.
 *
 * @param {string[]} available Selected plugin languages.
 * @param {Object}   langMap   Code normalization map.
 * @param {string}   defaultLanguage Fallback for an unconfigured page tag.
 * @returns {string|null}
 */
function _fazResolvePageLanguage(available, langMap, defaultLanguage) {
    if (!Array.isArray(available) || available.length < 2) return null;
    if (typeof document === 'undefined' || !document.documentElement) return null;
    var root = document.documentElement;
    var tag = root.getAttribute('lang') || root.getAttribute('xml:lang') || '';
    if (!tag) return null;
    return _fazMatchLanguage(tag, available, langMap) || defaultLanguage || null;
}

/**
 * The client-side banner language for the configured source: the page's
 * <html lang> when _languageDetection is "page", the browser otherwise.
 *
 * @param {string[]} available Selected plugin languages.
 * @param {Object}   langMap   Code normalization map.
 * @returns {string|null}
 */
function _fazResolveClientLanguage(available, langMap) {
    if (_fazIsPageLanguageMode()) {
        return _fazResolvePageLanguage(available, langMap, _fazStore._defaultLanguage);
    }
    return _fazResolveBrowserLanguage(available, langMap);
}

/**
 * Upper bound, in ms, of the page-language request: the one _fazInit() awaits
 * before mounting a notice that will be on screen
 * (_fazScheduleBannerWatchdog() adds it to its delay), and the one a reopen
 * waits for when the UI was mounted hidden (_fazLocalizeHiddenUi()).
 */
var _fazPageLanguageBudgetMs = 1500;

/**
 * Whether the banner follows the page's <html lang> (#424).
 *
 * @returns {boolean}
 */
function _fazIsPageLanguageMode() {
    return !!(_fazStore && _fazStore._languageDetection === 'page');
}

/**
 * Fetch the banner payload for a language from the REST endpoint.
 * Aborts after `timeoutMs` so a slow network never delays the banner.
 *
 * @param {string} endpoint Base URL of /faz/v1/banner/.
 * @param {string} lang     Target language code.
 * @param {number} timeoutMs Abort threshold in milliseconds.
 * @param {string} [cacheMode] fetch() cache mode. 'no-store' (default) for
 *     the jurisdiction lookup, whose answer is per visitor; 'default' lets the
 *     endpoint's own Cache-Control decide (public, max-age=300 when the banner
 *     is not country-dependent, no-store when it is).
 * @returns {Promise<Object|null>}
 */
async function _fazFetchBannerForLanguage(endpoint, lang, timeoutMs, cacheMode) {
    if (!endpoint || !lang) return null;
    var url = new URL(endpoint, window.location.href);
    var route = url.searchParams.get('rest_route');
    var suffix = '/' + encodeURIComponent(lang);
    if (route) {
        url.searchParams.set('rest_route', route.replace(/\/+$/, '') + suffix);
    } else {
        url.pathname = url.pathname.replace(/\/+$/, '') + suffix;
    }
    if (_fazStore && _fazStore._bannerSlug) {
        url.searchParams.set('banner', String(_fazStore._bannerSlug));
    }
    if (cacheMode === 'default') {
        // Keep a fresh page from reusing a translation cached before an edit.
        url.searchParams.set('template_generation', _fazStore._bannerTemplateGeneration || '0');
    }
    var controller = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    var timer;
    try {
        var request = fetch(url.href, {
            method: 'GET',
            credentials: 'same-origin',
            cache: cacheMode || 'no-store',
            headers: { 'Accept': 'application/json' },
            signal: controller ? controller.signal : undefined
        }).then(function (res) { return res.ok ? res.json() : null; });
        if (!(timeoutMs > 0)) return await request;
        // Bound both the response and its body, even if abort is unavailable
        // or a fetch wrapper ignores the signal.
        var deadline = new Promise(function (resolve) {
            timer = window.setTimeout(function () {
                resolve(null);
                if (controller) controller.abort();
            }, timeoutMs);
        });
        return await Promise.race([request, deadline]);
    } catch (err) {
        return null;
    } finally {
        if (timer !== undefined) window.clearTimeout(timer);
    }
}

/**
 * Swap the banner template HTML, shortCodes, categories and i18n strings
 * with the payload returned by the REST endpoint. Must run before
 * _fazRenderBanner() parses the template.
 *
 * The banner HTML is stored in the `<template id="fazBannerTemplate">`
 * element and originates from a wp_kses-sanitised PHP render, the same
 * contract as the server-initial render; _fazWriteBannerTemplate() writes it
 * in the form that element needs.
 *
 * @param {Object} payload Response body from /faz/v1/banner/{lang}.
 * @param {boolean} [translationOnly] Preserve the current page's consent configuration.
 */
function _fazApplyBannerPayload(payload, translationOnly) {
    if (!payload || typeof payload !== 'object') return;
    if (payload.language) _fazStore._language = payload.language;
    if (Array.isArray(payload.shortCodes)) _fazStore._shortCodes = payload.shortCodes;
    if (Array.isArray(payload.categories)) {
        // Preserve status/isSelected flags from the original _categories when
        // the REST payload does not provide them, so consent defaults are
        // not reset by a language swap.
        var original = Array.isArray(_fazStore._categories) ? _fazStore._categories : [];
        if (translationOnly) {
            var localized = new Map(payload.categories.filter(function (c) { return c && c.slug; })
                .map(function (c) { return [c.slug, c]; }));
            _fazStore._categories = original.map(function (c) {
                var copy = localized.get(c.slug);
                if (!copy) return c;
                return Object.assign({}, c, {
                    name: typeof copy.name === 'string' ? copy.name : c.name,
                    description: typeof copy.description === 'string' ? copy.description : c.description
                });
            });
        } else {
            var bySlug = {};
            original.forEach(function (c) { if (c && c.slug) bySlug[c.slug] = c; });
            _fazStore._categories = payload.categories.map(function (c) {
                var prev = (c && c.slug && bySlug[c.slug]) ? bySlug[c.slug] : {};
                return Object.assign({}, prev, c);
            });
        }
    }
    if (payload.i18n && typeof payload.i18n === 'object') {
        _fazStore._i18n = Object.assign({}, _fazStore._i18n || {}, payload.i18n);
    }
    // Properties of the language, so they follow it in both modes: the store
    // printed them for the server's language.
    if (typeof payload.rtl === 'boolean') _fazStore._rtl = payload.rtl;
    if (Array.isArray(payload.iabPurposes)) _fazStore._iabPurposes = payload.iabPurposes;
    if (!translationOnly) _fazApplyBannerConsentConfiguration(payload);
    if (typeof payload.html === 'string' && payload.html !== '') {
        var tpl = _fazFindBannerTemplate();
        if (tpl) _fazWriteBannerTemplate(tpl, payload.html);
    }
    if (typeof payload.styles === 'string' && payload.styles !== '') {
        var style = document.getElementById('faz-jurisdiction-bootstrap-styles');
        if (!style) {
            style = document.createElement('style');
            style.id = 'faz-jurisdiction-bootstrap-styles';
            style.setAttribute('data-no-optimize', '1');
            style.setAttribute('data-noptimize', '1');
            (document.head || document.documentElement).appendChild(style);
        }
        style.textContent = payload.styles;
    }
}

function _fazApplyBannerConsentConfiguration(payload) {
    if (payload.bannerSlug) {
        _fazStore._bannerSlug = String(payload.bannerSlug);
    }
    if (payload.activeLaw) {
        _fazStore._activeLaw = String(payload.activeLaw);
    }
    if (payload.bannerConfig && typeof payload.bannerConfig === 'object') {
        _fazStore._bannerConfig = payload.bannerConfig;
    }
    if (Array.isArray(payload.tags)) {
        _fazStore._tags = payload.tags;
    }
    if (typeof payload.siteScopeBound === "boolean") _fazStore._siteScopeBound = payload.siteScopeBound;
    if (payload.scopeFingerprint) {
        _fazStore._scopeFingerprint = String(payload.scopeFingerprint);
    }
    if (payload.consentExpiry) {
        var expiry = parseInt(payload.consentExpiry, 10);
        if (!isNaN(expiry) && expiry > 0) _fazStore._expiry = expiry;
    }
    if (Array.isArray(payload.hiddenCategories)) _fazStore._hiddenCategories = payload.hiddenCategories;
    if (typeof payload.runtimeGeo !== 'undefined') {
        _fazStore._runtimeGeo = !!payload.runtimeGeo;
    }
    if (typeof payload.gpcNoticeOnly === 'boolean') _fazStore._gpcNoticeOnly = payload.gpcNoticeOnly;
    // The WP Consent API verdict travels with the banner it belongs to:
    // wca.js reads _wpConsentType from this store, and a strict cached shell
    // shipped 'optin' even when the live payload resolves a CCPA banner.
    if (payload.wpConsentType === 'optin' || payload.wpConsentType === 'optout') {
        _fazStore._wpConsentType = payload.wpConsentType;
    }
}

/**
 * Resolve the live jurisdiction before mounting a cached strict shell.
 *
 * The page-cache response is deliberately visitor-invariant and contains only
 * the most-protective GDPR ruleset with every optional resource inert. This
 * no-store request is the first operation allowed to replace that state. A
 * timeout, network error or malformed payload leaves the strict shell intact.
 *
 * @returns {Promise<boolean>} true when a live payload was applied.
 */
async function _fazBootstrapJurisdiction() {
    // Order matters: _fazStore may be null, and the endpoint branch below WRITES
    // to it, so the existence check has to come first and on its own.
    if (!_fazStore || !_fazStore._geoBootstrap) return false;
    if (!_fazStore._bannerEndpoint) {
        // There is no endpoint to ask — a "disable REST API" plugin filtered
        // `rest_url()` to empty, or a `faz_store_data` filter dropped the key.
        // Returning without a verdict would be the worst outcome available:
        // _fazGeoBootstrapPending() only ever clears through the two writes in
        // this function, so the gate would stay pending for the life of the
        // page and keep EVERY non-necessary category blocked — the visitor
        // clicks Accept, the consent is recorded, and nothing is ever
        // unblocked. Resolve to the same defined fail-closed state the network
        // failure path uses: the cached strict shell stays authoritative, but
        // consent can actually flow. Invalidate a cookie issued for another
        // banner/law first, for the same reason as the fallback below.
        if (_fazHasConsentCookie && _fazConsentScopeChanged()) {
            _fazInvalidateStoredConsent();
        }
        _fazStore._geoBootstrapResolved = 'strict-fallback';
        try { window._fazGeoBootstrapResolved = 'strict-fallback'; } catch (e) { /* noop */ }
        return false;
    }

    var lang = _fazStore._language || _fazStore._defaultLanguage || 'en';
    if (_fazStore._browserDetect) {
        var available = Array.isArray(_fazStore._availableLanguages) ? _fazStore._availableLanguages : [];
        var langMap = (_fazStore._languageMap && typeof _fazStore._languageMap === 'object')
            ? _fazStore._languageMap
            : {};
        var detected = _fazResolveClientLanguage(available, langMap);
        if (detected) lang = detected;
    }

    var timeout = parseInt(_fazStore._geoBootstrapTimeout, 10);
    if (isNaN(timeout) || timeout < 250) timeout = 1500;
    try {
        var payload = await _fazFetchBannerForLanguage(_fazStore._bannerEndpoint, lang, timeout);
        if (payload && payload.bannerConfig && payload.activeLaw && Array.isArray(payload.categories)) {
            _fazApplyBannerPayload(payload);
            // Scope validation is intentionally deferred from module startup:
            // it must compare the cookie with this live banner/law, never with
            // the cached strict placeholder. Keep the pending gate active until
            // reconciliation completes so a stale grant cannot release a
            // tracker in the middle of this synchronous transition.
            if (_fazHasConsentCookie && _fazConsentScopeChanged()) {
                _fazInvalidateStoredConsent();
            }
            _fazStore._geoBootstrapResolved = 'live';
            try { window._fazGeoBootstrapResolved = 'live'; } catch (e) { /* noop */ }
            return true;
        }
    } catch (err) {
        // Fail closed below.
    }
    // The live lookup failed, so the strict shell becomes authoritative. A
    // consent issued for another banner/law must be invalidated before the
    // pending gate drops; otherwise a stale opt-out grant could survive the
    // fallback and unblock under a GDPR page.
    if (_fazHasConsentCookie && _fazConsentScopeChanged()) {
        _fazInvalidateStoredConsent();
    }
    _fazStore._geoBootstrapResolved = 'strict-fallback';
    try { window._fazGeoBootstrapResolved = 'strict-fallback'; } catch (e) { /* noop */ }
    return false;
}

/**
 * The language the client should request a banner payload for, or null when
 * detection is off, fewer than two languages are selected, the mounted
 * language already matches, or there is no endpoint to ask.
 *
 * @returns {string|null}
 */
function _fazClientLanguageToFetch() {
    // wp_localize_script stringifies booleans: true becomes "1", false
    // becomes "". Treat the field as a truthy flag so the JS works with
    // whatever wire format ends up in the page.
    if (!_fazStore || !_fazStore._browserDetect) return null;
    if (_fazIsPageLanguageMode() && typeof _fazStore._bannerTemplateGeneration !== 'string') return null;
    var available = Array.isArray(_fazStore._availableLanguages) ? _fazStore._availableLanguages : [];
    if (available.length < 2) return null;
    var langMap = (_fazStore._languageMap && typeof _fazStore._languageMap === 'object') ? _fazStore._languageMap : {};
    var detected = _fazResolveClientLanguage(available, langMap);
    if (!detected || detected === _fazStore._language) return null;
    if (!_fazStore._bannerEndpoint) return null;
    return detected;
}

/**
 * Run client-side language detection when the server could not reliably
 * pick a language (no URL-based multilingual plugin), from the browser or,
 * in "follow the page language" mode, from <html lang>. If the detected
 * language differs from the server-rendered default, fetch the matching
 * banner payload and apply it to the store and template.
 *
 * Bounded by `timeoutMs` so the banner is never delayed indefinitely.
 *
 * @param {number} timeoutMs Maximum request time in milliseconds.
 * @param {string} [cacheMode] fetch() cache mode, see _fazFetchBannerForLanguage().
 * @returns {Promise<boolean>} true when the payload was applied.
 */
async function _fazMaybeSwapLanguage(timeoutMs = 4000, cacheMode) {
    var detected = _fazClientLanguageToFetch();
    if (!detected) return false;
    try {
        var payload = await _fazFetchBannerForLanguage(_fazStore._bannerEndpoint, detected, timeoutMs, cacheMode);
        var pageLanguage = _fazIsPageLanguageMode();
        if (payload && (!pageLanguage || _fazPageLanguagePayloadMatches(payload, detected))) {
            _fazApplyBannerPayload(payload, pageLanguage);
            return true;
        }
    } catch (err) {
        // Keep the server-rendered language if the swap fails.
    }
    return false;
}

/**
 * Page-language localization of a UI that was mounted hidden (#424).
 *
 * A visitor with a stored decision has nothing on screen at load, so
 * _fazInit() does not hold _fazInitOperations() — and the unblock of what they
 * consented to — behind the page-language request. It mounts the server's
 * language, arms this state, and the request runs off the critical path:
 * once in the background right after init (the revisit widget's tooltip and
 * accessible name are template text too, and the request is the HTTP-cached
 * one the pre-mount path would have made), and every reopen route waits for
 * that same request before revealing anything.
 *
 * state: 'off' (never armed: browser mode, geo bootstrap, pre-mount path),
 * 'armed', 'pending' (the one request in flight), 'done' (one attempt per
 * page load, as for the pre-mount request). queued: the reopen to run when
 * the request settles; the latest click wins, so clicks do not stack.
 */
var _fazHiddenUiLocale = { state: 'off', queued: null, clickTimer: null, busyControl: null, trigger: null, triggerInRevisit: false };

/**
 * How long, in ms, a reopen waits for the page-language request before it
 * opens the UI in the server's language anyway. The request itself may take up
 * to _fazPageLanguageBudgetMs; a click is not left unanswered that long. A
 * late answer then finds the UI open and changes nothing (see
 * _fazHiddenUiIsRebuildable()).
 */
var _fazHiddenUiClickWaitMs = 600;

/**
 * Show that a reopen is waiting: aria-busy on the revisit control and a
 * progress cursor on the page (the click may come from a shortcode button or a
 * placeholder, not only the widget). Restores the page's own cursor after.
 *
 * @param {boolean} busy
 */
function _fazSetReopenBusy(busy) {
    var state = _fazHiddenUiLocale;
    var root = document.documentElement;
    if (busy) {
        var control = typeof _fazGetRevisitButton === 'function' ? _fazGetRevisitButton() : null;
        if (control && control !== state.busyControl) {
            if (state.busyControl) state.busyControl.removeAttribute('aria-busy');
            control.setAttribute('aria-busy', 'true');
            state.busyControl = control;
        }
        if (root && !root.hasAttribute('data-faz-busy')) {
            root.setAttribute('data-faz-busy', root.style.cursor || '');
            root.style.cursor = 'progress';
        }
        return;
    }
    // The node that was marked, visible or not: a widget hidden while the
    // click waited (a withdrawal control came into view) must not come back
    // still announcing that it is busy.
    if (state.busyControl) {
        state.busyControl.removeAttribute('aria-busy');
        state.busyControl = null;
    }
    if (root && root.hasAttribute('data-faz-busy')) {
        root.style.cursor = root.getAttribute('data-faz-busy');
        root.removeAttribute('data-faz-busy');
    }
}

/**
 * Run the queued reopen now, once: the request settled, or the click has
 * waited _fazHiddenUiClickWaitMs.
 */
function _fazRunQueuedReopen() {
    var state = _fazHiddenUiLocale;
    if (state.clickTimer) {
        window.clearTimeout(state.clickTimer);
        state.clickTimer = null;
    }
    var queued = state.queued;
    var trigger = state.trigger;
    var triggerInRevisit = state.triggerInRevisit;
    state.queued = null;
    state.trigger = null;
    state.triggerInRevisit = false;
    _fazSetReopenBusy(false);
    if (queued) {
        // The opened panel records the focused element as the one to return
        // to on close. The visitor may have tabbed away while the click
        // waited, and a rebuild may have replaced the widget they pressed:
        // give focus back to the control that asked, or to its rebuilt twin.
        var target = trigger && trigger.isConnected ? trigger : (triggerInRevisit ? _fazGetRevisitButton() : null);
        if (target && document.activeElement !== target && typeof target.focus === 'function') {
            try { target.focus(); } catch (err) { /* not focusable any more */ }
        }
        try { queued(); } catch (err) { console.error(err); }
    }
}

/**
 * Whether the consent UI is mounted, fully hidden and stays that way by
 * itself: a visitor with a stored decision, or one whose role keeps the
 * notice closed (no decision needed for that). The only state in which it
 * can be rebuilt unseen.
 *
 * @returns {boolean}
 */
function _fazHiddenUiIsRebuildable() {
    if (!_fazRef._fazGetFromStore('action') && !_fazNoticeHiddenForRole()) return false;
    if (!Array.isArray(_fazRenderedNodes) || !_fazRenderedNodes.length || !_fazFindBannerTemplate()) return false;
    var banner = _fazGetBanner();
    if (!banner || !banner.classList.contains('faz-hide')) return false;
    if (banner.classList.contains('faz-consent-bar-expand')) return false;
    if (document.querySelector('.faz-modal.faz-modal-open')) return false;
    return true;
}

/**
 * A translation must belong to the same template generation and consent
 * scope as the page, whether it will be mounted now or rebuilt later.
 *
 * @param {Object|null} payload Response body from /faz/v1/banner/{lang}.
 * @param {string} language Requested banner language.
 * @returns {boolean}
 */
function _fazPageLanguagePayloadMatches(payload, language) {
    if (!payload || typeof payload !== 'object') return false;
    if (payload.language !== language ||
        payload.templateGeneration !== _fazStore._bannerTemplateGeneration ||
        payload.bannerSlug !== _fazCurrentBannerSlug() ||
        payload.activeLaw !== _fazCurrentLaw() ||
        payload.scopeFingerprint !== _fazCurrentScopeFingerprint()) return false;
    if (typeof payload.html !== 'string' || payload.html === '') return false;
    var doc = new DOMParser().parseFromString(payload.html, 'text/html');
    return !!doc.querySelector('[data-faz-tag="notice"]');
}

/**
 * Rebuild the hidden consent UI from the (already swapped) template, leaving
 * everything but its language as it was: the notice stays hidden, the revisit
 * widget keeps its visibility, the toggles are drawn from the stored consent
 * by the same _fazRenderBanner() helpers that drew them at init. Nothing here
 * seeds or writes consent, fires a consent event, or unblocks/blocks anything.
 *
 * The old nodes go first: nothing is on screen to flicker, and it leaves no
 * moment with two banners, two sets of ids or two sets of listeners.
 */
function _fazRebuildHiddenUi() {
    var oldNodes = _fazRenderedNodes.slice();
    var oldRevisit = _fazGetRevisit();
    var revisitShown = !!oldRevisit && !oldRevisit.classList.contains('faz-revisit-hide');
    var focusInRevisit = !!(oldRevisit && document.activeElement && oldRevisit.contains(document.activeElement));
    var hoverReady = oldNodes.some(function (n) {
        return n && n.nodeType === 1 && n.classList.contains('faz-hover-ready');
    });
    oldNodes.forEach(function (n) {
        if (n && n.parentNode) n.parentNode.removeChild(n);
    });
    ['_bannerTriggerElement', '_prefTriggerElement'].forEach(function (key) {
        var el = _fazStore[key];
        if (el && el.isConnected === false) _fazStore[key] = null;
    });
    _fazRenderBanner();
    // What _fazInitOperations() runs after its own render.
    [_fazAttachShortCodeStyles, _fazSetShowMoreLess].forEach(function (fn) {
        try { fn(); } catch (e) { console.error('[FAZ] banner render step failed:', e); }
    });
    if (hoverReady) {
        _fazRenderedNodes.forEach(function (n) {
            if (n && n.nodeType === 1) n.classList.add('faz-hover-ready');
        });
    }
    // Back to the state the old nodes were in. _fazRenderBanner() re-injects
    // the soft cookie wall, which _fazRemoveBanner() had taken away at init.
    _fazHideBanner();
    _fazRemoveCookieWall();
    if (revisitShown) _fazShowRevisit();
    else _fazHideRevisit();
    if (focusInRevisit) {
        var control = _fazGetRevisitButton();
        if (control) control.focus();
    }
}

/**
 * Start the one page-language request for a hidden UI, if it is armed.
 * On a usable payload, and only while the UI is still hidden, apply it and
 * rebuild; on anything else the server language stays. Then run the queued
 * reopen. A no-op in every other state.
 */
async function _fazLocalizeHiddenUi() {
    var state = _fazHiddenUiLocale;
    if (state.state !== 'armed') return;
    state.state = 'pending';
    try {
        var lang = _fazClientLanguageToFetch();
        if (lang) {
            var payload = await _fazFetchBannerForLanguage(_fazStore._bannerEndpoint, lang, _fazPageLanguageBudgetMs, 'default');
            if (_fazHiddenUiIsRebuildable() && _fazPageLanguagePayloadMatches(payload, lang)) {
                _fazApplyBannerPayload(payload, true);
                _fazRebuildHiddenUi();
            }
        }
    } catch (err) {
        console.error(err);
    } finally {
        state.state = 'done';
        if (_fazStore && typeof _fazStore === 'object') _fazStore._swapResolved = true;
        _fazRunQueuedReopen();
    }
}

/**
 * Run a reopen (revisit widget, [faz_cookie_settings] trigger, …) once the
 * hidden UI is in the page language. Synchronous unless the page-language
 * request of a stored-decision visitor is still due or in flight AND the UI
 * is hidden; then the reopen runs when that request settles, in the page
 * language on success and in the server language on failure or timeout.
 *
 * @param {Function} reopen The normal reopen path.
 * @param {Element} [control] The control the listener identified, if any; a
 *     call without one (window.revisitFazConsent()) uses the focused element.
 */
function _fazWhenHiddenUiLocalized(reopen, control) {
    var state = _fazHiddenUiLocale;
    // Before the first mount (_fazInit() waiting for the page-language
    // request) there is no UI to open yet: keep the request and run it once
    // the notice is mounted, translated or not (see _fazPreMountWaiting).
    if (_fazPreMountWaiting) {
        _fazQueueReopen(state, reopen, control);
        _fazSetReopenBusy(true);
        return;
    }
    if ((state.state !== 'armed' && state.state !== 'pending') || !_fazHiddenUiIsRebuildable()) {
        reopen();
        return;
    }
    // The latest click wins; the wait is measured from the first one.
    var firstClick = !state.queued;
    _fazQueueReopen(state, reopen, control);
    _fazSetReopenBusy(true);
    if (firstClick) {
        state.clickTimer = window.setTimeout(_fazRunQueuedReopen, _fazHiddenUiClickWaitMs);
    }
    _fazLocalizeHiddenUi();
}

/**
 * Queue a reopen and remember who asked for it: the control the listener
 * identified, or else the focused element. The latest request wins.
 */
function _fazQueueReopen(state, reopen, control) {
    state.queued = reopen;
    var active = control && control.nodeType === 1 ? control : document.activeElement;
    state.trigger = active && active !== document.body && active !== document.documentElement ? active : null;
    var revisit = _fazGetRevisit();
    state.triggerInRevisit = !!(state.trigger && revisit && revisit.contains(state.trigger));
}

/**
 * True while _fazInit() waits for the page-language request before the first
 * mount (#424). Reopen triggers that live in the page ([faz_cookie_settings])
 * are bound before that wait, so a click during it is kept and run after the
 * mount instead of being lost.
 */
var _fazPreMountWaiting = false;

/**
 * Initialize the plugin operations.
 */
async function _fazInit() {
    try {
        // Arm the fail-open watchdog FIRST: if any init step below throws, the
        // catch aborts the rest of init, so a watchdog scheduled at the end would
        // never run and a banner that failed to paint would stay hidden (a
        // missing consent prompt). Scheduling it up-front guarantees the
        // timer exists even for a partially-failed init. #134/#146.
        _fazScheduleBannerWatchdog();
        // Start applying the non-blocking banner stylesheet now, so it is
        // usually in place by the time the banner renders.
        _fazWhenBannerCssReady(function () {});
        _fazRunDeadCookieCleanup();
        // A cacheable runtime page is a strict shell, not the visitor's final
        // banner. Resolve the live no-store payload BEFORE mounting UI or
        // calling _fazSetInitialState()/_fazUnblock(). On failure the await is
        // bounded and the existing strict shell becomes the visible fallback.
        if (_fazStore && _fazStore._geoBootstrap) {
            await _fazBootstrapJurisdiction();
        }
        var pageLanguage = _fazIsPageLanguageMode();
        var localizeHiddenUi = false;
        var preMountQueued = false;
        if (pageLanguage && !_fazStore._geoBootstrap && _fazFindBannerTemplate()) {
            if (_fazStore._adminBannerTest || _fazNoticeShownOnLoad()) {
                // The notice is about to be on screen: localize the template
                // before mounting it. Nothing is unblocked for this visitor
                // yet (no decision, or one _fazInitOperations() is about to
                // discard or re-offer), and the wait applies only on a page
                // whose <html lang> differs from the server's language (Cache
                // Compatibility Mode, or a plugin that rewrites the
                // attribute). The request goes through the browser's HTTP
                // cache for the current template generation, when the
                // endpoint marks the response cacheable.
                // A stored record's grants stay held until it is reconciled
                // (see _fazPreMountHold).
                _fazPreMountHold = !!_fazRef._fazGetFromStore('action');
                _fazPreMountWaiting = true;
                // Bound now, not after the mount: a click on an in-page
                // settings button or consent block during the wait is
                // queued, not lost.
                _fazRegisterShortcodeTriggers();
                _fazRegisterConsentTriggers();
                try {
                    await _fazMaybeSwapLanguage(_fazPageLanguageBudgetMs, 'default');
                } finally {
                    _fazPreMountHold = false;
                    _fazPreMountWaiting = false;
                }
                preMountQueued = true;
            } else {
                // A stored decision keeps the notice hidden. Holding
                // _fazInitOperations() here would delay the unblock of what
                // the visitor consented to for a UI nobody is looking at, so
                // mount the server's language now and localize the hidden UI
                // off the critical path. See _fazHiddenUiLocale.
                localizeHiddenUi = true;
            }
        }
        _fazInitOperations();
        // The administrator explicitly asked to inspect the real visitor
        // banner. Reopen only its UI after normal consent/GPC reconciliation;
        // never clear the cookie, seed new defaults or relax enforcement.
        if (_fazStore && _fazStore._adminBannerTest) _fazShowBanner();
        // A reopen asked for while the first mount waited runs now.
        if (preMountQueued && _fazHiddenUiLocale.queued) _fazRunQueuedReopen();
        if (localizeHiddenUi) {
            _fazHiddenUiLocale.state = 'armed';
            _fazLocalizeHiddenUi();
        }
        // Second pass, intentionally not redundant with the pre-paint one at the
        // top: _fazInitOperations() restores server-allowed services (svc.*:yes)
        // and can unblock iframes that immediately set cookies, so re-run the
        // (idempotent, removal-only) cleanup to shred anything written for a
        // still-denied category/service before the scheduled sweep would.
        _fazRunDeadCookieCleanup();
        _fazWatchBannerElement();
        // Opt-in anti-adblock resilience: keep a legally required consent
        // notice visible if an ad-block cosmetic filter list hides it. No-op
        // unless the server emitted _adblockResilience (default off). #adblock
        _fazScheduleAdblockGuard();
        _fazScheduleDeadCookieCleanup();
        // Browser language swap is a progressive enhancement applied AFTER paint, and
        // only when the first-visit banner is actually on screen. Returning / GPC
        // visitors have no visible banner to re-localize, so they skip the fetch
        // entirely.
        try {
            var _fazBannerEl = _fazGetBanner();
            if (!pageLanguage && !_fazStore._geoBootstrap && _fazBannerEl && !_fazBannerEl.classList.contains('faz-hide')) {
                var _fazSwapped = await _fazMaybeSwapLanguage();
                // Re-validate AFTER the await: the banner is fully interactive
                // while the swap fetch is in flight, so the visitor may have
                // clicked Accept/Reject during that window. _fazAcceptCookies()
                // records the action and hides the banner; re-rendering now would
                // re-show the dismissed banner and reset the in-memory consent
                // store to defaults. Only re-localize when no choice was made and
                // the banner is still on screen.
                var _fazBannerNow = _fazGetBanner();
                if (
                    _fazSwapped &&
                    !_fazRef._fazGetFromStore('action') &&
                    _fazBannerNow &&
                    !_fazBannerNow.classList.contains('faz-hide')
                ) {
                    _fazReRenderVisibleBanner();
                }
            }
        } finally {
            // Deterministic marker so tests can wait for the client-side
            // language-swap decision instead of sleeping on a fixed timeout.
            // While the hidden-UI request is in flight the decision is not
            // made yet; _fazLocalizeHiddenUi() sets the marker when it is.
            if (_fazStore && typeof _fazStore === 'object' && _fazHiddenUiLocale.state !== 'pending') {
                _fazStore._swapResolved = true;
            }
        }
    } catch (err) {
        console.error(err);
    }
}

function _fazRunDeadCookieCleanup() {
    // While the jurisdiction (or the page-language request) is unresolved,
    // _fazIsCategoryToBeBlocked() reads every optional category as blocked.
    // That is a hold on a stored grant, not a verdict on it, and deleting a
    // cookie cannot be undone the way a parked script can be released: run
    // here, the pass removed a consenting visitor's _ga / _ga_<id> on every
    // page load, and Google Analytics started a new client and session each
    // time. Nothing optional runs during the hold, and _fazInit() repeats the
    // cleanup right after _fazInitOperations() has reconciled the record.
    if (_fazGeoBootstrapPending()) return;
    _fazRemoveAllDeadCookies();
    _fazCleanupRevokedCookies();
}

/**
 * Fail-open watchdog: a banner that never appears is a missing consent prompt
 * (a GDPR violation), strictly worse than one shown a beat late. After init has
 * had time to settle (incl. the language-swap await), force the anti-FOUC gate
 * open and, if the visitor has made NO choice yet and the banner is still
 * hidden, reveal it. Defends against a partial init, an exception in a
 * downstream decorator, or a CSS optimizer (LiteSpeed/WP Rocket/Autoptimize)
 * that hoisted/stripped the inline reveal rule. Never suppresses a banner that
 * should stay hidden (it only ever reveals), and never re-shows one the visitor
 * already dismissed (gated on the recorded `action`). The watchdog itself never
 * throws. #auto-show-hardening
 */
function _fazScheduleBannerWatchdog() {
    // The net has to outlive the await it is protecting. _fazInit() arms this
    // timer BEFORE awaiting _fazBootstrapJurisdiction(), whose budget is
    // publisher-tunable up to 5000ms via `faz_geo_bootstrap_timeout_ms` (PHP
    // clamp in class-frontend.php). A bare 2500ms constant fires while that
    // await is still pending on any install that raised the timeout, spending
    // the watchdog before _fazInitOperations() has even started — exactly the
    // step it exists to guard. Derive the delay from the same budget instead.
    // Non-bootstrap pages keep the original 2500ms unchanged.
    var _fazWatchdogDelay = 2500;
    if (_fazStore && !_fazStore._geoBootstrap && _fazIsPageLanguageMode()) {
        // Same reasoning for the page-language request _fazInit() awaits
        // before mounting (#424): a 2500ms net would be spent while the banner
        // is not even in the DOM yet.
        _fazWatchdogDelay = Math.max(2500, _fazPageLanguageBudgetMs + _fazBannerCssWaitMs + 1000);
    }
    if (_fazStore && _fazStore._geoBootstrap) {
        // Mirror the parse/clamp _fazBootstrapJurisdiction() applies, so the
        // two never disagree about how long the await can actually run.
        var _fazBootstrapBudget = parseInt(_fazStore._geoBootstrapTimeout, 10);
        if (isNaN(_fazBootstrapBudget) || _fazBootstrapBudget < 250) _fazBootstrapBudget = 1500;
        // Rendering starts after the bootstrap, and can then wait for CSS.
        _fazWatchdogDelay = Math.max(2500, _fazBootstrapBudget + _fazBannerCssWaitMs + 1000);
    }
    window.setTimeout(function () {
        try {
            // Always lift the anti-FOUC gate — purely reveals, never hides.
            if (!document.documentElement.classList.contains('faz-ready')) {
                document.documentElement.classList.add('faz-ready');
            }
            // No consent choice recorded → the first-visit banner must be visible.
            if (!_fazRef._fazGetFromStore('action')) {
                var notice = _fazGetBanner();
                if (notice && notice.classList.contains('faz-hide')) {
                    _fazOfferBanner();
                }
            }
        } catch (e) {
            /* a watchdog must never break the page */
        }
    }, _fazWatchdogDelay);
}

// Belt-and-suspenders against a Rocket-Loader double-init (already guarded by
// window.fazcookie._fazInitDone): ensure the anti-adblock timer is armed at
// most once per page.
var _fazAdblockGuardScheduled = false;

/**
 * Opt-in anti-adblock banner resilience (COMPLIANCE: resilience, not
 * circumvention). Some ad-block cosmetic filter lists (e.g. EasyList Cookie)
 * inject `##[class*=consent]` / `##[id*=cookie]` rules that hide any element
 * whose class/id contains "cookie"/"consent" — which matches FAZ's own
 * `.faz-consent-container` / `#faz-consent`, suppressing a LEGALLY REQUIRED
 * notice. When the admin enables the safeguard, we schedule a SHORT BOUNDED
 * SERIES of deferred checks, each of which re-asserts the banner container's
 * visibility if (and only if) an external rule has hidden it.
 *
 * A series rather than the single check this started as, because one timer only
 * ever meets a list that is already applied by first paint; one arriving later
 * — the mobile case in #253 — was never seen at all. Still deliberately
 * bounded — not a loop and not a
 * MutationObserver war with the filter list: it keeps the behaviour
 * transparent, CPU-cheap, and squarely on the "keep a mandatory notice
 * visible" side rather than "defeat a privacy tool". It never forces
 * interaction, never injects an overlay/cookie wall, and never touches consent
 * state or script blocking. Gated on _fazStore._adblockResilience (emitted
 * server-side only when the toggle is on), so default-off installs are
 * byte-identical and this returns immediately. #adblock
 */
function _fazScheduleAdblockGuard() {
    try {
        if (_fazAdblockGuardScheduled) return;
        if (!_fazStore || !_fazStore._adblockResilience) return;
        _fazAdblockGuardScheduled = true;
        // A fixed, short list of deferred checks rather than the single 1200ms
        // one this started as. 1200ms is right for a filter list that is already
        // applied by first paint, and it is still the first entry — but it is
        // NOT when every list lands. On mobile, on a slow page, a cosmetic rule
        // can arrive seconds after load; measured against an EasyList-Cookie
        // style `.faz-consent-container{display:none!important}` injected after
        // the single check had run, the banner stayed hidden for good (#253).
        //
        // Still bounded and still no MutationObserver: four timers, the last at
        // 8s, then it stops for the life of the page. Each call is the same
        // idempotent no-op when the banner is visible, when the visitor has
        // decided, or when FAZ hid the banner itself — so the extra checks cost
        // a getComputedStyle each and can never re-show a dismissed notice.
        [1200, 3000, 5000, 8000].forEach(function (delay) {
            window.setTimeout(_fazAdblockResilienceCheck, delay);
        });
    } catch (e) {
        /* a guard must never break the page */
    }
}

/**
 * The deferred decision + re-assert for _fazScheduleAdblockGuard(). Exposed so
 * the jsdom unit test can call it directly. Fully try/catch wrapped — a guard
 * must never throw. Bails (no-op) when: the safeguard is off; the visitor has
 * already accepted/rejected/dismissed (respects the decision — never re-shows a
 * banner the visitor decided on); the banner is not on the page; the container
 * carries FAZ's own `.faz-hide` (we only ever counter an EXTERNAL rule, never
 * FAZ's own suppression for returning/geo/PMP-exempt/empty-template visitors);
 * or getComputedStyle reports the container as visible.
 *
 * When an external rule has hidden the container (display:none — the common
 * EasyList Cookie form — or visibility:hidden or opacity:0), it re-asserts with
 * inline `!important` props, which beat an author-stylesheet `!important` rule
 * (including the filter's injected sheet). `display:block` is the correct
 * restore value: the container's natural display is block in all template
 * variants, so this does not disturb the inner `.faz-consent-bar` flex layout.
 */
function _fazAdblockResilienceCheck() {
    try {
        if (!_fazStore || !_fazStore._adblockResilience) return;
        // Respect an existing decision — never re-show a dismissed banner.
        if (_fazRef._fazGetFromStore('action')) return;
        var notice = _fazGetBanner();
        if (!notice) return;
        // Never fight FAZ's own hidden state (returning visitor, geo no-banner,
        // PMP-exempt, empty template) — only ever counter an external rule.
        if (notice.classList.contains('faz-hide')) return;
        if (typeof window.getComputedStyle !== 'function') return;
        var cs = window.getComputedStyle(notice);
        if (!cs) return;
        var hidden = cs.display === 'none' ||
            cs.visibility === 'hidden' ||
            parseFloat(cs.opacity) === 0;
        if (!hidden) return;
        // Inline !important beats the filter's injected author-stylesheet rule.
        notice.style.setProperty('display', 'block', 'important');
        notice.style.setProperty('visibility', 'visible', 'important');
        notice.style.setProperty('opacity', '1', 'important');
        if (notice.dataset) {
            notice.dataset.fazReasserted = '1';
        }
    } catch (e) {
        /* a guard must never break the page */
    }
}

/**
 * Remove the inline props _fazAdblockResilienceCheck() may have set, so a later
 * dismissal (accept/reject/close) can still hide the banner. Without this, the
 * inline `display:block!important` would override `.faz-hide {display:none}`
 * and the banner would stay on screen after the visitor decided. Called at the
 * top of BOTH container-hide paths (_fazHideBanner and _fazToggleBanner) — the
 * only two spots that add `faz-hide` to the container. #adblock
 */
function _fazClearAdblockReassert(container) {
    try {
        if (!container || !container.style) return;
        container.style.removeProperty('display');
        container.style.removeProperty('visibility');
        container.style.removeProperty('opacity');
        if (container.dataset && container.dataset.fazReasserted) {
            delete container.dataset.fazReasserted;
        }
    } catch (e) {
        /* never break the hide path */
    }
}

// Expose the anti-adblock internals so the jsdom unit test can call them
// directly (the whole file runs inside the `else` block, so top-level function
// declarations are not global). Not part of the public API.
_fazRef._fazAdblockResilienceCheck = _fazAdblockResilienceCheck;
_fazRef._fazClearAdblockReassert = _fazClearAdblockReassert;
// The scheduler too, not just the check it defers. Asserting only the check
// leaves WHEN it runs unguarded, which is the half that was actually wrong:
// one timer at 1200ms never meets a filter list that lands later (#253).
_fazRef._fazScheduleAdblockGuard = _fazScheduleAdblockGuard;
// Exposed for the jsdom suite that pins the "asked-for panel is absent" case
// (classic + CCPA has no optout-popup). That combination needs a banner type,
// a law and a recorded consent to line up at once, which is hostile to E2E and
// exact in jsdom. Not part of the public API.
_fazRef._fazShowPreferenceCenter = _fazShowPreferenceCenter;
// Exposed for the jsdom suite that pins description truncation. Its correctness
// turns on a subtle invariant — reaching the last paragraph implies no show-more
// button was appended — and a test that cannot invoke it directly ends up
// asserting nothing. Not part of the public API.
_fazRef._fazSetShowMoreLess = _fazSetShowMoreLess;
// Exposed for the jsdom suite that pins the trigger→panel pairing. The shipped
// default banner disables donotSell, so the Do-Not-Sell half of that pairing is
// not in the DOM end-to-end and a regression there cannot fail an E2E assertion.
// Not part of the public API.
_fazRef._fazLinkPreferenceTriggers = _fazLinkPreferenceTriggers;

// Exported for tests/unit/js/imagesrcset-candidate-list.test.mjs. The pair is
// exported together on purpose: the test's point is that they answer
// DIFFERENTLY on a candidate list, and that using the single-URL one there was
// the bug.
_fazRef._fazSrcsetBlockedCategory = _fazSrcsetBlockedCategory;
_fazRef._fazImgShouldBlock = _fazImgShouldBlock;

function _fazScheduleDeadCookieCleanup() {
    // Staggered passes catch cookies written after load. The 5000 ms tail picks
    // up lazy/deferred trackers that write a non-consented cookie well after the
    // initial passes — otherwise that cookie lingers client-side until the next
    // page load (the server-side template_redirect shredder only runs per request).
    [250, 1000, 2000, 5000].forEach(function (delay) {
        window.setTimeout(_fazRunDeadCookieCleanup, delay);
    });
}

/**
 * Domready event, alternative to jQuery(document).ready() function
 *
 * @param {function} callback
 * @returns
 */
function _fazDomReady(callback) {
    if (typeof document === 'undefined') {
        return;
    }
    if (document.readyState === 'complete' || /** DOMContentLoaded + Images/Styles/etc loaded. */
        document.readyState === 'interactive' /** DOMContentLoaded fires at this point. */
    ) {
        // Already parsed: the script arrived late — `defer`/`async`, merged into
        // a combined bundle (WPSpeed, Autoptimize, WP Rocket), or replayed by a
        // "delay JS" feature. Calling back synchronously would run the whole
        // init in the middle of this file's evaluation, before the `const`/`let`
        // declarations below this point exist. A microtask runs as soon as the file
        // has finished evaluating — the same order as the DOMContentLoaded path.
        return void Promise.resolve().then(callback);
    } /** DOMContentLoaded has not fired yet, delay callback until then. */
    document.addEventListener('DOMContentLoaded', callback);
}

/**
 * Whether #fazBannerTemplate is a <template> element (the current markup)
 * rather than the <script type="text/template"> earlier releases printed.
 *
 * @param {Element} template #fazBannerTemplate.
 * @returns {boolean}
 */
function _fazIsTemplateElement(template) {
    return !!template && String(template.nodeName).toLowerCase() === 'template' && !!template.content;
}

/**
 * Locate the plugin's own banner template.
 *
 * document.getElementById() returns the FIRST element carrying the id, and
 * the real template is printed in wp_footer, after the_content. wp_kses_post
 * keeps `id` on every post tag, so an Author or Contributor could ship a
 * <div id="fazBannerTemplate"> in a post and have it read as the banner,
 * with "Accept all" bound to a button labelled "Reject" (DOM clobbering).
 *
 * Only the two element types the server has ever printed are accepted — a
 * <template> or the legacy <script type="text/template">, neither of which
 * post kses lets a lower-privileged author write — and the LAST match wins,
 * because the footer template comes after any post content.
 *
 * @returns {Element|null}
 */
function _fazFindBannerTemplate() {
    var nodes = document.querySelectorAll('[id="fazBannerTemplate"]');
    for (var i = nodes.length - 1; i >= 0; i--) {
        var node = nodes[i];
        var name = String(node.nodeName).toLowerCase();
        if (name === 'template' && node.content) return node;
        if (name === 'script' && String(node.getAttribute('type') || '').toLowerCase() === 'text/template') return node;
    }
    return null;
}

/**
 * Read the banner template markup.
 *
 * The server prints a <template> (see Frontend::banner_html()), whose
 * innerHTML serialises its inert content. A page cached before the update
 * still carries the old <script type="text/template">, in which the server
 * wrote every `</` as `<\/` for HTML4 page rewriters; that escape is undone
 * for the script form only.
 *
 * @param {Element} template #fazBannerTemplate.
 * @returns {string}
 */
function _fazReadBannerTemplate(template) {
    var html = String(template.innerHTML || '');
    return _fazIsTemplateElement(template) ? html : html.replace(/<\\\//g, '</');
}

/**
 * Replace the banner template markup (the geo bootstrap's live payload).
 *
 * A <template> takes the markup as parsed nodes in its inert content:
 * textContent would store it as a text node that innerHTML then serialises
 * escaped. innerHTML on a <template> parses into that inert content, so
 * nothing in it runs or loads. The legacy script form keeps textContent.
 *
 * @param {Element} template #fazBannerTemplate.
 * @param {string} html Banner markup (wp_kses-sanitised on the server).
 */
function _fazWriteBannerTemplate(template, html) {
    if (_fazIsTemplateElement(template)) {
        template.innerHTML = html;
    } else {
        template.textContent = html;
    }
}

/**
 * Callback function to Domready event.
 */
_fazDomReady(async function () {
    // Guard against double-execution. Cloudflare Rocket Loader (and some other
    // script optimisers) can run a script both synchronously (because data-cfasync=
    // "false" opts it out of deferral) AND again via their own deferred queue.
    // A second _fazInit call inserts a second banner into the DOM; _fazGetBanner
    // uses querySelector (first match), so clicking Reject hides banner #1 while
    // banner #2 stays visible. window.fazcookie persists across executions
    // (_fazOwnPublicObject() keeps an existing plain object), so this flag
    // survives the second run and makes it a no-op. Read through the same
    // helper: a named element in post content must never stand in for it.
    var _fazPublic = _fazOwnPublicObject();
    if (_fazPublic._fazInitDone === true) return;
    _fazPublic._fazInitDone = true;
    try {
        await _fazInit();
    } catch (err) {
        console.error(err);
    }
});

/**
 * Register event handler for all the action elements.
 */
// Banner-independent delegated click handler for the [faz_cookie_settings]
// shortcode button (and any [data-faz-open-preferences] / .faz-cookie-settings-btn
// trigger). Registered from _fazInitOperations() — NOT from _fazRegisterListeners()
// — so it binds even when the banner UI is suppressed server-side (PMP-exempt
// members, empty template cache), where _fazRenderBanner() early-returns and
// _fazRegisterListeners() never runs. In that case _fazShowPreferenceCenter()
// returns false (no preference-center DOM) and the handler logs the diagnostic
// warning, instead of the button being silently inert. Idempotent: the
// document-level listener is attached at most once.
var _fazShortcodeTriggersBound = false;
function _fazRegisterShortcodeTriggers() {
    if (_fazShortcodeTriggersBound) return;
    _fazShortcodeTriggersBound = true;
    document.addEventListener("click", function (e) {
        var trigger = e.target && e.target.closest
            ? e.target.closest('[data-faz-open-preferences],.faz-cookie-settings-btn')
            : null;
        if (!trigger) return;
        e.preventDefault();
        // Localize a hidden server-language UI first (page-language mode with
        // a stored decision, #424); synchronous everywhere else.
        _fazWhenHiddenUiLocalized(_fazOpenPreferencesFromTrigger, trigger);
    // Capture phase: a theme / page-builder click handler that calls
    // stopPropagation() on an ancestor (smooth-scroll, mega-menu, accordion
    // wrappers…) would otherwise swallow the bubbled event before it reached
    // this document-level listener, leaving the shortcode button dead while
    // the directly-bound revisit widget kept working (#253).
    }, true);
}

/**
 * Open the preference centre for a [faz_cookie_settings] /
 * [data-faz-open-preferences] trigger.
 */
function _fazOpenPreferencesFromTrigger() {
    if (_fazShowPreferenceCenter() === false) {
        // No preference-center DOM to open (e.g. an opt-out law resolved
        // for this visitor on a template without the optout-popup panel).
        // Fall back to re-showing the banner — mirrors the fallback in
        // _revisitFazConsent() — so the button still surfaces SOME consent
        // UI whenever one exists; warn only when there is none at all.
        if (_fazGetBanner()) {
            _fazShowBanner();
        } else if (window.console && console.warn) {
            console.warn('FAZ Cookie Manager: [faz_cookie_settings] was clicked but no consent preference center is available on this page (the banner UI may be disabled for this visitor).');
        }
    } else {
        // Last parity gap with the revisit widget (#253): _revisitFazConsent()
        // refreshes the IAB vendor switches from the stored consent before the
        // panel is seen, honouring this function's documented contract ("when
        // reopening the preference center"). The shortcode handler did not, so
        // a panel opened this way showed the server-rendered defaults — and
        // because the save path reads those switches
        // (_fazAcceptCookies -> _fazSaveVendorConsent), pressing "Save my
        // preferences" wrote the defaults back, silently discarding vendor
        // choices the visitor had already made. No-op unless IAB TCF is on.
        _fazUpdateVendorCheckboxStates();
    }
}

function _fazRegisterListeners() {
    for (const { slug } of _fazStore._categories) {
        var title = document.querySelector(
            '#fazDetailCategory' + slug + ' [data-faz-tag="detail-category-title"]'
        );
        if (title) title.addEventListener('click', function() {
            var el = document.getElementById('fazCategory' + slug);
            if (el) el.classList.toggle('faz-tab-active');
        });
    }
    _fazAttachListener("=settings-button", () => _fazSetPreferenceAction('settings-button'));
    _fazAttachListener("=detail-close", () => _fazHidePreferenceCenter());
    _fazAttachListener("=optout-cancel-button", () => _fazHidePreferenceCenter());
    _fazAttachListener("=close-button", () => _fazActionClose());
    _fazAttachListener("=donotsell-button", () => {
        // The "Do Not Sell" opt-out toggle lives inside the optout-popup. The
        // `classic` template type does NOT render that popup, so opening the
        // preference center would have nothing to show and the click looks
        // dead. New CCPA/Do-Not-Sell banners can't select Classic (admin
        // guard), but a banner saved before that guard can still be Classic —
        // fall back to re-showing the banner so the click is never a silent
        // no-op. Mirrors the revisit-path fallback in _revisitFazConsent.
        if ( ! document.querySelector('[data-faz-tag="optout-popup"]') ) {
            _fazShowBanner();
            return;
        }
        _fazSetPreferenceAction('donotsell-button');
    });
    _fazAttachListener("=reject-button", _fazAcceptReject("reject"));
    _fazAttachListener("=accept-button", _fazAcceptReject("all"));
    _fazAttachListener("=detail-accept-button", _fazAcceptReject("all"));
    _fazAttachListener("=detail-save-button", _fazAcceptReject());
    _fazAttachListener("=detail-category-preview-save-button", _fazAcceptReject());
    _fazAttachListener("=optout-confirm-button", _fazHandleOptoutConfirm());
    _fazAttachListener("=detail-reject-button", _fazAcceptReject("reject"));
    _fazAttachListener("=revisit-consent", (event) => _revisitFazConsent(
        event && event.target && event.target.closest ? event.target.closest('button, a[href], [tabindex]') : null
    ));
    _fazAttachListener("=optout-close", () => _fazHandleOptoutPopupClose());

    // NOTE: the [faz_cookie_settings] / [data-faz-open-preferences] delegated
    // click handler is NOT registered here. It lives in
    // _fazRegisterShortcodeTriggers(), called from _fazInitOperations(), so it
    // binds even when the banner UI is suppressed server-side (PMP-exempt
    // members, empty template cache) — in that case _fazRenderBanner() early-
    // returns and this function never runs, but the in-page shortcode button
    // must still react (it logs the diagnostic warning when no preference
    // center exists).

    // Escape key closes the preference center / optout popup only.
    // The main banner itself must NOT be dismissible via Escape without a
    // recorded consent choice — hiding it would mislead users into believing
    // they had dismissed it permanently while leaving them with no recorded
    // consent. Per EDPB guidance, the banner remains visible until the user
    // makes an explicit accept / reject / save choice.
    document.addEventListener('keydown', _fazHandlePreferenceEscape);
}

function _fazHandlePreferenceEscape(event) {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    const preference = _fazGetPreferenceCenter();
    if (!preference || !preference.classList.contains(_fazGetPreferenceClass())) return;
    event.preventDefault();
    _fazHidePreferenceCenter();
}

function _fazAttachCategoryListeners() {
    if (!_fazStore._bannerConfig.config.auditTable.status) return;
    const categoryNames = _fazStore._categories.map(({ slug }) => slug);
    categoryNames.forEach((category) => {
        const selector = `#fazDetailCategory${category}`;
        const accordionButtonSelector = `${selector}  .faz-accordion-btn`;

        // Set initial aria-controls and aria-expanded for accordion buttons
        const accordionButton = document.querySelector(accordionButtonSelector);
        if (accordionButton) {
            const accordionItem = accordionButton.closest('.faz-accordion');
            if (accordionItem) {
                const accordionBody = accordionItem.querySelector('.faz-accordion-body');
                if (accordionBody) {
                    // Generate unique ID for the accordion body if it doesn't have one
                    let bodyId = accordionBody.id;
                    if (!bodyId) {
                        bodyId = `fazDetailCategory${accordionItem.id.replace('fazDetailCategory', '')}Body`;
                        accordionBody.id = bodyId;
                    }
                    // Always set aria-controls - the relationship is permanent
                    accordionButton.setAttribute("aria-controls", bodyId);
                }
            }
        }

        _fazToggleAriaExpandStatus(accordionButtonSelector, "false");
        _fazAttachListener(selector, (event) => {
            const target = event && event.target;
            const id = target && target.id;
            // A click on the category switch OR a per-service toggle inside the
            // accordion must NOT open/close it (#136). The old guard only matched
            // the category switch id (`fazSwitch<category>`); a service toggle has
            // a different id, so it fell through to `_fazClassToggle()` — which
            // toggles the accordion as a side effect, collapsing it under the
            // user. Short-circuit on any toggle/checkbox click and leave the
            // accordion exactly as it is.
            if (
                id === `fazSwitch${category}` ||
                (target && target.closest && target.closest('.faz-service-toggle, .faz-switch')) ||
                (target && 'checkbox' === target.type)
            ) {
                return;
            }
            if (!_fazClassToggle(selector, "faz-accordion-active", false)) {
                _fazToggleAriaExpandStatus(accordionButtonSelector, "false");
                return;
            }
            _fazToggleAriaExpandStatus(accordionButtonSelector, "true");
            categoryNames
                .filter((categoryName) => categoryName !== category)
                .forEach(filteredName => {
                    _fazClassRemove(
                        `#fazDetailCategory${filteredName}`,
                        "faz-accordion-active",
                        false
                    );
                    _fazToggleAriaExpandStatus(
                        `#fazDetailCategory${filteredName} .faz-accordion-btn`,
                        "false"
                    );
                });
        });
    });
}
/**
 * Add support for accordion tabs on the privacy overview screen.
 */
function _fazInitiAccordionTabs() {    document.querySelectorAll(".faz-accordion").forEach((item) => (
        item.addEventListener('click', function (event) {
            if (event.target.type === 'checkbox') return;
            this.classList.toggle('faz-accordion-active');
        })
    ));
}

function _fazToggleBanner(force = false) {    const notice = _fazGetElementByTag('notice');
    const container = notice && notice.closest('.faz-consent-container') || false;
    if (container) {
        // Clear any anti-adblock inline re-assert first, otherwise its
        // display:block!important would override .faz-hide's display:none.
        _fazClearAdblockReassert(container);
        force === true ? container.classList.add('faz-hide') : container.classList.toggle('faz-hide');
    }

}

// Collapse any applicable-law value to its consent PARADIGM. There are only
// two paradigms worldwide, and every consent-engine branch keys off this:
//   - 'ccpa'  → opt-out family: CCPA/CPRA (California) and the US state laws
//               (Virginia CDPA, Colorado CPA, Connecticut CTDPA, Utah UCPA…).
//   - 'gdpr'  → opt-in family: GDPR, UK-GDPR, ePrivacy, **LGPD (Brazil)**,
//               Swiss nFADP, PIPEDA (Canada), KVKK (Turkey) and similar
//               consent-first regimes.
// This mirrors the server-side mapping in
// class-banner.php::get_default_config_type() ('ccpa' === $law ? 'ccpa' :
// 'gdpr'), so a first-class opt-in law such as 'lgpd' is honoured as opt-in
// here too and can never be misrouted into the opt-out branch (every engine
// check is `=== 'gdpr'` / `=== 'ccpa'`, and the bare `else` historically meant
// opt-out — an un-normalised 'lgpd' would have fallen through to it).
function _fazGetLaw() {
    // A page with no banner config (the restore pass can run on one, and the
    // late-park watcher runs for the page's whole life) is read as GDPR, the
    // strict default this function returns for anything it does not know.
    var cfg = _fazStore._bannerConfig;
    var raw = _fazCurrentLaw() || (cfg && cfg.settings ? cfg.settings.applicableLaw : "");
    return String(raw) === 'ccpa' ? 'ccpa' : 'gdpr';
}
function _fazGetType() {
    return _fazStore._bannerConfig.settings.type;
}
function _fazGetPtype() {
    if (_fazGetType() === 'classic') {
        return 'pushdown';
    }
    return _fazStore._bannerConfig.settings.preferenceCenterType;
}
/**
 * Whether the preference centre opens inside the banner (pushdown).
 *
 * The centred popup never does. A box does only when it was rendered with the
 * classic template's embedded preference wrapper, which is what box + pushdown
 * builds (GitHub #392); a box rendered without it, as every box was before,
 * keeps the popup preference centre.
 *
 * @returns {boolean}
 */
function _fazIsPushdown() {
    if (_fazGetPtype() !== 'pushdown') return false;
    const type = _fazGetType();
    if (type === 'popup') return false;
    if (type !== 'box') return true;
    const banner = _fazGetBanner();
    return !!(banner && banner.querySelector('.faz-preference-wrapper'));
}
function _fazGetBanner() {
    const notice = _fazGetElementByTag('notice');
    const container = notice && notice.closest('.faz-consent-container') || false;
    return container && container || false;
}
function _fazHideBanner() {
    const notice = _fazGetBanner();
    if (notice) {
        // Clear any anti-adblock inline re-assert first, otherwise its
        // display:block!important would override .faz-hide's display:none and
        // the dismissed banner would stay on screen.
        _fazClearAdblockReassert(notice);
        const focusWasInside = notice.contains(document.activeElement);
        notice.classList.add('faz-hide');
        if (focusWasInside && _fazStore._bannerTriggerElement) {
            _fazStore._bannerTriggerElement.focus();
            _fazStore._bannerTriggerElement = null;
        }
    }
}
var _fazBannerLoadedFired = false;
// Top-level nodes _fazRenderBanner() inserted, so a language swap can remove
// and rebuild exactly the banner without orphaning or duplicating it.
var _fazRenderedNodes = [];

/**
 * Rebuild the on-screen banner after a successful language swap, without
 * blocking first paint. Only called when the first-visit banner is already
 * visible (returning/GPC visitors have no banner to re-localize). Removes the
 * previously-inserted template nodes, re-renders from the swapped template and
 * re-applies the shown state. Banner-external listeners (shortcode triggers,
 * the delegated _fazWatchBannerElement body listener) are untouched — they bind
 * to nodes outside _fazRenderedNodes — so nothing double-binds.
 */
function _fazReRenderVisibleBanner() {
    // Build-the-new-before-removing-the-old, so the first layer never has a
    // window with no banner (and no reject control) on screen. The previous
    // remove-then-render order detached the live banner before the rebuilt one
    // existed; on browser-detect multilingual sites this produced a visible
    // language flicker and momentarily dropped the reject button — observable as
    // a flake in the live compliance suite (COMP-03/COMP-04). #134/#146 (F013).
    var oldNodes = Array.isArray(_fazRenderedNodes) ? _fazRenderedNodes.slice() : [];
    // Strip ids from the outgoing nodes so the rebuild's id-based decoration
    // selectors (`#fazBannerTemplate`, `#fazDetailCategory…`, etc.) bind to the
    // NEW banner only — no duplicate-id ambiguity while both are briefly in the
    // DOM. The old nodes stay matchable by their data-faz-tag attributes, but
    // the new banner is inserted at body-top so a `.first()` query resolves to
    // it. data-faz-tag controls (accept/reject) are intentionally preserved.
    oldNodes.forEach(function (n) {
        if (n && n.nodeType === 1) {
            if (n.id) n.removeAttribute('id');
            if (n.querySelectorAll) {
                n.querySelectorAll('[id]').forEach(function (el) { el.removeAttribute('id'); });
            }
        }
    });
    // _fazRenderBanner() inserts the rebuilt banner at body-top and resets
    // _fazRenderedNodes to the new nodes.
    _fazRenderBanner();
    // The stylesheet has already applied, so the rebuilt nodes can take the
    // hover transitions at once: a node inserted with its final colours has no
    // earlier style to animate from.
    var hoverReady = oldNodes.some(function (n) {
        return n && n.nodeType === 1 && n.classList.contains('faz-hover-ready');
    });
    if (hoverReady) {
        _fazRenderedNodes.forEach(function (n) {
            if (n && n.nodeType === 1) n.classList.add('faz-hover-ready');
        });
    }
    _fazShowBanner();
    _fazSetInitialState();
    // New banner is fully in place; drop the previous-language nodes. This whole
    // function is synchronous, so the browser never paints the transient
    // two-banner state — the swap reads as a single in-place re-localization.
    oldNodes.forEach(function (n) {
        if (n && n.parentNode) n.parentNode.removeChild(n);
    });
}

function _fazShowBanner() {
    const notice = _fazGetBanner();
    if (notice) {
        if (!_fazStore._bannerTriggerElement) {
            _fazStore._bannerTriggerElement = document.activeElement || document.body;
        }
        // The banner is now shown on purpose (revisit widget, watchdog, GPC
        // path…), so closing a pushdown preference panel must no longer
        // re-hide the container — that flag only covers a reveal done solely
        // to make the shortcode-opened panel visible (#253).
        _fazStore._pushdownRevealedFromHidden = false;
        notice.classList.remove('faz-hide');
        if (!_fazBannerLoadedFired) {
            _fazBannerLoadedFired = true;
            // Record the one-shot event before dispatch so late-running
            // enhancers (script optimizers, alternate asset paths) can recover
            // its state. a11y.js separately observes banner node replacement,
            // because a browser-language re-render does not emit this event a
            // second time and must not double-count banner-view analytics.
            window._fazBannerLoaded = true;
            document.dispatchEvent(new CustomEvent("fazcookie_banner_loaded"));
        }
    }
}
function _fazHideOverLay() {
    const overlay = document.querySelector('.faz-overlay');
    overlay && overlay.classList.add('faz-hide');
}
function _fazShowOverLay() {
    const overlay = document.querySelector('.faz-overlay');
    overlay && overlay.classList.remove('faz-hide');
}
function _fazToggleOverLay() {
    const overlay = document.querySelector('.faz-overlay');
    overlay && overlay.classList.toggle('faz-hide');
}
function _fazInjectCookieWall() {
    if (document.getElementById('faz-cookie-wall')) return;
    const wall = document.createElement('div');
    wall.id = 'faz-cookie-wall';
    wall.setAttribute('aria-hidden', 'true');
    document.body.appendChild(wall);
}
function _fazRemoveCookieWall() {
    const wall = document.getElementById('faz-cookie-wall');
    if (wall) wall.remove();
}
function _fazGetPreferenceCenter() {
    if (_fazIsPushdown()) {
        return _fazGetBanner();
    }
    let element = _fazGetLaw() === 'ccpa' ? _fazGetElementByTag("optout-popup") : _fazGetElementByTag("detail");
    return element && element.closest('.faz-modal') || false;
}
/**
 * Put every switch of the preference center back to the stored consent (#432).
 *
 * The switches are a draft until a save: flipping one writes nothing. Closing
 * the panel used to leave that draft in the DOM, so the panel reopened showing
 * a choice the visitor had abandoned, and a later Save, which reads the live
 * switches, recorded it. Closing is a cancel: the next time the panel opens it
 * shows what is stored.
 *
 * Called on close, not on open. Every save path hides the panel after
 * _fazAcceptCookies() has written the store, so this is a no-op after a save
 * and a discard after a cancel, with no flag to tell the two apart. On open it
 * would also wipe an inline category chip (fazCategoryDirect*) the visitor
 * flipped on the notice before clicking Customize.
 *
 * @return {void}
 */
function _fazDiscardPreferenceDraft() {
    // `true`: restore the state only, the change listeners are already bound.
    // Covers fazSwitch* and the paired fazCategoryDirect* chips. Under every
    // law: the settings button opens the category panel on an opt-out banner
    // too, and a category with no stored value goes back to the default of
    // the active law, as the first render draws it.
    _fazSetPreferenceCheckBoxStates(true);
    // Per-service and per-cookie toggles.
    _fazUpdateServiceToggleStates();
    _fazUpdateVendorCheckboxStates();
    // The opt-out box. Not through _fazSetCCPAOptions(), which binds its
    // listeners again on every call.
    const optOut = document.getElementById('fazCCPAOptOut');
    if (!optOut) return;
    const checked = _fazSavedOptOutChecked();
    optOut.checked = checked;
    const toggleLabel = _fazStore._shortCodes.find((code) => code.key === 'faz_optout_toggle_label');
    const optOutTitle = _fazStore._shortCodes.find((code) => code.key === 'faz_optout_option_title');
    if (!toggleLabel || !optOutTitle) return;
    _fazSetCheckBoxAriaLabel(
        optOut,
        checked,
        toggleLabel.content.replace('[faz_optout_option_title]', optOutTitle.content),
        true
    );
}
function _fazHidePreferenceCenter() {
    const focusWasInConsentUi = _fazConsentUiHasFocus();
    // Reset the opt-out success UI (timers + visibility) on every close so a
    // re-opened popup never shows a stale "honored" message or a dead countdown.
    _fazResetOptoutSuccessMessage();
    const element = _fazGetPreferenceCenter();
    element && element.classList.remove(_fazGetPreferenceClass());
    // Closing without a save is a cancel (#432). After a save the store
    // already holds what the switches show, so this changes nothing.
    _fazDiscardPreferenceDraft();

    // Cancel any in-flight focus retries from the just-closed panel so they
    // can't steal focus back from the trigger element below.
    _fazCancelPreferenceFocusRetries();

    // ARIA attributes remain always present - only aria-expanded on settings button changes
    // The modal relationship is permanent, only visibility changes
    const isPushdown = _fazIsPushdown();

    if (!isPushdown) {
        _fazHideOverLay();
        if (!_fazRef._fazGetFromStore("action")) _fazOfferBanner();
    } else {
        _fazToggleAriaExpandStatus("=settings-button", "false");
        // Symmetry with the open path (#253): if the container was un-hidden
        // purely to reveal the pushdown panel (shortcode open after a recorded
        // consent), hide it again on close — otherwise the collapsed consent
        // bar would linger for a visitor who already made a choice. A banner
        // shown on purpose (_fazShowBanner clears the flag) is untouched.
        if (_fazStore._pushdownRevealedFromHidden) {
            _fazStore._pushdownRevealedFromHidden = false;
            _fazHideBanner();
        }
    }
    if (_fazRef._fazGetFromStore("action")) _fazShowRevisit();
    const origin = _fazStore._preferenceOriginTag;
    origin && _fazSetFocus(origin)
    if (_fazStore._prefTriggerElement) {
        _fazStore._prefTriggerElement.focus();
        _fazStore._prefTriggerElement = null;
    }
    // Clear the trigger origin so a later open via a path that does NOT set it
    // (the revisit widget or the [faz_cookie_settings] shortcode) falls back to
    // the law default instead of inheriting the previous trigger's panel.
    _fazStore._preferenceOriginTag = false;
    // The opener may be gone: a returning visitor who opened the panel from
    // the reopened banner closes it onto a banner that stays hidden, so the
    // Customise button can no longer take focus. Hand it to the revisit
    // widget, the control that reopens everything, instead of <body>.
    _fazFocusRevisitIfFocusLost(focusWasInConsentUi, isPushdown ? null : element);
}
// Which preference panel to show: the opt-out popup when the visitor reached it
// via the Do-Not-Sell control, the GDPR detail panel via the settings control,
// else the law default. Decisive for a "Both" banner, where the detail panel and
// the opt-out popup live inside the SAME modal — without this the modal would
// reveal both stacked panels.
function _fazActivePreferenceTag() {
    const origin = _fazStore._preferenceOriginTag;
    if (origin === 'donotsell-button') return 'optout-popup';
    if (origin === 'settings-button') return 'detail';
    return _fazGetLaw() === 'ccpa' ? 'optout-popup' : 'detail';
}
// Reveal the active panel and hide its sibling when both share one modal.
function _fazSelectActivePreferencePanel() {
    const detail = _fazGetElementByTag('detail');
    const optout = _fazGetElementByTag('optout-popup');
    if (!detail || !optout) return; // only one panel is present — nothing to isolate
    const wantOptout = _fazActivePreferenceTag() === 'optout-popup';
    const active = wantOptout ? optout : detail;
    const other = wantOptout ? detail : optout;
    active.classList.remove('faz-hide', 'faz-hidden');
    active.removeAttribute('aria-hidden');
    // Hidden via display:none AND aria-hidden, so the inactive panel can't be
    // reached visually, by Tab, or as a second role="dialog" in the AT tree.
    // `faz-hidden` is the authoritative utility (`display:none!important`);
    // keep `faz-hide` too for compatibility with the template state classes.
    other.classList.add('faz-hide', 'faz-hidden');
    other.setAttribute('aria-hidden', 'true');
}
function _fazShowPreferenceCenter() {
    _fazStore._prefTriggerElement = document.activeElement;
    const element = _fazGetPreferenceCenter();
    // No preference-center DOM to open (e.g. the banner UI is suppressed for
    // this visitor, or the template cache is empty). Return false so callers
    // — notably the [faz_cookie_settings] delegated click handler — can react
    // instead of silently doing nothing.
    if (!element) return false;
    // …and the panel the trigger actually asks for has to exist inside it.
    // `classic` is the one template that ships no optout-popup, and it also
    // forces pushdown — so on a CCPA banner _fazGetPreferenceCenter() answers
    // with the banner CONTAINER, which is present, and this function used to
    // report success while opening nothing the visitor asked for. Reporting
    // success is what did the damage: it denied the caller the
    // _fazShowBanner() fallback that exists for exactly this case, so the
    // [faz_cookie_settings] button looked dead again. Verified against
    // templates/6.2.0: every template carries `detail`, only classic lacks
    // `optout-popup`, so this can never fire on the GDPR path.
    if (!_fazGetElementByTag(_fazActivePreferenceTag())) return false;
    element.classList.add(_fazGetPreferenceClass());

    // For a "Both" banner, isolate the panel matching the trigger.
    _fazSelectActivePreferencePanel();

    // Ensure ARIA attributes are present on the ACTIVE preference center panel.
    const preferenceCenter =
        element.querySelector('[data-faz-tag="' + _fazActivePreferenceTag() + '"]') ||
        element.querySelector('.faz-preference-center');
    _fazSetPreferenceCenterAccessibility(preferenceCenter);
    const isPushdown = _fazIsPushdown();

    if (!isPushdown) {
        _fazShowOverLay();
        _fazHideBanner();
    } else {
        // The pushdown preference center IS the banner container
        // (_fazGetPreferenceCenter() returns _fazGetBanner()), and after a
        // recorded consent that container carries `faz-hide` (display:none),
        // which wins over `faz-consent-bar-expand` — the expand class only
        // reveals descendants. Without clearing it, the [faz_cookie_settings]
        // button opened an INVISIBLE panel for returning visitors (#253); the
        // revisit widget never hit this because _revisitFazConsent() calls
        // _fazShowBanner() first. Un-hide directly instead of via
        // _fazShowBanner() so the one-shot fazcookie_banner_loaded event is
        // not fired for a panel-only reveal, and remember we did it so
        // _fazHidePreferenceCenter() can re-hide the container on close
        // instead of stranding the collapsed consent bar on screen.
        if (element.classList.contains('faz-hide')) {
            element.classList.remove('faz-hide');
            _fazStore._pushdownRevealedFromHidden = true;
        }
        // FORCE "true" — this is an idempotent OPEN, not a toggle. Without the
        // force value a second click of the [faz_cookie_settings] button (or any
        // [data-faz-open-preferences] trigger) flips aria-expanded to "false"
        // while the pushdown panel stays visually open (classList.add is
        // idempotent), desyncing screen-reader state from the visible state. The
        // real open/close toggle used by the banner's own settings button lives
        // in _fazTogglePreferenceCenter() and is unaffected.
        _fazToggleAriaExpandStatus("=settings-button", "true");
    }

    // Move focus into the preference center for keyboard/screen reader users.
    // Target the inner .faz-preference-center so we don't focus a banner button
    // when pushdown mode embeds preferences inside the consent bar wrapper.
    _fazFocusIntoElement(preferenceCenter || element);
    return true;
}
function _fazTogglePreferenceCenter() {
    const element = _fazGetPreferenceCenter();
    if (!element) return;
    const isOpen = element.classList.contains(_fazGetPreferenceClass());
    element.classList.toggle(_fazGetPreferenceClass());
    const isPushdown = _fazIsPushdown();
    // On pushdown layouts the Customize control collapses the panel here and
    // never reaches _fazHidePreferenceCenter(): same cancel (#432).
    if (isOpen) _fazDiscardPreferenceDraft();
    if (isPushdown) {
        const preferenceCenter = element.querySelector('.faz-preference-center');
        _fazSetPreferenceCenterAccessibility(preferenceCenter);
        _fazToggleAriaExpandStatus("=settings-button");
        // A panel revealed from a hidden container (shortcode open after a
        // recorded consent, #253) can also be collapsed via this toggle (the
        // settings/customize control). Consume the flag here too, or the
        // collapsed consent bar would linger — and the stale flag would make a
        // LATER _fazHidePreferenceCenter() hide a banner shown on purpose.
        if (isOpen && _fazStore._pushdownRevealedFromHidden) {
            _fazStore._pushdownRevealedFromHidden = false;
            _fazHideBanner();
        }
    } else {
        if (!isOpen) {
            _fazShowOverLay();
            _fazHideBanner();
        } else {
            _fazHideOverLay();
            if (!_fazRef._fazGetFromStore("action")) _fazOfferBanner();
        }
    }
    if (_fazRef._fazGetFromStore("action")) _fazShowRevisit();
    if (isOpen) {
        const origin = _fazStore._preferenceOriginTag;
        origin && _fazSetFocus(origin);
        if (_fazStore._prefTriggerElement) {
            _fazStore._prefTriggerElement.focus();
            _fazStore._prefTriggerElement = null;
        }
    } else {
        const prefCenter = element.querySelector('.faz-preference-center');
        _fazFocusIntoElement(prefCenter || element);
    }
}
function _fazGetPreferenceClass() {
    // Pushdown (expand) only works for classic/full-width; box/popup fall back to popup modal
    if (_fazIsPushdown()) {
        return 'faz-consent-bar-expand';
    }
    return 'faz-modal-open';
}

function _fazGetRevisit() {
    const revisit = _fazGetElementByTag('revisit-consent');
    return revisit && revisit || false;
}
function _fazHideRevisit() {
    const revisit = _fazGetRevisit();
    if (revisit && !revisit.classList.contains('faz-revisit-hide')) revisit.classList.add('faz-revisit-hide');
}
function _fazShowRevisit() {
    const revisit = _fazGetRevisit();
    if (!revisit) return;
    const config = _fazStore._bannerConfig.config.revisitConsent;
    if (config.verifiedAlternative === true && _fazHasUsableWithdrawalControl()) {
        _fazHideRevisit();
        return;
    }
    if (revisit.classList.contains('faz-revisit-hide')) revisit.classList.remove('faz-revisit-hide');
}

/**
 * The revisit widget's control, only while it is actually on screen.
 *
 * @returns {HTMLElement|false}
 */
function _fazGetRevisitButton() {
    const revisit = _fazGetRevisit();
    if (!revisit || revisit.classList.contains('faz-revisit-hide')) return false;
    const control = revisit.querySelector('button, a[href], [tabindex]:not([tabindex="-1"])');
    return control && _fazIsRendered(control) ? control : false;
}

/**
 * True when the element is on screen for a keyboard user: connected, with a
 * layout box, and not visibility:hidden (the closed modal keeps its box and
 * hides with visibility, so a box alone is not enough).
 */
function _fazIsRendered(element) {
    if (!element || !element.isConnected || !element.getClientRects) return false;
    if (typeof element.checkVisibility === 'function') {
        return element.checkVisibility({ visibilityProperty: true, checkVisibilityCSS: true });
    }
    if (element.getClientRects().length === 0) return false;
    return window.getComputedStyle(element).visibility === 'visible';
}

/**
 * Whether keyboard focus is currently inside a consent surface: the banner,
 * the pushdown panel it contains, or the preference/opt-out modal.
 *
 * @returns {boolean}
 */
function _fazConsentUiHasFocus() {
    const active = document.activeElement;
    if (!active || active === document.body || active === document.documentElement || !active.closest) return false;
    return !!active.closest('.faz-consent-container, .faz-modal');
}

/**
 * Focus is lost when it sits on <body> or on an element that no longer has a
 * layout box — the button the visitor pressed inside a surface just hidden.
 *
 * @returns {boolean}
 */
function _fazFocusIsLost() {
    const active = document.activeElement;
    if (!active || active === document.body || active === document.documentElement) return true;
    return !_fazIsRendered(active);
}

/**
 * After a consent surface closes, give focus to the revisit widget when it
 * would otherwise be lost.
 *
 * Without this a keyboard user who decided in the banner was left on <body>
 * with the browser's sequential-focus starting point on the hidden button,
 * which sits AFTER the widget in the DOM: the next Tab went into the page and
 * the widget was reachable only by tabbing through the whole document — the
 * "Tab skips the cookie icon" report (wp.org "accessibility-97"). Only acts
 * when focus was inside the consent UI, so it never moves focus on page load.
 *
 * @param {boolean} focusWasInConsentUi Read before the surface was hidden.
 * @param {HTMLElement|null} [closedSurface] The modal/sidebar just closed.
 */
function _fazFocusRevisitIfFocusLost(focusWasInConsentUi, closedSurface) {
    if (!focusWasInConsentUi) return;
    // A sidebar slides out over 0.4s and stays visible meanwhile, so a control
    // inside the surface that was just closed counts as lost too.
    const leftInClosedSurface = !!(closedSurface && closedSurface.contains(document.activeElement));
    if (!leftInClosedSurface && !_fazFocusIsLost()) return;
    const control = _fazGetRevisitButton();
    if (control) control.focus();
}

/**
 * Focus the first visible, enabled control inside `root`, or `root` itself
 * (made programmatically focusable) when it has none.
 *
 * @param {HTMLElement|false} root
 */
function _fazFocusFirstControl(root) {
    if (!root) return;
    const first = _fazTabbableControls(root)[0];
    if (first) {
        first.focus();
        return;
    }
    if (!root.hasAttribute('tabindex')) root.setAttribute('tabindex', '-1');
    root.focus();
}

/** Check the actual visitor page, including theme CSS and disabled ancestors. */
function _fazHasUsableWithdrawalControl() {
    return Array.from(document.querySelectorAll('[data-faz-open-preferences]')).some(function (control) {
        // `:disabled` rather than an `[disabled]` ancestor, and the difference
        // is not cosmetic: `disabled` is defined only on form controls and
        // never disables a link, so `<footer disabled>` is not a disabled
        // state — the attribute is ignored and the marked <a> inside still
        // works. Matching it as fatal showed the fallback widget over a footer
        // route that was perfectly usable. `:disabled` asks the browser the
        // real question, and it already accounts for an ancestor
        // `<fieldset disabled>` and for the exemption of its first `<legend>`.
        // Withdrawal_Path::is_disabled() mirrors this on the server.
        if (control.closest('template,noscript,[hidden],[inert]') || control.matches(':disabled')) return false;
        // Off-screen footer links remain usable by scrolling; only require a
        // rendered box, not intersection with the current viewport.
        if (!Array.from(control.getClientRects()).some(function (rect) { return rect.width > 0 && rect.height > 0; })) return false;
        for (var node = control; node && node.nodeType === 1; node = node.parentElement) {
            var style = window.getComputedStyle(node);
            if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse' ||
                style.contentVisibility === 'hidden' || style.opacity === '0' || style.pointerEvents === 'none') return false;
        }
        return true;
    });
}

var _fazWithdrawalObserver = null;
function _fazWatchWithdrawalControl() {
    var config = _fazStore._bannerConfig.config && _fazStore._bannerConfig.config.revisitConsent;
    if (!config || config.verifiedAlternative !== true || _fazWithdrawalObserver || !document.body) return;
    var pending = false;
    var refresh = function () {
        if (pending) return;
        pending = true;
        window.requestAnimationFrame(function () {
            pending = false;
            var banner = _fazGetBanner();
            // Do not expose the fallback while the consent notice or its
            // preference panel is open. Their normal close path handles it.
            if (banner && !banner.classList.contains('faz-hide')) return;
            var detail = _fazGetElementByTag('detail');
            var optout = _fazGetElementByTag('optout-popup');
            if ([detail, optout].some(function (panel) { return panel && panel.closest('.faz-modal-open'); })) return;
            if (_fazStore._bannerConfig.config.revisitConsent.verifiedAlternative === true) _fazShowRevisit();
        });
    };
    _fazWithdrawalObserver = new MutationObserver(refresh);
    // Theme CSS can hide a control through any attribute selector (ARIA,
    // data-state, id, or a closed <details>), so do not restrict attributes.
    // Observe the head too, where themes and cache plugins add late styles.
    _fazWithdrawalObserver.observe(document.documentElement, {
        subtree: true, childList: true, attributes: true
    });
    window.addEventListener('resize', refresh);
    // The mutation's first frame can still see a usable control partway
    // through a fade. Recheck when CSS motion finishes or is cancelled;
    // those computed-style changes do not create another DOM mutation.
    ['transitionend', 'transitioncancel', 'animationend', 'animationcancel'].forEach(function (eventName) {
        document.addEventListener(eventName, refresh, true);
    });
    // A stylesheet that finishes loading AFTER the first check can hide the
    // footer control without mutating the DOM and without a resize, and the
    // first check runs from _fazRemoveBanner() at init — usually before that
    // CSS has applied. Without this the widget stayed hidden and the visitor
    // was left with no withdrawal route at all, which is the precise case this
    // fallback exists for. Common sources are the deferred-CSS tricks cache
    // plugins use: `media="print"` swapped on load, critical CSS followed by
    // the full sheet, or a <link> injected into <head>.
    //
    // Capturing on `document`, because `load` on a <link> does not bubble. The
    // capture phase also runs BEFORE the link's own onload handler performs a
    // media swap, and refresh() defers to the next animation frame, so the
    // re-check reads the styles the swap produced rather than the ones before it.
    document.addEventListener('load', function (event) {
        var target = event.target;
        if (target && 'LINK' === target.tagName) refresh();
    }, true);
}
function _fazSetPreferenceAction(tagName = false) {
    _fazStore._preferenceOriginTag = tagName;
    _fazStore._prefTriggerElement = document.activeElement;
    const isPushdown = _fazIsPushdown();
    if (isPushdown) {
        _fazTogglePreferenceCenter();
    } else {
        _fazShowPreferenceCenter();
    }
}
/**
 * Read the current sequential tab stops in the surface. Preference controls
 * can appear or disappear as categories expand or vendor lists load.
 */
function _fazTabbableControls(root) {
    const controls = Array.from(root.querySelectorAll(
        'a[href], button, input:not([type="hidden"]), select, textarea, summary, [tabindex]'
    )).filter((element) =>
        !(element.hasAttribute('tabindex') && element.tabIndex < 0) &&
        !element.matches(':disabled, input[type="hidden"]') &&
        !element.closest('[hidden], [inert], .faz-hide, .faz-hidden') &&
        _fazIsRendered(element)
    );
    const ordered = controls.filter((element) => element.tabIndex > 0);
    ordered.sort((left, right) => left.tabIndex - right.tabIndex);
    return ordered.concat(controls.filter((element) => element.tabIndex <= 0));
}

// First and last tab stop of a surface. The runtime trap no longer reads
// edges (it re-reads _fazTabbableControls() on every Tab); this stays as the
// seam pr-2026-04-19-audit.spec.ts inspects the trap's tab order through.
function _fazGetFocusableElements(tag) {
    const root = _fazGetElementByTag(tag);
    const controls = root ? _fazTabbableControls(root) : [];
    return controls.length ? [controls[0], controls[controls.length - 1]] : [];
}

function _fazLoopFocus() {
    _fazAttachSurfaceTrap(_fazGetBanner());
    _fazAttachSurfaceTrap(document.querySelector('.faz-modal'));
}

/**
 * Bind the rendered-controls focus trap once per surface element.
 *
 * @param {HTMLElement|false|null} surface The banner container or the modal.
 */
function _fazAttachSurfaceTrap(surface) {
    if (!surface || surface.__fazSurfaceTrap) return;
    surface.__fazSurfaceTrap = true;
    surface.addEventListener('keydown', _fazTrapSurfaceTab);
}

/**
 * The part of `surface` that must hold focus right now, or null when the
 * surface is closed: the open preference panel inside the modal, the
 * expanded pushdown panel while focus is in it, or else the whole banner.
 *
 * @param {HTMLElement} surface
 * @returns {HTMLElement|null}
 */
function _fazOpenTrapRoot(surface) {
    if (surface.classList.contains('faz-modal')) {
        if (!surface.classList.contains('faz-modal-open')) return null;
        return surface.querySelector('[data-faz-tag="' + _fazActivePreferenceTag() + '"]') || surface;
    }
    if (surface.classList.contains('faz-hide')) return null;
    // Tab can enter an expanded panel from the notice. Once inside, Tab
    // and Shift+Tab cycle through the panel's controls.
    const panel = surface.classList.contains('faz-consent-bar-expand') && document.activeElement
        ? document.activeElement.closest('[data-faz-tag="' + _fazActivePreferenceTag() + '"]')
        : null;
    return panel && surface.contains(panel) ? panel : surface;
}

function _fazTrapSurfaceTab(event) {
    if (event.key !== 'Tab' || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
    const root = _fazOpenTrapRoot(event.currentTarget);
    if (!root) return;
    const controls = _fazTabbableControls(root);
    if (!controls.length) {
        event.preventDefault();
        _fazFocusFirstControl(root);
        return;
    }

    const index = controls.indexOf(document.activeElement);
    const next = event.shiftKey
        ? (index <= 0 ? controls.length - 1 : index - 1)
        : (index + 1) % controls.length;
    event.preventDefault();
    controls[next].focus();
}

/**
 * Replace footer shadow with current preference center background.
 *
 * @param {object} $doc Dom node.
 * @returns
 */
function _fazSetFooterShadow($doc) {
    // Background handled via CSS: .faz-footer-shadow { background: linear-gradient(180deg, rgba(255,255,255,0) 0%, var(--faz-detail-background-color, #ffffff) 100%) }
}

/**
 * Remove all the rejected cookies.
 *
 * @param {object} category Category with slug and cookies list.
 */
function _fazRemoveDeadCookies(category) {
    const cookies = category.cookies || [];
    const currentCookieMap = _fazRef._fazGetCookieMap();
    for (const { cookieID, domain, neverDelete } of cookies) {
        // Declaring an infrastructure cookie changes its visibility only.
        // This server-provided protection also outranks granular denials.
        if (neverDelete === true) continue;
        // Never delete the plugin's own consent-mechanism cookies.
        if (_fazIsConsentCookieName(cookieID)) continue;
        var serviceDecision = _fazGetServiceCookieDecision(cookieID);
        // An explicit per-service/per-cookie decision outranks a general
        // whitelist: yes preserves the cookie, no must still delete it. The
        // whitelist only overrides the category fallback when no explicit
        // decision exists.
        if (serviceDecision === "yes") continue;
        // No granular override means the category remains authoritative. In
        // granular mode callers intentionally sweep every category so an
        // explicit svc/ck denial inside an accepted category is enforced; that
        // must not turn a missing override into an implicit denial.
        if (serviceDecision !== "no" && !_fazIsCategoryToBeBlocked(category.slug)) continue;
        if (serviceDecision !== "no" && _fazIsCookieWhitelisted(cookieID)) continue;
        if (serviceDecision === "no" || currentCookieMap[cookieID])
            [domain, ""].forEach((cookieDomain) =>
                _fazRef._fazSetCookie(cookieID, "", 0, cookieDomain)
            );
    }
}
function _fazSetPreferenceCheckBoxStates(revisit = false) {
    for (const category of _fazStore._categories) {
        const cookieValue = _fazRef._fazGetFromStore(category.slug);
        const checked =
            cookieValue === "yes" ||
            (!cookieValue &&
                category.defaultConsent[_fazGetLaw()]) || category.isNecessary;

        const disabled = category.isNecessary;
        const shortCodeData = _fazStore._shortCodes.find(
            (code) => code.key === 'faz_category_toggle_label'
        );
        if (!shortCodeData) return;
        const toggleTextFormatted = shortCodeData.content.replace(
            `[faz_preference_{{category_slug}}_title]`,
            category.name
        );
        _fazSetCheckboxes(
            category,
            checked,
            disabled,
            toggleTextFormatted,
            revisit
        );
        _fazSetPreferenceState(category);
    }
}

function _fazSetCheckboxes(
    category,
    checked,
    disabled,
    formattedLabel,
    revisit = false
) {
    [`fazCategoryDirect`, `fazSwitch`].forEach((key) => {
        const boxElem = document.getElementById(`${key}${category.slug}`);
        if (!boxElem) return;
        _fazSetCategoryToggle(
            boxElem,
            category,
            revisit);
        boxElem.checked = checked;
        boxElem.disabled = disabled;
        _fazSetCheckBoxAriaLabel(boxElem, checked, formattedLabel);
        if (revisit || disabled) return;
        boxElem.addEventListener("change", ({ currentTarget: elem }) => {
            const isChecked = elem.checked;
            _fazSetCheckBoxAriaLabel(boxElem, isChecked, formattedLabel);

            // Sync the paired toggle (fazSwitch ↔ fazCategoryDirect).
            const slug = category.slug;
            const pairedId = key === 'fazCategoryDirect'
                ? `fazSwitch${slug}`
                : `fazCategoryDirect${slug}`;
            const paired = document.getElementById(pairedId);
            if (paired && paired.checked !== isChecked) {
                paired.checked = isChecked;
                _fazSetCheckBoxAriaLabel(paired, isChecked, formattedLabel);
            }
        });
    });
}
function _fazSetCategoryToggle(element, category = {}, revisit = false) {
    if (revisit) return;
    if (element.parentElement.getAttribute('data-faz-tag') === 'detail-category-preview-toggle') {
        _fazSetCategoryPreview(element, category);
    }
    if (!category.isNecessary) {
        const categoryName = category.name;
        const categoryTitle = document.querySelector(`[data-faz-tag="detail-category-title"][aria-label="${categoryName}"]`);
        if (categoryTitle) {
            const toggleContainer = categoryTitle.closest('.faz-accordion-item');
            if (!toggleContainer) return;
            const necessaryText = toggleContainer.querySelector('.faz-always-active');
            necessaryText && necessaryText.remove();
        }
    }
}
function _fazSetPreferenceState(category) {
    // A category with no cookies has nothing for the visitor to consent to,
    // so hide it from the UI entirely — both the preference-center modal
    // accordion AND the inline category preview chip, in normal and revisit
    // mode alike. (Necessary always shows.) This runs for every category in
    // _fazSetPreferenceCheckBoxStates regardless of `revisit`, which is why
    // the removal lives here rather than in _fazSetCategoryPreview (the latter
    // is skipped in revisit mode and only ever targets the inline chip).
    // Use `!category.cookies || …length === 0` so an undefined cookies array
    // counts as empty too.
    if ((!category.cookies || category.cookies.length === 0) && !category.isNecessary) {
        const accordionEl = document.getElementById(`fazDetailCategory${category.slug}`);
        if (accordionEl) {
            const accordionItem = accordionEl.closest(".faz-accordion-item") || accordionEl;
            accordionItem.remove();
        }
        const inlineToggle = document.getElementById(`fazCategoryDirect${category.slug}`);
        if (inlineToggle && inlineToggle.parentElement && inlineToggle.parentElement.parentElement) {
            inlineToggle.parentElement.parentElement.remove();
        }
        return;
    }
    if (_fazStore._bannerConfig.config.auditTable.status === false) {
        const tableElement = document.querySelector(
            `#fazDetailCategory${category.slug} [data-faz-tag="audit-table"]`
        );
        tableElement && tableElement.remove();
        const chevronElement = document.querySelector(
            `#fazDetailCategory${category.slug} .faz-accordion-chevron`
        );
        chevronElement && chevronElement.classList.add("faz-accordion-chevron-hide");
    }
}
function _fazSetCategoryPreview(element, category) {
    if ((!category.cookies || category.cookies.length === 0) && !category.isNecessary)
        element.parentElement.parentElement.remove();
    // Necessary toggles are styled gray/disabled centrally in _fazSetCheckboxes
}

function _fazSetCheckBoxAriaLabel(boxElem, isChecked, formattedLabel, isCCPA = false) {

    if (!boxElem) return;
    const keyName = isChecked ? "disable" : "enable";
    const textCode = `faz_${keyName}_${isCCPA ? "optout" : "category"}_label`;
    const shortCodeData = _fazStore._shortCodes.find(
        (code) => code.key === textCode
    );
    if (!shortCodeData) return;
    const labelText = formattedLabel
        .replace(/{{status}}/g, keyName)
        .replace(`[${textCode}]`, shortCodeData.content);
    boxElem.setAttribute("aria-label", labelText);
}
/**
 * Render banner after processing.
 */
function _fazRenderBanner() {
    const template = _fazFindBannerTemplate();
    // Guard: the template element is absent when banner_html() was suppressed
    // (e.g. PMP-exempt members who still get script.js for GCM signals) or
    // when the banner template cache is empty. Without this check the next
    // line throws "Cannot read properties of null (reading 'innerHTML')".
    if (!template) return;
    const templateHtml = _fazReadBannerTemplate(template);
    const doc = new DOMParser().parseFromString(templateHtml, 'text/html');
    _fazSetFooterShadow(doc);
    // Insert parsed DOM nodes instead of re-serializing to HTML string.
    // The template content originates from PHP wp_kses-sanitized HTML in
    // a <template> element; DOMParser is used only to apply footer shadow
    // styles before insertion.
    var fragment = document.createDocumentFragment();
    while (doc.body.firstChild) {
        fragment.appendChild(doc.body.firstChild);
    }
    // Track exactly the nodes we insert so a later language swap can remove this
    // banner and rebuild it in the detected language without leaving orphans or
    // duplicating the preference center. See _fazReRenderVisibleBanner().
    _fazRenderedNodes = Array.prototype.slice.call(fragment.childNodes);
    document.body.insertBefore(fragment, document.body.firstChild);
    // The switch-label templates of the language this banner is rendered in,
    // kept on the banner itself: a11y.js may run later, after a swap that
    // updated the store but not this DOM (#424).
    var renderedBanner = _fazGetBanner();
    if (renderedBanner) {
        var i18n = _fazStore._i18n || {};
        renderedBanner._fazA11yLabels = {
            enabled: i18n.a11y_checkbox_enabled || '',
            disabled: i18n.a11y_checkbox_disabled || ''
        };
    }
    _fazWatchWithdrawalControl();
    if (_fazIsPushdown()) _fazToggleAriaExpandStatus("=settings-button", "false");
    // Run each decoration helper in isolation: the banner template is already
    // in the DOM at this point, so a single helper throwing (e.g. a fragile
    // selector on a localized category name, or a render edge case) must NOT
    // abort the remaining helpers. Before this guard, one early throw left the
    // server-rendered "always active" strip on every category and skipped the
    // listeners — the categories looked permanently locked. Each failure is
    // logged but never cascades.
    [
        _fazSetPreferenceCheckBoxStates,
        _fazRenderVendorSection,
        _fazRenderServiceToggles,
        _fazAttachCategoryListeners,
        _fazRegisterListeners,
        _fazSetCCPAOptions,
        _fazSetPlaceHolder,
        _fazAttachReadMore,
        _fazAttachShowMoreLessStyles,
        _fazAttachAlwaysActiveStyles,
        _fazAttachManualLinksStyles,
        _fazRemoveStyles,
        _fazAddPositionClass,
        _fazAddRtlClass,
        _fazSetPoweredBy,
        _fazLoopFocus,
        _fazAddPreferenceCenterClass,
        // Inject the age-confirmation row above the accept surfaces AFTER the
        // banner (and its preference center) is in the DOM. Runs on the initial
        // render and on every language-swap re-render, so the label is always
        // read from the current _i18n. Idempotent per surface. GDPR Art. 8.
        _fazRenderAgeConfirmations
    ].forEach(function (fn) {
        try { fn(); } catch (e) { console.error('[FAZ] banner render step failed:', e); }
    });
}

/**
 * Simple translation helper — checks _fazStore._shortCodes first, falls back to default.
 *
 * @param {string} key      Shortcode key (without faz_ prefix).
 * @param {string} fallback Default text if no shortcode found.
 * @returns {string}
 */
function _fazTranslate(key, fallback) {
    if (_fazStore._i18n && typeof _fazStore._i18n[key] === 'string' && _fazStore._i18n[key]) {
        return _fazStore._i18n[key];
    }
    if (_fazStore._shortCodes) {
        var found = _fazStore._shortCodes.find(function(s) { return s.key === 'faz_' + key; });
        if (found && found.content) return found.content;
    }
    return fallback;
}

function _fazGetPreferenceCenterAriaLabel() {
    // Key off the panel actually shown (trigger-aware), not the law: a "Both"
    // banner (law=gdpr) opened via Do-Not-Sell shows the opt-out panel and must
    // announce the opt-out label, not the consent-preferences one.
    return _fazActivePreferenceTag() === 'optout-popup'
        ? _fazTranslate('optout_preferences_label', 'Opt-out Preferences')
        : _fazTranslate('customise_consent_preferences_label', 'Customise Consent Preferences');
}

function _fazSetPreferenceCenterAccessibility(preferenceCenter) {
    if (!preferenceCenter) return;
    preferenceCenter.setAttribute('role', 'dialog');
    preferenceCenter.setAttribute('aria-modal', 'true');
    preferenceCenter.setAttribute('aria-label', _fazGetPreferenceCenterAriaLabel());
    // A stable id so the controls that open this panel can point at it with
    // aria-controls. Without it a screen-reader user is told a button opens a
    // dialog but is never told WHICH element that dialog is; the banner's own
    // buttons had no relationship to the panel at all, while the separate
    // [faz_cookie_settings] shortcode already advertised aria-haspopup.
    //
    // Two ids, because a CCPA banner opens the opt-out panel and a GDPR one the
    // detail panel — pointing both at a single id would name an element that is
    // hidden on the other law.
    //
    // A panel takes the id of what it IS, not of what is active. A CCPA banner
    // on a template that carries both panels reaches here with the detail
    // panel (the first .faz-preference-center in the modal) while the opt-out
    // one is active: named by the active tag it took the opt-out id,
    // _fazLinkPreferenceTriggers() then gave the real opt-out panel the same
    // one, and the Do-Not-Sell control's aria-controls resolved to the hidden
    // detail panel. And an element that is not a panel at all (the pushdown
    // .faz-preference-center wrapped around `detail`) is named only when the
    // panel itself is missing; otherwise the panel takes the id below, and
    // naming the wrapper as well put the same id on both.
    if (!preferenceCenter.id) {
        var ownTag = preferenceCenter.getAttribute('data-faz-tag');
        var panelTag = (ownTag === 'optout-popup' || ownTag === 'detail') ? ownTag : _fazActivePreferenceTag();
        if (ownTag === panelTag || !_fazGetElementByTag(panelTag)) {
            preferenceCenter.id = panelTag === 'optout-popup' ? 'fazOptoutPreferenceCenter' : 'fazPreferenceCenter';
        }
    }
    _fazLinkPreferenceTriggers();
}

/**
 * Point each control that opens a preference panel at the panel IT opens.
 *
 * Per trigger, not per "currently active panel": on a "Both" banner the settings
 * button opens `detail` and the Do-Not-Sell button opens `optout-popup`, so
 * handing both the same id — as a first version of this did — left one of them
 * naming a dialog it does not control until its own first click.
 *
 * Each panel is given its own stable id here rather than only when it becomes
 * active, so the relationship holds before either has ever been opened. A
 * trigger whose panel is not in the DOM is left alone: pointing aria-controls at
 * a missing id is worse for a screen reader than saying nothing.
 *
 * Idempotent — re-running rewrites the same attributes.
 */
function _fazLinkPreferenceTriggers() {
    var pairs = [
        { trigger: 'settings-button', panel: 'detail', id: 'fazPreferenceCenter' },
        { trigger: 'donotsell-button', panel: 'optout-popup', id: 'fazOptoutPreferenceCenter' }
    ];
    pairs.forEach(function (pair) {
        var panel = _fazGetElementByTag(pair.panel);
        if (!panel) return;
        if (!panel.id) panel.id = pair.id;
        document.querySelectorAll('[data-faz-tag="' + pair.trigger + '"]').forEach(function (el) {
            // "dialog" rather than upstream's "true": more specific, and it
            // matches what the [faz_cookie_settings] shortcode already emits.
            el.setAttribute('aria-haspopup', 'dialog');
            el.setAttribute('aria-controls', panel.id);
        });
    });
}

function _fazFocusIntoElement(element) {
    if (!element) return;
    var root = element.classList && element.classList.contains('faz-preference-center')
        ? element
        : (element.querySelector('.faz-preference-center') || element);
    _fazFocusFirstControl(root);

    // Cancel any pending retries from a previous open/close cycle — otherwise
    // a late callback from an earlier open can steal focus away from the
    // restored trigger element after _fazHidePreferenceCenter() already ran.
    _fazCancelPreferenceFocusRetries();
    _fazStore._preferenceFocusRetries = { raf: null, timeouts: [] };
    var tracker = _fazStore._preferenceFocusRetries;

    // Every retry first checks that the panel is still in the open state
    // (by re-querying the "currently active preference center" via the same
    // selector the hide path toggles). If closed, the callback is a no-op.
    // Only reclaim focus that has left the consent UI, such as when a theme
    // script or animation resets it to <body> during the transition.
    var retry = function () {
        if (!_fazIsPreferenceCenterOpen(root)) return;
        if (root.contains(document.activeElement)) return;
        if (_fazConsentUiHasFocus() && !_fazFocusIsLost()) return;
        _fazFocusFirstControl(root);
    };

    tracker.raf = window.requestAnimationFrame(retry);
    [50, 150, 350, 750].forEach(function (delay) {
        tracker.timeouts.push(window.setTimeout(retry, delay));
    });
}

/**
 * Check whether the preference center that owns `root` is still the active
 * (visible) one. `_fazGetPreferenceCenter()` returns the current wrapper,
 * and the open-state class is applied to that wrapper by
 * `_fazShowPreferenceCenter`. If we've since closed, the class is gone and
 * any in-flight focus retry from the previous open can be discarded.
 */
function _fazIsPreferenceCenterOpen(root) {
    if (!root) return false;
    var wrapper = _fazGetPreferenceCenter();
    if (!wrapper) return false;
    // The retry root may be the inner .faz-preference-center or its wrapper;
    // check containment in both directions.
    if (wrapper !== root && !wrapper.contains(root) && !root.contains(wrapper)) {
        return false;
    }
    return wrapper.classList.contains(_fazGetPreferenceClass());
}

/**
 * Clear any pending RAF / setTimeout callbacks scheduled by
 * _fazFocusIntoElement so they can't fire after the panel has been hidden.
 */
function _fazCancelPreferenceFocusRetries() {
    var tracker = _fazStore._preferenceFocusRetries;
    if (!tracker) return;
    if (tracker.raf !== null && typeof window.cancelAnimationFrame === 'function') {
        window.cancelAnimationFrame(tracker.raf);
    }
    if (Array.isArray(tracker.timeouts)) {
        tracker.timeouts.forEach(function (id) { window.clearTimeout(id); });
    }
    _fazStore._preferenceFocusRetries = null;
}

/**
 * Resolve the configured minimum digital-age-of-consent threshold, falling back
 * to the GDPR Art. 8(1) default of 16 when the store omits/garbles it. The
 * server sanitizer already clamps the persisted value to 13-18, so this is a
 * belt-and-suspenders default for a missing/legacy store only.
 *
 * @returns {number}
 */
function _fazAgeGateMinAge() {
    var minAge = _fazStore._ageGate && _fazStore._ageGate.minAge;
    minAge = parseInt(minAge, 10);
    return (minAge && minAge >= 13 && minAge <= 18) ? minAge : 16;
}

/**
 * Whether the visitor has affirmed they meet the digital age of consent.
 *
 * True when a same-session flag is present (a returning-within-session visitor
 * is not re-prompted) OR any rendered age-confirmation checkbox is ticked.
 * Ticking one surface's checkbox therefore covers every accept path (notice
 * buttons AND preference-center action buttons).
 *
 * @returns {boolean}
 */
function _fazIsAgeAffirmed() {
    try {
        if (sessionStorage.getItem('faz_age_verified') === '1') return true;
    } catch (e) { /* sessionStorage blocked (Safari private / strict privacy) */ }
    var boxes = document.querySelectorAll('.faz-age-confirm-cb');
    for (var i = 0; i < boxes.length; i++) {
        if (boxes[i].checked) return true;
    }
    return false;
}

/**
 * Reveal the inline age-confirmation validation message on every rendered
 * surface, move focus to the (first) checkbox, and announce the error to
 * assistive tech. Never disables the Accept button — equal-weight is preserved
 * (EDPB 03/2022): the visitor simply cannot complete an accept until they tick
 * the box, while Reject stays fully available.
 *
 * The gate can be reached from OUTSIDE a visible banner surface — a blocked
 * -embed placeholder (_fazAcceptCategory / _fazAcceptService) can fire an
 * accept while the banner is hidden (faz-hide → display:none). Its injected
 * checkbox is then in the DOM but non-interactable, so an error revealed on it
 * would be invisible and the visitor would have no reachable control to affirm
 * their age (a dead-end). When no checkbox is currently interactable we first
 * re-reveal the banner (re-rendering its confirmation row if the banner had
 * never displayed) so a reachable checkbox exists before we focus it.
 *
 * @returns {void}
 */
function _fazShowAgeConfirmError() {
    var boxes = document.querySelectorAll('.faz-age-confirm-cb');
    var anyInteractable = false;
    for (var b = 0; b < boxes.length; b++) {
        // offsetParent is null when the checkbox (or an ancestor) is
        // display:none — i.e. inside a hidden banner or a closed preference
        // center. A visible box means the visitor already has a control at hand.
        if (boxes[b].offsetParent !== null) { anyInteractable = true; break; }
    }
    if (!anyInteractable) {
        // Ensure the confirmation row is present on the banner surface (it is
        // absent only if the banner never rendered its buttons), then reveal
        // the banner so the notice checkbox becomes reachable.
        _fazRenderAgeConfirmations();
        _fazShowBanner();
        // Re-query — _fazRenderAgeConfirmations() may have injected a new row.
        boxes = document.querySelectorAll('.faz-age-confirm-cb');
    }

    var errors = document.querySelectorAll('.faz-age-confirm-error');
    for (var i = 0; i < errors.length; i++) {
        errors[i].removeAttribute('hidden');
    }
    var focusTarget = null;
    for (var j = 0; j < boxes.length; j++) {
        // Prefer a visible checkbox (offsetParent is null for one inside a
        // hidden preference-center panel) so focus lands where the visitor is.
        if (boxes[j].offsetParent !== null) { focusTarget = boxes[j]; break; }
    }
    if (!focusTarget && boxes.length) focusTarget = boxes[0];
    if (focusTarget) {
        try { focusTarget.focus(); } catch (e) { /* focus may throw on detached nodes */ }
    }
    _fazAnnounceAgeError();
}

/**
 * Hide the inline age-confirmation validation message on every rendered surface
 * (called once the visitor ticks a checkbox, so the error does not linger).
 *
 * @returns {void}
 */
function _fazHideAgeConfirmError() {
    var errors = document.querySelectorAll('.faz-age-confirm-error');
    for (var i = 0; i < errors.length; i++) {
        errors[i].setAttribute('hidden', '');
    }
}

/**
 * The grant a blocked-embed placeholder was trying to make when the age gate
 * intercepted it. When _fazAcceptService/_fazAcceptCategory call
 * _fazAcceptCookies() and it returns false (age not yet affirmed), they roll
 * back their state and park the original intent here so ticking the affirmation
 * checkbox can replay the exact same grant — the visitor never has to re-click
 * the embed. This is a QUEUE (not a single slot): a visitor can trigger accept
 * on several blocked embeds/categories before ever ticking the age box, and
 * every one of those intents must be preserved, not just the last. Drained
 * (emptied) once replayed or when a reject/withdraw discards it.
 *
 * Shape of each queued entry: {type:'service', serviceId, categorySlug, trustService}
 *                            | {type:'category', categorySlug}
 *
 * @type {Array<Object>}
 */
var _fazPendingAgeGatedGrants = [];
// Service id of the embed whose Accept click is being saved right now, or "".
// Set only by _fazAcceptService around its _fazAcceptCookies call, so the save
// can tell a service-specific embed click (a GPC exception) from any other
// "embed"-sourced save. Module-scoped rather than a new parameter to keep the
// public _fazAcceptCookies(choice, ungated, source) signature unchanged.
var _fazEmbedGrantServiceId = "";
// Whether the embed grant being saved came from a click on that service's own
// blocked-content placeholder, rather than from a direct call to the public
// window._fazAcceptService API. See gpcEmbedException.
var _fazEmbedGrantFromPlaceholder = false;

/**
 * Replay every grant parked by placeholders while the age gate intercepted
 * them, now that the visitor has affirmed their age. Drains the queue to
 * empty BEFORE replaying so a replayed accept (which now passes the gate)
 * cannot re-enter and re-queue itself.
 *
 * @returns {void}
 */
function _fazResumePendingAgeGatedGrant() {
    if (!_fazPendingAgeGatedGrants.length) return;
    var queued = _fazPendingAgeGatedGrants;
    _fazPendingAgeGatedGrants = [];
    for (var i = 0; i < queued.length; i++) {
        var pending = queued[i];
        if (pending.type === 'service' && typeof window._fazAcceptService === 'function') {
            _fazEmbedGrantFromPlaceholder = !!pending.fromPlaceholder;
            try {
                window._fazAcceptService(pending.serviceId, pending.categorySlug, pending.trustService);
            } finally {
                _fazEmbedGrantFromPlaceholder = false;
            }
        } else if (pending.type === 'category' && typeof window._fazAcceptCategory === 'function') {
            window._fazAcceptCategory(pending.categorySlug);
        }
    }
}

/**
 * Announce the age-confirmation validation error through the shared polite live
 * region (WCAG 2.2 SC 4.1.3), mirroring _fazAnnounceConsent().
 *
 * @returns {void}
 */
function _fazAnnounceAgeError() {
    var region = document.getElementById('faz-a11y-live');
    if (!region) {
        region = document.createElement('div');
        region.id = 'faz-a11y-live';
        region.setAttribute('role', 'status');
        region.setAttribute('aria-live', 'polite');
        region.setAttribute('aria-atomic', 'true');
        region.style.cssText = 'position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);clip-path:inset(50%);border:0;white-space:nowrap';
        document.body.appendChild(region);
    }
    var msg = _fazTranslate('age_confirm_error', 'Please confirm you meet the minimum age to accept optional cookies.');
    region.textContent = '';
    (window.requestAnimationFrame || function (cb) { setTimeout(cb, 16); })(function () {
        region.textContent = msg;
    });
}

/**
 * Inject a single, idempotent age-confirmation row directly above the given
 * button group (GDPR Art. 8). The row is an unchecked checkbox + <label> and a
 * hidden inline validation message; it gates ONLY the accept/partial path — the
 * Reject/withdraw controls sit in the same group and are never affected.
 *
 * The checkbox renders UNCHECKED (affirmative-action requirement — a pre-ticked
 * age box is invalid consent and a dark-pattern nudge). Ticking any surface's
 * checkbox mirrors onto the others and clears the validation message.
 *
 * @param {HTMLElement} group  The [data-faz-tag="…-buttons"] button wrapper.
 * @returns {void}
 */
function _fazRenderAgeConfirmation(group) {
    if (!_fazStore._ageGate || !_fazStore._ageGate.enabled) return;
    if (!group || !group.parentNode) return;

    // Idempotency (Rocket-Loader / double-init / language-swap re-render): if a
    // row is already the immediate previous sibling of this group, do nothing.
    var prev = group.previousElementSibling;
    if (prev && prev.classList && prev.classList.contains('faz-age-confirm')) return;

    // Derive a stable per-surface id suffix from the button group's tag so the
    // <label for>/aria-describedby wiring is unambiguous even with two rows.
    var tag = group.getAttribute('data-faz-tag') || 'age';
    var suffix = tag.replace(/[^a-z0-9]+/gi, '-');
    var cbId = 'faz-age-confirm-cb-' + suffix;
    var errId = 'faz-age-confirm-error-' + suffix;
    var minAge = _fazAgeGateMinAge();

    var row = document.createElement('div');
    row.className = 'faz-age-confirm';

    var cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.className = 'faz-age-confirm-cb';
    cb.id = cbId;
    cb.checked = false; // never pre-check (affirmative action)
    cb.setAttribute('aria-describedby', errId);

    var label = document.createElement('label');
    label.className = 'faz-age-confirm-label';
    label.setAttribute('for', cbId);
    label.textContent = _fazTranslate('age_confirm_label', 'I confirm I am at least %d years old').replace('%d', minAge);

    var error = document.createElement('span');
    error.className = 'faz-age-confirm-error';
    error.id = errId;
    error.setAttribute('role', 'alert');
    error.setAttribute('hidden', '');
    error.textContent = _fazTranslate('age_confirm_error', 'Please confirm you meet the minimum age to accept optional cookies.');

    cb.addEventListener('change', function () {
        var checked = cb.checked;
        // Mirror onto every other surface so a single affirmation covers both
        // the notice buttons and the preference-center action buttons.
        var boxes = document.querySelectorAll('.faz-age-confirm-cb');
        for (var i = 0; i < boxes.length; i++) {
            if (boxes[i] !== cb) boxes[i].checked = checked;
        }
        if (checked) {
            _fazHideAgeConfirmError();
            // Age now affirmed: replay any grant a blocked-embed placeholder was
            // parked on when the gate intercepted it, so the visitor need not
            // re-click the embed.
            _fazResumePendingAgeGatedGrant();
        }
    });

    row.appendChild(cb);
    row.appendChild(label);
    row.appendChild(error);
    group.parentNode.insertBefore(row, group);
}

/**
 * Render the age-confirmation row above every accept surface currently in the
 * DOM (the notice buttons and the preference-center action buttons). Safe to
 * call repeatedly — each row is idempotent per surface.
 *
 * @returns {void}
 */
function _fazRenderAgeConfirmations() {
    if (!_fazStore._ageGate || !_fazStore._ageGate.enabled) return;
    ['notice-buttons', 'detail-buttons'].forEach(function (tag) {
        var group = document.querySelector('[data-faz-tag="' + tag + '"]');
        if (group) _fazRenderAgeConfirmation(group);
    });
}

/**
 * Accept or reject the consent based on the option.
 *
 * @param {string} option Type of consent.
 * @returns {function} Event handler closure that processes the consent action.
 */
// Visually-hidden polite live region so screen-reader users get a spoken
// confirmation when a consent choice is recorded — the banner otherwise just
// disappears with no announced outcome (WCAG 2.2 SC 4.1.3 Status Messages).
function _fazAnnounceConsent() {
    var region = document.getElementById('faz-a11y-live');
    if (!region) {
        region = document.createElement('div');
        region.id = 'faz-a11y-live';
        region.setAttribute('role', 'status');
        region.setAttribute('aria-live', 'polite');
        region.setAttribute('aria-atomic', 'true');
        // Standard visually-hidden recipe — present to assistive tech,
        // invisible on screen, and never affects layout.
        region.style.cssText = 'position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);clip-path:inset(50%);border:0;white-space:nowrap';
        document.body.appendChild(region);
    }
    var msg = _fazTranslate('consent_saved', 'Your cookie preferences have been saved.');
    // Clear then set on the next frame so an identical repeat message is still
    // re-announced (a live region ignores a textContent set to its current value).
    region.textContent = '';
    (window.requestAnimationFrame || function (cb) { setTimeout(cb, 16); })(function () {
        region.textContent = msg;
    });
}

/**
 * The categories a Global Privacy Control signal keeps closed for a visitor
 * who has accepted everything. Empty when the signal is not the
 * reason: not asserted, not applied (admin preview), or next to a Do Not Sell
 * request, which the visitor made themselves. A category that needs an opt-in of
 * its own is left out: Accept All never grants it, signal or not.
 *
 * @returns {Object[]}
 */
function _fazGpcHeldCategories() {
    if (_fazPreviewEnabled() || _fazDnsmpiCookieActive()) return [];
    // The visitor's own Do Not Sell holds them too, and then no embed opens
    // with its button: the notice would be wrong on both counts.
    if (_fazRef._fazGetFromStore("__scope.saleOptOut") === "yes") return [];
    return (_fazStore._categories || []).filter(function (category) {
        return !category.isNecessary && category.ccpaDoNotSell && !category.requiresSeparateOptIn &&
            _fazGpcCloses(category.slug) && _fazRef._fazGetFromStore(category.slug) !== "yes";
    });
}

/**
 * Set while a reload keeps the notice for the next load of the page. `var`:
 * Safari before 17 cannot read a block-level const from these functions.
 */
var _FAZ_GPC_NOTICE_KEY = 'faz_gpc_notice';

/** Whether the last answer calls for the notice, in the page yet or not. */
var _fazGpcNoticeWanted = false;

/** Slugs of the categories the notice on the page names: what its button turns on. */
var _fazGpcNoticeSlugs = [];

/**
 * Tell a visitor who has accepted everything why some categories stay off.
 *
 * The signal wins over Accept All (see _fazApplyGpcOptOut) and the banner goes
 * away all the same, so without this the site looks as if it had ignored the
 * answer. The notice changes nothing by itself: its button turns those
 * categories on (_fazOverrideGpc), closing it leaves them off. It stays until it
 * is closed or the page is left, and does not take the focus. Where the law
 * limits asking again after an opt-out (Colorado) it has no such button:
 * Geo_Runtime::allows_gpc_reconsent().
 *
 * @returns {void}
 */
function _fazShowGpcNotice() {
    _fazCloseGpcNotice();
    const categories = _fazGpcHeldCategories();
    if (!categories.length) return;
    const names = categories.map(function (category) { return category.name || category.slug; });
    _fazGpcNoticeWanted = true;
    _fazWhenBannerCssReady(function () {
        // While a slow stylesheet loads, the visitor can answer again: a Reject
        // calls the notice off, a second Accept All must not add another.
        if (!_fazGpcNoticeWanted || document.getElementById('faz-gpc-notice')) return;
        _fazGpcNoticeSlugs = categories.map(function (category) { return category.slug; });
        const notice = document.createElement('div');
        notice.id = 'faz-gpc-notice';
        // The banner's colours are custom properties of its own container.
        const banner = document.querySelector('.faz-consent-container');
        if (banner) {
            const colours = window.getComputedStyle(banner);
            ['--faz-notice-background-color', '--faz-notice-border-color', '--faz-description-color'].forEach(function (name) {
                const value = colours.getPropertyValue(name).trim();
                if (value) notice.style.setProperty(name, value);
            });
        }
        const text = document.createElement('p');
        text.setAttribute('role', 'status');
        const close = document.createElement('button');
        close.type = 'button';
        close.className = 'faz-gpc-notice-close';
        close.textContent = '\u00d7';
        close.setAttribute('aria-label', _fazTranslate('gpc_notice_close', 'Close'));
        close.addEventListener('click', function () {
            _fazCloseGpcNotice();
            _fazFocusRevisitIfFocusLost(true);
        });
        notice.appendChild(text);
        if (!_fazStore._gpcNoticeOnly) notice.appendChild(_fazGpcNoticeButton());
        notice.appendChild(close);
        document.body.appendChild(notice);
        const message = _fazTranslate('gpc_notice', 'Your browser sends the Global Privacy Control signal, which asks websites not to sell or share your data. For this reason the cookies in these categories stay off even though you accepted: %s. You can still open most blocked content one item at a time, with its own button.')
            .replace('%s', function () { return names.join(', '); });
        // A live region is announced when its text changes, not when it is
        // inserted with the text already in it.
        (window.requestAnimationFrame || function (cb) { setTimeout(cb, 16); })(function () {
            text.textContent = message;
        });
    });
}

/** The notice's own button: turn on the categories it names. */
function _fazGpcNoticeButton() {
    const accept = document.createElement('button');
    accept.type = 'button';
    accept.className = 'faz-gpc-notice-accept';
    accept.textContent = _fazTranslate('gpc_notice_accept', 'Turn them on anyway');
    accept.addEventListener('click', function () {
        if (_fazAcceptCookies("all", false, "gpc-notice") === false) return;
        _fazCloseGpcNotice();
        _fazRemoveBanner();
        _fazHidePreferenceCenter();
        _fazAfterConsent();
        _fazFocusRevisitIfFocusLost(true);
    });
    return accept;
}

function _fazCloseGpcNotice() {
    _fazGpcNoticeWanted = false;
    // Also the one kept for a reload: it waits for the storage clean-up, and the
    // visitor can answer again meanwhile.
    try { sessionStorage.removeItem(_FAZ_GPC_NOTICE_KEY); } catch (e) { /* storage blocked */ }
    const notice = document.getElementById('faz-gpc-notice');
    if (notice) notice.remove();
}

/** The page is about to reload: show the notice after it, if it is still due. */
function _fazKeepGpcNoticeForReload() {
    if (!_fazGpcNoticeWanted) return;
    try { sessionStorage.setItem(_FAZ_GPC_NOTICE_KEY, '1'); } catch (e) { /* storage blocked */ }
}

/**
 * Whether the page before this one left the notice to be shown here. Clears
 * the mark, so that no later page shows it.
 *
 * @returns {boolean}
 */
function _fazTakeKeptGpcNotice() {
    try {
        const kept = sessionStorage.getItem(_FAZ_GPC_NOTICE_KEY) === '1';
        sessionStorage.removeItem(_FAZ_GPC_NOTICE_KEY);
        return kept;
    } catch (e) { return false; /* storage blocked */ }
}

function _fazAcceptReject(option = "custom") {
    return () => {
        // The screen-reader announcement is fired centrally inside
        // _fazAcceptCookies() (past its age-gate guard) so every consent-
        // recording path — accept/reject/save, the close button, per-cookie
        // toggles — announces the saved outcome, not just this one.
        if (_fazAcceptCookies(option) === false) return;
        _fazRemoveBanner();
        _fazHidePreferenceCenter();
        if (option === "all") _fazShowGpcNotice();
        else _fazCloseGpcNotice();
        _fazAfterConsent();
    };
}

function _fazActionClose() {
    _fazAcceptCookies("reject");
    _fazCloseGpcNotice();
    _fazRemoveBanner();
    _fazHidePreferenceCenter();
    _fazAfterConsent();
}
/**
 * Consent accept callback.
 *
 * @param {string} choice   Type of consent.
 * @param {boolean} [ungated=false] When true the age gate is bypassed for this
 *   call even if `choice` is not 'reject'. Used by the CCPA "Do Not Sell"
 *   opt-out confirm: an opt-out is a withdrawal/rejection of sale, so — like
 *   reject — it must NEVER be gated behind an age affirmation (gating a
 *   rejection would be both unlawful and a dark pattern). The opt-out persists
 *   with choice "custom" (to avoid granting every TCF vendor), so it cannot be
 *   distinguished by `choice` alone and needs this explicit flag.
 * @returns {false|undefined} Returns false when the age gate intercepts the
 *   action because age is not yet affirmed (the affirmation checkbox is
 *   unticked); otherwise returns undefined. Callers such as _fazAcceptReject()
 *   and window._fazAcceptCategory check `=== false` to short-circuit downstream
 *   state changes when the gate fires.
 */
function _fazAcceptCookies(choice = "all", ungated = false, source = "preferences") {
    // Age gate (GDPR Art. 8): gate ONLY the accept/partial path, never reject
    // or withdraw (choice === 'reject' — and the ungated CCPA opt-out — short-
    // circuit here). Equal weight is preserved — the Accept button is never
    // disabled/greyed while Reject stays active (that asymmetry would be an
    // EDPB 03/2022 "Emphasising" dark pattern). Instead an un-affirmed accept
    // reveals an inline validation message and focuses the checkbox, and NO
    // consent is written (no action = no consent = only necessary cookies stay
    // allowed — the correct GDPR posture; we deliberately do not auto-write a
    // "rejected" record).
    var _ageGateActive = choice !== 'reject' && !ungated && _fazStore._ageGate && _fazStore._ageGate.enabled;
    if (_ageGateActive && !_fazIsAgeAffirmed()) {
        _fazShowAgeConfirmError();
        return false;
    }
    if (choice === 'reject' || ungated) {
        // A reject/withdraw (or the ungated CCPA opt-out) discards every grant a
        // placeholder parked waiting for age affirmation — the visitor chose not
        // to grant them, so none may later replay when a checkbox is ticked.
        _fazPendingAgeGatedGrants.length = 0;
    }
    // Past the age gate, so a refused answer records no override either.
    // The notice's button answers for the categories it names. What the visitor
    // chose elsewhere since then stays as it is.
    const noticeSlugs = source === "gpc-notice" ? _fazGpcNoticeSlugs.slice() : null;
    if (noticeSlugs) _fazOverrideGpc(noticeSlugs);

    // Past the age gate the choice WILL be recorded below, so announce the
    // saved outcome here — this is the single point every consent path passes
    // through (accept/reject/save, close button, per-cookie toggles), so the
    // screen-reader confirmation can never be missed (WCAG 2.2 SC 4.1.3).
    _fazAnnounceConsent();

    // Snapshot accepted categories before updating consent, so _fazAfterConsent
    // can detect revocations (executed JS cannot be unloaded — needs page reload).
    // Skip if _fazAcceptCategory already pre-populated the snapshot before its
    // store mutation — overwriting here would corrupt the before/after diff.
    if (_fazCategoriesBeforeConsent === null) {
        _fazCategoriesBeforeConsent = [];
        var _cats = _fazStore._categories || [];
        for (var _ci = 0; _ci < _cats.length; _ci++) {
            if (_cats[_ci].slug !== 'necessary' && !_fazIsCategoryToBeBlocked(_cats[_ci].slug)) {
                _fazCategoriesBeforeConsent.push(_cats[_ci].slug);
            }
        }
    }
    if (_fazServicesBeforeConsent === null) {
        _fazServicesBeforeConsent = _fazGetServiceConsentSnapshot();
    }
    const activeLaw = _fazGetLaw();
    const ccpaCheckBoxValue = _fazFindCheckBoxValue();
    // A currently asserted browser GPC signal and a standing DNSMPI request
    // remain controlling opt-outs while the visitor edits other preferences.
    // In particular, an Accept All click on the same page must not transiently
    // re-grant sale/share before the next request/boot reconciles the store.
    const gpcActive = !_fazPreviewEnabled() && _fazGpcActive();
    // With an override in force, the categories it does not cover stay closed.
    const gpcUnnamed = _fazGpcUnnamedSlugs();
    const gpcClosesService = function (id) { return _fazGpcCloses(_fazServiceCategory(id)); };
    const dnsmpiActive = !_fazPreviewEnabled() && _fazDnsmpiCookieActive();
    // Embed grants are explicit granular saves, even with a stale popup origin.
    const embedGrant = source === "embed";
    const popupOptOut = !embedGrant && choice === "custom" && ccpaCheckBoxValue &&
        _fazActivePreferenceTag() === "optout-popup";
    if (activeLaw !== "ccpa" && !embedGrant && choice === "custom" && _fazActivePreferenceTag() === "optout-popup") {
        if (popupOptOut) _fazRef._fazConsentStore.set("__scope.saleOptOut", "yes");
        else _fazRef._fazConsentStore.delete("__scope.saleOptOut");
    } else if (activeLaw !== "ccpa" && choice === "all" && !gpcActive && !dnsmpiActive) {
        _fazRef._fazConsentStore.delete("__scope.saleOptOut");
    }
    // Read before this save rewrites the record.
    const ownCcpaOptOut = activeLaw === "ccpa" && _fazIsOwnCcpaOptOut(gpcActive, ccpaCheckBoxValue);
    // A "Both" banner runs under the opt-in law and keeps the same request in its
    // own key: there "yes" is only ever written by confirming the popup.
    const ownSaleOptOut = ownCcpaOptOut || _fazRef._fazGetFromStore("__scope.saleOptOut") === "yes";
    const bindingSaleShareOptOut = gpcActive || dnsmpiActive || popupOptOut || (embedGrant && ownCcpaOptOut);
    // The GPC exception applies only when GPC is the SOLE binding source. A
    // standing Do Not Sell request or a Do Not Sell box the visitor ticked are
    // themselves explicit visitor acts, so they keep winning over an embed click.
    const gpcOnlyBinding = (gpcActive || gpcUnnamed.length > 0) && !dnsmpiActive && !popupOptOut && !(embedGrant && ownSaleOptOut);
    // An Accept click on one service's own blocked embed. The service id is
    // set by _fazAcceptService for the duration of this call only, and the
    // exception is minted only for a click on that service's own placeholder.
    // window._fazAcceptService is a public global: a theme or another plugin
    // calling it on page load would otherwise exempt a service from the
    // visitor's GPC opt-out permanently, and have the consent log record it as
    // the visitor's own act. Called directly, the grant still happens and is
    // still cleared by the binding sale/share pass, exactly as before.
    const gpcEmbedException = gpcOnlyBinding && embedGrant &&
        !!_fazEmbedGrantServiceId && _fazEmbedGrantFromPlaceholder && gpcClosesService(_fazEmbedGrantServiceId);
    // Exceptions already granted on earlier pages, read before any clearing.
    const gpcExceptionIds = gpcOnlyBinding ? _fazGpcExceptionIds().filter(gpcClosesService) : [];
    const bindingSaleShareSlugs = _fazHiddenSaleShareSlugs();
    // The opt-out popup expresses no change to unrelated service/cookie
    // choices, even if stale controls remain in the hidden preference panel.
    if (noticeSlugs) _fazClearStoredServiceConsent(noticeSlugs);
    else if (!popupOptOut) _fazClearStoredServiceConsent();

    // A hidden category has no toggle. A click never grants it beyond its
    // pre-consent default.
    const hadConsentRecord = !!_fazRef._fazGetFromStore("action");
    // Every form of sale/share opt-out withholds the hidden sale/share
    // categories: a binding one (GPC, a Do Not Sell request, the popup), and
    // a ticked opt-out box saved from any other surface under an opt-out
    // law, which the loop below treats as an opt-out as well.
    const saleShareOptOut = bindingSaleShareOptOut ||
        (activeLaw === "ccpa" && choice === "custom" && ccpaCheckBoxValue);
    (_fazStore._hiddenCategories || []).forEach(function (cat) {
        if (!cat || !cat.slug) return;
        // Snapshot what is allowed NOW, by the policy and not by the store:
        // under an opt-out law a hidden category runs on the first visit with
        // nothing stored. If this save holds it, _fazAfterConsent() has to
        // reload, because its scripts already ran and cannot be unloaded.
        if (!_fazIsResourceCategoryBlocked(cat.slug) &&
            _fazCategoriesBeforeConsent.indexOf(cat.slug) === -1) {
            _fazCategoriesBeforeConsent.push(cat.slug);
        }
        if (choice !== "reject" && !(saleShareOptOut && cat.ccpaDoNotSell) && gpcUnnamed.indexOf(cat.slug) === -1) return;
        if (_fazRef._fazGetFromStore(cat.slug) === "yes") _fazRef._fazConsentStore.delete(cat.slug);
    });
    // The first record keeps the default the hidden categories had before
    // it, or Accept All would stop the tags that ran on the first visit. On
    // a record that already exists the state before this save is the stored
    // one, not the first-visit default: only Accept All grants again there.
    // A partial save (the preference center, an Accept on one embed, the Do
    // Not Sell popup) must not undo an earlier Reject for a category it
    // never showed.
    if (choice === "all" || (choice !== "reject" && !hadConsentRecord)) {
        _fazCarryHiddenCategoryDefaults(saleShareOptOut ? bindingSaleShareSlugs : gpcUnnamed);
    }

    // Generate a consentid now (first user action) — deferred from init so no
    // stable tracker is created before the user gives or refuses consent.
    _fazSetConsentID();

    // An explicit choice answers the banner: a record a privacy signal created
    // on an earlier page stops being "undecided" here, and only here — every
    // visitor choice passes through this function. Deleted before the next
    // store write so the serialised cookie no longer carries it.
    _fazRef._fazConsentStore.delete("undecided");
    _fazRef._fazSetInStore("action", "yes");
    // __scope.banner / __scope.law — see _fazConsentScopeChanged header.
    // Unprefixed "banner"/"law" keys would collide with admin-renameable
    // category slugs.
    _fazRef._fazSetInStore(_FAZ_SCOPE_BANNER_KEY, _fazCurrentBannerSlug());
    _fazRef._fazSetInStore(_FAZ_SCOPE_LAW_KEY, _fazCurrentLaw());
    // __scope.fp — server-side fingerprint of the current scope. See the
    // header comment near _FAZ_SCOPE_FP_KEY for the tamper-resistance
    // rationale. Empty when the server didn't publish a fingerprint
    // (older builds / non-geo-routing installs); the consent cookie
    // still works, just without the integrity check.
    _fazRef._fazSetInStore(_FAZ_SCOPE_FP_KEY, _fazCurrentScopeFingerprint());
    if (activeLaw === 'gdpr') {
        _fazRef._fazSetInStore("consent", choice === "reject" ? "no" : "yes");
    } else {
        _fazRef._fazSetInStore("consent", ccpaCheckBoxValue ? "yes" : "no");
        // Under GPC that value comes from the box the signal ticks: keep whose
        // opt-out it is. Confirming the Do Not Sell popup makes it the
        // visitor's, and without GPC the box always is.
        if (activeLaw === "ccpa") {
            if (gpcActive) _fazRef._fazSetInStore("__scope.saleOptOut", popupOptOut || ownCcpaOptOut ? "yes" : "gpc");
            else _fazRef._fazConsentStore.delete("__scope.saleOptOut");
        }
    }
    const responseCategories = { accepted: [], rejected: [], action: choice };
    const rejectedCategoryObjects = [];
    let separateOptInWithheld = false;
    let saleShareWithheld = false;
    for (const category of _fazStore._categories) {
        let valueToSet = "no";
        if (choice === "reject") {
            // Explicit rejection (including close-as-reject) overrides even
            // permissive opt-out defaults and clears all optional grants.
            valueToSet = category.isNecessary ? "yes" : "no";
        } else if (popupOptOut) {
            // Do Not Sell is a targeted withdrawal, not a new consent grant.
            // Keep unrelated choices; the binding opt-out below revokes sale/
            // share using its explicit marker, NOT the geo-overlaid default.
            valueToSet = category.isNecessary || _fazRef._fazGetFromStore(category.slug) === "yes" ? "yes" : "no";
        } else if (choice === 'all' || activeLaw === 'gdpr' ||
            (choice === "custom" && (embedGrant || _fazActivePreferenceTag() === 'detail' ||
                (_fazStore._runtimeGeo && category.defaultFromRuleset)))) {
            valueToSet = category.isNecessary || choice === "all" ||
                (choice === "custom" && _fazFindCheckBoxValue(category.slug)) ? "yes" : "no";
        } else {
            valueToSet = ccpaCheckBoxValue && !category.defaultConsent.ccpa ? "no" : "yes";
        }
        // Separate sensitive consent is a jurisdiction requirement in BOTH
        // banner modes. Accept All must never bundle it into an ordinary grant.
        if (noticeSlugs && !category.isNecessary && noticeSlugs.indexOf(category.slug) === -1) {
            valueToSet = _fazRef._fazGetFromStore(category.slug) === "yes" ? "yes" : "no";
            if (valueToSet === "no") separateOptInWithheld = true;
        } else if (choice === "all" && category.requiresSeparateOptIn && !category.isNecessary) {
            valueToSet = "no";
            separateOptInWithheld = true;
        }
        if (!category.isNecessary && (category.ccpaDoNotSell ||
            (popupOptOut && typeof category.ccpaDoNotSell === "undefined" && !category.defaultConsent.ccpa))) {
            bindingSaleShareSlugs.push(category.slug);
            if (bindingSaleShareOptOut || gpcUnnamed.indexOf(category.slug) !== -1) {
                if (valueToSet !== "no") saleShareWithheld = true;
                valueToSet = "no";
            }
        }
        _fazRef._fazSetInStore(`${category.slug}`, valueToSet);
        if (valueToSet === "no") {
            responseCategories.rejected.push(category.slug);
            rejectedCategoryObjects.push(category);
        } else responseCategories.accepted.push(category.slug);
    }
    if (separateOptInWithheld || saleShareWithheld) responseCategories.action = "custom";
    if (gpcActive) {
        _fazRef._fazSetInStore("gpc", "1");
        responseCategories.gpc = true;
    }
    if (dnsmpiActive) {
        _fazRef._fazSetInStore("dnsmpi", "1");
        responseCategories.dnsmpi = true;
    }
    // Handle per-service consent.
    if (!popupOptOut && _fazStore._perServiceConsent && _fazStore._services) {
        _fazStoreCustomServiceConsent(choice);
        // Per-cookie overrides are saved AFTER per-service so they read the
        // freshly-written svc.<id> values when deciding what diverges.
        if (_fazStore._perCookieConsent) {
            _fazStoreCustomCookieConsent(choice);
        }
    }
    // The one carve-out from the binding clear below: the visitor clicked
    // Accept on this service's own blocked embed while GPC was asserted. The
    // CATEGORY stays denied by the loop above — that is what keeps Accept All
    // from re-granting sale/share — and only this service is granted, marked
    // so every later GPC pass can tell it from a bypass. See _fazIsGpcException.
    if (gpcEmbedException) {
        _fazRef._fazSetInStore("svc." + _fazEmbedGrantServiceId, "yes");
        _fazRef._fazSetInStore("gpcx." + _fazEmbedGrantServiceId, "1");
    }
    // A broader consent on a later page (Accept All, a panel save) must not
    // silently revoke a map the visitor explicitly opened: re-assert standing
    // exceptions unless this action is a rejection or an explicit untick.
    if (choice !== "reject" && gpcOnlyBinding) {
        gpcExceptionIds.forEach(function (id) {
            if (_fazRef._fazGetFromStore("svc." + id) === "no") return;
            // An untick in the preference centre is a withdrawal, and it must
            // be as easy as the grant was. It cannot be read from the store:
            // GPC forces the category to "no", so an unticked toggle matches
            // its category and _fazStoreCustomServiceConsent writes no
            // svc.<id>:no at all — the absent key used to read as "no denial"
            // here and the grant was written straight back, leaving Reject All
            // as the only way out.
            var toggle = document.querySelector(
                '.faz-service-toggle[data-service="' + _fazCssAttrValue(id) + '"]'
            );
            if (toggle && !toggle.checked) {
                _fazRef._fazConsentStore.delete("gpcx." + id);
                _fazRef._fazConsentStore.delete("svc." + id);
                _fazRef._fazPersistConsentCookie();
                return;
            }
            _fazRef._fazSetInStore("svc." + id, "yes");
            _fazRef._fazSetInStore("gpcx." + id, "1");
        });
    }
    // Granular Save/Accept handlers run after the category loop and could have
    // recreated svc.* / ck.* grants inside a denied sell/share category. Drop
    // those targeted overrides once more so the binding signal cannot be
    // bypassed through a service or cookie toggle — except a GPC exception,
    // which is not a bypass but a consent the visitor gave to that service.
    let droppedGrants = 0;
    if (bindingSaleShareOptOut) {
        droppedGrants = _fazClearStoredServiceConsent(bindingSaleShareSlugs, gpcOnlyBinding);
    } else if (saleShareOptOut) {
        // A ticked opt-out box saved from the category panel. The visible
        // categories follow their own switches there, but a hidden sale/share
        // category was withheld above and its services have no switch: a
        // grant restored from the snapshot would let one of them run inside
        // the category the visitor just opted out of.
        droppedGrants = _fazClearStoredServiceConsent(_fazHiddenSaleShareSlugs(), false);
    }
    if (gpcUnnamed.length && !bindingSaleShareOptOut) droppedGrants += _fazClearStoredServiceConsent(gpcUnnamed, true);
    // The clear works on the store alone. When no later write rebuilt the
    // cookie, the grant dropped here stayed in it for the server to read.
    if (droppedGrants) _fazRef._fazPersistConsentCookie();
    _fazPruneGpcExceptions(gpcActive || gpcUnnamed.length > 0);
    if (_fazEndUnusedGpcOverride(bindingSaleShareSlugs)) responseCategories.gpc = true;

    // Clean up only after granular choices have been persisted, so an
    // explicitly allowed service inside a denied category keeps its cookies.
    // In granular mode (per-service/per-cookie), a cookie or service can be
    // denied INSIDE a category the visitor accepted — those accepted categories
    // are absent from rejectedCategoryObjects, so sweeping only the rejected set
    // would leave the just-denied cookie in place until the next request's
    // server shred. Sweep EVERY category instead: _fazRemoveDeadCookies applies
    // explicit ck.* > svc.* decisions first and then falls back to the category,
    // so accepted cookies survive and explicit denies are shredded immediately
    // on save. #135 / #134/#146.
    if (_fazStore._perCookieConsent || _fazStore._perServiceConsent) {
        (_fazStore._categories || []).forEach(_fazRemoveDeadCookies);
    } else {
        rejectedCategoryObjects.forEach(_fazRemoveDeadCookies);
    }

    // Handle IAB vendor consent. A vendor is not tied to a category, so while a
    // category stays off, hidden ones included, the notice's button grants none,
    // as the signal itself does on a page load (_fazApplyGpcOptOut()).
    const noticeLeavesOneOff = !!noticeSlugs && (_fazStore._categories || []).concat(_fazStore._hiddenCategories || [])
        .some(function (cat) { return cat && cat.slug && !cat.isNecessary && _fazIsResourceCategoryBlocked(cat.slug); });
    _fazSaveVendorConsent(noticeLeavesOneOff ? "reject" : choice);

    // Accountability (GDPR Art. 5(2)/7(1)): when the age gate is active and the
    // visitor has affirmed, persist a same-session flag (so a returning-within-
    // session visitor is not re-prompted) and tag the consent event so the
    // server-side logger folds meta.age_affirmed:yes into the consent-log row —
    // demonstrating the age was affirmed at consent time. Not written into the
    // 180-day cookie (data minimisation — the DB log is the record of record).
    if (_ageGateActive) {
        try { sessionStorage.setItem('faz_age_verified', '1'); } catch (e) { /* storage blocked */ }
        responseCategories.ageAffirmed = true;
    }

    _fazUnblock();
    _fazFireEvent(responseCategories);
    // Announce the new state on the SAME page the visitor acted on, right where
    // the state actually changes.
    //
    // Without this, fazcookie_consent_ready only ever fired during bootstrap, so
    // on the page where somebody clicks Accept the last one they received said
    // everything was rejected — the readme's own example (start a map when
    // `functional` is granted) would not have run until the next navigation.
    //
    // It sits HERE and not in _fazAfterConsent() because this function is the
    // single choke point every consent path goes through, including a direct
    // window._fazAcceptCookies() call; _fazAfterConsent() is only reached via
    // the banner's own handlers. It is also past the age-gate guard above, so a
    // consent that was parked and never recorded announces nothing.
    //
    // Safe to add because of who listens: only wca.js and microsoft-consent.js
    // subscribe, and both carry a last-applied guard, so the pair
    // (consent_update + consent_ready) results in one push. The listeners that
    // must not see a page-load-shaped event — the consent logger, the pageview
    // tracker, GCM and the TCF stub — are on fazcookie_consent_update only.
    _fazFireConsentReadyEvent('update');
    return true;
}

/**
 * Drop every per-service (svc.<id>) and per-cookie (ck.<id>.<name>) override
 * from the in-memory consent store, e.g. on reject-all or revoke, so those
 * categories fall back to their category-level consent.
 *
 * @param {string[]=} categorySlugs Optional categories whose overrides should
 *                                  be removed. Omit to clear every override.
 * @return {number} Number of removed overrides.
 */
function _fazClearStoredServiceConsent(categorySlugs, honourGpcExceptions) {
    if (!_fazRef._fazConsentStore || typeof _fazRef._fazConsentStore.forEach !== 'function') return 0;
    var targeted = Array.isArray(categorySlugs);
    var keys = [];
    _fazRef._fazConsentStore.forEach(function(value, key) {
        if (typeof key !== 'string' || (key.indexOf('svc.') !== 0 && key.indexOf('ck.') !== 0)) return;
        if (!targeted) {
            keys.push(key);
            return;
        }
        var serviceId = key.indexOf('svc.') === 0
            ? key.substring(4)
            : key.substring(3).split('.')[0];
        // A grant the visitor gave by clicking Accept on that service's own
        // blocked embed while GPC was asserted is the one targeted override the
        // binding sale/share clear leaves alone. See _fazIsGpcException().
        if (honourGpcExceptions && _fazIsGpcException(serviceId)) return;
        var category = _fazServiceCategory(serviceId);
        if (!category || categorySlugs.indexOf(category) !== -1) keys.push(key);
    });
    keys.forEach(function(key) {
        _fazRef._fazConsentStore.delete(key);
    });
    return keys.length;
}

/**
 * Whether a service grant is a Global Privacy Control exception.
 *
 * GPC is a binding opt-out of sale/sharing, and every other path treats it that
 * way: the category stays denied, Accept All cannot re-grant it, and a stale
 * svc.<id>:yes inside it is wiped. The one act that outranks the signal is the
 * visitor clicking Accept on the blocked embed of that specific service. It is
 * content-initiated, names one service, and postdates the signal — 11 CCR §7025
 * lets a consumer who sent an opt-out preference signal still consent to a
 * specific business when asked, and under the GDPR an explicit, specific,
 * later consent is valid in its own right.
 *
 * Before this, the placeholder offered a button that could not work: the grant
 * was written and then removed in the same save, so a visitor whose browser
 * sends GPC (Brave, Zen, Waterfox) clicked Accept on a map and nothing happened.
 *
 * The grant is recognised by a marker, gpcx.<id>:1, written only by that click.
 * An svc.<id>:yes without the marker is still treated as a bypass and removed,
 * so every existing GPC guarantee holds for everything else.
 *
 * @param {string} serviceId
 * @returns {boolean}
 */
function _fazIsGpcException(serviceId) {
    if (!serviceId) return false;
    // The marker is a plain cookie token, so it is only honoured for a service
    // this site actually exposes — the same allowlist window._fazAcceptService
    // applies before minting one. A hand-edited cookie can then no longer make
    // an arbitrary provider survive the binding sale/share clear, nor put a
    // gpc_exception entry for it into the consent log.
    if (typeof _fazIsRecognizedService === "function" && !_fazIsRecognizedService(serviceId)) {
        return false;
    }
    return _fazRef._fazGetFromStore("gpcx." + serviceId) === "1" &&
        _fazRef._fazGetFromStore("svc." + serviceId) === "yes";
}

/** Category a service belongs to on this site, "" when it cannot be told. */
function _fazServiceCategory(serviceId) {
    return _fazKnownServiceCategory(serviceId) || _fazUndetectedProviderCategory(serviceId) || "";
}

/** Service ids currently holding a GPC exception. */
function _fazGpcExceptionIds() {
    var ids = [];
    if (!_fazRef._fazConsentStore || typeof _fazRef._fazConsentStore.forEach !== 'function') return ids;
    _fazRef._fazConsentStore.forEach(function(value, key) {
        if (typeof key === 'string' && key.indexOf('gpcx.') === 0 && value === "1") {
            var id = key.substring(5);
            if (_fazIsGpcException(id)) ids.push(id);
        }
    });
    return ids;
}

/**
 * Whether svc.* choices take part in blocking decisions on this page.
 *
 * Always with per-service consent on. With it off the category decides alone,
 * except while the visitor holds an embed they opened under GPC: the store then
 * carries that grant and no other svc.* key (see the restore pass at the top).
 *
 * @returns {boolean}
 */
function _fazServiceChoicesApply() {
    return !!_fazStore._perServiceConsent || _fazGpcExceptionIds().length > 0;
}

/**
 * Whether a click on this embed's placeholder has to open the embed alone.
 *
 * With per-service consent on it always does. With it off the click accepts the
 * category, but a category GPC closes stays closed whatever is clicked, so the
 * button did nothing for a visitor whose browser sends the signal. There the
 * click opens that one embed, as an exception to the signal. Not with a Do Not
 * Sell request: that is the visitor's own later act and keeps winning.
 *
 * @param {string} serviceId    Service named by the placeholder.
 * @param {string} categorySlug Category named by the placeholder.
 * @returns {boolean}
 */
function _fazClickOpensServiceOnly(serviceId, categorySlug) {
    if (!serviceId) return false;
    if (_fazStore._perServiceConsent) return true;
    if (_fazPreviewEnabled() || !_fazGpcCloses(categorySlug) || _fazDnsmpiCookieActive()) return false;
    // Instagram Feed's script and images are patterns of `instagram`, a service
    // of its own: a grant for the feed alone would show it empty.
    if (serviceId === 'smash-balloon-instagram') return false;
    if (!_fazIsRecognizedService(serviceId)) return false;
    return (_fazStore._categories || []).concat(_fazStore._hiddenCategories || []).some(function (cat) {
        return !!cat && cat.slug === categorySlug && !cat.isNecessary && !!cat.ccpaDoNotSell;
    });
}

/**
 * Drop GPC exception markers that no longer describe a live exception.
 *
 * A marker survives only while GPC closes the category of its service and the
 * service is still granted. Once the signal is gone, or the visitor turned the
 * whole category on, the grant needs no marker; once the visitor denies or
 * rejects, there is nothing to excuse.
 *
 * @param {boolean} gpcActive
 * @returns {number} Markers removed.
 */
function _fazPruneGpcExceptions(gpcActive) {
    if (!_fazRef._fazConsentStore || typeof _fazRef._fazConsentStore.forEach !== 'function') return 0;
    var stale = [];
    _fazRef._fazConsentStore.forEach(function(value, key) {
        if (typeof key !== 'string' || key.indexOf('gpcx.') !== 0) return;
        const id = key.substring(5);
        if (!gpcActive || _fazRef._fazGetFromStore("svc." + id) !== "yes" || !_fazGpcCloses(_fazServiceCategory(id))) stale.push(key);
    });
    stale.forEach(function(key) { _fazRef._fazConsentStore.delete(key); });
    // Persist the removal. Deleting from the store alone left the marker in
    // the cookie whenever no later write rebuilt it, and the next load read it
    // back. Only once a decision exists: writing the cookie earlier would
    // create a consent record before the visitor has acted.
    if (stale.length && _fazRef._fazGetFromStore("action")) _fazRef._fazPersistConsentCookie();
    return stale.length;
}

/** Remove every GPC exception marker (consent invalidated or reset). */
function _fazClearGpcExceptions() {
    return _fazPruneGpcExceptions(false);
}

/**
 * Build the consent-store key for a per-cookie override.
 *
 * The fazcookie-consent cookie is a comma-joined list of `key:value` pairs, so
 * a cookie name containing `,` or `:` (which a publisher can enter as a custom
 * cookie name even though browsers reject such names) would corrupt the whole
 * cookie on the next parse — silently dropping unrelated consent entries.
 * Percent-escape `%`, `:` and `,` in the name so the key is always safe. The
 * service id is sanitize_key()'d server-side (no special characters), and the
 * store serialiser parses svcId with the first dot, so escaping the name never
 * affects that split.
 *
 * @param {string} serviceId  Sanitised service id.
 * @param {string} cookieName Cookie name/pattern as declared by the service.
 * @return {string} The `ck.<service>.<escaped-name>` store key.
 */
function _fazCkKey(serviceId, cookieName) {
    var safe = String(cookieName).replace(/%/g, "%25").replace(/:/g, "%3A").replace(/,/g, "%2C");
    return "ck." + serviceId + "." + safe;
}

/**
 * Persist per-service overrides on a "Save preferences" (custom) action.
 *
 * For each category, writes svc.<id> entries only when at least one service in
 * it diverges from the category consent; the store serialiser then drops any
 * entry that matches its category, keeping the consent cookie small.
 *
 * @param {string} choice  The save action; only "custom" persists overrides.
 * @return {void}
 */
function _fazStoreCustomServiceConsent(choice) {
    if (choice !== "custom") return;
    var togglesByCategory = {};
    var seenServiceIds = {};
    document.querySelectorAll('.faz-service-toggle[data-service][data-category]').forEach(function(toggle) {
        var category = toggle.getAttribute('data-category');
        var serviceId = toggle.getAttribute('data-service');
        if (!category) return;
        if (serviceId) seenServiceIds[serviceId] = true;
        if (!togglesByCategory[category]) togglesByCategory[category] = [];
        togglesByCategory[category].push(toggle);
    });
    Object.keys(togglesByCategory).forEach(function(category) {
        var catConsent = _fazRef._fazGetFromStore(category) || "no";
        var toggles = togglesByCategory[category];
        var hasOverride = toggles.some(function(toggle) {
            return (toggle.checked ? "yes" : "no") !== catConsent;
        });
        if (!hasOverride) return;
        toggles.forEach(function(toggle) {
            var serviceId = toggle.getAttribute('data-service');
            if (!serviceId) return;
            _fazRef._fazSetInStore("svc." + serviceId, toggle.checked ? "yes" : "no");
        });
    });
    if (_fazServicesBeforeConsent && Array.isArray(_fazStore._services)) {
        _fazStore._services.forEach(function(service) {
            if (!service || !service.id || !service.category || seenServiceIds[service.id]) return;
            var prior = _fazServicesBeforeConsent[service.id];
            if (prior !== "yes" && prior !== "no") return;
            var catConsent = _fazRef._fazGetFromStore(service.category) || "no";
            if (prior !== catConsent) {
                _fazRef._fazSetInStore("svc." + service.id, prior);
            }
        });
    }
}

/**
 * Effective consent ("yes"/"no") for a service: the explicit svc.<id> override
 * if the visitor set one, otherwise the parent category's consent.
 *
 * @param {string} serviceId  Sanitised service id.
 * @param {string} category   Parent category slug.
 * @return {string} "yes" or "no".
 */
function _fazServiceEffectiveConsent(serviceId, category) {
    var svcConsent = _fazRef._fazGetFromStore("svc." + serviceId);
    if (svcConsent) return svcConsent === "yes" ? "yes" : "no";
    return _fazRef._fazGetFromStore(category) === "yes" ? "yes" : "no";
}

function _fazKnownServiceCategory(serviceId) {
    if (!serviceId || !Array.isArray(_fazStore._services)) return "";
    for (var i = 0; i < _fazStore._services.length; i++) {
        var service = _fazStore._services[i];
        if (service && service.id === serviceId && service.category) return service.category;
    }
    return "";
}

/**
 * Category slug for an enforceable-but-undetected provider, resolved from the
 * _providersToBlock entry whose .service matches (its first category). Returns
 * "" when no entry matches or the entry carries no category — callers must then
 * fall back to the privacy-safe "no" default. Companion to
 * _fazKnownServiceCategory for providers absent from the scanner-detected list.
 */
function _fazUndetectedProviderCategory(serviceId) {
    if (!serviceId || !Array.isArray(_fazStore._providersToBlock)) return "";
    for (var i = 0; i < _fazStore._providersToBlock.length; i++) {
        var p = _fazStore._providersToBlock[i];
        if (p && p.service === serviceId && Array.isArray(p.categories) && p.categories.length) {
            return p.categories[0];
        }
    }
    return "";
}

function _fazIsKnownService(serviceId, categorySlug) {
    var serviceCategory = _fazKnownServiceCategory(serviceId);
    if (!serviceCategory) return false;
    return !categorySlug || serviceCategory === categorySlug;
}

/**
 * Is this a service id the site actually recognises? True for a scanner-detected
 * service (_services) OR any provider the site is configured to block
 * (_providersToBlock carries the service id when per-service consent is on).
 * This is the allowlist that keeps an explicit svc.<id> honest: a real but
 * undetected provider (e.g. YouTube on a block-first site) is accepted, while a
 * forged/injected/stale data-faz-service id is NOT — it can neither override a
 * denied category nor mint an arbitrary grant. #134/#146.
 */
function _fazIsRecognizedService(serviceId) {
    if (!serviceId) return false;
    if (Array.isArray(_fazStore._services) && _fazStore._services.some(function (s) { return s && s.id === serviceId; })) {
        return true;
    }
    if (Array.isArray(_fazStore._providersToBlock) && _fazStore._providersToBlock.some(function (p) { return p && p.service === serviceId; })) {
        return true;
    }
    return false;
}

function _fazGetServiceConsentSnapshot() {
    var snapshot = {};
    if (!_fazServiceChoicesApply()) return snapshot;
    if (_fazStore._perServiceConsent && Array.isArray(_fazStore._services)) {
        _fazStore._services.forEach(function(service) {
            if (!service || !service.id || !service.category) return;
            // A service in a category the banner does not show has no switch,
            // and its category can be allowed by a default the store does not
            // hold. Read from the store it looks refused, and a save would
            // then write svc.<id>:no for a service nobody refused. Its
            // inherited state is the category's, which the category snapshot
            // covers: only an explicit choice is recorded here.
            if (!_fazCategoryIsConfigured(service.category) &&
                !_fazRef._fazGetFromStore("svc." + service.id)) return;
            snapshot[service.id] = _fazServiceEffectiveConsent(service.id, service.category);
        });
    }
    // Also snapshot any explicit svc.<id> token held for a provider NOT in the
    // scanner-detected list (block-first enforceable providers). Without this a
    // same-session accept-then-reject of such a provider is invisible to the
    // revocation check, so no reload fires and its already-running embed keeps
    // executing (faz-skip is never removed). #134/#146.
    _fazRef._fazConsentStore.forEach(function (val, key) {
        if (typeof key === 'string' && key.indexOf('svc.') === 0) {
            var sid = key.slice(4);
            if (sid && !(sid in snapshot)) {
                snapshot[sid] = (val === 'yes' ? 'yes' : 'no');
            }
        }
    });
    return snapshot;
}

/**
 * Effective consent ("yes"/"no") for one cookie within a service: the explicit
 * ck.<service>.<cookie-name> override if present, otherwise the service's
 * effective consent (which itself falls back to the category).
 *
 * @param {string} serviceId  Sanitised service id.
 * @param {string} category   Parent category slug.
 * @param {string} cookieName Cookie name/pattern as declared by the service.
 * @return {string} "yes" or "no".
 */
function _fazCookieEffectiveConsent(serviceId, category, cookieName) {
    var ck = _fazRef._fazGetFromStore(_fazCkKey(serviceId, cookieName));
    if (ck) return ck === "yes" ? "yes" : "no";
    return _fazServiceEffectiveConsent(serviceId, category);
}

/**
 * Return the explicit granular decision for a cookie name/pattern.
 *
 * Per-cookie consent overrides its service. Across multiple matching
 * services, any explicit denial wins; otherwise an explicit allow wins.
 * An empty result means the caller must fall back to category consent.
 *
 * @param {string} cookieName Cookie or storage key to evaluate.
 * @return {string} "yes", "no", or "".
 */
function _fazGetServiceCookieDecision(cookieName) {
    if (!_fazStore._perServiceConsent || !Array.isArray(_fazStore._services)) return "";
    var hasAllowedMatch = false;
    for (var si = 0; si < _fazStore._services.length; si++) {
        var service = _fazStore._services[si];
        if (!service || !service.id || !Array.isArray(service.cookies)) continue;
        for (var ci = 0; ci < service.cookies.length; ci++) {
            var pattern = service.cookies[ci];
            if (!pattern || !_fazCookieNameMatches(cookieName, pattern)) continue;
            var decision = _fazRef._fazGetFromStore("svc." + service.id);
            if (_fazStore._perCookieConsent) {
                var cookieDecision = _fazRef._fazGetFromStore(_fazCkKey(service.id, pattern));
                if (cookieDecision === "yes" || cookieDecision === "no") {
                    decision = cookieDecision;
                }
            }
            if (decision === "no") return "no";
            if (decision === "yes") hasAllowedMatch = true;
        }
    }
    return hasAllowedMatch ? "yes" : "";
}

/**
 * Persist per-cookie overrides on a "Save preferences" (custom) action.
 *
 * Only writes ck.<service>.<index> entries; the store serialiser drops any whose
 * value matches the service's effective consent, so the consent cookie stays
 * small even with hundreds of declared cookies (issue #135).
 *
 * @param {string} choice  The save action; only "custom" persists overrides.
 * @return {void}
 */
function _fazStoreCustomCookieConsent(choice) {
    if (choice !== "custom" || !_fazStore._perCookieConsent) return;
    document.querySelectorAll('.faz-cookie-toggle[data-service][data-cookie-name]').forEach(function(toggle) {
        var serviceId = toggle.getAttribute('data-service');
        var cookieName = toggle.getAttribute('data-cookie-name');
        if (!serviceId || !cookieName) return;
        _fazRef._fazSetInStore(_fazCkKey(serviceId, cookieName), toggle.checked ? "yes" : "no");
    });
}
function _fazSetShowMoreLess() {
    const activeLaw = _fazGetLaw();
    const showCode = _fazStore._shortCodes.find(
        (code) => code.key === "faz_show_desc"
    );
    const hideCode = _fazStore._shortCodes.find(
        (code) => code.key === "faz_hide_desc"
    );

    if (!showCode || !hideCode) return;
    const hideButtonContent = hideCode.content;
    const showButtonContent = showCode.content;

    const contentLimit = window.innerWidth < 376 ? 150 : 300;
    const element = document.querySelector(
        `[data-faz-tag="${activeLaw === "gdpr" ? "detail" : "optout"}-description"]`
    );
    if (!element) return;
    const content = element.textContent;
    if (content.length < contentLimit) return;

    // Snapshot the original DOM content (already rendered, safe).
    const originalNodes = document.createDocumentFragment();
    Array.from(element.childNodes).forEach(function (n) {
        originalNodes.appendChild(n.cloneNode(true));
    });

    const contentHTML = element.innerHTML;
    const htmlDoc = new DOMParser().parseFromString(contentHTML, "text/html");
    const innerElements = htmlDoc.querySelectorAll("body > p");
    if (innerElements.length <= 1) return;

    // Build truncated DOM fragment from paragraphs.
    let strippedLen = 0;
    const truncatedFragment = document.createDocumentFragment();
    for (let index = 0; index < innerElements.length; index++) {
        if (index === innerElements.length - 1) return;
        const para = innerElements[index];
        const paraHTML = para.outerHTML;
        if (strippedLen + paraHTML.length > contentLimit) {
            // Append ellipsis and show-more button to this paragraph via DOM.
            para.appendChild(document.createTextNode('...\u00A0'));
            var showBtnNodes = _fazParseHTML(showButtonContent);
            para.appendChild(showBtnNodes);
        }
        // Adopt the paragraph node into the live document.
        truncatedFragment.appendChild(document.adoptNode(para));
        strippedLen += paraHTML.length;
        if (strippedLen > contentLimit) break;
    }

    function showMoreHandler() {
        // Replace content with full original nodes + hide button.
        while (element.firstChild) element.removeChild(element.firstChild);
        Array.from(originalNodes.childNodes).forEach(function (n) {
            element.appendChild(n.cloneNode(true));
        });
        element.appendChild(_fazParseHTML(hideButtonContent));
        _fazAttachListener("=hide-desc-button", showLessHandler);
        _fazAttachShowMoreLessStyles();
    }
    function showLessHandler() {
        // Replace content with truncated nodes (cloned each time).
        while (element.firstChild) element.removeChild(element.firstChild);
        Array.from(truncatedFragment.childNodes).forEach(function (n) {
            element.appendChild(n.cloneNode(true));
        });
        _fazAttachListener("=show-desc-button", showMoreHandler);
        _fazAttachShowMoreLessStyles();
    }
    showLessHandler();
}
/**
 * Add styles to the shortcode HTML rendered outside of the banner.
 *
 * @returns {void}
 */
function _fazAttachShortCodeStyles() {
    const shortCodes = _fazStore._tags;
    if (!shortCodes) return;
    // revisit-consent lives outside #faz-consent; its CSS vars are already set
    // by the PHP-generated <style> block on .faz-btn-revisit-wrapper. Skip it here.
    const root = document.getElementById('faz-consent');
    // Build the target list defensively. :root (document.documentElement) goes
    // FIRST and unconditionally — so the [faz_cookie_settings] "manage consent
    // preferences" button rendered in page content inherits the admin-configured
    // banner button colours (--faz-accept-button-*) even when #faz-consent is
    // absent (e.g. the banner UI is suppressed for membership-exempt users while
    // the shortcode button is still on the page). :root is the lowest-specificity
    // scope, so #faz-consent / .faz-modal per-element overrides still win inside
    // the banner. #faz-consent and the popup preference center / opt-out popup
    // (which live in `.faz-modal`, a SIBLING of #faz-consent, not a descendant)
    // are pushed after :root, only when present.
    const targets = [];
    if (document.documentElement) targets.push(document.documentElement);
    if (root) targets.push(root);
    Array.prototype.forEach.call(document.querySelectorAll('.faz-modal'), function (m) {
        targets.push(m);
    });
    if (!targets.length) return;
    Array.prototype.forEach.call(shortCodes, function (shortcode) {
        if (!shortcode.styles || shortcode.tag === 'revisit-consent') return;
        for (const key in shortcode.styles) {
            const val = shortcode.styles[key];
            if (val) {
                targets.forEach(function (t) {
                    t.style.setProperty('--faz-' + shortcode.tag + '-' + key, val);
                });
            }
        }
    });
}

/** Script blocker Version 2 */

/**
 * Runtime `src`-setter gate for <img> and <iframe> (#163 / #167).
 *
 * Two third-party patterns bypass the script/iframe/fetch blocker by setting
 * a resource `src` at runtime, on an element that was never a tracked
 * createElement('script') and (for server-rendered nodes) was never in the
 * output buffer with a live src:
 *
 *   #163 — map widgets (Leaflet / OpenStreetMap, Bricks Map) draw the map by
 *          assigning tile URLs to <img> at runtime;
 *   #167 — Bricks' native lazy-load parks the real embed URL in `data-src`
 *          (class `bricks-lazy-hidden`) and later does `iframe.src = data-src`
 *          when the element scrolls into view.
 *
 * Gating the `src` setter on both prototypes catches both: a CROSS-ORIGIN
 * resource whose URL matches a blocked provider in a denied category is held
 * — URL parked in data-faz-src, no network request — until consent, then
 * re-enabled by the standard img/iframe[data-faz-src] restore pass.
 *
 * Tightly scoped + fast-pathed: same-origin / relative / data: / blob:
 * resources bail immediately, so only cross-origin resources ever run the
 * provider match — theme assets and media-library uploads are untouched and
 * there is no per-resource provider scan on a normal page.
 */
function _fazImgShouldBlock(el, url) {
    if (!_fazStore._block || typeof url !== "string" || url === "") return false;
    // Judged as the engine resolves it: `https:\\host/p` has no `//` as
    // written and read as a relative path below, so it was never blocked.
    url = _fazNormalizeResourceUrl(url);
    // Root-relative ("/path") is same-origin and bails; protocol-relative
    // ("//host/path") is CROSS-origin and must still be matched — only the host
    // check below can clear it. data:/blob: are inert and bail.
    if ((url.charAt(0) === "/" && url.charAt(1) !== "/") || url.indexOf("data:") === 0 || url.indexOf("blob:") === 0) return false;
    if (url.indexOf("//") === -1) return false; // relative path → same-origin
    try { if (new URL(url, location.href).host === location.host) return false; } catch (e) { return false; }
    if (el && el.classList && el.classList.contains("faz-skip")) return false;
    if (_fazIsUserWhitelisted(url, el)) return false;
    if (_fazInExemptFacebookFeed(el) && _fazHostMatches(_fazUrlParts(url).host, "fbcdn.net")) return false;
    return _fazShouldBlockProvider(url);
}
// Whether an element belongs to a Custom Facebook Feed the administrator
// exempted: its images on Meta's CDN are, as on the server, and nothing else
// that may sit in it. The server marks what it prints; the posts the feed's script adds
// later (Load more) carry no mark of their own, and its lightbox stands at the
// end of the page. A feed that is not exempt is hidden, so it opens none.
function _fazInExemptFacebookFeed(el) {
    if (!el || typeof el.closest !== "function") return false;
    var feed = ".cff-wrapper.faz-skip, #cff.faz-skip";
    return !!(el.closest(feed) || (el.closest("#cff-lightbox-wrapper") && document.querySelector(feed)));
}
// Hands back an image of an exempt feed that was parked before it got there: a
// script that builds an image and gives it its address first has it judged while
// it is nowhere. The gated setters judge it again, so another provider's image
// is parked again.
function _fazReleaseExemptFeedImage(el) {
    ["src", "srcset"].forEach(function (name) {
        var url = el.getAttribute("data-faz-" + name);
        if (!url || (name === "src" && !_fazIsRestorableSrc(url)) || !_fazInExemptFacebookFeed(el)) return;
        el[name] = url;
        if (el.getAttribute(name) !== url) return; // parked again
        el.removeAttribute("data-faz-" + name);
        if (name === "srcset") el.removeAttribute("data-faz-srcset-category");
    });
}
// An address a script gives an image after a parked one replaces it: on consent,
// or in an exempt feed, the old one must not come back over it. An empty or
// inline value is no replacement: lazy loaders write one as a stand-in, also on
// an image whose own address was parked before they ran.
function _fazForgetReplacedPark(el, name, value) {
    if ((name !== "src" && name !== "srcset") || !/^(?:img|source)$/i.test(el.nodeName || "")) return;
    if (/^\s*(?:data:|$)/i.test(String(value == null ? "" : value))) return;
    el.removeAttribute("data-faz-" + name);
    if (name === "srcset") el.removeAttribute("data-faz-srcset-category");
}
function _fazImgCategory(url) {
    var providers = _fazMatchingProviders(url);
    if (providers && providers.length) {
        // Tag with the category that actually triggers the block (the first
        // currently-denied one), not blindly providers[0].categories[0]. A URL
        // matching several providers whose first category is allowed but a
        // later one denied would otherwise be tagged "allowed": the restore
        // pass would re-enable it, the src setter would re-park it, and the
        // unconditional removeAttribute("data-faz-src") would strip the parked
        // marker — leaving a permanently-broken element. (#168 review)
        for (var i = 0; i < providers.length; i++) {
            var cats = providers[i].categories;
            if (Array.isArray(cats)) {
                for (var j = 0; j < cats.length; j++) {
                    if (_fazIsResourceCategoryBlocked(cats[j])) return cats[j];
                }
            }
        }
        if (Array.isArray(providers[0].categories) && providers[0].categories.length) {
            return providers[0].categories[0];
        }
    }
    return "functional";
}
// Whether an element is an iframe showing a srcdoc document of its own: the
// engine ignores src while srcdoc is present, so parking src leaves the frame
// showing that document, and there is nothing to hide.
function _fazHasLiveSrcdoc(el) {
    try {
        return !!(el && el.nodeName && el.nodeName.toLowerCase() === "iframe" && el.hasAttribute && el.hasAttribute("srcdoc"));
    } catch (e) { return false; }
}
function _fazGateSrcSetter(proto, hideOnPark) {
    if (!proto) return;
    var desc = Object.getOwnPropertyDescriptor(proto, "src");
    // Only override a configurable native accessor; never clobber a
    // non-configurable / missing descriptor (would throw and break the element).
    if (!desc || typeof desc.set !== "function" || typeof desc.get !== "function" || desc.configurable === false) return;
    var nativeSet = desc.set, nativeGet = desc.get;
    Object.defineProperty(proto, "src", {
        configurable: true,
        enumerable: desc.enumerable,
        get: function () { return nativeGet.call(this); },
        set: function (val) {
            try {
                if (_fazImgShouldBlock(this, val)) {
                    this.setAttribute("data-faz-src", String(val));
                    this.setAttribute("data-faz-category", _fazImgCategory(String(val)));
                    // Hide a parked iframe (the restore pass clears faz-hidden on
                    // consent); leave parked <img> visible so a map widget's tile
                    // layout / positioning is not disturbed. A frame with a live
                    // srcdoc stays visible: it shows that document, not src (the
                    // "lite embed" facade), which is the server's rule too.
                    if (hideOnPark && this.classList && !_fazHasLiveSrcdoc(this)) this.classList.add("faz-hidden");
                    // Reveal the per-service toggle for a JS-parked embed. The
                    // MutationObserver reveal path (_fazRevealService at block
                    // time) never fires on this iframe — this setter parks its src
                    // BEFORE the node is appended, so the observer reads an empty
                    // src and skips it. Parking here is the only place a
                    // block-first site knows the embed is present, so surface its
                    // toggle here too (iframe-only, matching hideOnPark).
                    // Idempotent + self-guarded (no-op until the catalogue loads).
                    // #134/#146.
                    if (hideOnPark) _fazRevealService(_fazResolveServiceId(String(val), (this.getAttribute && this.getAttribute("data-faz-service")) || ""));
                    return; // park the URL; issue no request until consent
                }
            } catch (e) { /* fall through to the native setter on any error */ }
            nativeSet.call(this, val);
            _fazForgetReplacedPark(this, "src", val);
        }
    });
}
_fazGateSrcSetter(window.HTMLImageElement && HTMLImageElement.prototype, false);
_fazGateSrcSetter(window.HTMLIFrameElement && HTMLIFrameElement.prototype, true);
// <video>/<audio> (their `src` lives on HTMLMediaElement), <embed>, <track> and
// <input type=image> fetch through `src` exactly as <img> does, and <embed> and
// <object data> to an HTML URL render a nested browsing context exactly as
// <iframe> does — a legacy YouTube <object>/<embed> is the full player, with
// its cookies. None of them had a gate: the deferred bootstrap held them
// during the download window and then replayed `el.src = url` on the premise
// that this runtime would judge the replay, so the hold was only a delay, a
// post-handoff `video.src = …` was never judged at all, and server markup
// lived for the page view. The restore pass already read their park keys
// (data-faz-src, data-faz-poster, data-faz-data); these are the gate half.
// hideOnPark stays false: the restore pass for these keys does not clear
// faz-hidden, and a parked media element is an empty box either way.
_fazGateSrcSetter(window.HTMLMediaElement && HTMLMediaElement.prototype, false);
_fazGateSrcSetter(window.HTMLEmbedElement && HTMLEmbedElement.prototype, false);
_fazGateSrcSetter(window.HTMLTrackElement && HTMLTrackElement.prototype, false);
_fazGateSrcSetter(window.HTMLInputElement && HTMLInputElement.prototype, false);
// <source> inside <video>/<audio>/<picture> declares its own `src` on
// HTMLSourceElement, so the HTMLMediaElement gate above never saw
// `source.src = 'https://player.vimeo.com/…'`: assigned after the handoff it
// stayed live, and assigned during the download window it was held by the
// bootstrap and replayed onto the native setter. Its srcset already had a gate
// (_fazGateSrcsetSetter below); this is the src half.
_fazGateSrcSetter(window.HTMLSourceElement && HTMLSourceElement.prototype, false);

/**
 * Same gate for the `href` PROPERTY setter on <link>, so a stylesheet a script
 * assigns at runtime — most commonly Google Fonts loaded through Web Font Loader
 * (webfont.js), which does `link.href = cssUrl; head.appendChild(link)` — is
 * parked before the browser fetches it (a <link> only loads once connected with
 * an href, and we never set the native href when blocking). Parked into
 * data-faz-href, the same attribute the server-side process_link_tag uses, so
 * the standard link[data-faz-href] restore pass re-enables it on consent.
 * Decision + category reuse the shared resource helpers (the element type is
 * irrelevant to them — they judge by provider match). Scope mirrors the src
 * gate: this catches the `el.href = …` PROPERTY assignment, not setAttribute.
 */
function _fazGateHrefSetter(proto) {
    if (!proto) return;
    var desc = Object.getOwnPropertyDescriptor(proto, "href");
    if (!desc || typeof desc.set !== "function" || typeof desc.get !== "function" || desc.configurable === false) return;
    var nativeSet = desc.set, nativeGet = desc.get;
    Object.defineProperty(proto, "href", {
        configurable: true,
        enumerable: desc.enumerable,
        get: function () { return nativeGet.call(this); },
        set: function (val) {
            try {
                if (_fazImgShouldBlock(this, val)) {
                    this.setAttribute("data-faz-href", String(val));
                    this.setAttribute("data-faz-category", _fazImgCategory(String(val)));
                    return; // park the URL; no stylesheet fetch until consent
                }
            } catch (e) { /* fall through to the native setter on any error */ }
            nativeSet.call(this, val);
        }
    });
}
_fazGateHrefSetter(window.HTMLLinkElement && HTMLLinkElement.prototype);

// A srcset is a comma-separated candidate list ("url1 1x, url2 2x"); return the
// blocked category of the first candidate that matches a blocked provider, else "".
function _fazSrcsetBlockedCategory(el, srcset) {
    var s = String(srcset == null ? "" : srcset);
    if (!s) return "";
    var parts = s.split(",");
    for (var i = 0; i < parts.length; i++) {
        var url = parts[i].replace(/^\s+/, "").split(/\s+/)[0];
        if (url && _fazImgShouldBlock(el, url)) return _fazImgCategory(url);
    }
    return "";
}

/**
 * The src/href PROPERTY-setter gates above catch `el.src = …` / `el.href = …`, but
 * NOT `el.setAttribute('src'|'href'|'srcset', …)` — a distinct code path a page
 * builder or lazy-loader can use to assign a blocked resource at runtime with no
 * gate in the way. Override setAttribute on the resource prototypes so those
 * assignments park into the same data-faz-src / data-faz-href / data-faz-srcset
 * attributes the standard restore pass re-enables on consent. Writes the park
 * attributes via the native setAttribute so it does not re-enter this gate.
 */
// Every absolute or protocol-relative URL a markup string names. The sibling
// of _fazCssUrls for the other place a URL hides inside a value: an iframe's
// srcdoc, which the engine parses into a document of its own that no gate here
// can reach once it exists.
function _fazMarkupUrls(markup) {
    var text = String(markup == null ? "" : markup);
    // The document the engine builds from this markup decodes character
    // references, and a script inside it reads `\/` as `/`; a search for a
    // literal `//` saw neither `https:&#x2F;&#x2F;` nor `https:\/\/`. A
    // <textarea> decodes the references the way the parser does (RCDATA:
    // tags stay text), twice for a doubly-encoded one.
    try {
        var area = document.createElement("textarea");
        for (var pass = 0; pass < 2; pass++) {
            area.innerHTML = text;
            if (area.value === text) break;
            text = area.value;
        }
    } catch (e) { /* search the raw text */ }
    // Every spelling that names a host to the WHATWG parser, not just a
    // literal `//`: for a special scheme a backslash IS a slash, and any run
    // of slashes after `https:` is ignored — so `https:host`, `https:/host`,
    // `\\host`, `/\\host` and `\\/host` all fetch from that host. The server
    // already judges all of them inside a srcdoc (M2 and the backslash block
    // of test-unwatched-resource-routes-php.php) and this side read none of
    // them, which is the layer disagreement the pair keeps falling into.
    var MARKUP_URL = /(?:https?:[\\\/]*|[\\\/]{2})[^\s"'<>)\\\/][^\s"'<>)]*/gi;
    var found = [];
    var push = function (list) {
        for (var i = 0; i < list.length; i++) {
            if (found.indexOf(list[i]) === -1) found.push(list[i]);
        }
    };
    // The raw text first. Collapsing `\\/` to `/` BEFORE the match would turn
    // `\\/host` — protocol-relative to the parser — into a first-party path and
    // lose the host, so the escaped form is read as a second, separate pass
    // rather than in place: the same union _fazCssUrls does for the decoded
    // spelling of a sheet.
    push(text.match(MARKUP_URL) || []);
    var unescaped = text.replace(/\\\//g, "/");
    if (unescaped !== text) push(unescaped.match(MARKUP_URL) || []);
    // Tab, LF and CR are removed from anywhere in a URL by the URL parser
    // (`https:/<TAB>/tracker.test` is tracker.test), as the bootstrap and the
    // server strip them. More passes, not an in-place strip: removing them
    // from the whole markup can join two neighbouring tokens, and the passes
    // above still read those apart. Both orders, because the two rewrites
    // interact: `\/<TAB>tracker.test` is protocol-relative only while its
    // `\/` is kept (compact the raw text), and `\<TAB>/` becomes the escape
    // only once compacted (unescape the compacted text). Every pass can only
    // add candidates.
    var compactRaw = text.replace(/[\t\n\r]/g, "");
    if (compactRaw !== text) {
        push(compactRaw.match(MARKUP_URL) || []);
        var compactUnescaped = compactRaw.replace(/\\\//g, "/");
        if (compactUnescaped !== compactRaw) push(compactUnescaped.match(MARKUP_URL) || []);
    }
    var unescapedCompact = unescaped.replace(/[\t\n\r]/g, "");
    if (unescapedCompact !== unescaped) push(unescapedCompact.match(MARKUP_URL) || []);
    return found;
}
function _fazMarkupBlockedCategory(el, markup) {
    var urls = _fazMarkupUrls(markup);
    for (var i = 0; i < urls.length; i++) {
        if (_fazImgShouldBlock(el, urls[i])) return _fazImgCategory(urls[i]);
    }
    return "";
}
// Provenance of a park (2026-11 security audit). wp_kses_post keeps data-*
// on every post tag, so an Author or Contributor could write data-faz-data,
// data-faz-style or data-faz-background straight into post content, and the
// restore pass turned them into live attributes kses itself refuses: <object
// data> pointing anywhere, style that skipped safecss, background on table
// cells. A park this response really made — on the server, in the bootstrap
// or here — carries the response-local key (the srcdoc proof) and the names
// it parked. A list is only extended when the key on it is this response's,
// so an author-written list is never inherited.
var _FAZ_PROVEN_PARKS = { "data-faz-data": "data", "data-faz-background": "background", "data-faz-style": "style" };
function _fazProveParked(el, parkAttr, setter) {
    var name = _FAZ_PROVEN_PARKS[parkAttr];
    if (!name || !el || typeof el.getAttribute !== "function") return;
    var key = (_fazStore && _fazStore._srcdocKey) || "";
    if (!key) return;
    var set = setter || function (n, v) { el.setAttribute(n, v); };
    var list = el.getAttribute("data-faz-park-key") === key ? String(el.getAttribute("data-faz-park") || "") : "";
    if ((" " + list + " ").indexOf(" " + name + " ") === -1) list = (list ? list + " " : "") + name;
    set("data-faz-park", list);
    set("data-faz-park-key", key);
}
function _fazParkProven(el, name) {
    var key = (_fazStore && _fazStore._srcdocKey) || "";
    return !!key && el.getAttribute("data-faz-park-key") === key
        && (" " + String(el.getAttribute("data-faz-park") || "") + " ").indexOf(" " + name + " ") !== -1;
}

// A park made by ANOTHER response — markup the page fetched later (infinite
// scroll, "load more") was parked by its own response, under its own key —
// is not proven here, and stayed parked after consent until a reload. The
// server signs what it parks (data-faz-park-sig, see Park_Proof in PHP), so
// such a tag is sent to the park-proofs route, which says whether this site
// signed exactly those values. Only a confirmed tag, whose values have not
// changed since, is given this page's key; the restore pass then runs again.
// An unavailable verifier gets one retry. A verdict is final for this
// element, and only a positive verdict for its current values unblocks it.
// An attempt that has not answered, body included, within
// _FAZ_PARK_VERIFY_TIMEOUT_MS counts as unavailable: a request left pending
// kept the queue busy, so no later batch was ever asked about.
var _fazParkAsked = typeof WeakSet === "function" ? new WeakSet() : null;
var _fazParkQueue = [];
var _fazParkBusy = false;
var _FAZ_PARK_VERIFY_TIMEOUT_MS = 8000;
function _fazQueueParkVerify(el) {
    if (!_fazParkAsked || _fazParkAsked.has(el)) return;
    if (!_fazStore || !_fazStore._parkProofEndpoint || !_fazStore._srcdocKey || typeof fetch !== "function") return;
    var key = el.getAttribute("data-faz-park-key");
    if (!el.getAttribute("data-faz-park-sig") || !key || key === _fazStore._srcdocKey) return;
    _fazParkAsked.add(el);
    _fazParkQueue.push(el);
    if (_fazParkQueue.length === 1 && !_fazParkBusy) setTimeout(_fazFlushParkVerify, 0);
}
function _fazParkItem(el) {
    var names = String(el.getAttribute("data-faz-park") || "").split(/\s+/).filter(Boolean);
    return {
        names: names,
        values: names.map(function (n) { return el.getAttribute("data-faz-" + n) || ""; }),
        sig: el.getAttribute("data-faz-park-sig") || ""
    };
}
function _fazFetchParkProofs(items, mayRetry) {
    var controller = typeof AbortController === "function" ? new AbortController() : null;
    var timer = null;
    var expired = new Promise(function (resolve, reject) {
        timer = setTimeout(function () {
            if (controller) controller.abort();
            reject(new Error("Park proof verification timed out"));
        }, _FAZ_PARK_VERIFY_TIMEOUT_MS);
    });
    var attempt = Promise.resolve().then(function () {
        var init = {
            method: "POST",
            credentials: "same-origin",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ items: items })
        };
        if (controller) init.signal = controller.signal;
        return fetch(_fazStore._parkProofEndpoint, init);
    }).then(function (res) {
        if (!res || res.status === 408 || res.status >= 500) throw new Error("Park proof verification unavailable");
        return res && res.ok ? res.json() : null;
    });
    return Promise.race([attempt, expired]).then(function (data) {
        clearTimeout(timer);
        return data;
    }, function (err) {
        clearTimeout(timer);
        throw err;
    }).catch(function () {
        if (!mayRetry) return null;
        return new Promise(function (resolve) { setTimeout(resolve, 500); }).then(function () {
            return _fazFetchParkProofs(items, false);
        });
    });
}
function _fazFlushParkVerify() {
    if (_fazParkBusy || !_fazParkQueue.length) return;
    _fazParkBusy = true;
    var els = _fazParkQueue.splice(0, 50);
    var items = els.map(_fazParkItem);
    _fazFetchParkProofs(items, true).then(function (data) {
        var valid = data && Array.isArray(data.valid) ? data.valid : [];
        var confirmed = false;
        els.forEach(function (el, i) {
            if (valid[i] !== true) return;
            // Confirmed for the values sent: a value changed since is not.
            if (JSON.stringify(_fazParkItem(el)) !== JSON.stringify(items[i])) return;
            el.setAttribute("data-faz-park-key", _fazStore._srcdocKey);
            confirmed = true;
        });
        // A confirmed park keeps the key it was just given, but nothing is
        // restored while the pre-choice gate is shut (see _fazRestoreAllowed()):
        // the proof answers who parked it, not whether the visitor consented.
        if (confirmed && _fazRestoreAllowed()) _fazUnblockServerSide();
    }).catch(function () { /* stays parked: the safe failure */ }).then(function () {
        _fazParkBusy = false;
        if (_fazParkQueue.length) _fazFlushParkVerify();
    });
}

function _fazGateResourceSetAttribute(proto, opts) {
    if (!proto || typeof proto.setAttribute !== "function") return;
    var native = proto.setAttribute;
    // The one judgement both entry points share: a lower-cased LOCAL name and
    // a value, parked through the native setAttribute so nothing re-enters.
    // Returns true when the write was parked and must not reach the engine.
    function judge(el, n, value) {
        // `xlink:href` is the same URL by its legacy spelling, and it is
        // what every SVG library still writes. One gate, both names.
        if ((n === opts.urlAttr || (opts.urlAltAttr && n === opts.urlAltAttr)) && _fazImgShouldBlock(el, value)) {
            native.call(el, opts.parkAttr, String(value));
            native.call(el, "data-faz-category", _fazImgCategory(String(value)));
            _fazProveParked(el, opts.parkAttr, function (n, v) { native.call(el, n, v); });
            if (opts.hideOnPark && el.classList && !_fazHasLiveSrcdoc(el)) el.classList.add("faz-hidden");
            // Same runtime per-service reveal as the src-property gate: a
            // lazy-loader that parks the embed via setAttribute('src') is
            // equally invisible to the block-time observer. #134/#146.
            if (opts.hideOnPark) _fazRevealService(_fazResolveServiceId(String(value), (el.getAttribute && el.getAttribute("data-faz-service")) || ""));
            return true;
        }
        // A second URL attribute with a park key of its own on the same
        // element: a <video>'s poster next to its src. One category attribute
        // serves both, as the restore pass expects.
        if (opts.also && Object.prototype.hasOwnProperty.call(opts.also, n) && _fazImgShouldBlock(el, value)) {
            native.call(el, opts.also[n], String(value));
            if (!el.getAttribute("data-faz-category")) native.call(el, "data-faz-category", _fazImgCategory(String(value)));
            return true;
        }
        if (opts.markupAttr && n === opts.markupAttr) {
            var markupCat = _fazMarkupBlockedCategory(el, value);
            if (markupCat) {
                native.call(el, opts.markupParkAttr, String(value));
                native.call(el, "data-faz-srcdoc-key", _fazStore._srcdocKey || "");
                native.call(el, "data-faz-category", markupCat);
                // A parked srcdoc frame is an empty frame in the layout
                // exactly like a parked-src one; hide it the same way.
                if (opts.hideOnPark && el.classList) el.classList.add("faz-hidden");
                return true;
            }
        }
        if (n === "srcset" && opts.srcset) {
            var cat = _fazSrcsetBlockedCategory(el, value);
            if (cat) {
                native.call(el, "data-faz-srcset", String(value));
                // srcset keeps its OWN category so it never collides with a
                // src/href park's data-faz-category on the same element.
                native.call(el, "data-faz-srcset-category", cat);
                return true;
            }
        }
        return false;
    }
    Object.defineProperty(proto, "setAttribute", {
        configurable: true,
        writable: true,
        enumerable: true,
        value: function (name, value) {
            try {
                if (judge(this, String(name == null ? "" : name).toLowerCase(), value)) return;
            } catch (e) { /* fall through to native on any error */ }
            native.call(this, name, value);
            _fazForgetReplacedPark(this, String(name).toLowerCase(), value);
        }
    });
    // setAttributeNS is the only way to write a namespaced attribute, so an
    // element whose URL lives in one (SVG's xlink:href) is reachable through it
    // with the gate above never consulted. With a NULL namespace it writes the
    // very same attribute setAttribute does, on an HTML element too — a
    // `<link rel=stylesheet>` given its href through setAttributeNS(null,
    // 'href', url) fetched with nothing in front of it, because this gate used
    // to be installed for the SVG interfaces only.
    if (typeof proto.setAttributeNS !== "function") return;
    var nativeNS = proto.setAttributeNS;
    Object.defineProperty(proto, "setAttributeNS", {
        configurable: true,
        writable: true,
        enumerable: true,
        value: function (ns, name, value) {
            try {
                // The namespace and the LOCAL name are the attribute; the
                // prefix is the caller's choice. Comparing the qualified name
                // let `setAttributeNS(XLINK, 'p:href', url)` through.
                var qname = String(name == null ? "" : name);
                var local = qname.slice(qname.indexOf(":") + 1).toLowerCase();
                var nsStr = ns == null ? "" : String(ns);
                if (opts.ns) {
                    if (local === opts.urlAttr && (nsStr === "" || nsStr === "http://www.w3.org/1999/xlink") && _fazImgShouldBlock(this, value)) {
                        native.call(this, opts.parkAttr, String(value));
                        native.call(this, "data-faz-category", _fazImgCategory(String(value)));
                        var parkedEl = this;
                        _fazProveParked(parkedEl, opts.parkAttr, function (n, v) { native.call(parkedEl, n, v); });
                        return;
                    }
                } else if (nsStr === "" && judge(this, local, value)) {
                    return;
                }
            } catch (e) { /* fall through to native on any error */ }
            nativeNS.call(this, ns, name, value);
            if (ns == null || ns === "") _fazForgetReplacedPark(this, String(name).toLowerCase(), value);
        }
    });
}
_fazGateResourceSetAttribute(window.HTMLImageElement && HTMLImageElement.prototype, { urlAttr: "src", parkAttr: "data-faz-src", hideOnPark: false, srcset: true });
_fazGateResourceSetAttribute(window.HTMLIFrameElement && HTMLIFrameElement.prototype, { urlAttr: "src", parkAttr: "data-faz-src", hideOnPark: true, srcset: false, markupAttr: "srcdoc", markupParkAttr: "data-faz-srcdoc" });
_fazGateResourceSetAttribute(window.HTMLLinkElement && HTMLLinkElement.prototype, { urlAttr: "href", parkAttr: "data-faz-href", hideOnPark: false, srcset: false });
_fazGateResourceSetAttribute(window.HTMLSourceElement && HTMLSourceElement.prototype, { urlAttr: "src", parkAttr: "data-faz-src", hideOnPark: false, srcset: true });
// The same six element types the src-property gate above covers, by their
// attribute route; <video> carries poster too and <object> fetches through
// `data`. Each parks into the key its restore branch reads.
_fazGateResourceSetAttribute(window.HTMLVideoElement && HTMLVideoElement.prototype, { urlAttr: "src", parkAttr: "data-faz-src", hideOnPark: false, srcset: false, also: { poster: "data-faz-poster" } });
_fazGateResourceSetAttribute(window.HTMLAudioElement && HTMLAudioElement.prototype, { urlAttr: "src", parkAttr: "data-faz-src", hideOnPark: false, srcset: false });
_fazGateResourceSetAttribute(window.HTMLEmbedElement && HTMLEmbedElement.prototype, { urlAttr: "src", parkAttr: "data-faz-src", hideOnPark: false, srcset: false });
_fazGateResourceSetAttribute(window.HTMLObjectElement && HTMLObjectElement.prototype, { urlAttr: "data", parkAttr: "data-faz-data", hideOnPark: false, srcset: false });
_fazGateResourceSetAttribute(window.HTMLTrackElement && HTMLTrackElement.prototype, { urlAttr: "src", parkAttr: "data-faz-src", hideOnPark: false, srcset: false });
_fazGateResourceSetAttribute(window.HTMLInputElement && HTMLInputElement.prototype, { urlAttr: "src", parkAttr: "data-faz-src", hideOnPark: false, srcset: false });
// The SVG namespace fetches through its own elements and its own attribute
// spelling: <image> is an <img> by another name, <use href="https://x/s.svg#i">
// fetches an external document, and an SVG <script href> EXECUTES. None of them
// was gated anywhere — not here, not in the bootstrap's element map (keyed on
// nodeName, which is uppercase only for HTML), not in the server-side pass.
// The legacy `background` presentation attribute fetches an image and is
// honoured on the body and on every table part. It belongs to no single
// interface, so the gate goes on each one that can carry it.
["HTMLBodyElement", "HTMLTableElement", "HTMLTableRowElement", "HTMLTableCellElement", "HTMLTableSectionElement"].forEach(function (name) {
    _fazGateResourceSetAttribute(window[name] && window[name].prototype, {
        urlAttr: "background", parkAttr: "data-faz-background", hideOnPark: false, srcset: false
    });
});
// <feImage href> fetches exactly as <image href> does; jsdom has no interface
// for it, so its gate is a no-op there and the sweep below is what the tests
// exercise. Known limit, shared with the bootstrap and listed in its header:
// `image.href.baseVal = url` writes through SVGAnimatedString and reaches the
// engine with neither of these two APIs called. It is not interceptable
// without wrapping the `href` GETTER to hand out a proxy object, which this
// file does not do; libraries write SVG URLs through setAttribute and
// setAttributeNS, which are gated here.
["SVGImageElement", "SVGUseElement", "SVGScriptElement", "SVGFEImageElement"].forEach(function (name) {
    _fazGateResourceSetAttribute(window[name] && window[name].prototype, {
        urlAttr: "href", urlAltAttr: "xlink:href", parkAttr: "data-faz-href",
        hideOnPark: false, srcset: false, ns: true
    });
});

/**
 * The IDL route for a MARKUP attribute: `iframe.srcdoc = html`. The
 * setAttribute gate above judges srcdoc, but a property assignment never calls
 * setAttribute, and the deferred bootstrap replays a held `srcdoc` as exactly
 * that assignment on this prototype at handoff — so without this gate a frame
 * assigned after it was appended, or found by id in server markup, was applied
 * live under a refusing policy. Same judgement as the attribute route: the
 * markup is a document, parked whole when it names a blocked provider.
 */
function _fazGateSrcdocSetter(proto) {
    if (!proto) return;
    var desc = Object.getOwnPropertyDescriptor(proto, "srcdoc");
    if (!desc || typeof desc.set !== "function" || typeof desc.get !== "function" || desc.configurable === false) return;
    var nativeSet = desc.set, nativeGet = desc.get;
    Object.defineProperty(proto, "srcdoc", {
        configurable: true,
        enumerable: desc.enumerable,
        get: function () { return nativeGet.call(this); },
        set: function (val) {
            try {
                var cat = _fazMarkupBlockedCategory(this, val);
                if (cat) {
                    this.setAttribute("data-faz-srcdoc", String(val));
                    this.setAttribute("data-faz-srcdoc-key", _fazStore._srcdocKey || "");
                    this.setAttribute("data-faz-category", cat);
                    if (this.classList) this.classList.add("faz-hidden");
                    return; // park the document; the engine never parses it
                }
            } catch (e) { /* fall through to the native setter on any error */ }
            nativeSet.call(this, val);
        }
    });
}
_fazGateSrcdocSetter(window.HTMLIFrameElement && HTMLIFrameElement.prototype);

/**
 * The IDL route for the legacy `background` attribute: `document.body.background
 * = url`. Only <body> reflects it as a property; the setAttribute gate above
 * covers the attribute route on every element that honours it.
 */
function _fazGateBackgroundSetter(proto) {
    if (!proto) return;
    var desc = Object.getOwnPropertyDescriptor(proto, "background");
    if (!desc || typeof desc.set !== "function" || typeof desc.get !== "function" || desc.configurable === false) return;
    var nativeSet = desc.set, nativeGet = desc.get;
    Object.defineProperty(proto, "background", {
        configurable: true,
        enumerable: desc.enumerable,
        get: function () { return nativeGet.call(this); },
        set: function (val) {
            try {
                if (_fazImgShouldBlock(this, val)) {
                    this.setAttribute("data-faz-background", String(val));
                    this.setAttribute("data-faz-category", _fazImgCategory(String(val)));
                    _fazProveParked(this, "data-faz-background");
                    return;
                }
            } catch (e) { /* fall through to the native setter on any error */ }
            nativeSet.call(this, val);
        }
    });
}
_fazGateBackgroundSetter(window.HTMLBodyElement && HTMLBodyElement.prototype);

/**
 * The IDL route for a URL attribute that is not `src`: `video.poster = url`
 * and `object.data = url`. Same judgement as the src gate, parked into the key
 * the restore pass reads for that attribute (data-faz-poster, data-faz-data).
 */
function _fazGateUrlPropertySetter(proto, prop, parkAttr) {
    if (!proto) return;
    var desc = Object.getOwnPropertyDescriptor(proto, prop);
    if (!desc || typeof desc.set !== "function" || typeof desc.get !== "function" || desc.configurable === false) return;
    var nativeSet = desc.set, nativeGet = desc.get;
    Object.defineProperty(proto, prop, {
        configurable: true,
        enumerable: desc.enumerable,
        get: function () { return nativeGet.call(this); },
        set: function (val) {
            try {
                if (_fazImgShouldBlock(this, val)) {
                    this.setAttribute(parkAttr, String(val));
                    if (!this.getAttribute("data-faz-category")) this.setAttribute("data-faz-category", _fazImgCategory(String(val)));
                    _fazProveParked(this, parkAttr);
                    return;
                }
            } catch (e) { /* fall through to the native setter on any error */ }
            nativeSet.call(this, val);
        }
    });
}
_fazGateUrlPropertySetter(window.HTMLVideoElement && HTMLVideoElement.prototype, "poster", "data-faz-poster");
_fazGateUrlPropertySetter(window.HTMLObjectElement && HTMLObjectElement.prototype, "data", "data-faz-data");

// srcset PROPERTY setter (img.srcset = …) — the sibling of the .src/.href property
// gates. Without it, a runtime `.srcset` assignment writes the attribute directly
// and the browser can fetch a blocked candidate before consent. Parks into the same
// data-faz-srcset the restore pass re-enables. Native setter writes avoid re-entry.
function _fazGateSrcsetSetter(proto) {
    if (!proto) return;
    var desc = Object.getOwnPropertyDescriptor(proto, "srcset");
    if (!desc || typeof desc.set !== "function" || typeof desc.get !== "function" || desc.configurable === false) return;
    var nativeSet = desc.set, nativeGet = desc.get;
    Object.defineProperty(proto, "srcset", {
        configurable: true,
        enumerable: desc.enumerable,
        get: function () { return nativeGet.call(this); },
        set: function (val) {
            try {
                var cat = _fazSrcsetBlockedCategory(this, val);
                if (cat) {
                    this.setAttribute("data-faz-srcset", String(val));
                    this.setAttribute("data-faz-srcset-category", cat);
                    return;
                }
            } catch (e) { /* fall through to native */ }
            nativeSet.call(this, val);
            _fazForgetReplacedPark(this, "srcset", val);
        }
    });
}
_fazGateSrcsetSetter(window.HTMLImageElement && HTMLImageElement.prototype);
_fazGateSrcsetSetter(window.HTMLSourceElement && HTMLSourceElement.prototype);

// Best-effort park for a resource element that entered the DOM via HTML parsing
// (innerHTML / server-rendered markup the MutationObserver sees), where neither
// the property setter nor setAttribute was called. Async relative to parsing, so
// not a hard guarantee against the first fetch — the synchronous setter/setAttribute
// gates cover the runtime-assignment case; this is the backstop for parsed markup.
// A park key already on the element is not evidence that it was parked: a
// LIVE attribute next to it is what fetches, so it is judged regardless (the
// server's rule too: "a bare sentinel does not exempt"). For the same reason
// a category already on the element only labels the park when that category
// is itself still blocked; an allowed one written into the markup would hand
// the parked provider URL back at the very first restore pass.
function _fazLabelParkCategory(el, category) {
    var current = el.getAttribute("data-faz-category");
    if (!current || !_fazIsResourceCategoryBlocked(current)) el.setAttribute("data-faz-category", category);
}
function _fazParkResourceElementIfBlocked(el) {
    if (!el || el.nodeType !== 1 || !el.getAttribute) return;
    var tag = (el.nodeName || "").toLowerCase();
    try {
        // An <input> only fetches as type=image; every other input would be
        // parked for nothing. Same filter the bootstrap's backstop applies.
        var inputImage = tag === "input" && String(el.getAttribute("type") || "").toLowerCase() === "image";
        if (tag === "img" || tag === "iframe" || tag === "source"
            || tag === "video" || tag === "audio" || tag === "embed" || tag === "track" || inputImage) {
            if (tag === "img" || tag === "source") _fazReleaseExemptFeedImage(el);
            var src = el.getAttribute("src");
            var parkedFrameSrc = false;
            if (src && _fazImgShouldBlock(el, src)) {
                el.setAttribute("data-faz-src", src);
                el.setAttribute("data-faz-category", _fazImgCategory(src));
                el.removeAttribute("src");
                parkedFrameSrc = tag === "iframe";
            }
            // The poster frame fetches before any play: an i.ytimg.com or
            // i.vimeocdn.com poster is a request to the provider with the
            // visitor's IP and referrer, judged like the src next to it.
            var poster = tag === "video" ? el.getAttribute("poster") : null;
            if (poster && _fazImgShouldBlock(el, poster)) {
                el.setAttribute("data-faz-poster", poster);
                _fazLabelParkCategory(el, _fazImgCategory(poster));
                el.removeAttribute("poster");
            }
            var doc = el.getAttribute("srcdoc");
            if (doc) {
                // srcdoc is a document, not a URL: judged whole, because what
                // it names is fetched by a parser this side cannot intercept.
                var docCat = _fazMarkupBlockedCategory(el, doc);
                if (docCat) {
                    el.setAttribute("data-faz-srcdoc", doc);
                    el.setAttribute("data-faz-srcdoc-key", _fazStore._srcdocKey || "");
                    el.setAttribute("data-faz-category", docCat);
                    el.removeAttribute("srcdoc");
                    if (el.classList) el.classList.add("faz-hidden");
                }
            }
            // Hidden once the srcdoc has been judged: a frame whose srcdoc
            // stays live shows that document, not the parked src (the "lite
            // embed" facade), and is left visible like the server leaves it.
            if (parkedFrameSrc && el.classList && !_fazHasLiveSrcdoc(el)) el.classList.add("faz-hidden");
            var ss = el.getAttribute("srcset");
            if (ss) {
                var c = _fazSrcsetBlockedCategory(el, ss);
                if (c) { el.setAttribute("data-faz-srcset", ss); el.setAttribute("data-faz-srcset-category", c); el.removeAttribute("srcset"); }
            }
        } else if (tag === "object") {
            // <object data> is an HTML sink as much as a resource fetch: to
            // youtube.com/embed it is the whole player. Parked under its own
            // key, which the restore pass admits back as absolute http(s) only.
            var data = el.getAttribute("data");
            if (data && _fazImgShouldBlock(el, data)) {
                el.setAttribute("data-faz-data", data);
                el.setAttribute("data-faz-category", _fazImgCategory(data));
                _fazProveParked(el, "data-faz-data");
                el.removeAttribute("data");
            }
        } else if (tag === "image" || tag === "use" || tag === "feimage" || (tag === "script" && el.namespaceURI === "http://www.w3.org/2000/svg")) {
            // Parser-built SVG, which is the common case: an inline <svg> in the
            // page's own HTML, or markup a script wrote. Both spellings are read
            // and both are removed, so nothing is left for the engine to resolve.
            // Read through the namespace as well: a legacy href written under
            // another prefix (`p:href` on the xlink namespace) is the same
            // attribute and is not spelled `xlink:href` in the DOM.
            var svgHref = el.getAttribute("href") || el.getAttribute("xlink:href")
                || (typeof el.getAttributeNS === "function" ? el.getAttributeNS("http://www.w3.org/1999/xlink", "href") : null);
            if (svgHref && _fazImgShouldBlock(el, svgHref)) {
                el.setAttribute("data-faz-href", svgHref);
                el.setAttribute("data-faz-category", _fazImgCategory(svgHref));
                el.removeAttribute("href");
                try { el.removeAttributeNS("http://www.w3.org/1999/xlink", "href"); } catch (e) { /* not namespaced */ }
                el.removeAttribute("xlink:href");
            }
        }
        // Any element at all, so it is checked outside the tag branches: the
        // attribute is what fetches, not the tag.
        var bg = el.getAttribute("background");
        if (bg && _fazImgShouldBlock(el, bg)) {
            el.setAttribute("data-faz-background", bg);
            el.setAttribute("data-faz-category", _fazImgCategory(bg));
            _fazProveParked(el, "data-faz-background");
            el.removeAttribute("background");
        }
        if (tag === "link") {
            var href = el.getAttribute("href");
            var rel = (el.getAttribute("rel") || "").toLowerCase();
            // Same rel set the server-side pass gates (process_link_tag in
            // class-frontend.php). It used to be "stylesheet" alone, so a
            // <link rel="preload" href="https://tracker/…"> written with
            // innerHTML AFTER load walked straight past a filter that would
            // have caught the identical tag in the original HTML. A fetch is a
            // fetch whenever the element arrives.
            // rel is a space-separated TOKEN LIST, so match whole tokens. A
            // substring test made "dns-prefetch" contain "prefetch" and gated it,
            // which the server pass deliberately does not: dns-prefetch and
            // preconnect resolve DNS and open sockets without fetching a
            // resource, so holding them until consent delays the page for no
            // privacy gain. process_link_tag() splits and array_intersects for
            // exactly this reason; the observer now agrees with it.
            var gated = false;
            var rels = ["stylesheet", "preload", "modulepreload", "prefetch", "prerender"];
            var relTokens = rel.split(/\s+/);
            for (var ri = 0; ri < rels.length; ri++) {
                if (relTokens.indexOf(rels[ri]) !== -1) { gated = true; break; }
            }
            if (gated && href && _fazImgShouldBlock(el, href)) {
                el.setAttribute("data-faz-href", href);
                el.setAttribute("data-faz-category", _fazImgCategory(href));
                el.removeAttribute("href");
            }
            // A preload can carry its URL in imagesrcset instead of href, and
            // then href alone is nothing to neutralise.
            // _fazSrcsetBlockedCategory, NOT _fazImgShouldBlock: imagesrcset is a
            // CANDIDATE LIST, and the single-URL check bails on the first token
            // whenever it looks same-origin. "/local.jpg 1x, https://tracker/px 2x"
            // starts with "/", so it returned false and the tracker candidate was
            // never even looked at. The list helper walks every candidate, which
            // is the same reason the srcset path already uses it.
            var iss = el.getAttribute("imagesrcset");
            if (gated && iss) {
                var issCat = _fazSrcsetBlockedCategory(el, iss);
                if (issCat) {
                    el.setAttribute("data-faz-imagesrcset", iss);
                    _fazLabelParkCategory(el, issCat);
                    el.removeAttribute("imagesrcset");
                }
            }
        }
    } catch (e) { /* leave the element untouched on error */ }
}

var _FAZ_INERT_CSS_URL = 'data:application/octet-stream,';

function _fazAggressiveCssUrlBlockingEnabled() {
    return !!(_fazStore && _fazStore._aggressiveCssUrlBlocking);
}

// A CSS escape, as the CSS tokenizer consumes it: `\XX` (one to six hex
// digits, one optional whitespace swallowed after them) or `\c` for any other
// character. `u\72l(` is `url(` to the tokenizer, `\75 rl(` is too, and
// `tracker\.test` is `tracker.test` — none of which a regex over the raw text
// could see, so each of them fetched.
function _fazCssDecodeEscapes(css) {
    if (!css || typeof css !== "string" || css.indexOf("\\") === -1) return css;
    // CRLF is ONE whitespace to the tokenizer after a hex escape; eating the
    // CR alone left `u\nrl(`, which no extraction regex reads as url(.
    return css.replace(/\\([0-9a-f]{1,6})(?:\r\n|[ \t\n\r\f])?|\\([\s\S])/gi, function (_m, hex, ch) {
        if (hex) {
            var cp = parseInt(hex, 16);
            if (!cp || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return "\ufffd";
            try { return String.fromCodePoint(cp); } catch (_e) { return "\ufffd"; }
        }
        return ch;
    });
}

// Every URL a stylesheet names, read the way the CSS tokenizer reads it:
// url() in its three forms, `@import` followed by a string with or without
// whitespace, the string form of image-set(), and all of them again on a copy
// with CSS escapes decoded, because an escape can hide the function name or
// a character of the host from the raw text.
// The bare branch of the url() pattern stops at the first whitespace, which is
// right for the RAW text: an unquoted url() token cannot hold one. On the
// DECODED copy it is wrong — an escape that decoded to a space put one inside
// the token, so `url(https://tracker.test/a\ b.png)` matched neither pass and
// no URL was read out of the sheet at all. On the decoded text the whitespace
// is already part of the URL the engine resolved, so the body runs to the
// closing paren instead.
// A CSS string ends at an UNESCAPED quote: `url("https://host/a\".png")` is one
// string whose value holds a quote, and the engine fetches it. Reading the body
// as `[^"]*` stopped at the escaped quote, failed the closing paren, and let the
// bare branch swallow the whole thing INCLUDING the quotes — a token that
// resolves against the page and lands on the site's own origin, so the third
// party was never named and never blocked. The two alternatives below are
// disjoint on their first character, so this cannot backtrack badly.
var _FAZ_CSS_URL_BARE = /url\(\s*(?:"((?:[^"\\]|\\[\s\S])*)"|'((?:[^'\\]|\\[\s\S])*)'|([^\)\s]+))\s*\)/gi;
var _FAZ_CSS_URL_DECODED = /url\(\s*(?:"((?:[^"\\]|\\[\s\S])*)"|'((?:[^'\\]|\\[\s\S])*)'|([^\)]+?))\s*\)/gi;
// A url( left OPEN: the tokenizer reads to the end of the text as the URL, and
// the engine fetches it. That is the shape a sheet has while a held fragment
// has not landed yet, and the shape a truncated sheet keeps for good — so it
// is not exotic. bootstrap.js has held it all along (CSS_URL_OPEN) and this
// extractor did not, which made the two layers disagree on the same text: the
// pre-runtime blocker parked the sheet and the runtime that arrived afterwards
// read it as clean. Anchored at the end, so only a genuinely unclosed token
// matches.
var _FAZ_CSS_URL_OPEN = /url\(\s*(?:"((?:[^"\\]|\\[\s\S])*)|'((?:[^'\\]|\\[\s\S])*)|([^\)\s]*))\s*$/i;
// image-set() and src() name a file with a bare string and no url() around it.
// src() was the other form bootstrap.js read and this one did not.
//
// The body allows ONE level of nesting, which is the depth bootstrap.js's
// CSS_STRING_FN has always had. A flat `[^()]*` stopped at the first nested
// token, so `image-set(url(a.png) 1x, "https://tracker.test/b.png" 2x)` never
// reached the string after the url() — the server parked that sheet and the
// runtime called it clean, which is the layer disagreement this pair keeps
// falling back into. Deeper nesting than one level is not valid in either
// function's grammar.
var _FAZ_CSS_STRING_FN = /(?:-webkit-)?(?:image-set|src)\(((?:[^()]|\([^()]*\))*)\)/gi;
function _fazCssUrlsRaw(css, decoded) {
    var urls = [];
    if (!css || typeof css !== "string") return urls;
    css.replace(decoded ? _FAZ_CSS_URL_DECODED : _FAZ_CSS_URL_BARE, function (_m, dq, sq, bare) {
        urls.push(dq || sq || bare || "");
        return _m;
    });
    // Same reason as the url() string above: the body must cross an escaped
    // quote, or `@import"https://host/a\".css"` names nothing.
    css.replace(/@import\s*(["'])((?:(?!\1)[^\\]|\\[\s\S])+)\1/gi, function (_m, _q, url) {
        urls.push(url || "");
        return _m;
    });
    css.replace(_FAZ_CSS_STRING_FN, function (_m, inner) {
        String(inner).replace(/"((?:[^"\\]|\\[\s\S])*)"|'((?:[^'\\]|\\[\s\S])*)'/g, function (_s, dq, sq) {
            urls.push(dq || sq || "");
            return _s;
        });
        return _m;
    });
    var open = _FAZ_CSS_URL_OPEN.exec(css);
    if (open && (open[1] || open[2] || open[3])) urls.push(open[1] || open[2] || open[3]);
    return urls;
}
// A comment is a comment only outside a string (`content:"/*"` is content),
// so whole strings are consumed first and given back untouched. Twin of
// CSS_COMMENT in bootstrap.js and of css_strip_comments() in PHP.
var _FAZ_CSS_COMMENT = /("(?:[^"\\\n]|\\[\s\S])*"|'(?:[^'\\\n]|\\[\s\S])*')|\/\*[\s\S]*?\*\//g;
function _fazCssStripComments(css) {
    return String(css).replace(_FAZ_CSS_COMMENT, function (_m, str) { return str || ""; });
}
function _fazCssUrls(css) {
    var urls = _fazCssUrlsRaw(css);
    var add = function (text) {
        if (text === css) return;
        var more = _fazCssUrlsRaw(text, true);
        for (var i = 0; i < more.length; i++) {
            if (urls.indexOf(more[i]) === -1) urls.push(more[i]);
        }
    };
    var decoded = _fazCssDecodeEscapes(css);
    add(decoded);
    // A comment between two tokens is nothing to the tokenizer, so
    // `@import/*c*/"https://…"` imports that string, and no pattern read it
    // while the comment was in the way: one more pass on the text with its
    // comments removed (before escapes are decoded, as the tokenizer does).
    // That pass can only ADD URLs. The stripper cannot tell where the
    // tokenizer is: `/*` inside an unquoted url(…) is part of the URL, and
    // inside an unterminated string it starts nothing, so stripping there
    // deletes text the engine keeps. The passes above still read it.
    var uncommented = _fazCssDecodeEscapes(_fazCssStripComments(css));
    if (uncommented !== decoded) add(uncommented);
    return urls;
}

// Judged on host and path, exactly as policy.url judges a URL for the
// bootstrap: a substring match over the whole URL called
// `cdn.site.test/p.png?u=tracker.test` a tracker, the bootstrap did not, the
// two layers' neutralised forms diverged, _fazPrimeStyleCssMarkers() could
// not adopt the server's original, and the first append lost it. Escapes are
// decoded first so `tracker\.test` is the host it is to the tokenizer.
function _fazCssUrlShouldBlock(url) {
    if (!url || typeof url !== "string") return false;
    url = _fazCssDecodeEscapes(url).trim();
    if (!url || url.charAt(0) === "#" || /^data:/i.test(url) || /^blob:/i.test(url)) return false;
    if (_fazIsUserWhitelisted(url)) return false;
    var endpoint = _fazExtractEndpoint(url);
    if (!endpoint) return false;
    return _fazShouldBlockProvider(endpoint);
}

function _fazCssShouldBlock(css) {
    var urls = _fazCssUrls(css);
    for (var i = 0; i < urls.length; i++) {
        if (_fazCssUrlShouldBlock(urls[i])) return true;
    }
    return false;
}

function _fazCssBlockedCategory(css) {
    var urls = _fazCssUrls(css);
    for (var i = 0; i < urls.length; i++) {
        if (_fazCssUrlShouldBlock(urls[i])) return _fazImgCategory(_fazExtractEndpoint(_fazCssDecodeEscapes(urls[i])) || urls[i]);
    }
    return "functional";
}

// Neutralise in place what a regex over the raw text can reach: url(), an
// @import string, an image-set() string. What it cannot reach — a URL or a
// function name spelled through CSS escapes — is still found by _fazCssUrls
// on the decoded copy, and a sheet that still fetches after the in-place pass
// is blocked WHOLE: empty live text, the original in the marker, restored on
// consent. Partial is not an option there; partial is how it fetched.
function _fazNeutralizeCssUrls(css) {
    if (!css || typeof css !== "string") return css;
    var out = css.replace(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^\)\s]+))\s*\)/gi, function (match, dq, sq, bare) {
        var url = dq || sq || bare || "";
        return _fazCssUrlShouldBlock(url) ? 'url("' + _FAZ_INERT_CSS_URL + '")' : match;
    });
    out = out.replace(/(@import\s*)(["'])([^"']+)\2/gi, function (match, prefix, _quote, url) {
        return _fazCssUrlShouldBlock(url) ? prefix + 'url("' + _FAZ_INERT_CSS_URL + '")' : match;
    });
    out = out.replace(/((?:-webkit-)?image-set\()([^()]*)(\))/gi, function (match, open, inner, close) {
        var replaced = String(inner).replace(/"([^"]*)"|'([^']*)'/g, function (str, dq, sq) {
            return _fazCssUrlShouldBlock(dq || sq || "") ? '"' + _FAZ_INERT_CSS_URL + '"' : str;
        });
        return open + replaced + close;
    });
    if (_fazCssShouldBlock(out)) return "";
    return out;
}

function _fazBase64EncodeUtf8(str) {
    try {
        return btoa(unescape(encodeURIComponent(str)));
    } catch (_e) {
        return "";
    }
}

function _fazBase64DecodeUtf8(encoded) {
    try {
        return decodeURIComponent(escape(atob(encoded)));
    } catch (_e) {
        return "";
    }
}

var _fazStyleOriginalCssByNode = window.WeakMap ? new WeakMap() : null;

function _fazIsStyleTextNode(node) {
    return !!(node && (node.nodeType === 3 || node.nodeType === 4));
}

function _fazHasStyleNodeOriginalCss(node) {
    if (!node) return false;
    if (_fazStyleOriginalCssByNode && _fazStyleOriginalCssByNode.has(node)) return true;
    return Object.prototype.hasOwnProperty.call(node, "__fazOriginalCss");
}

function _fazSetStyleNodeOriginalCss(node, css) {
    if (!node) return;
    if (_fazStyleOriginalCssByNode) _fazStyleOriginalCssByNode.set(node, String(css || ""));
    try { node.__fazOriginalCss = String(css || ""); } catch (_e) { /* ignore expando failures */ }
}

function _fazClearStyleNodeOriginalCss(node) {
    if (!node) return;
    if (_fazStyleOriginalCssByNode) _fazStyleOriginalCssByNode.delete(node);
    try { delete node.__fazOriginalCss; } catch (_e) { /* ignore expando failures */ }
}

function _fazGetStyleNodeOriginalCss(node) {
    if (!node) return "";
    if (_fazStyleOriginalCssByNode && _fazStyleOriginalCssByNode.has(node)) {
        return _fazStyleOriginalCssByNode.get(node) || "";
    }
    if (Object.prototype.hasOwnProperty.call(node, "__fazOriginalCss")) {
        return node.__fazOriginalCss || "";
    }
    return typeof node.nodeValue === "string" ? node.nodeValue : "";
}

function _fazPrimeStyleCssMarkers(style) {
    if (!style || !style.getAttribute || !style.childNodes) return;
    var encoded = style.getAttribute("data-faz-css") || "";
    if (!encoded) return;
    var original = _fazBase64DecodeUtf8(encoded);
    if (!original) return;
    // A sheet parked WHOLE — by the bootstrap, by the markup sink, or by the
    // server — has an empty live text and therefore no child at all, which
    // no element can carry in markup. Give it the empty Text node that holds
    // the original, or the first append() would read no original, drop the
    // marker, and lose the sheet.
    if (style.childNodes.length === 0 && _fazNeutralizeCssUrls(original) === "" && _fazNativeNodeAppendChild) {
        var holder = (style.ownerDocument || document).createTextNode("");
        _fazNativeNodeAppendChild.call(style, holder);
        _fazSetStyleNodeOriginalCss(holder, original);
        return;
    }
    // The OTHER shape a park whole takes, and the one the pre-runtime blocker
    // actually writes: emptySheet() (bootstrap.js) leaves exactly ONE empty
    // Text node, for this very reason. Only the no-children case was covered,
    // so a sheet parked by the bootstrap reached the equality below — which
    // compares the neutralised original against an empty string and can never
    // hold — was never adopted, and the first append dropped its marker.
    if (style.childNodes.length === 1 && _fazIsStyleTextNode(style.childNodes[0])
        && !_fazHasStyleNodeOriginalCss(style.childNodes[0])
        && (style.childNodes[0].nodeValue || "") === "") {
        _fazSetStyleNodeOriginalCss(style.childNodes[0], original);
        return;
    }
    if (style.childNodes.length === 1 && _fazIsStyleTextNode(style.childNodes[0]) && !_fazHasStyleNodeOriginalCss(style.childNodes[0])) {
        // Only adopt the parked original when the live node still holds its
        // neutralized form (server-rendered <style data-faz-css> with the inert
        // CSS as its content). If the node was overwritten with different CSS —
        // e.g. `style.textContent = "body{color:red}"` after a prior blocked
        // write left a stale data-faz-css — its value won't match, so priming is
        // skipped and the restore pass can't resurrect the old blocked CSS.
        if (_fazNeutralizeCssUrls(original) === style.childNodes[0].nodeValue) {
            _fazSetStyleNodeOriginalCss(style.childNodes[0], original);
        }
    }
}

function _fazStyleOriginalCss(style) {
    if (!style || !style.childNodes) return "";
    _fazPrimeStyleCssMarkers(style);
    var css = "";
    for (var i = 0; i < style.childNodes.length; i++) {
        var node = style.childNodes[i];
        css += _fazIsStyleTextNode(node) ? _fazGetStyleNodeOriginalCss(node) : (node.textContent || "");
    }
    return css;
}

function _fazSyncStyleCssAttribute(style) {
    if (!style || !style.setAttribute || !style.removeAttribute) return;
    var original = _fazStyleOriginalCss(style);
    if (original && _fazStore._block && _fazCssShouldBlock(original)) {
        var encoded = _fazBase64EncodeUtf8(original);
        if (encoded) style.setAttribute("data-faz-css", encoded);
        style.setAttribute("data-faz-category", _fazCssBlockedCategory(original));
    } else {
        style.removeAttribute("data-faz-css");
        style.removeAttribute("data-faz-category");
    }
}

function _fazPrepareStyleStringArg(style, css) {
    if (!_fazStore._block || !css || typeof css !== "string" || !_fazCssShouldBlock(css)) return css;
    var doc = (style && style.ownerDocument) || document;
    var node = doc.createTextNode(_fazNeutralizeCssUrls(css));
    _fazSetStyleNodeOriginalCss(node, css);
    return node;
}

function _fazPrepareStyleTextNode(style, node) {
    if (!_fazIsStyleTextNode(node)) return;
    var original = _fazGetStyleNodeOriginalCss(node);
    if (!_fazStore._block || !original || !_fazCssShouldBlock(original)) {
        if (_fazHasStyleNodeOriginalCss(node) && node.nodeValue !== original) node.nodeValue = original;
        _fazClearStyleNodeOriginalCss(node);
        return;
    }
    var neutralized = _fazNeutralizeCssUrls(original);
    _fazSetStyleNodeOriginalCss(node, original);
    if (node.nodeValue !== neutralized) node.nodeValue = neutralized;
}

function _fazPrepareStyleNodeTree(style, node) {
    if (_fazIsStyleTextNode(node)) {
        _fazPrepareStyleTextNode(style, node);
        return;
    }
    if (!node || !node.childNodes) return;
    for (var i = 0; i < node.childNodes.length; i++) {
        _fazPrepareStyleNodeTree(style, node.childNodes[i]);
    }
}

function _fazFindAccessorDescriptor(proto, prop) {
    while (proto) {
        var desc = Object.getOwnPropertyDescriptor(proto, prop);
        if (desc) return desc;
        proto = Object.getPrototypeOf(proto);
    }
    return null;
}

function _fazGateStyleTextSetter(proto, prop, onlyStyle) {
    if (!proto) return;
    var desc = _fazFindAccessorDescriptor(proto, prop);
    if (!desc || typeof desc.set !== "function" || typeof desc.get !== "function" || desc.configurable === false) return;
    var nativeSet = desc.set, nativeGet = desc.get;
    Object.defineProperty(proto, prop, {
        configurable: true,
        enumerable: desc.enumerable,
        get: function () { return nativeGet.call(this); },
        set: function (val) {
            // Installed on a shared interface (innerText lives on HTMLElement)
            // the gate applies to a <style> alone; any other element's text
            // is not CSS and must not be rewritten.
            if (onlyStyle && (this.nodeName || "").toLowerCase() !== "style") return nativeSet.call(this, val);
            var s = String(val == null ? "" : val);
            // Fail open on any error in the CSS-block logic: assign the original
            // CSS rather than dropping it (a thrown error must never blank the
            // page's inline styles).
            try {
                if (_fazStore._block && s && _fazCssShouldBlock(s)) {
                    nativeSet.call(this, _fazNeutralizeCssUrls(s));
                    // A sheet blocked whole has an EMPTY live text, and an empty
                    // textContent write leaves no text node to carry the
                    // original; give it one, or the marker could not be written
                    // and the original would be lost.
                    var holder = this.firstChild;
                    if (!_fazIsStyleTextNode(holder) && _fazNativeNodeAppendChild) {
                        holder = (this.ownerDocument || document).createTextNode("");
                        _fazNativeNodeAppendChild.call(this, holder);
                    }
                    if (_fazIsStyleTextNode(holder)) _fazSetStyleNodeOriginalCss(holder, s);
                } else {
                    nativeSet.call(this, s);
                }
                _fazSyncStyleCssAttribute(this);
            } catch (e) {
                try {
                    this.removeAttribute("data-faz-css");
                    this.removeAttribute("data-faz-category");
                } catch (_ignore) { /* ignore */ }
                nativeSet.call(this, s);
            }
        }
    });
}

function _fazGateStyleTextNodeMethod(proto, methodName) {
    if (!proto || !window.Node) return;
    var native = proto[methodName]
        || (Node.prototype && Node.prototype[methodName])
        || (window.Element && Element.prototype && Element.prototype[methodName]);
    if (typeof native !== "function") return;
    Object.defineProperty(proto, methodName, {
        // writable + enumerable to match the native inherited method's descriptor
        // shape, so a later `HTMLStyleElement.prototype.<m> = fn` reassignment
        // (polyfills, other libs) doesn't throw in strict mode.
        configurable: true,
        writable: true,
        enumerable: true,
        value: function () {
            var args = Array.prototype.slice.call(arguments);
            if (methodName === "insertBefore" && args.length > 1 && args[1] !== null && args[1] && args[1].parentNode !== this) {
                return native.apply(this, args);
            }
            if (methodName === "replaceChild" && (!args[1] || args[1].parentNode !== this)) {
                return native.apply(this, args);
            }
            try { _fazPrimeStyleCssMarkers(this); } catch (_primeErr) { /* keep native behavior */ }
            var allArgs = methodName === "append" || methodName === "replaceChildren";
            var cssArgCount = allArgs ? args.length : Math.min(args.length, 1);
            for (var i = 0; i < cssArgCount; i++) {
                var arg = args[i];
                try {
                    if (allArgs && typeof arg === "string") {
                        args[i] = _fazPrepareStyleStringArg(this, arg);
                    } else {
                        // Mutate text nodes in place rather than inserting clones, so
                        // the native call keeps node identity, parentNode, and return
                        // value semantics intact.
                        _fazPrepareStyleNodeTree(this, arg);
                    }
                } catch (e) { /* leave this argument untouched on any error */ }
            }
            var result = native.apply(this, args);
            try { _fazCollapseSplitStyleCss(this); } catch (_collapseErr) { /* native mutation already succeeded */ }
            try { _fazSyncStyleCssAttribute(this); } catch (_syncErr) { /* native mutation already succeeded */ }
            return result;
        }
    });
}

// The per-argument gate above judges each string or node on its own, and a
// URL can be split across two of them: `s.append('.p{background-image:u',
// 'rl(https://tracker/c.png)}')`, or two consecutive appendChild() calls.
// Neither piece names a URL, so nothing was neutralised — while the marker
// was still written from the combined original, which read as "parked" with
// the live text fetching. The RESULTING text is what the engine parses, so
// that is what is judged here, after the write: if the live text still
// fetches, the children collapse into one text node holding the neutralised
// combined CSS, with the combined original kept for the restore pass.
var _fazNativeNodeRemoveChild = window.Node && Node.prototype.removeChild;
var _fazNativeNodeAppendChild = window.Node && Node.prototype.appendChild;
function _fazCollapseSplitStyleCss(style) {
    if (!_fazStore._block || !style || !style.childNodes || !_fazNativeNodeRemoveChild || !_fazNativeNodeAppendChild) return;
    var live = "";
    for (var i = 0; i < style.childNodes.length; i++) {
        var node = style.childNodes[i];
        live += _fazIsStyleTextNode(node) ? (node.nodeValue || "") : (node.textContent || "");
    }
    if (!live || !_fazCssShouldBlock(live)) return;
    var original = _fazStyleOriginalCss(style);
    var doc = style.ownerDocument || document;
    var replacement = doc.createTextNode(_fazNeutralizeCssUrls(original));
    _fazSetStyleNodeOriginalCss(replacement, original);
    while (style.firstChild) _fazNativeNodeRemoveChild.call(style, style.firstChild);
    _fazNativeNodeAppendChild.call(style, replacement);
}

_fazGateStyleTextSetter(window.HTMLStyleElement && HTMLStyleElement.prototype, "textContent");
_fazGateStyleTextSetter(window.HTMLStyleElement && HTMLStyleElement.prototype, "innerHTML");
_fazGateStyleTextNodeMethod(window.HTMLStyleElement && HTMLStyleElement.prototype, "appendChild");
_fazGateStyleTextNodeMethod(window.HTMLStyleElement && HTMLStyleElement.prototype, "insertBefore");
_fazGateStyleTextNodeMethod(window.HTMLStyleElement && HTMLStyleElement.prototype, "replaceChild");
_fazGateStyleTextNodeMethod(window.HTMLStyleElement && HTMLStyleElement.prototype, "append");
_fazGateStyleTextNodeMethod(window.HTMLStyleElement && HTMLStyleElement.prototype, "replaceChildren");

// style.insertAdjacentText('beforeend'|'afterbegin', css) inserts a text node
// inside the <style>. It is on Element.prototype (not covered by the text-node
// method gates), so a blocked url()/@import passed to it would reach the network.
// Only the two in-element positions matter; before/afterbegin outside the element
// are passed through.
function _fazGateStyleInsertAdjacentText(proto) {
    if (!proto || !window.Node) return;
    var native = proto.insertAdjacentText
        || (window.Element && Element.prototype && Element.prototype.insertAdjacentText);
    if (typeof native !== "function") return;
    Object.defineProperty(proto, "insertAdjacentText", {
        configurable: true, writable: true, enumerable: true,
        value: function (position, text) {
            var pos = String(position == null ? "" : position).toLowerCase();
            if (pos !== "afterbegin" && pos !== "beforeend") return native.call(this, position, text);
            var s = String(text == null ? "" : text);
            try {
                if (_fazStore._block && s && _fazCssShouldBlock(s)) {
                    _fazPrimeStyleCssMarkers(this);
                    var node = (this.ownerDocument || document).createTextNode(_fazNeutralizeCssUrls(s));
                    _fazSetStyleNodeOriginalCss(node, s);
                    // native DOM insertion (Node.prototype) so the already-parked node
                    // doesn't re-enter the gated appendChild/insertBefore.
                    if (pos === "afterbegin") Node.prototype.insertBefore.call(this, node, this.firstChild);
                    else Node.prototype.appendChild.call(this, node);
                    _fazSyncStyleCssAttribute(this);
                    return undefined;
                }
            } catch (e) { /* fall through to native */ }
            return native.call(this, position, text);
        }
    });
}
_fazGateStyleInsertAdjacentText(window.HTMLStyleElement && HTMLStyleElement.prototype);

// Removal must re-sync data-faz-css from the remaining live nodes, so removing a
// blocked text node (or clearing the style) doesn't leave a stale attribute that
// the restore pass would use to resurrect the removed CSS. (review R25)
function _fazGateStyleRemoveMethod(proto, methodName) {
    if (!proto || !window.Node) return;
    var native = proto[methodName]
        || (Node.prototype && Node.prototype[methodName]);
    if (typeof native !== "function") return;
    Object.defineProperty(proto, methodName, {
        configurable: true,
        writable: true,
        enumerable: true,
        value: function () {
            var result = native.apply(this, arguments);
            try {
                // Drop the stale parked attribute BEFORE re-syncing: otherwise the
                // single-node prime heuristic in _fazStyleOriginalCss would copy the
                // old cumulative original (including the just-removed node's CSS)
                // onto a benign leftover text node. Re-sync then rebuilds the
                // attribute from the remaining live nodes' real originals.
                if (this.removeAttribute) {
                    this.removeAttribute("data-faz-css");
                    this.removeAttribute("data-faz-category");
                }
                _fazSyncStyleCssAttribute(this);
            } catch (_e) { /* native mutation already succeeded */ }
            return result;
        }
    });
}
_fazGateStyleRemoveMethod(window.HTMLStyleElement && HTMLStyleElement.prototype, "removeChild");

function _fazStyleParentForCharacterData(node) {
    var parent = node && node.parentNode;
    if (!parent || parent.nodeType !== 1) return null;
    return (parent.nodeName || "").toLowerCase() === "style" ? parent : null;
}

// Re-entrancy guard: the method gate writes its neutralized result via
// `node.nodeValue = …`, which now re-enters the gated nodeValue setter. While an
// internal write is in flight, the setter/nodeValue gate must pass straight to
// native so it doesn't re-process (and clear) the original we just parked.
var _fazInStyleCharDataWrite = false;

function _fazApplyStyleCharacterData(style, node, value, writeValue) {
    var s = String(value == null ? "" : value);
    _fazInStyleCharDataWrite = true;
    try {
        if (_fazStore._block && s && _fazCssShouldBlock(s)) {
            _fazSetStyleNodeOriginalCss(node, s);
            writeValue(node, _fazNeutralizeCssUrls(s));
        } else {
            _fazClearStyleNodeOriginalCss(node);
            writeValue(node, s);
        }
    } finally {
        _fazInStyleCharDataWrite = false;
    }
    _fazSyncStyleCssAttribute(style);
}

function _fazGateStyleCharacterDataSetter(proto, prop) {
    if (!proto) return;
    var desc = _fazFindAccessorDescriptor(proto, prop);
    if (!desc || typeof desc.set !== "function" || typeof desc.get !== "function" || desc.configurable === false) return;
    var nativeSet = desc.set, nativeGet = desc.get;
    Object.defineProperty(proto, prop, {
        configurable: true,
        enumerable: desc.enumerable,
        get: function () { return nativeGet.call(this); },
        set: function (val) {
            if (_fazInStyleCharDataWrite) { nativeSet.call(this, val); return; }
            // On Node.prototype (textContent) this runs for every node; only
            // a Text or CDATA child of a <style> is CSS.
            if (!_fazIsStyleTextNode(this)) { nativeSet.call(this, val); return; }
            var style = _fazStyleParentForCharacterData(this);
            if (!style) {
                nativeSet.call(this, val);
                return;
            }
            try {
                _fazPrimeStyleCssMarkers(style);
                _fazApplyStyleCharacterData(style, this, val, function (node, value) {
                    nativeSet.call(node, value);
                });
            } catch (e) {
                nativeSet.call(this, val);
            }
        }
    });
}

function _fazGateStyleCharacterDataMethod(proto, methodName) {
    if (!proto) return;
    var native = proto[methodName];
    if (typeof native !== "function") return;
    Object.defineProperty(proto, methodName, {
        configurable: true,
        writable: true,
        enumerable: true,
        value: function () {
            var style = _fazStyleParentForCharacterData(this);
            if (!style) return native.apply(this, arguments);
            try {
                _fazPrimeStyleCssMarkers(style);
                var doc = this.ownerDocument || document;
                var probe = doc.createTextNode(_fazGetStyleNodeOriginalCss(this));
                native.apply(probe, arguments);
                _fazApplyStyleCharacterData(style, this, probe.data, function (node, value) {
                    node.nodeValue = value;
                });
                return undefined;
            } catch (e) {
                return native.apply(this, arguments);
            }
        }
    });
}

// textNode.replaceWith(...) swaps a <style>'s text node for new nodes/strings; it
// is on ChildNode (CharacterData.prototype), not the HTMLStyleElement method gates,
// so blocked CSS passed to it would go live. Neutralize + park each argument.
function _fazGateStyleCharacterDataReplaceWith(proto) {
    if (!proto || typeof proto.replaceWith !== "function") return;
    var native = proto.replaceWith;
    Object.defineProperty(proto, "replaceWith", {
        configurable: true, writable: true, enumerable: true,
        value: function () {
            var style = _fazStyleParentForCharacterData(this);
            if (!style) return native.apply(this, arguments);
            var args = Array.prototype.slice.call(arguments);
            try {
                _fazPrimeStyleCssMarkers(style);
                for (var i = 0; i < args.length; i++) {
                    if (typeof args[i] === "string") args[i] = _fazPrepareStyleStringArg(style, args[i]);
                    else _fazPrepareStyleNodeTree(style, args[i]);
                }
            } catch (e) { /* leave args untouched on error */ }
            var result = native.apply(this, args);
            try { _fazSyncStyleCssAttribute(style); } catch (_e) { /* native mutation already applied */ }
            return result;
        }
    });
}

// CSSStyleSheet.insertRule('.x{background:url(blocked)}') / '@import ...' writes a
// live CSS rule (a document <style>'s .sheet or a constructable sheet) without
// going through replaceSync/replace. Neutralize the rule's url()/@import so the
// resource is not fetched before consent. (Live restore of an individually-inserted
// rule is not tracked — the inert rule is re-evaluated on the next navigation once
// consented; the pre-consent leak is what matters here.)
function _fazGateInsertRuleOn(proto) {
    if (!proto || typeof proto.insertRule !== "function") return;
    var native = proto.insertRule;
    Object.defineProperty(proto, "insertRule", {
        configurable: true, writable: true, enumerable: true,
        value: function (rule, index) {
            // The decision is taken first and KEPT, because past a refusal the
            // original must never be what reaches the sheet. It used to be: the
            // neutralised form was inserted inside a try whose catch fell
            // through to `native.call(this, rule, index)`, and insertRule()
            // throws on the empty string — which is exactly what
            // _fazNeutralizeCssUrls answers for a rule whose URL it cannot
            // rewrite one token at a time. The refusal then inserted the
            // refused rule, and the engine fetched it.
            var blocked = false, s = "";
            try {
                s = String(rule == null ? "" : rule);
                blocked = !!(_fazStore._block && s && _fazCssShouldBlock(s));
            } catch (e) { blocked = false; }
            if (!blocked) return native.call(this, rule, index);
            // Something has to land: a caller that reads the returned index
            // gets one that does not exist otherwise, and every later index
            // shifts under it. An @media query that can never match is valid
            // CSS, holds the slot, and fetches nothing.
            var inert = "@media not all{}";
            var neutral = "";
            try { neutral = _fazNeutralizeCssUrls(s) || ""; } catch (e) { neutral = ""; }
            try { return native.call(this, neutral || inert, index); } catch (e) { /* the inert form below */ }
            // If this throws too, the index itself is bad and the caller is
            // owed that error — never the rule.
            return native.call(this, inert, index);
        }
    });
}
function _fazGateStyleSheetInsertRule() {
    _fazGateInsertRuleOn(window.CSSStyleSheet && CSSStyleSheet.prototype);
    // A grouping rule (@media, @supports, @layer…) has its own insertRule,
    // which never reaches the sheet's.
    _fazGateInsertRuleOn(window.CSSGroupingRule && CSSGroupingRule.prototype);
    // The legacy addRule(selector, block, index) is insertRule by another
    // signature; the block is what carries the url().
    var proto = window.CSSStyleSheet && CSSStyleSheet.prototype;
    if (!proto || typeof proto.addRule !== "function") return;
    var nativeAdd = proto.addRule;
    Object.defineProperty(proto, "addRule", {
        configurable: true, writable: true, enumerable: true,
        value: function (selector, block, index) {
            // Same rule as insertRule above: once refused, the original block
            // is not what gets written, whatever goes wrong afterwards.
            var blocked = false, b = "";
            try {
                b = String(block == null ? "" : block);
                blocked = !!(_fazStore._block && b && _fazCssShouldBlock(selector + "{" + b + "}"));
            } catch (e) { blocked = false; }
            if (!blocked) return nativeAdd.call(this, selector, block, index);
            var inner = "";
            try {
                var neutral = _fazNeutralizeCssUrls(selector + "{" + b + "}");
                // Whole-sheet fallback came back empty: insert an empty block.
                inner = neutral ? neutral.slice(String(selector).length + 1, -1) : "";
            } catch (e) { inner = ""; }
            try { return nativeAdd.call(this, selector, inner, index); } catch (e) { /* the empty block below */ }
            return nativeAdd.call(this, selector, "", index);
        }
    });
}

if (_fazAggressiveCssUrlBlockingEnabled()) {
    _fazGateStyleCharacterDataSetter(window.CharacterData && CharacterData.prototype, "data");
    // nodeValue is a separate accessor (Node.prototype) that writes the same
    // underlying text — gate it too, or `textNode.nodeValue = blockedCss` inside a
    // <style> bypasses the .data gate and neutralization entirely (pre-consent leak).
    _fazGateStyleCharacterDataSetter(window.CharacterData && CharacterData.prototype, "nodeValue");
    _fazGateStyleCharacterDataMethod(window.CharacterData && CharacterData.prototype, "appendData");
    _fazGateStyleCharacterDataMethod(window.CharacterData && CharacterData.prototype, "insertData");
    _fazGateStyleCharacterDataMethod(window.CharacterData && CharacterData.prototype, "deleteData");
    _fazGateStyleCharacterDataMethod(window.CharacterData && CharacterData.prototype, "replaceData");
    _fazGateStyleCharacterDataReplaceWith(window.CharacterData && CharacterData.prototype);
    // Three more routes into a <style>'s text that the bootstrap holds during
    // the download window and replays here: textContent written on the Text
    // CHILD (Node.prototype, not the element's gated accessor), innerText on
    // the element (HTMLElement.prototype, so a <style> alone is gated), and a
    // Range edit, which can complete a tracker host out of two harmless
    // halves and is judged on the owner's resulting text.
    _fazGateStyleCharacterDataSetter(window.Node && Node.prototype, "textContent");
    _fazGateStyleTextSetter(window.HTMLElement && HTMLElement.prototype, "innerText", true);
    _fazGateRangeEditOnStyle(window.Range && Range.prototype, "deleteContents");
    _fazGateRangeEditOnStyle(window.Range && Range.prototype, "extractContents");
    _fazGateStyleSheetInsertRule();
}

// The <style> a Range edit lands in, if any: the common ancestor itself or an
// ancestor of it.
function _fazStyleOwnerOf(node) {
    for (var n = node; n; n = n.parentNode) {
        if (n.nodeType === 1 && (n.nodeName || "").toLowerCase() === "style") return n;
    }
    return null;
}
// A Range edit on a <style> is judged BEFORE it lands. Blink reparses an
// inline sheet synchronously on the text mutation, and an @import request
// leaves during that parse: a gate that let the native edit run and
// neutralised the text afterwards emitted the request first, measured in
// tests/browser-intent/range-edit-import.spec.ts. So the resulting text is
// computed from the live text and the range's own offsets (the owner's text
// minus the range's text, the way the bootstrap's rangeRemoved does it),
// judged, and written through _fazApplyStyleCharacterData, which writes the
// neutralised form and parks the original; the native edit never touches a
// live sheet. extractContents still hands back the removed content, cloned
// from the range before the edit; deleteContents returns nothing, as it does.
//
// The parked original survives an edit that does not touch the parked URLs:
// the live text is the original with its blocked url()s replaced, so the two
// share a prefix and a suffix around those spans, and a deletion that lies
// entirely in the shared prefix or suffix is applied to the original at the
// same place. An edit that reaches into a replaced span has no derivable
// original, and the resulting live text becomes the source, as it must: the
// old original would restore CSS the page removed.
function _fazStyleLiveText(style) {
    var live = "";
    for (var i = 0; i < style.childNodes.length; i++) {
        var node = style.childNodes[i];
        live += _fazIsStyleTextNode(node) ? (node.nodeValue || "") : (node.textContent || "");
    }
    return live;
}
function _fazRangeStartInStyle(style, range) {
    var acc = 0;
    for (var i = 0; i < style.childNodes.length; i++) {
        var node = style.childNodes[i];
        if (range.startContainer === style) {
            if (i === range.startOffset) return acc;
        } else if (node === range.startContainer || (node.contains && node.contains(range.startContainer))) {
            return acc + (node === range.startContainer ? range.startOffset : 0);
        }
        acc += _fazIsStyleTextNode(node) ? (node.nodeValue || "").length : (node.textContent || "").length;
    }
    return acc;
}
function _fazDeriveEditedOriginal(original, live, at, removed) {
    if (original === live) return original.slice(0, at) + original.slice(at + removed);
    var prefix = 0;
    while (prefix < original.length && prefix < live.length && original.charAt(prefix) === live.charAt(prefix)) prefix++;
    if (at + removed <= prefix) return original.slice(0, at) + original.slice(at + removed);
    var suffix = 0;
    while (suffix < original.length - prefix && suffix < live.length - prefix
        && original.charAt(original.length - 1 - suffix) === live.charAt(live.length - 1 - suffix)) suffix++;
    if (at >= live.length - suffix) {
        var from = original.length - (live.length - at);
        return original.slice(0, from) + original.slice(from + removed);
    }
    return null;
}
function _fazGateRangeEditOnStyle(proto, methodName) {
    if (!proto || typeof proto[methodName] !== "function") return;
    var native = proto[methodName];
    // Captured now: the page can reassign Range.prototype.toString, and the
    // removed length must come from the engine, not from whoever shadowed it.
    var nativeToString = typeof proto.toString === "function" ? proto.toString : null;
    Object.defineProperty(proto, methodName, {
        configurable: true, writable: true, enumerable: true,
        value: function () {
            var owner = null;
            try { owner = _fazStyleOwnerOf(this.commonAncestorContainer); } catch (e) { owner = null; }
            if (!owner || !_fazStore._block || !_fazNativeNodeRemoveChild || !_fazNativeNodeAppendChild) return native.apply(this, arguments);
            try {
                _fazPrimeStyleCssMarkers(owner);
                var returned = methodName === "extractContents" ? this.cloneContents() : undefined;
                var live = _fazStyleLiveText(owner);
                var at = _fazRangeStartInStyle(owner, this);
                var removed = String(nativeToString ? nativeToString.call(this) : "").length;
                var result = live.slice(0, at) + live.slice(at + removed);
                var original = _fazStyleOriginalCss(owner);
                var derived = _fazDeriveEditedOriginal(original, live, at, removed);
                var source = derived === null ? result : derived;
                // One text node carries the result; the range is collapsed so a
                // live boundary cannot point past the text it used to cover.
                var holder = owner.childNodes.length === 1 && _fazIsStyleTextNode(owner.firstChild) ? owner.firstChild : null;
                if (!holder) {
                    while (owner.firstChild) _fazNativeNodeRemoveChild.call(owner, owner.firstChild);
                    holder = (owner.ownerDocument || document).createTextNode("");
                    _fazNativeNodeAppendChild.call(owner, holder);
                }
                _fazApplyStyleCharacterData(owner, holder, source, function (node, value) {
                    _fazInStyleCharDataWrite = true;
                    try { node.nodeValue = value; } finally { _fazInStyleCharDataWrite = false; }
                });
                try { this.setStart(holder, Math.min(at, holder.nodeValue.length)); this.collapse(true); } catch (e) { /* a boundary the engine already moved */ }
                return returned;
            } catch (e) {
                // A decision nobody made is a refusal: the native edit would land
                // on a live sheet and an @import it completes leaves during the
                // parse, so the edit is dropped rather than applied unjudged.
                try { console.warn("[FAZ Cookie Manager] Range edit on a stylesheet could not be judged; the edit was refused", e); } catch (e2) { /* no console */ }
                try { if (methodName === "extractContents") return (this.startContainer && this.startContainer.ownerDocument || document).createDocumentFragment(); } catch (e3) { /* fall through */ }
                return undefined;
            }
        }
    });
}

function _fazEscapeHtmlAttr(value) {
    return String(value == null ? "" : value)
        .replace(/&/g, "&amp;")
        .replace(/"/g, "&quot;")
        .replace(/</g, "&lt;");
}

function _fazPrepareStyleTagHtml(full, attrs, css, live) {
    if (!_fazStore._block || !css || typeof css !== "string") return full;
    if (attrs && /\bdata-faz-css\s*=/i.test(attrs)) return full;
    // `live`: the text a foreign parser would apply (references decoded).
    // When it differs from the raw text and is refused, the decision is taken
    // on it, whether or not the raw text is refused too: neutralising the
    // raw text would leave a URL spelled with references in place, and the
    // parser would decode it. No live text reads the same both ways, so the
    // sheet is parked whole, with the decoded text as the original.
    if (typeof live === "string" && live !== css && _fazCssShouldBlock(live)) {
        var enc = _fazBase64EncodeUtf8(live);
        if (!enc) return full;
        return '<style' + (attrs || '') +
            ' data-faz-css="' + _fazEscapeHtmlAttr(enc) + '"' +
            ' data-faz-category="' + _fazEscapeHtmlAttr(_fazCssBlockedCategory(live)) + '"></style>';
    }
    if (!_fazCssShouldBlock(css)) return full;
    var rewritten = _fazNeutralizeCssUrls(css);
    if (rewritten === css) return full;
    var encoded = _fazBase64EncodeUtf8(css);
    if (!encoded) return full;
    // A whole-sheet park leaves `rewritten` empty, and markup cannot carry an
    // empty Text node: the element arrives with no child, and
    // _fazPrimeStyleCssMarkers() creates the holder on first touch.
    return '<style' + (attrs || '') +
        ' data-faz-css="' + _fazEscapeHtmlAttr(encoded) + '"' +
        ' data-faz-category="' + _fazEscapeHtmlAttr(_fazCssBlockedCategory(css)) + '">' +
        rewritten +
        '</style>';
}

/**
 * Character references in `text` decoded the way the HTML parser decodes
 * them in markup (once), through an inert DOMParser document: a <textarea>
 * builds no element from its content. `text` has no "<" that opens markup (the walk
 * stops before), and the leading newline is the one the parser drops.
 */
function _fazDecodeCharRefs(text) {
    try {
        var doc = new DOMParser().parseFromString("<textarea>\n" + text + "</textarea>", "text/html");
        var area = doc && doc.getElementsByTagName("textarea")[0];
        return area ? String(area.value) : text;
    } catch (e) { return text; }
}

/**
 * Call `fn(full, attrs, css, live)` for every <style> element the HTML tokenizer
 * would really start in `html`, and splice in what it returns.
 *
 * A regex over the raw string cannot tell a <style> start tag from the text
 * "<style>" inside a quoted attribute value, a comment or a RAWTEXT/RCDATA
 * element. Rewriting that text injected quotes and `>` (or deleted a closing
 * quote) and turned markup a page script had sanitised into live markup — an
 * attribute value carrying "<style>…<img onerror=…>…</style>" came out as a
 * real <img> (mutation XSS through the consent wrappers). This walks the
 * string with the tokenizer's own rules: data state, tags with quoted
 * attributes, comments and bogus comments, RAWTEXT/RCDATA elements ending at
 * the appropriate end tag. Past an <svg>/<math>/<select>/<frameset> start tag
 * (or from the start, with `uncertain`, for a foreign or <select> context) the
 * parser may read <style> content as markup: there a sheet is rewritten only
 * when no "<" in its content opens markup, where both readings give the same tokens, and the walk
 * stops at anything else. It also stops at script data that may enter the double-escaped state ("<!--" then "<script") and at
 * anything unterminated. Where it stops, no tag of the rest is rewritten (a
 * misread sheet is live markup) and the rest goes to `tailFn`, which decides
 * what it becomes; without one it is returned unchanged.
 *
 * `noScripting` is for markup parsed in a document without a window (a
 * DOMParser or createHTMLDocument document, a <template>'s content). The
 * scripting flag is off there, so the parser may read <noscript> content as
 * markup instead of RAWTEXT, and browsers do not agree (Chromium and WebKit
 * read markup, Firefox RAWTEXT for createHTMLDocument). A walk that guessed
 * either way could end the element where the parser does not, so it stops at
 * the <noscript> start tag and leaves the rest unchanged.
 *
 * @param {string} html
 * @param {function(string, string, string): string} fn
 * @param {boolean=} uncertain
 * @param {boolean=} noScripting
 * @param {function(string): string=} tailFn
 * @returns {string}
 */
function _fazRewriteRealStyleTags(html, fn, uncertain, noScripting, tailFn) {
    var s = String(html), n = s.length, out = "", last = 0, i = 0, stop = -1;
    uncertain = !!uncertain;
    var RAW = { style: 1, script: 1, xmp: 1, iframe: 1, noembed: 1, noframes: 1, noscript: 1, textarea: 1, title: 1 };

    function isAlpha(c) { return (c >= "a" && c <= "z") || (c >= "A" && c <= "Z"); }
    function isSpace(c) { return c === " " || c === "\t" || c === "\n" || c === "\f" || c === "\r"; }
    function toGt(p) { var g = s.indexOf(">", p); return g === -1 ? n : g + 1; }
    // p is the first character of the tag name; returns null when unterminated.
    function scanTag(p) {
        var start = p;
        while (p < n && !isSpace(s.charAt(p)) && s.charAt(p) !== "/" && s.charAt(p) !== ">") p++;
        var tag = { name: s.slice(start, p).toLowerCase(), attrsStart: p, gt: -1, end: -1, selfClosing: false };
        while (p < n) {
            var ch = s.charAt(p);
            if (ch === ">") { tag.gt = p; tag.end = p + 1; return tag; }
            if (ch === "/") {
                if (s.charAt(p + 1) === ">") { tag.selfClosing = true; tag.gt = p + 1; tag.end = p + 2; return tag; }
                p++; continue;
            }
            if (isSpace(ch)) { p++; continue; }
            p++; // first name character, even "=" or a quote
            while (p < n) { var cq = s.charAt(p); if (isSpace(cq) || cq === "/" || cq === ">" || cq === "=") break; p++; }
            while (p < n && isSpace(s.charAt(p))) p++;
            if (s.charAt(p) !== "=") continue;
            p++;
            while (p < n && isSpace(s.charAt(p))) p++;
            var qc = s.charAt(p);
            if (qc === '"' || qc === "'") {
                var close = s.indexOf(qc, p + 1);
                if (close === -1) return null;
                p = close + 1;
            } else {
                while (p < n && !isSpace(s.charAt(p)) && s.charAt(p) !== ">") p++;
            }
        }
        return null;
    }
    while (i < n) {
        var lt = s.indexOf("<", i);
        if (lt === -1) break;
        var c = s.charAt(lt + 1);
        if (s.substr(lt, 4) === "<!--") {
            var j = lt + 4;
            if (s.charAt(j) === ">") { i = j + 1; continue; }
            if (s.substr(j, 2) === "->") { i = j + 2; continue; }
            var cend = -1;
            for (var k = j; k < n - 2; k++) {
                if (s.charAt(k) !== "-" || s.charAt(k + 1) !== "-") continue;
                if (s.charAt(k + 2) === ">") { cend = k + 3; break; }
                if (s.charAt(k + 2) === "!" && s.charAt(k + 3) === ">") { cend = k + 4; break; }
            }
            if (cend === -1) { stop = lt; break; }
            i = cend; continue;
        }
        if (c === "!") {
            // CDATA is text up to "]]>" in foreign content and a bogus comment
            // up to the first ">" in HTML: the two agree only when that first
            // ">" is the one closing "]]>".
            if (uncertain && s.substr(lt, 9) === "<![CDATA[") {
                var cd = s.indexOf("]]>", lt + 9);
                if (cd === -1 || s.indexOf(">", lt + 2) !== cd + 2) { stop = lt; break; }
                i = cd + 3; continue;
            }
            i = toGt(lt + 2); continue;
        }
        if (c === "?") { i = toGt(lt + 2); continue; }
        if (c === "/") {
            var c2 = s.charAt(lt + 2);
            if (c2 === ">") { i = lt + 3; continue; }
            if (!isAlpha(c2)) { i = toGt(lt + 2); continue; }
            var etag = scanTag(lt + 2);
            if (!etag) { stop = lt; break; }
            i = etag.end; continue;
        }
        if (!isAlpha(c)) { i = lt + 1; continue; }
        var tag = scanTag(lt + 1);
        if (!tag) { stop = lt; break; }
        // From an <svg>/<math> start tag on, the parser may be in foreign
        // content, where <style> and the RAWTEXT/RCDATA elements parse their
        // content as markup; and where foreign content ends depends on the
        // open-element stack (breakout tags, integration points, stray end
        // tags), which a scan cannot follow. A legacy <select> or a <frameset>
        // ignores the <style> start tag and leaves its content in the data
        // state too. Past any of these the walk only acts where both readings
        // give the same tokens (see below) and stops everywhere else.
        if (tag.name === "svg" || tag.name === "math" || tag.name === "select" || tag.name === "frameset") {
            if (!tag.selfClosing || tag.name === "select" || tag.name === "frameset") uncertain = true;
            i = tag.end; continue;
        }
        if (tag.name === "plaintext") { stop = lt; break; }
        if (noScripting && tag.name === "noscript") { stop = lt; break; }
        // Own properties only: a "<constructor>" start tag would read a
        // truthy value from Object.prototype and hide a following <style>.
        if (!Object.prototype.hasOwnProperty.call(RAW, tag.name)) { i = tag.end; continue; }
        var re = new RegExp("</" + tag.name + "(?=[\\t\\n\\f\\r />])", "ig");
        re.lastIndex = tag.end;
        var m = re.exec(s);
        if (!m) { stop = lt; break; }
        var body = s.slice(tag.end, m.index);
        // "<!--" in script data enters the escaped states. There the first
        // "</script" still ends the script, unless a "<script" start after
        // the "<!--" entered the double-escaped state, where it does not:
        // only then is the real end unknown, and the walk stops.
        var esc = tag.name === "script" ? body.indexOf("<!--") : -1;
        if (esc !== -1 && /<script[\t\n\f\r \/>]/i.test(body.slice(esc))) { stop = lt; break; }
        // Where the element may be foreign (or an ignored tag), its content is
        // markup. A "<" opens a tag, an end tag, a comment or a bogus comment
        // there only before an ASCII letter, "/", "!" or "?"; any other "<" is
        // text in both readings (a CSS comment's "/* < */"). Without such a
        // "<", markup and RAWTEXT/RCDATA give the same text up to the same end
        // tag; with one they may not, and a self-closing start tag ends a
        // foreign element right there.
        if (uncertain && (tag.selfClosing || /<[A-Za-z!\/?]/.test(body))) { stop = lt; break; }
        var endTag = scanTag(m.index + 2);
        if (!endTag) { stop = lt; break; }
        // "&" is literal in RAWTEXT and a character reference in markup, so
        // where the element may be foreign the text parked as its original
        // can differ from the live one by a decoded reference. The structure
        // cannot (no "<" in it opens markup), and a query-string "&" is routine in font
        // and tracker URLs: the sheet is parked (fail closed).
        if (tag.name === "style") {
            var full = s.slice(lt, endTag.end);
            // Where the element may be foreign, the parser decodes character
            // references in the sheet: the callback also gets the text the
            // browser would apply, so "&#47;&#47;tracker" is judged as
            // "//tracker" and not as a relative path.
            var live = uncertain && body.indexOf("&") !== -1 ? _fazDecodeCharRefs(body) : null;
            var rep = fn(full, s.slice(tag.attrsStart, tag.gt), body, live);
            if (rep !== full) { out += s.slice(last, lt) + rep; last = endTag.end; }
        }
        i = endTag.end;
    }
    // The walk gave up at `stop`, and what follows was not read. It is not
    // handed on as it is when it may still hold a sheet: `tailFn` decides
    // what the unread rest becomes (see _fazHoldUnreadStyleTail()).
    if (stop !== -1 && typeof tailFn === "function") {
        var tail = s.slice(stop);
        var kept = tailFn(tail);
        if (kept !== tail) return out + s.slice(last, stop) + kept;
    }
    return last === 0 ? s : out + s.slice(last);
}

// What a URL the markup gate holds in an unread tail starts with. An about:
// URL is never fetched, and everything after the "#" is its fragment, so the
// original URL stays in the text, untouched, for the restore pass to give
// back. Letters, ":", "#" and "-" only: see _fazHoldCssUrlsInPlace().
var _FAZ_HELD_CSS_URL = "about:invalid#faz-held:";

/**
 * Whether `text` still names a URL of a blocked provider that the CSS engine
 * could fetch: the question _fazCssShouldBlock() asks, minus the URLs already
 * held, and asked a second time on the text with its character references
 * decoded, because in foreign content the parser decodes them inside a sheet
 * ("&#47;&#47;tracker" is "//tracker" there).
 */
function _fazUnreadTailFetches(text) {
    function fetches(css) {
        var urls = _fazCssUrls(css);
        for (var i = 0; i < urls.length; i++) {
            var url = _fazCssDecodeEscapes(String(urls[i])).replace(/^\s+/, "").toLowerCase();
            if (url.indexOf(_FAZ_HELD_CSS_URL) === 0) continue;
            if (_fazCssUrlShouldBlock(urls[i])) return true;
        }
        return false;
    }
    if (fetches(text)) return true;
    if (text.indexOf("&") === -1) return false;
    // _fazDecodeCharRefs() takes text with no "<" that opens markup.
    var decoded = _fazDecodeCharRefs(text.replace(/</g, "&lt;"));
    return decoded !== text && fetches(decoded);
}

/**
 * Hold the blocked url() and @import "…" tokens of `text` by writing
 * _FAZ_HELD_CSS_URL in front of the URL. Nothing is removed and nothing else
 * is written.
 *
 * `text` is markup nobody could tokenize, so a token found here may sit in a
 * sheet, in an attribute value, in a comment or in a tag. The form
 * _fazNeutralizeCssUrls() writes (url("data:…") in place of the token) cannot
 * be used: a quote added, or one removed with the URL it was part of, moves
 * the place where an attribute value ends, and text a page script had
 * sanitised becomes an attribute (mutation XSS). An insertion of characters
 * the HTML tokenizer treats alike in every state it can be in after "(", a
 * quote or a space does not have that effect, as long as the character that
 * follows is ordinary too: the tokenizer is in the same state before and
 * after the inserted run, and reads the rest exactly as it did. Hence the
 * test on the URL's first character; "=" or a space there (the two that mean
 * something after a closing attribute quote) is left alone, and so is a URL
 * that starts with a CSS escape. What is left alone and still fetches is
 * dealt with by the caller.
 */
function _fazHoldCssUrlsInPlace(text) {
    function hold(url) { return /^[A-Za-z0-9\/.]/.test(url) && _fazCssUrlShouldBlock(url); }
    var out = text.replace(/(url\(\s*)("[^"]*"|'[^']*'|[^\)\s]+)(?=\s*\))/gi, function (match, open, body) {
        var q = body.charAt(0);
        if (q === '"' || q === "'") {
            var url = body.slice(1, -1);
            return hold(url) ? open + q + _FAZ_HELD_CSS_URL + url + q : match;
        }
        return hold(body) ? open + _FAZ_HELD_CSS_URL + body : match;
    });
    return out.replace(/(@import\s*)(["'])([^"']+)\2/gi, function (match, prefix, q, url) {
        return hold(url) ? prefix + q + _FAZ_HELD_CSS_URL + url + q : match;
    });
}

/**
 * What becomes of the rest of a markup string once _fazRewriteRealStyleTags()
 * has stopped reading it.
 *
 * It used to be handed to the parser as it was: "an unparked sheet is a
 * missed block, a misread one is live markup". The first half of that is a
 * tracker loading before consent — `<svg><style><![CDATA[…]]></style></svg>`
 * followed by `<style>@import url(tracker)</style>` in one innerHTML, or just
 * a <style> with no end tag, which the parser closes at the end of the
 * string. Parking those sheets the usual way (data-faz-css on the tag) would
 * mean rewriting markup that was not read, which is the second half.
 *
 * So, from the first "<style" of the rest on, and only when a blocked URL can
 * be read out of it:
 *   1. the URLs are held in place (_fazHoldCssUrlsInPlace()), which keeps the
 *      page content around the sheet and cannot change what the parser builds;
 *   2. if something still fetches after that — a spelling the in-place pass
 *      does not reach (an escape, a comment inside the token, image-set(), a
 *      character reference, a url( left open) — the string is cut short at a
 *      "<style": the latest one that leaves nothing fetchable in what is
 *      kept, so the page loses as little as it can. Cutting a string short
 *      cannot make any of it live, and no sheet of the part that is dropped
 *      reaches the engine.
 * A rest with no "<style" in it, or with no blocked URL, is returned as it
 * was. A held sheet, and a style="…" attribute the hold reached in the same
 * rest, are given back by _fazUnblockServerSide() on consent.
 *
 * @param {string} tail
 * @returns {string}
 */
function _fazHoldUnreadStyleTail(tail) {
    if (!_fazStore._block || typeof tail !== "string") return tail;
    var at = tail.search(/<style(?=[\t\n\f\r \/>])/i);
    if (at === -1) return tail;
    var region = tail.slice(at);
    try {
        if (!_fazUnreadTailFetches(region)) return tail;
        var held = _fazHoldCssUrlsInPlace(region);
        if (!_fazUnreadTailFetches(held)) return tail.slice(0, at) + held;
        // Every "<style" is a place to cut; the first one is `at` itself,
        // which keeps nothing of the region and always answers. Only the
        // last few are tried: each try reads the text again.
        var cuts = [], re = /<style(?=[\t\n\f\r \/>])/gi, m;
        while ((m = re.exec(held))) cuts.push(m.index);
        for (var k = cuts.length - 1; k > 0 && k >= cuts.length - 8; k--) {
            var keep = held.slice(0, cuts[k]);
            if (!_fazUnreadTailFetches(keep)) return tail.slice(0, at) + keep;
        }
        return tail.slice(0, at);
    } catch (e) {
        // A judgement that could not be made is a refusal.
        return tail.slice(0, at);
    }
}

/**
 * How markup parsed with `context` as the fragment-parsing context starts:
 * "html" in HTML content; "uncertain" in foreign content (an SVG or MathML
 * context) or a <select>/<frameset>, where <style> may not be RAWTEXT; "text"
 * for a context whose content is text from the first byte (<style>, <script>,
 * <textarea>…), which no markup rewrite applies to.
 */
/**
 * Whether markup parsed with `context` lands in a document without a window
 * (DOMParser, createHTMLDocument, a <template>'s content), where the scripting
 * flag is off and <noscript> may parse as markup.
 */
function _fazScriptingDisabledFor(context) {
    var el = context;
    if (el && el.nodeType === 11) el = el.host || el;
    var doc = el ? (el.nodeType === 9 ? el : el.ownerDocument) : null;
    return !!doc && !doc.defaultView;
}

function _fazMarkupContextMode(context) {
    var el = context;
    if (el && el.nodeType === 11) el = el.host || null; // a shadow root parses in its host
    if (!el || el.nodeType !== 1) return "html";
    var ns = el.namespaceURI;
    if (ns && ns !== "http://www.w3.org/1999/xhtml") return "uncertain";
    var name = String(el.localName || "").toLowerCase();
    if (/^(style|script|textarea|title|xmp|iframe|noembed|noframes|noscript|plaintext)$/.test(name)) return "text";
    if (name === "select" || name === "frameset") return "uncertain";
    return "html";
}

function _fazPrepareStyleHtmlString(html, context) {
    if (!html || typeof html !== "string" || html.toLowerCase().indexOf("<style") === -1) return html;
    var mode = _fazMarkupContextMode(context);
    if (mode === "text") return html;
    return _fazRewriteRealStyleTags(html, function (full, attrs, css, live) {
        try { return _fazPrepareStyleTagHtml(full, attrs || "", css || "", live); } catch (e) { return full; }
    }, mode !== "html", _fazScriptingDisabledFor(context), _fazHoldUnreadStyleTail);
}

function _fazGateHtmlStyleStringSetter(proto, prop) {
    if (!proto) return;
    var desc = _fazFindAccessorDescriptor(proto, prop);
    if (!desc || typeof desc.set !== "function" || typeof desc.get !== "function" || desc.configurable === false) return;
    var nativeSet = desc.set, nativeGet = desc.get;
    Object.defineProperty(proto, prop, {
        configurable: true,
        enumerable: desc.enumerable,
        get: function () { return nativeGet.call(this); },
        set: function (val) {
            var html = String(val == null ? "" : val);
            // outerHTML parses in the parent; innerHTML in the element itself.
            var context = prop === "outerHTML" ? this.parentNode : this;
            try { html = _fazPrepareStyleHtmlString(html, context); } catch (e) { /* fail open */ }
            nativeSet.call(this, html);
        }
    });
}

function _fazGateInsertAdjacentHtml(proto) {
    if (!proto || typeof proto.insertAdjacentHTML !== "function") return;
    var native = proto.insertAdjacentHTML;
    Object.defineProperty(proto, "insertAdjacentHTML", {
        configurable: true,
        writable: true,
        enumerable: true,
        value: function (position, html) {
            var s = String(html == null ? "" : html);
            var context = /^(beforebegin|afterend)$/i.test(String(position)) ? this.parentNode : this;
            try { s = _fazPrepareStyleHtmlString(s, context); } catch (e) { /* fail open */ }
            return native.call(this, position, s);
        }
    });
}

// setHTMLUnsafe/setHTML carry the same markup string as innerHTML, and a shadow
// root has its OWN innerHTML descriptor on its own interface — so the two gates
// above covered neither, and `root.innerHTML = '<style>@import url(blocked)>'`
// or `el.setHTMLUnsafe(...)` reached the CSS engine with nothing in front of it.
// Measured in tests/browser-intent/written-style-and-shadow.spec.ts: with the
// bootstrap holding setHTMLUnsafe during its download window and handing the
// markup over at the handoff, the stylesheet then landed here ungated and
// fetched its background-image with consent REFUSED.
function _fazGateHtmlStringMethod(proto, name) {
    if (!proto || typeof proto[name] !== "function") return;
    var native = proto[name];
    Object.defineProperty(proto, name, {
        configurable: true,
        writable: true,
        enumerable: true,
        value: function () {
            // Every argument is passed on: setHTML takes an options object
            // second, and dropping it would change what the sanitiser does.
            var args = Array.prototype.slice.call(arguments);
            var html = String(args[0] == null ? "" : args[0]);
            try { args[0] = _fazPrepareStyleHtmlString(html, this); } catch (e) { /* fail open */ }
            return native.apply(this, args);
        }
    });
}

if (_fazAggressiveCssUrlBlockingEnabled()) {
    _fazGateHtmlStyleStringSetter(window.Element && Element.prototype, "innerHTML");
    // outerHTML carries the same markup string and replaces the element with
    // it; the bootstrap holds it during the download window and replays it
    // here, where it reached the CSS engine with nothing in front of it.
    _fazGateHtmlStyleStringSetter(window.Element && Element.prototype, "outerHTML");
    _fazGateInsertAdjacentHtml(window.Element && Element.prototype);
    _fazGateHtmlStyleStringSetter(window.ShadowRoot && ShadowRoot.prototype, "innerHTML");
    ["setHTMLUnsafe", "setHTML"].forEach(function (name) {
        _fazGateHtmlStringMethod(window.Element && Element.prototype, name);
        _fazGateHtmlStringMethod(window.ShadowRoot && ShadowRoot.prototype, name);
    });
}

// Constructable Stylesheets (adoptedStyleSheets): CSS-in-JS and modern themes
// build styles with `new CSSStyleSheet(); sheet.replaceSync(css)` /
// `sheet.replace(css)` — never a <style> element, so the DOM gates above never
// see them. Gate the two content-set methods: park blocked CSS (neutralize the
// url()/@import, remember the original per-sheet) and restore it on consent.
var _fazSheetOriginalCss = window.WeakMap ? new WeakMap() : null;
var _fazTrackedSheets = [];
function _fazTrackSheet(sheet, css) {
    if (_fazSheetOriginalCss) _fazSheetOriginalCss.set(sheet, css);
    if (_fazTrackedSheets.indexOf(sheet) === -1) _fazTrackedSheets.push(sheet);
}
function _fazUntrackSheet(sheet) {
    if (_fazSheetOriginalCss) _fazSheetOriginalCss.delete(sheet);
    var idx = _fazTrackedSheets.indexOf(sheet);
    if (idx !== -1) _fazTrackedSheets.splice(idx, 1);
}
function _fazGateConstructableSheetMethod(methodName) {
    var proto = window.CSSStyleSheet && CSSStyleSheet.prototype;
    if (!proto || typeof proto[methodName] !== "function") return;
    var native = proto[methodName];
    Object.defineProperty(proto, methodName, {
        configurable: true,
        writable: true,
        enumerable: true,
        value: function (css) {
            var s = String(css == null ? "" : css);
            try {
                if (_fazStore._block && s && _fazCssShouldBlock(s)) {
                    _fazTrackSheet(this, s);
                    // replace() returns a Promise, replaceSync() undefined — native
                    // return value is preserved.
                    return native.call(this, _fazNeutralizeCssUrls(s));
                }
                _fazUntrackSheet(this);
            } catch (_e) { /* fall through to native on any error */ }
            return native.call(this, s);
        }
    });
}
if (_fazAggressiveCssUrlBlockingEnabled()) {
    _fazGateConstructableSheetMethod("replaceSync");
    _fazGateConstructableSheetMethod("replace");
}

function _fazRestoreConstructableSheets() {
    if (!_fazTrackedSheets.length || !_fazSheetOriginalCss) return;
    // Snapshot before iterating: sheet.replaceSync() below re-enters the gate,
    // which untracks the sheet via _fazTrackedSheets.splice() — mutating the
    // array mid-walk would skip every other sheet. Iterate the snapshot and
    // overwrite the live list with `remaining` at the end.
    var sheets = _fazTrackedSheets.slice();
    var remaining = [];
    for (var i = 0; i < sheets.length; i++) {
        var sheet = sheets[i];
        var original = _fazSheetOriginalCss.get(sheet);
        if (original && !_fazCssShouldBlock(original)) {
            // replaceSync re-enters the gate, which now sees the consented CSS as
            // non-blocking and untracks it via the native path.
            try { sheet.replaceSync(original); } catch (_e) { remaining.push(sheet); }
        } else if (original) {
            remaining.push(sheet); // still blocked (mixed categories) — keep tracked
        }
    }
    _fazTrackedSheets = remaining;
}

_fazCreateElementBackup = document.createElement;
document.createElement = (...args) => {
    return _fazGuardScriptElement(_fazCreateElementBackup.call(document, ...args));
};
function _fazGuardScriptElement(createdElement) {
    if (createdElement.nodeName.toLowerCase() !== "script") return createdElement;
    const originalSetAttribute = createdElement.setAttribute.bind(createdElement);

    // Snapshot the original type into data-faz-original-type the first time
    // we're about to clobber it with "javascript/blocked", so developer-set
    // values like type="module" can be restored on unblock. If nothing was
    // saved, fall back to "text/javascript" which matches classic script
    // semantics. Mirrors the server-side approach used by
    // _fazBuildRestoredScript / _fazRestoreInlineScript.
    // A parking type is never the author's: text/plain is the form the server
    // (and the bootstrap, for a refused script) parks a script in, and
    // javascript/blocked is this runtime's own. Recording either as the
    // "original" made the restore write it back, and the restored clone stayed
    // inert — consent given, script never run. The mutation observer and the
    // bootstrap handoff exclude both for the same reason; when nothing real
    // was saved, restoreOriginalType() falls back to text/javascript.
    function isParkingType(type) {
        var t = String(type || "").trim().toLowerCase();
        return t === "text/plain" || t === "javascript/blocked";
    }
    function rememberOriginalType() {
        var current = createdElement.getAttribute("type");
        if (
            current &&
            !isParkingType(current) &&
            !createdElement.getAttribute("data-faz-original-type")
        ) {
            originalSetAttribute("data-faz-original-type", current);
        }
        // Mark that WE blocked this script, independent of whether there was a
        // pre-existing type to remember. Without this, a script blocked via its
        // category tag BEFORE its src is set (e.g. setAttribute('data-fazcookie')
        // then a later src= pointing at a whitelisted URL) had no marker, so the
        // src setter's restore branch could not tell our block from a third
        // party's and left it blocked despite the whitelist match.
        originalSetAttribute("data-faz-blocked-by-us", "1");
    }
    function restoreOriginalType() {
        var saved = createdElement.getAttribute("data-faz-original-type");
        originalSetAttribute("type", saved || "text/javascript");
        createdElement.removeAttribute("data-faz-blocked-by-us");
    }

    Object.defineProperties(createdElement, {
        src: {
            get: function () {
                // Preserve native HTMLScriptElement.src semantics: return the
                // RESOLVED absolute URL, not the raw attribute. Returning the raw
                // value broke code (module loaders, framework runtimes) that
                // expects an absolute URL. FAZ's own block/restore paths read
                // getAttribute("src") directly, so they are unaffected.
                var raw = createdElement.getAttribute("src");
                if (!raw) return "";
                try {
                    return new URL(raw, document.baseURI).href;
                } catch (_e) {
                    return raw;
                }
            },
            set: function (value) {
                if (_fazShouldChangeType(createdElement, value)) {
                    rememberOriginalType();
                    originalSetAttribute("type", "javascript/blocked");
                } else if (createdElement.getAttribute("data-faz-blocked-by-us")) {
                    // Restore only if WE blocked it (data-faz-blocked-by-us set by rememberOriginalType).
                    restoreOriginalType();
                }
                originalSetAttribute("src", value);
                return true;
            },
        },
        type: {
            get: function () {
                return createdElement.getAttribute("type");
            },
            set: function (value) {
                // Judge the block decision against the value being assigned (so a
                // tracker declared as type="module" cannot slip through on the
                // type string alone, and a module→runnable / placeholder→runnable
                // reassignment is judged on the NEW type, not a stale committed
                // one). A genuine module / optimiser-deferred placeholder is not a
                // tagged tracker, so _fazShouldChangeType returns false and the
                // writer's type is passed through unchanged. (#158)
                if (_fazShouldChangeType(createdElement, undefined, value)) {
                    // Writer's own value is being intercepted — save it as
                    // the "original" before we substitute the blocked type.
                    if (
                        value &&
                        !isParkingType(value) &&
                        !createdElement.getAttribute("data-faz-original-type")
                    ) {
                        originalSetAttribute("data-faz-original-type", value);
                    }
                    originalSetAttribute("data-faz-blocked-by-us", "1");
                    originalSetAttribute("type", "javascript/blocked");
                } else {
                    originalSetAttribute("type", value);
                }
                return true;
            },
        },
    });
    createdElement.setAttribute = (name, value) => {
        if (name === "type" || name === "src")
            return (createdElement[name] = value);
        originalSetAttribute(name, value);
        // Re-evaluate the script type when EITHER the category tag or the
        // per-service tag is set. A library may set `src` first (which already
        // marks the script javascript/blocked) and only then set
        // `data-faz-service`; without re-checking here an explicit svc.<id>:yes
        // would never unblock that dynamically-created script.
        if (name === "data-fazcookie" || name === "data-faz-category" || name === "data-faz-service") {
            if (_fazShouldChangeType(createdElement)) {
                rememberOriginalType();
                originalSetAttribute("type", "javascript/blocked");
            } else if (createdElement.getAttribute("data-faz-blocked-by-us")) {
                // Restore only if WE blocked it (data-faz-blocked-by-us set by rememberOriginalType).
                restoreOriginalType();
            }
        }
    };
    return createdElement;
}

function _fazMutationObserver(mutations) {
    // Collect every <script>/<iframe> introduced by this batch of mutations.
    // We MUST descend into added subtrees: page builders (Bricks Builder,
    // Elementor, Divi, WPBakery) and lightbox plugins routinely insert a
    // wrapper element whose addedNode itself is a <div> — the actual
    // <iframe> or <script> we need to gate sits *inside* that wrapper.
    // Iterating only the top-level addedNodes (the original behaviour)
    // missed those subtrees entirely, so a YouTube embed dropped into a
    // `.bricks-video` wrapper played without ever being intercepted and
    // no consent placeholder was ever shown. Reported as #87.
    var nodesToProcess = [];
    // Skip nodes that live inside a <noscript> ancestor. Some page builders
    // (Bricks Builder Video element, plus various lazy-load themes) inject
    // an iframe wrapped in <noscript> as a "JS-disabled fallback" — those
    // nodes are never rendered to a visitor with JS, but Chromium still
    // exposes them via the MutationObserver and querySelector. Without
    // this guard we transform them into consent placeholders that live
    // forever in the DOM as 0×0 phantoms (parent is <noscript>, which
    // never gets a layout box), corrupting any `.first()`-style query
    // that downstream code (or tests) runs against placeholder-title.
    function _fazInsideNoscript(node) {
        for (var anc = node && node.parentNode; anc; anc = anc.parentNode) {
            if (anc.nodeType === 1 && (anc.nodeName || '').toLowerCase() === 'noscript') return true;
        }
        return false;
    }
    for (var mi = 0; mi < mutations.length; mi++) {
        // A type-attribute change can mean an optimiser (LiteSpeed / WP Rocket
        // "Delay JS") just flipped a deferred placeholder back to a runnable type
        // IN PLACE (no node removal/re-insertion, so addedNodes never sees it).
        // Re-evaluate the real script so a deferred tracker is blocked on
        // execution. Skip our own block marker, the blocked sentinel, and types
        // that are still non-runnable (placeholder) so we don't loop. (#158)
        if (mutations[mi].type === "attributes") {
            var attrTarget = mutations[mi].target;
            if (
                attrTarget &&
                attrTarget.nodeType === 1 &&
                (attrTarget.nodeName || "").toLowerCase() === "script" &&
                !_fazInsideNoscript(attrTarget)
            ) {
                var flippedType = attrTarget.getAttribute ? (attrTarget.getAttribute("type") || "") : "";
                if (
                    flippedType !== "javascript/blocked" &&
                    !_fazIsDeferredPlaceholderType(flippedType) &&
                    !(attrTarget.getAttribute && attrTarget.getAttribute("data-faz-blocked-by-us"))
                ) {
                    nodesToProcess.push(attrTarget);
                }
            }
            continue;
        }
        var added = mutations[mi].addedNodes;
        for (var ai = 0; ai < added.length; ai++) {
            var n = added[ai];
            if (!n || n.nodeType !== 1) continue; // ELEMENT_NODE only
            var tag = (n.nodeName || '').toLowerCase();
            if (tag === 'script' || tag === 'iframe') {
                if (_fazInsideNoscript(n)) continue;
                // A srcdoc has no src for the loop below to judge; park it here.
                if (tag === 'iframe' && n.hasAttribute && n.hasAttribute('srcdoc')) _fazParkResourceElementIfBlocked(n);
                nodesToProcess.push(n);
            } else {
                // img/link/source that entered via parsed markup never hit the
                // property setter or setAttribute, so park them here (best-effort).
                // The SVG namespace and the legacy `background` attribute fetch
                // the same way and were missing from this set, so markup built
                // after the handoff (`div.innerHTML = '<svg><image href=…>'`)
                // fetched while the <img> next to it was parked. So did
                // video/audio/embed/object/track/input[type=image] — the
                // bootstrap's element list, which this one is now as wide as.
                if (tag === 'img' || tag === 'link' || tag === 'source' || tag === 'image' || tag === 'use' || tag === 'feimage'
                    || tag === 'video' || tag === 'audio' || tag === 'embed' || tag === 'object' || tag === 'track' || tag === 'input'
                    || (n.hasAttribute && n.hasAttribute('background'))) {
                    if (!_fazInsideNoscript(n)) _fazParkResourceElementIfBlocked(n);
                }
                if (typeof n.querySelectorAll === 'function') {
                    // Descend: <script[src]>/<iframe[src]> queue for blocking; parsed
                    // img/link/source get parked in place.
                    var nested = n.querySelectorAll('script[src], iframe[src], iframe[data-faz-src]');
                    for (var ni = 0; ni < nested.length; ni++) {
                        if (_fazInsideNoscript(nested[ni])) continue;
                        nodesToProcess.push(nested[ni]);
                    }
                    var nestedRes = n.querySelectorAll('img[src], img[srcset], img[data-faz-src], img[data-faz-srcset], link[href], source[src], source[srcset], source[data-faz-srcset], image, use, feImage, [background], iframe[srcdoc],'
                        + ' video[src], video[poster], audio[src], embed[src], object[data], track[src], input[type="image"][src]');
                    for (var ri = 0; ri < nestedRes.length; ri++) {
                        if (_fazInsideNoscript(nestedRes[ri])) continue;
                        _fazParkResourceElementIfBlocked(nestedRes[ri]);
                    }
                }
            }
        }
    }

    // De-duplicate before processing: the same <script> can arrive in one batch
    // as both a childList addedNode AND an attributes (type-flip) mutation
    // target. Without this it would be blocked/backed-up twice (two placeholder
    // clones, two backup entries). Reference identity via indexOf. (#158)
    if (nodesToProcess.length > 1) {
        var _fazSeenNodes = [];
        nodesToProcess = nodesToProcess.filter(function (n) {
            if (_fazSeenNodes.indexOf(n) !== -1) return false;
            _fazSeenNodes.push(n);
            return true;
        });
    }

    for (const node of nodesToProcess) {
            if (!node.isConnected) continue;
            // The synchronous iframe gate may already have parked src before
            // insertion. It still needs a placeholder and a restorable backup.
            const nodeSrc = node && typeof node.getAttribute === "function"
                ? (node.getAttribute("src") ||
                    (node.nodeName.toLowerCase() === "iframe" ? node.getAttribute("data-faz-src") : "") || node.src || "")
                : (node && node.src ? node.src : "");
            if (
                !nodeSrc ||
                !node.nodeName ||
                !["script", "iframe"].includes(node.nodeName.toLowerCase())
            )
                continue;
            try {
                let blockingTarget = nodeSrc;
                if (!/^data:/i.test(nodeSrc)) {
                    try {
                        const urlToParse = nodeSrc.startsWith("//")
                            ? `${window.location.protocol}${nodeSrc}`
                            : nodeSrc;
                        const { hostname, pathname } = new URL(urlToParse, window.location.href);
                        blockingTarget = _fazCleanHostName(`${hostname}${pathname}`);
                        _fazAddProviderToList(node, blockingTarget);
                    } catch (_parseErr) {
                        blockingTarget = nodeSrc;
                    }
                }
                if (_fazIsStrictlyNecessaryScript(node)) continue;
                if (_fazIsUserWhitelisted(nodeSrc, node)) continue;
                if (node.classList && node.classList.contains('faz-skip')) continue;
                // Optimiser-deferred placeholders (LiteSpeed/WP Rocket "Delay JS")
                // are non-executing — leave them to the optimiser. The real script
                // is re-checked when its type flips back to a runnable value (the
                // attribute-mutation path at the top of this observer). A native ES
                // module / first-party WP Interactivity API script falls through to
                // _fazShouldBlockResource below, which returns false for
                // non-trackers — so the Interactivity API is untouched while a
                // tracker shipped as type="module" is still blocked. (#158)
                var nodeType = node.getAttribute ? (node.getAttribute("type") || "") : "";
                if (_fazIsDeferredPlaceholderType(nodeType)) continue;
                var rawCategory = node.getAttribute
                    ? (node.getAttribute("data-fazcookie") || node.getAttribute("data-faz-category") || "")
                    : "";
                var nodeCategory = rawCategory.replace("fazcookie-", "");
                var nodeService = node.getAttribute ? (node.getAttribute("data-faz-service") || "") : "";
                if (!_fazShouldBlockScriptNode(node, nodeCategory, blockingTarget, nodeService)) continue;
                // Reveal a per-service toggle for the provider we just blocked.
                // This is the only place a JS-injected embed (e.g. a YouTube
                // iframe_api player) — invisible to the server-side scanner — is
                // known to be present, so block-first sites get granular control
                // here too. Presentation-only. #134/#146.
                _fazRevealService(_fazResolveServiceId(blockingTarget, nodeService));
                // A "lite embed": the frame shows its own srcdoc document (the
                // site's facade with a play button) and has no live src, which
                // the engine would ignore while srcdoc is there anyway. Its src
                // is already parked in data-faz-src for the restore pass, so
                // there is nothing to hide and nothing to back up — the server
                // and the src setter keep such a frame visible, and replacing it
                // with the consent placeholder took the site's facade away.
                if (
                    node.nodeName.toLowerCase() === "iframe" &&
                    _fazHasLiveSrcdoc(node) &&
                    !node.getAttribute("src") &&
                    node.getAttribute("data-faz-src")
                ) {
                    if (!node.getAttribute("data-faz-category")) node.setAttribute("data-faz-category", nodeCategory || _fazImgCategory(node.getAttribute("data-faz-src")));
                    node.classList.remove("faz-hidden");
                    continue;
                }
                const uniqueID = _fazRef._fazRandomString(8, false);
                if (node.nodeName.toLowerCase() === "iframe")
                    _fazAddPlaceholder(node, uniqueID);
                else {
                    var originalType = node.getAttribute('type');
                    if (originalType && originalType !== 'text/plain' && originalType !== 'javascript/blocked'
                        && !node.hasAttribute('data-faz-original-type')) {
                        node.setAttribute('data-faz-original-type', originalType);
                    }
                    node.type = "javascript/blocked";
                    const scriptEventListener = function (event) {
                        event.preventDefault();
                        node.removeEventListener(
                            "beforescriptexecute",
                            scriptEventListener
                        );
                    };
                    node.addEventListener("beforescriptexecute", scriptEventListener);
                }
                const position =
                    document.head.compareDocumentPosition(node) &
                        Node.DOCUMENT_POSITION_CONTAINED_BY
                        ? "head"
                        : "body";
                // Keep a position anchor for scripts so their restored dependency
                // order can be shared with server-blocked tags and templates.
                var anchor = null;
                if (node.nodeName.toLowerCase() === 'script' && node.parentNode) {
                    anchor = document.createComment('faz-script');
                    node.parentNode.insertBefore(anchor, node);
                }
                node.remove();
                _fazStore._backupNodes.push({
                    position: position,
                    node: node,
                    anchor: anchor,
                    uniqueID,
                });
            } catch (_unused) { /* node backup failed, skip */ }
    }
}

/**
 * Whether the restore pass may run at all yet: not under GDPR before the
 * visitor has made a choice (a targeted GPC/DNSMPI opt-out excepted).
 *
 * @returns {boolean}
 */
function _fazRestoreAllowed() {
    const fazconsent = _fazRef._fazGetFromStore("consent");
    // GPC and DNSMPI are targeted sale/share opt-outs, not blanket GDPR
    // rejections. Once every category has its explicit value, permit the normal
    // category-aware restore pass so an unrelated existing grant (for example
    // functional:yes on a "Both" banner) is not suppressed. Sell/share remains
    // blocked by its forced category:no value.
    const targetedSaleShareOptOut =
        _fazRef._fazGetFromStore("gpc") === "1" ||
        _fazRef._fazGetFromStore("dnsmpi") === "1";
    return !(
        _fazGetLaw() === "gdpr" &&
        (!fazconsent || fazconsent !== "yes") &&
        !targetedSaleShareOptOut
    );
}

/**
 * Restore resources whose effective category/service decision is granted.
 *
 * @returns {void}
 */
function _fazUnblock() {
    if (!_fazRestoreAllowed()) return;
    _fazStore._backupNodes = _fazStore._backupNodes.filter(
        ({ position, node, uniqueID, anchor }) => {
            try {
                var nodeCategory = node && typeof node.getAttribute === "function"
                    ? (node.getAttribute("data-fazcookie") || node.getAttribute("data-faz-category") || "")
                    : "";
                nodeCategory = nodeCategory.replace("fazcookie-", "");
                var nodeSrc = (node && typeof node.getAttribute === "function")
                    ? (node.getAttribute("src") ||
                    (node.nodeName.toLowerCase() === "iframe" ? node.getAttribute("data-faz-src") : "") || node.src || "")
                    : (node && node.src ? node.src : "");
                var nodeTarget = nodeSrc || (node && node.textContent ? node.textContent : "");
                var nodeService = node && typeof node.getAttribute === "function"
                    ? (node.getAttribute("data-faz-service") || "")
                    : "";
                if (_fazShouldBlockScriptNode(node, nodeCategory, nodeTarget, nodeService)) return true;
                if (node.nodeName.toLowerCase() === "script") {
                    if (anchor && !anchor.isConnected) return false;
                    // Connect the original inert node first. The common restore
                    // pass will queue it in DOM order and recheck consent at its turn.
                    node.type = 'text/plain';
                    node.setAttribute('data-faz-restore', '1');
                    if (anchor && anchor.isConnected) {
                        anchor.parentNode.replaceChild(node, anchor);
                    } else {
                        document[position].appendChild(node);
                    }
                } else {
                    const frame = document.getElementById(uniqueID);
                    if (!frame) return false;
                    const iframe = _fazBuildRestoredIframe(node, frame);
                    frame.parentNode.insertBefore(iframe, frame);
                    frame.parentNode.removeChild(frame);
                }
                return false;
            } catch (error) {
                console.error(error);
                return false;
            }
        }
    );
    // Unblock server-side blocked scripts (type="text/plain" with data-faz-category).
    _fazUnblockServerSide();
}

/**
 * Check if a URL has a safe scheme (http, https, relative, or protocol-relative).
 * Blocks dangerous schemes like javascript: and data:.
 */
function _fazIsAllowedScheme(url) {
    if (!url || typeof url !== "string") return false;
    // Browsers strip whitespace and control characters before they read the
    // scheme, so "java\tscript:alert(1)" loads as javascript:. Strip them here
    // too, or the comparison below is made against a string the browser will
    // never see.
    var probe = url.replace(/[\u0000-\u0020]/g, '');
    if (probe.indexOf('//') === 0) return true;
    // A scheme is letters, digits, +, - and . before the first colon, and it
    // has to come before any /, ? or #. The previous shape took everything
    // before the FIRST colon wherever it sat, so a relative URL carrying a
    // colon in its query or path — "/img/a.jpg?v=12:30" — was read as the
    // scheme "/img/a.jpg?v=12" and refused. That is not a security failure but
    // it is a real one: the resource stays parked after consent and nothing
    // says why.
    var scheme = /^([a-z][a-z0-9+.\-]*):/i.exec(probe);
    if (!scheme) return true;
    var name = scheme[1].toLowerCase();
    return name === 'http' || name === 'https';
}

/**
 * Whether a parked src may be written back by the <iframe> and <img>-family
 * restore passes: everything _fazIsAllowedScheme() admits, plus `data:`.
 *
 * The server parks an <iframe src="data:text/html,…"> whose decoded payload
 * names a provider — a sub-document that would load a tracker, which nothing
 * gates once it is parsed — and this restore refused every scheme but http(s),
 * so the frame stayed parked after consent, hidden, with no placeholder left
 * to say why. Three layers disagreed on one value: the server parked it, the
 * src gate and the bootstrap would never have, the restore could not undo it.
 * A data: URL on these elements is a resource, not a script sink: the frame
 * it creates has an opaque origin in every supported engine, an image never
 * runs it, and the value came from the page's own markup, which could have
 * written it live. javascript: and every other scheme stay refused, and
 * <embed>, which can load a document in the page, keeps the strict rule.
 */
function _fazIsRestorableSrc(url) {
    if (_fazIsAllowedScheme(url)) return true;
    if (!url || typeof url !== "string") return false;
    return /^data:/i.test(url.replace(/[\u0000-\u0020]/g, ''));
}

/**
 * Let libraries that were waiting on a restored script finish their own setup.
 *
 * A restored <script src> is a new element, so it downloads and runs AFTER the
 * consent click that restored it has finished — while the consent events that
 * other plugins react to are dispatched synchronously, inside that same click.
 * A plugin that reacts to the event by calling into the library it depends on
 * therefore finds the library missing, and nothing calls it again once the
 * library arrives.
 *
 * WooCommerce Order Attribution is that case: its setOrderTracking(true) stores
 * allowTracking and returns when window.sbjs (sourcebuster.js, blocked until
 * consent) is not there yet. The landing page's UTM parameters are then never
 * captured and the order is attributed to "Unknown".
 *
 * @param {HTMLScriptElement} clone The restored external script.
 */
function _fazWatchRestoredScript(clone) {
    // Only a script that brings sourcebuster onto the page can have been waited
    // on. When sbjs is already here, WooCommerce initialised it itself, and a
    // second init would count an extra page view in sbjs_session.
    var sbjsBefore = typeof window.sbjs !== 'undefined';
    var attributionBefore = window.wc_order_attribution;
    clone.addEventListener('load', function () {
        if (sbjsBefore) return;
        _fazReplayWooCommerceAttribution(attributionBefore);
    });
}

/**
 * Re-run WooCommerce's own tracking call once sourcebuster.js exists.
 *
 * Replays a decision WooCommerce already made — never makes one: it acts only
 * when wc_order_attribution.params.allowTracking is true, which WooCommerce
 * sets from its wc_order_attribution_allow_tracking filter and, with the WP
 * Consent API, from the visitor's marketing consent. Runs at most once per page.
 */
var _fazWcAttributionReplayed = false;
function _fazReplayWooCommerceAttribution(attributionBefore) {
    if (_fazWcAttributionReplayed) return;
    if (typeof window.sbjs === 'undefined') return;
    // The first restored script to finish after sourcebuster exists decides,
    // once for the page. From here on WooCommerce finds sbjs itself: a script
    // of its own that runs later (an optimiser delaying order-attribution.js,
    // or a consent change it hears) initialises it without help, and a second
    // init would count an extra page view in sbjs_session.
    _fazWcAttributionReplayed = true;
    var wcoa = window.wc_order_attribution;
    // WooCommerce localises this object and order-attribution.js then adds
    // setOrderTracking to that same object; it never replaces it. So a missing
    // method means its script has not run yet and will initialise on its own,
    // and a different object is not the one that was waiting.
    if (!wcoa || wcoa !== attributionBefore || typeof wcoa.setOrderTracking !== 'function') return;
    if (!wcoa.params || wcoa.params.allowTracking !== true) return;
    try {
        wcoa.setOrderTracking(true);
    } catch (e) {
        // A third-party failure must not interrupt the consent flow.
    }
}

function _fazBuildRestoredScript(script, extraSkipAttributes) {
    var scriptSrc = script.getAttribute('src') || script.src;
    var clone = scriptSrc
        ? _fazCreateElementBackup.call(document, 'script')
        : document.createElement('script');
    var origType = script.getAttribute('data-faz-original-type');
    var skip = (extraSkipAttributes || []).concat([
        'type',
        'src',
        'data-faz-category',
        'data-faz-original-type',
        'data-faz-restore',
    ]);

    // Keep the explicit service identity for the live observer's consent check.
    clone.type = origType || 'text/javascript';
    // Dynamically created scripts default to async even without an attribute.
    // Preserve the author's ordering unless async was explicitly requested.
    clone.async = script.hasAttribute('async');

    for (var i = 0; i < script.attributes.length; i++) {
        var attr = script.attributes[i];
        if (skip.indexOf(attr.name) !== -1) continue;
        clone.setAttribute(attr.name, attr.value);
    }

    // The nonce cannot travel with the attributes above. Once an element is
    // connected to the document the browser CLEARS the nonce content attribute
    // and keeps the value only in the IDL property, deliberately, so that a CSS
    // attribute selector cannot read it back out. So attr.value is the empty
    // string here and the clone would arrive without a nonce — blocked by
    // exactly the strict CSP this restore path exists to survive, and blocked
    // silently, since a refused script reports nothing to the page.
    if (script.nonce) {
        clone.nonce = script.nonce;
    }

    if (scriptSrc) {
        if (/^data:/i.test(scriptSrc)) {
            var decodedScript = _fazDecodeDataUriPayload(scriptSrc);
            if (decodedScript) {
                clone.textContent = decodedScript;
            } else {
                clone.src = scriptSrc;
            }
        } else {
            clone.src = scriptSrc;
            _fazWatchRestoredScript(clone);
        }
    } else {
        var inlineText = script.textContent || '';
        if (inlineText.trim() && /^\s*\{/.test(inlineText) && /\}\s*$/.test(inlineText)) {
            try {
                JSON.parse(inlineText);
                return null;
            } catch (_e) { /* not JSON, continue */ }
        }
        clone.textContent = inlineText;
    }

    return clone;
}

function _fazBuildRestoredIframe(iframe, placeholder) {
    var clone = document.createElement('iframe');
    var iframeSrc = iframe.getAttribute('src') || iframe.getAttribute('data-faz-src') || iframe.src;
    // Keep data-faz-service on the restored clone so the live MutationObserver
    // can resolve its explicit per-service consent (svc.<id>:yes) instead of
    // falling back to the still-denied category and re-blocking it. #134/#146.
    var skip = { 'src': 1, 'data-faz-src': 1, 'data-faz-category': 1, 'data-fazcookie': 1, 'data-faz-original-type': 1 };

    for (var i = 0; i < iframe.attributes.length; i++) {
        var attr = iframe.attributes[i];
        if (skip[attr.name]) continue;
        clone.setAttribute(attr.name, attr.value);
    }
    // This iframe is being restored *because* consent now allows it — mark it
    // faz-skip so the observer never re-wraps it in the banner video-placeholder
    // ("Please accept cookies to access this content") within the same session.
    clone.classList.add('faz-skip');
    if (iframe.hasAttribute('data-faz-src')) clone.classList.remove('faz-hidden');

    if (iframeSrc) {
        clone.src = iframeSrc;
    }
    if (!clone.hasAttribute('width') && placeholder && placeholder.offsetWidth) {
        clone.width = placeholder.offsetWidth;
    }
    if (!clone.hasAttribute('height') && placeholder && placeholder.offsetHeight) {
        clone.height = placeholder.offsetHeight;
    }

    return clone;
}

/**
 * Put a blocked <script> back to its declared type in place, without executing.
 *
 * For payloads that are data rather than code (JSON-LD, config blobs), being
 * "restored" means being readable again — the type goes back and the FAZ
 * markers come off. Nothing is inserted, so nothing runs.
 *
 * @param {HTMLScriptElement} script            The blocked element.
 * @param {string[]}          extraRemoveAttrs  Caller-specific markers to drop.
 * @return {void}
 */
function _fazUnblockInPlace(script, extraRemoveAttrs) {
    var origType = script.getAttribute('data-faz-original-type');
    // Markers off BEFORE the type goes back, and the order is load-bearing. The
    // blocker intercepts type changes: a script still carrying
    // data-faz-category that turns runnable is, from its point of view, exactly
    // what it exists to stop, so it re-applies the placeholder and the restore
    // silently undoes itself. Strip what it keys on first, then restore.
    (extraRemoveAttrs || []).concat([
        'data-faz-category',
        'data-faz-service',
        'data-faz-original-type',
    ]).forEach(function (attrName) {
        script.removeAttribute(attrName);
    });
    script.setAttribute('type', origType || 'text/javascript');
    script.setAttribute('data-faz-executed', '1');
}

function _fazRestoreInlineScript(script, extraRemoveAttributes) {
    // CSP-safe restore: build a fresh <script> clone and let the browser execute
    // it on insertion, instead of eval()-ing the payload in place. Mutating the
    // type attribute on a <script> that has already been parsed does not cause
    // re-execution, which is why the original code reached for indirect eval.
    if (script.getAttribute('data-faz-executed') === '1') {
        return;
    }

    var clone = _fazBuildRestoredScript(script, extraRemoveAttributes);
    if (!clone) {
        // JSON-shaped payload: nothing to execute, but the element still has to
        // be UNBLOCKED. It is sitting there with the placeholder type and the
        // data-faz-* markers, and an application/ld+json block left as
        // text/plain is structured data that never comes back after consent —
        // invisible to anything reading the DOM, and silent, because no script
        // failed to run. The pre-clone code restored the type before it ever
        // looked at the payload, so this branch inherited the restoration for
        // free; delegating the build moved it out of reach.
        _fazUnblockInPlace(script, extraRemoveAttributes);
        return;
    }
    clone.setAttribute('data-faz-executed', '1');
    if (script.parentNode) {
        script.parentNode.replaceChild(clone, script);
    } else {
        (document.head || document.documentElement).appendChild(clone);
    }
}

function _fazQueueScriptRestore(script) {
    if (_fazScriptRestorePending.has(script) || script.getAttribute('data-faz-executed') === '1') return;
    _fazScriptRestorePending.add(script);
    _fazScriptRestoreQueue.push(script);
}

function _fazDrainScriptRestoreQueue() {
    if (_fazScriptRestoreBusy) return;
    while (_fazScriptRestoreQueue.length) {
        var script = _fazScriptRestoreQueue.shift();
        var service = script.getAttribute('data-faz-service') || '';
        // Resolve the category the way _fazShouldChangeType() parked it: with
        // no category tag, the service's catalogue category. A script parked
        // in place on its service alone (#349) otherwise reached the check
        // with no category and was released while that category was denied.
        var category = script.getAttribute('data-faz-category')
            || (script.getAttribute('data-fazcookie') || '').replace('fazcookie-', '')
            || script.getAttribute('data-faz-waitfor')
            || _fazKnownServiceCategory(service) || '';
        var src = script.getAttribute('src') || '';
        var waitFor = script.getAttribute('data-faz-waitfor');
        if (!script.isConnected || script.getAttribute('data-faz-executed') === '1'
            || (waitFor && _fazIsResourceCategoryBlocked(waitFor))
            || (!_fazIsUserWhitelisted(src, script) && !script.classList.contains('faz-skip')
                && _fazShouldBlockScriptNode(script, category, src || script.textContent || '', service))) {
            _fazScriptRestorePending.delete(script);
            continue;
        }
        // data-faz-blocked-by-us is a parking marker: carried onto the
        // restored script it would tell the type setters and the observer
        // that a running script is still one of ours to hold.
        var restoreSkip = ['data-fazcookie', 'data-faz-waitfor', 'data-faz-loaded', 'data-faz-restore', 'data-faz-blocked-by-us'];
        var clone = _fazBuildRestoredScript(script, restoreSkip);
        if (!clone) {
            _fazUnblockInPlace(script, restoreSkip);
            _fazScriptRestorePending.delete(script);
            continue;
        }
        clone.setAttribute('data-faz-executed', '1');
        // Inline classic scripts execute during insertion. External classics
        // and modules must finish before the next ordered script is inserted.
        var type = clone.type.trim().toLowerCase();
        var classic = /^(?:text|application)\/(?:x-)?(?:java|ecma)script$/.test(type)
            || /^text\/(?:javascript1\.[0-5]|jscript|livescript)$/.test(type);
        // Data blocks and nomodule fallbacks do not dispatch load in a modern
        // browser. They must not hold the rest of the queue indefinitely.
        var executable = type === 'module' || (classic && !(clone.noModule && 'noModule' in clone));
        var wait = executable && !script.hasAttribute('async') && (!!clone.getAttribute('src') || type === 'module');
        if (wait) {
            _fazScriptRestoreBusy = true;
            // Capture this iteration's nodes; error releases the queue just as
            // a parser continues after a failed download. Never retry the tag.
            (function (original, restored) {
                var done = false;
                var finish = function () {
                    if (done) return;
                    done = true;
                    restored.removeEventListener('load', finish);
                    restored.removeEventListener('error', finish);
                    _fazScriptRestorePending.delete(original);
                    _fazScriptRestoreBusy = false;
                    _fazDrainScriptRestoreQueue();
                };
                restored.addEventListener('load', finish);
                restored.addEventListener('error', finish);
                try {
                    original.parentNode.replaceChild(restored, original);
                } catch (_restoreError) {
                    finish();
                }
            })(script, clone);
            return;
        }
        // Guard against reentrant consent events dispatched by inline scripts.
        _fazScriptRestoreBusy = true;
        try {
            script.parentNode.replaceChild(clone, script);
        } finally {
            _fazScriptRestorePending.delete(script);
            _fazScriptRestoreBusy = false;
        }
    }
    _fazInitConsentedAvadaMaps();
}

/**
 * Re-enable resources that were blocked server-side via PHP output buffering.
 *
 * The main keys, each with its pass below:
 * - Scripts:       type="text/plain" + data-faz-category → clone with type="text/javascript"
 * - Iframes:       data-faz-src + data-faz-category     → restore src
 * - src elements:  data-faz-src + data-faz-category     → restore src (img, source, video, audio, embed, track, input)
 * - Stylesheets:   data-faz-href + data-faz-category    → restore href
 * - Inline CSS:    style[data-faz-css], [data-faz-style] → restore the original text / attribute
 */
function _fazUnblockServerSide() {
    // 2. Placeholders with <template> content (iframes, oEmbeds).
    // The Placeholder_Builder wraps blocked content in a <template> inside
    // a .faz-placeholder div. Restore by replacing the placeholder with the
    // template content, then process the unblocked iframes/scripts within.
    document.querySelectorAll('.faz-placeholder[data-faz-category]')
        .forEach(function (placeholder) {
            // Skip social placeholders — handled separately in step 6.
            if (placeholder.classList.contains('faz-social-placeholder')) return;
            var cat = placeholder.getAttribute("data-faz-category");
            var tpl = placeholder.querySelector('template.faz-placeholder-content');
            if (!tpl) return;
            if (_fazShouldBlockResource(
                cat,
                tpl.innerHTML || '',
                placeholder.getAttribute("data-faz-service") || ""
            )) return;
            // Clone template content into a document fragment for safe DOM insertion.
            // The template content is trusted server-rendered markup (the original
            // blocked iframe/oEmbed HTML), not user-supplied input.
            var fragment = tpl.content.cloneNode(true);
            // Restore blocked iframes inside the template content.
            var phService = placeholder.getAttribute("data-faz-service") || "";
            fragment.querySelectorAll('iframe[data-faz-src]').forEach(function (iframe) {
                var fazSrc = iframe.getAttribute("data-faz-src");
                if (!_fazIsRestorableSrc(fazSrc)) return;
                iframe.src = fazSrc;
                if (!iframe.getAttribute("src")) return; // gate re-parked it — stay parked, recoverable
                iframe.removeAttribute("data-faz-src");
                iframe.classList.remove('faz-hidden');
                // Carry the placeholder's verified provider id onto the restored
                // iframe and mark it faz-skip, so the live MutationObserver (and
                // the banner video-placeholder feature) leave this just-consented
                // embed alone instead of re-blocking it under the still-denied
                // category. #134/#146.
                if (phService && !iframe.getAttribute("data-faz-service")) {
                    iframe.setAttribute("data-faz-service", phService);
                }
                iframe.classList.add('faz-skip');
            });
            // Connect the inert fragment before queuing scripts: waiting on a
            // download in a detached fragment would never receive a load event.
            var templateScripts = Array.from(fragment.querySelectorAll('script[type="text/plain"][data-faz-category]'));
            templateScripts.forEach(function (script) {
                if (phService && !script.getAttribute('data-faz-service')) {
                    script.setAttribute('data-faz-service', phService);
                }
            });
            placeholder.parentNode.insertBefore(fragment, placeholder);
            placeholder.remove();
        });

    // Materialize every eligible source before collecting scripts. querySelectorAll
    // cannot see inside template.content; draining earlier lets following inline
    // code overtake a library in a preceding placeholder.
    //
    // javascript/blocked + data-faz-blocked-by-us is a script THIS runtime (or
    // the bootstrap handoff) parked in place, often with no category at all: a
    // dynamically inserted GTM loader is the reported case (#349). Requiring
    // data-fazcookie left it out, so it stayed dead after consent. The marker
    // only queues it for re-evaluation; the drain still runs the permission
    // check (the provider match when there is no category), and another tool's
    // javascript/blocked, which lacks our marker, is never touched.
    document.querySelectorAll('script[type="text/plain"][data-faz-category], script[type="javascript/blocked"][data-fazcookie], script[type="javascript/blocked"][data-faz-blocked-by-us], script[data-faz-restore], script[data-faz-waitfor]:not([data-faz-loaded])')
        .forEach(_fazQueueScriptRestore);
    _fazScriptRestoreQueue.sort(function (a, b) {
        var order = a.compareDocumentPosition(b);
        if (order & Node.DOCUMENT_POSITION_DISCONNECTED) return 0;
        return order & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : order & Node.DOCUMENT_POSITION_PRECEDING ? 1 : 0;
    });
    _fazDrainScriptRestoreQueue();

    // 2b. Standalone iframes with data-faz-src (not inside a placeholder).
    document.querySelectorAll('iframe[data-faz-src][data-faz-category]')
        .forEach(function (el) {
            var cat = el.getAttribute("data-faz-category");
            var fazSrc = el.getAttribute("data-faz-src");
            if (_fazShouldBlockResource(cat, fazSrc, el.getAttribute("data-faz-service") || "")) return;
            if (!_fazIsRestorableSrc(fazSrc)) return;
            el.src = fazSrc;
            // If the gate re-parked it (the URL matches another provider whose
            // category is still denied), the native src stays empty — leave the
            // element parked + hidden so it stays recoverable when that category
            // is also consented, instead of stripping the marker and bricking it.
            if (!el.getAttribute("src")) return;
            el.removeAttribute("data-faz-src");
            el.classList.remove('faz-hidden');
            // Just-consented embed: mark faz-skip so the observer / video
            // placeholder feature don't re-block it this session. #134/#146.
            el.classList.add('faz-skip');
            // Remove legacy placeholder wrapper if present.
            var placeholder = el.closest('.faz-iframe-placeholder');
            if (placeholder) {
                placeholder.parentNode.insertBefore(el, placeholder);
                placeholder.remove();
            }
        });

    // 2c. Page-builder lightbox <a> links intercepted at click time. The link
    // itself works once consent is granted (the click interceptor re-checks
    // consent per click and stops preventing the default open), so there is
    // nothing to "restore" on the link — but the consent placeholder injected
    // at first block is a sibling div that persists and, when clicked, re-opens
    // the preference center instead of playing the now-allowed video. On
    // consent, remove that orphan placeholder and strip the now-dead markers so
    // the link reverts to its native page-builder lightbox behaviour. #134/#146.
    document.querySelectorAll('a[data-faz-src][data-faz-lightbox-intercepted]')
        .forEach(function (link) {
            var cat = link.getAttribute('data-faz-category') || 'marketing';
            var svc = link.getAttribute('data-faz-service') || '';
            if (_fazShouldBlockResource(cat, link.getAttribute('data-faz-src') || '', svc)) return;
            var phId = link.dataset.fazLightboxPlaceholder;
            if (phId) {
                var ph = document.getElementById(phId);
                if (ph) ph.remove();
            }
            link.removeAttribute('data-faz-src');
            delete link.dataset.fazLightboxIntercepted;
            delete link.dataset.fazLightboxPlaceholder;
        });

    // 3. Images (tracking pixels inside noscript tags that JS can see), plus
    // every other element that fetches through a plain `src`.
    //
    // video, audio, embed, track and input[type=image] are parked by three
    // layers under this key: the deferred bootstrap during the download
    // window, this runtime's own src/setAttribute gates, observer and startup
    // sweep after it (media-embed-object-gate.test.mjs pins that the lists are
    // the same set), and the server pass (process_media_resource_tag in
    // class-frontend.php) in the page's own markup. Whatever any of them can
    // park must be restorable from the same keys, or a resource that was
    // merely held would stay dead for the rest of the page view even after
    // the visitor consents. Restoring needs no per-tag branch — `el.src` is
    // the right IDL attribute on all of them, and the gate re-parks anything
    // still blocked. <embed> alone keeps the strict scheme rule: it can load
    // a document in the page, so a data: payload is not handed back to it.
    document.querySelectorAll(
        'img[data-faz-src][data-faz-category], source[data-faz-src][data-faz-category],'
        + ' video[data-faz-src][data-faz-category], audio[data-faz-src][data-faz-category],'
        + ' embed[data-faz-src][data-faz-category], track[data-faz-src][data-faz-category],'
        + ' input[data-faz-src][data-faz-category]'
    )
        .forEach(function (el) {
            var cat = el.getAttribute("data-faz-category");
            var imgSrc = el.getAttribute("data-faz-src");
            if (_fazShouldBlockResource(cat, imgSrc, el.getAttribute("data-faz-service") || "")) return;
            var strict = (el.nodeName || "").toLowerCase() === "embed";
            if (!(strict ? _fazIsAllowedScheme(imgSrc) : _fazIsRestorableSrc(imgSrc))) return;
            el.src = imgSrc;
            if (!el.getAttribute("src")) return; // gate re-parked it — stay parked, recoverable
            el.removeAttribute("data-faz-src");
        });

    // 3a-bis. The SVG namespace. Restored as the SVG2 `href` whatever spelling
    // it arrived in: both park into one attribute precisely so there is one
    // restore branch, and `href` is honoured by every engine in the support
    // matrix. Using el.src here would write an expando and leave the element
    // parked forever, which is how a delayed resource becomes a dead one.
    document.querySelectorAll('image[data-faz-href][data-faz-category], use[data-faz-href][data-faz-category], feImage[data-faz-href][data-faz-category], script[data-faz-href][data-faz-category]')
        .forEach(function (el) {
            var cat = el.getAttribute("data-faz-category");
            var href = el.getAttribute("data-faz-href");
            if (_fazShouldBlockResource(cat, href, el.getAttribute("data-faz-service") || "")) return;
            if (!_fazIsAllowedScheme(href)) return;
            el.setAttribute("href", href);
            if (!el.getAttribute("href")) return; // the gate re-parked it — stay parked, recoverable
            el.removeAttribute("data-faz-href");
        });

    // 3a-quater. An iframe's srcdoc, parked whole.
    //
    // Order note: a frame the server parked with BOTH src and srcdoc has its
    // src restored first (2b above) and its srcdoc here. Chromium replaces
    // the pending navigation when srcdoc is set before the src fetch starts,
    // so no double load was observed; other engines are not guaranteed to,
    // and consent has already been given by this point, so the worst case is
    // one extra request to a provider the visitor just allowed.
    document.querySelectorAll('iframe[data-faz-srcdoc][data-faz-category]')
        .forEach(function (el) {
            var cat = el.getAttribute("data-faz-category");
            if (!_fazStore._srcdocKey || el.getAttribute("data-faz-srcdoc-key") !== _fazStore._srcdocKey) return;
            var doc = el.getAttribute("data-faz-srcdoc");
            if (_fazShouldBlockResource(cat, doc, el.getAttribute("data-faz-service") || "")) return;
            el.setAttribute("srcdoc", doc);
            if (!el.getAttribute("srcdoc")) return; // the gate re-parked it
            el.removeAttribute("data-faz-srcdoc");
            el.removeAttribute("data-faz-srcdoc-key");
            el.removeAttribute("data-faz-srcdoc-sig");
            el.classList.remove("faz-hidden");
        });

    // 3a-ter. The legacy `background` attribute, on whatever element carried it.
    document.querySelectorAll('[data-faz-background][data-faz-category]')
        .forEach(function (el) {
            var cat = el.getAttribute("data-faz-category");
            var bg = el.getAttribute("data-faz-background");
            if (_fazShouldBlockResource(cat, bg, el.getAttribute("data-faz-service") || "")) return;
            if (!_fazParkProven(el, "background")) { _fazQueueParkVerify(el); return; } // not proven by this response
            if (!_fazIsAllowedScheme(bg)) return;
            el.setAttribute("background", bg);
            if (!el.getAttribute("background")) return; // the gate re-parked it
            el.removeAttribute("data-faz-background");
        });

    // 3b. srcset parked by the srcset gates (setAttribute / property setter / parser).
    // Keyed on data-faz-srcset alone — the category lives in its own
    // data-faz-srcset-category so it never collides with a src/href park's
    // data-faz-category on the same element.
    document.querySelectorAll('[data-faz-srcset]')
        .forEach(function (el) {
            var srcset = el.getAttribute("data-faz-srcset");
            if (_fazSrcsetBlockedCategory(el, srcset)) return; // still has a blocked candidate
            el.setAttribute("srcset", srcset);
            el.removeAttribute("data-faz-srcset");
            el.removeAttribute("data-faz-srcset-category");
        });

    // 3c. <object data> and the poster frame of a media element. Both are
    // parked under their own keys (data-faz-data, data-faz-poster) because
    // neither is a `src`; the bootstrap parks them during the download window
    // and the runtime's data/poster gates and sweep park them after it.
    document.querySelectorAll('object[data-faz-data][data-faz-category]')
        .forEach(function (el) {
            var cat = el.getAttribute("data-faz-category");
            var parked = el.getAttribute("data-faz-data");
            if (_fazShouldBlockResource(cat, parked, el.getAttribute("data-faz-service") || "")) return;
            if (!_fazParkProven(el, "data")) { _fazQueueParkVerify(el); return; } // not proven by this response
            // The one restore on this page that is an HTML sink rather than a
            // resource fetch: <object data> can load a document, and a
            // data:text/html payload there would run in this origin. So the
            // value is resolved through the URL parser and admitted only as
            // http(s) — stricter than _fazIsAllowedScheme, which lets a
            // relative URL through, and free of cost here because what parks
            // this key is the bootstrap, which parks nothing that is not
            // absolute and cross-origin, and the server pass, which parks
            // only a value that matched a provider pattern, i.e. a host.
            var resolved;
            try { resolved = new URL(parked, document.baseURI); } catch (e) { return; }
            if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return;
            el.setAttribute("data", resolved.href);
            if (!el.getAttribute("data")) return; // gate re-parked it — stay parked, recoverable
            el.removeAttribute("data-faz-data");
        });

    document.querySelectorAll('[data-faz-poster][data-faz-category]')
        .forEach(function (el) {
            var cat = el.getAttribute("data-faz-category");
            var parked = el.getAttribute("data-faz-poster");
            if (_fazShouldBlockResource(cat, parked, el.getAttribute("data-faz-service") || "")) return;
            if (!_fazIsAllowedScheme(parked)) return;
            el.setAttribute("poster", parked);
            if (!el.getAttribute("poster")) return; // gate re-parked it — stay parked, recoverable
            el.removeAttribute("data-faz-poster");
        });

    // 4. Stylesheets.
    document.querySelectorAll('link[data-faz-href][data-faz-category]')
        .forEach(function (el) {
            var cat = el.getAttribute("data-faz-category");
            var fazHref = el.getAttribute("data-faz-href");
            if (_fazShouldBlockResource(cat, fazHref, el.getAttribute("data-faz-service") || "")) return;
            if (!_fazIsAllowedScheme(fazHref)) return;
            el.href = fazHref;
            if (!el.getAttribute("href")) return; // gate re-parked it — stay parked, recoverable
            el.removeAttribute("data-faz-href");
            _fazTrackRestoredStylesheet(el);
        });

    // 4a. <link imagesrcset> — a preload can carry its URL there instead of in
    // href, and the server parks it for exactly that reason. Same category gate
    // as the href pass above; restoring it unconditionally would hand back a
    // blocked preload the moment ANY category was accepted.
    document.querySelectorAll('link[data-faz-imagesrcset]')
        .forEach(function (el) {
            var parked = el.getAttribute("data-faz-imagesrcset");
            // Re-evaluate EVERY candidate, exactly as the srcset restore does. A
            // single stored category cannot speak for a list: accepting the
            // category of one candidate would hand back the whole set, tracker
            // entries included.
            if (_fazSrcsetBlockedCategory(el, parked)) return; // still has a blocked candidate
            el.setAttribute("imagesrcset", parked);
            el.removeAttribute("data-faz-imagesrcset");
        });

    // 4b. Inline CSS whose url()/@import tokens were neutralised server-side or
    // by the HTMLStyleElement runtime gate. Restore only when the ORIGINAL CSS no
    // longer contains any blocked provider URL; this avoids restoring a mixed
    // functional+marketing style block after only one category was accepted.
    document.querySelectorAll('style[data-faz-css]')
        .forEach(function (el) {
            var css = _fazBase64DecodeUtf8(el.getAttribute("data-faz-css") || "");
            if (!css || _fazCssShouldBlock(css)) return;
            el.removeAttribute("data-faz-css");
            el.removeAttribute("data-faz-category");
            el.textContent = css;
        });

    // 4b-bis. Sheets the markup gate could not read and held in place
    // (_fazHoldUnreadStyleTail): no marker on the element, the original URL
    // still in the text behind _FAZ_HELD_CSS_URL. Same rule as 4b, and the
    // text goes back through the gated setter, which decides again.
    //
    // Not tied to the "Advanced inline CSS URL blocking" option, like 4b. The
    // option decides whether THIS file gates markup strings; the bootstrap
    // does not read it, and on its safety release (holdUnreadStyleTail() in
    // bootstrap.js) it holds a cross-origin URL the same way on every site,
    // because it has neither the rules nor a decision to do anything else
    // with. A runtime that arrives after that release takes over (finish(),
    // the `late` branch), and with the option off this pass used to be
    // skipped: the held sheet stayed inert after the visitor accepted, until
    // the next page load. Whoever wrote the marker, what it holds is given
    // back by the rule below.
    //
    // A sheet that also carries data-faz-css is left to 4b. That happens when
    // a held sheet later took a blocked append(): the attribute then holds the
    // original of the WHOLE sheet, the held text included, while the live
    // text carries the appended URL already neutralised. Reading the live
    // text here after consent to the held URL alone, and writing it back,
    // dropped the attribute with the only copy of the appended original, so
    // a later consent to it had nothing to give back. 4b restores the sheet
    // once every URL in that original is allowed, and the marker it brings
    // back with it is stripped by this pass on the same run, which comes
    // after 4b.
    document.querySelectorAll('style')
        .forEach(function (el) {
            if (el.hasAttribute("data-faz-css")) return;
            var live = el.textContent || "";
            if (live.indexOf(_FAZ_HELD_CSS_URL) === -1) return;
            var css = live.split(_FAZ_HELD_CSS_URL).join("");
            if (_fazCssShouldBlock(css)) return;
            el.textContent = css;
        });
    // The same hold in a style="…" attribute. The rest it was applied to
    // was never tokenized, so _fazHoldCssUrlsInPlace() cannot tell a sheet
    // from an attribute value and holds a blocked url() in both. That is
    // kept: limiting the hold to the text between "<style" and "</style"
    // would need the very reading the walk gave up on (in foreign content
    // a CDATA section carries "</style" as text and the sheet goes on
    // after it), and a URL left unheld only because of where it seemed to
    // be is the leak the hold exists to close. What was missing is this
    // half: an element kept "about:invalid#faz-held:" in its inline style
    // after consent, until the next page load. Same rule as above, the
    // declarations go back only when no URL in them is still blocked.
    document.querySelectorAll('[style*="faz-held:"]')
        .forEach(function (el) {
            var live = el.getAttribute("style") || "";
            if (live.indexOf(_FAZ_HELD_CSS_URL) === -1) return;
            var css = live.split(_FAZ_HELD_CSS_URL).join("");
            if (_fazCssShouldBlock(css)) return;
            el.setAttribute("style", css);
        });

    // 4c. Inline `style` ATTRIBUTES the server neutralised (process_style_attr_tag
    // in class-frontend.php): the original declarations live in data-faz-style
    // and the live attribute carries the neutralised copy — or nothing, when a
    // form the in-place rewrite could not reach made the server park the value
    // whole. Same rule as 4b: handed back only when NO URL in the original is
    // still blocked, so one accepted category does not release a declaration
    // that also names a denied provider. The category label is left in place
    // while another parked key on the same element still selects on it.
    document.querySelectorAll('[data-faz-style]')
        .forEach(function (el) {
            var css = el.getAttribute("data-faz-style") || "";
            if (!css || _fazCssShouldBlock(css)) return;
            if (!_fazParkProven(el, "style")) { _fazQueueParkVerify(el); return; } // not proven by this response
            el.setAttribute("style", css);
            el.removeAttribute("data-faz-style");
            var otherKeys = ["data-faz-src", "data-faz-srcset", "data-faz-href", "data-faz-imagesrcset", "data-faz-background", "data-faz-poster", "data-faz-data", "data-faz-srcdoc"];
            for (var k = 0; k < otherKeys.length; k++) {
                if (el.hasAttribute(otherKeys[k])) return;
            }
            el.removeAttribute("data-faz-category");
        });

    // 4b. Constructable Stylesheets parked at build time (adoptedStyleSheets).
    _fazRestoreConstructableSheets();

    // 6. Social embeds (Facebook, Instagram, Twitter/X).
    // Hidden elements with data-faz-category preceded by .faz-social-placeholder.
    document.querySelectorAll('.faz-social-placeholder[data-faz-category]')
        .forEach(function (placeholder) {
            var cat = placeholder.getAttribute("data-faz-category");
            // Show the hidden social element that follows the placeholder.
            var next = placeholder.nextElementSibling;
            // A feed the page itself carries has no URL of its own, and a link
            // or a share button in a post must not decide for it: its service
            // and category do, and the stylesheet below.
            var styles = next ? (next.getAttribute("data-faz-styles") || "") : "";
            var socialTarget = next && !styles ? (next.getAttribute("src") || next.outerHTML || "") : "";
            if (_fazShouldBlockResource(
                cat,
                socialTarget,
                placeholder.getAttribute("data-faz-service") || ""
            )) return;
            if (styles) {
                var heldUnder = _fazFeedHeldCategory(styles);
                if (heldUnder && heldUnder !== cat) {
                    // Accepted, but one of the feed's two files is filed under
                    // another category, still denied: ask for that one.
                    placeholder.setAttribute("data-faz-category", heldUnder);
                    next.setAttribute("data-faz-category", heldUnder);
                    var button = placeholder.querySelector("[data-faz-accept]");
                    if (button) button.setAttribute("data-faz-accept", heldUnder);
                }
                if (heldUnder || !_fazFeedStylesReady(styles)) return;
            }
            if (next && next.getAttribute("data-faz-category") === cat) {
                next.classList.remove('faz-hidden');
                next.removeAttribute("data-faz-category");
                if (styles) {
                    next.removeAttribute("data-faz-styles");
                    // The feed's script measured it while it was hidden, and
                    // measures again when the window changes size.
                    window.dispatchEvent(new Event("resize"));
                }
                if (next.hasAttribute('data-faz-bricks-map-options')) {
                    next.setAttribute('data-bricks-map-options', next.getAttribute('data-faz-bricks-map-options'));
                    next.removeAttribute('data-faz-bricks-map-options');
                    // If Google's callback already ran with no eligible containers,
                    // initialise the newly released map using Bricks' own entrypoint.
                    _fazInitConsentedBricksMaps();
                }
            }
            placeholder.remove();
        });
    _fazInitConsentedAvadaMaps();
}

/**
 * Draw the maps of an Avada without the awbGoogleMaps queue after consent.
 *
 * Their released script waits for the page's load event, which has already
 * fired. Avada's own privacy feature calls the same function in that case, and
 * its map plugin ignores a map it has already drawn. Before the load event
 * there is nothing to do: the script gets there by itself.
 *
 * @returns {void}
 */
function _fazInitConsentedAvadaMaps() {
    if (document.readyState !== 'complete' || window.awbGoogleMaps) return;
    if (!window.google || !window.google.maps || !window.google.maps.Map || !window.jQuery || !window.jQuery.fn || !window.jQuery.fn.fusion_maps) return;
    document.querySelectorAll('.fusion-google-map[id^="fusion_map_"]:not([data-faz-category])').forEach(function (map) {
        var draw = window['fusion_run_map_' + map.id];
        if (typeof draw !== 'function' || window.jQuery.data(map, 'plugin_fusion_maps')) return;
        try { draw(); } catch (error) { console.error(error); }
    });
}

/**
 * Remember that a stylesheet is on its way, given back just now or still loading,
 * for a feed that must not be shown without it (_fazFeedStylesReady).
 *
 * @param {HTMLLinkElement} link
 * @returns {void}
 */
function _fazTrackRestoredStylesheet(link) {
    link._fazLoading = true;
    var settle = function () {
        if (!link._fazLoading) return;
        link._fazLoading = false;
        if (link._fazFeedWaits) _fazUnblockServerSide();
    };
    link.addEventListener("load", settle, { once: true });
    link.addEventListener("error", settle, { once: true });
    link._fazSettle = settle;
}

/**
 * The denied category under which one of a feed's own files is still held, or
 * "" when none is. Rules can file its stylesheet and its script under two
 * categories, and the feed needs both. A script that is allowed and only waits
 * its turn in the restore queue is not held.
 *
 * @param {string} name What the files' URLs contain (data-faz-styles).
 * @returns {string}
 */
function _fazFeedHeldCategory(name) {
    var held = "";
    document.querySelectorAll('link[data-faz-href][data-faz-category], script[type="text/plain"][src][data-faz-category]').forEach(function (el) {
        var url = el.getAttribute("data-faz-href") || el.getAttribute("src") || "";
        var category = el.getAttribute("data-faz-category");
        if (!held && url.indexOf(name) !== -1 && _fazShouldBlockResource(category, url, el.getAttribute("data-faz-service") || "")) held = category;
    });
    return held;
}

/**
 * Whether a feed that depends on its own stylesheet can be shown.
 *
 * Not while that stylesheet is held, whatever holds it, and not while it is
 * still on its way: the feed's icons have no size of their own, so without it
 * each one fills the column. That goes for one the page printed live as well,
 * when only the feed's script was held. The restore pass runs again when it
 * arrives. One
 * that fails, or is still missing after five seconds, does not keep the feed
 * hidden: the visitor has accepted it.
 *
 * @param {string} name What the stylesheet's URL contains (data-faz-styles).
 * @returns {boolean}
 */
function _fazFeedStylesReady(name) {
    var ready = true;
    document.querySelectorAll('link').forEach(function (link) {
        if ((link.getAttribute("data-faz-href") || "").indexOf(name) !== -1) {
            ready = false;
        } else if ((link.getAttribute("href") || "").indexOf(name) !== -1) {
            if (link._fazLoading === undefined && !link.sheet && /(^|\s)stylesheet(\s|$)/i.test(link.getAttribute("rel") || "")) {
                _fazTrackRestoredStylesheet(link);
            }
            if (!link._fazLoading) return;
            ready = false;
            if (link._fazFeedWaits) return;
            link._fazFeedWaits = true;
            setTimeout(link._fazSettle, 5000);
        }
    });
    return ready;
}

// Bricks' Google callback can arrive before its WP Rocket-delayed initializer.
// Retry only when both dependencies exist and a consented container needs it.
var _fazBricksMapInitPending = false;
function _fazInitConsentedBricksMaps() {
    if (_fazBricksMapInitPending || !window.google || !window.google.maps || typeof window.bricksMap !== 'function') return;
    var maps = document.querySelectorAll('.brxe-map[data-bricks-map-options]');
    var needed = Array.prototype.some.call(maps, function (map) {
        var instances = window.bricksData && window.bricksData.googleMapInstances;
        return !map.classList.contains('faz-hidden') && !(instances && instances[map.getAttribute('data-script-id') || map.id]) &&
            !_fazShouldBlockResource('', 'https://maps.googleapis.com/maps/api/js', 'google-maps');
    });
    if (!needed) return;
    _fazBricksMapInitPending = true;
    try {
        Promise.resolve(window.bricksMap()).catch(function () {}).then(function () {
            _fazBricksMapInitPending = false;
        });
    } catch (e) { _fazBricksMapInitPending = false; }
}
document.addEventListener('load', function (event) {
    if (event.target && event.target.id === 'bricks-map-js') _fazInitConsentedBricksMaps();
}, true);

function _fazAddProviderToList(node, cleanedHostname) {
    const nodeCategory =
        node.hasAttribute("data-fazcookie") && node.getAttribute("data-fazcookie");
    if (!nodeCategory) return;
    const categoryName = nodeCategory.replace("fazcookie-", "");
    for (const category of _fazStore._categories)
        if (category.isNecessary && category.slug === categoryName) return;
    const provider = _fazStore._providersToBlock.find(
        ({ re }) => re === cleanedHostname
    );
    if (!provider)
        _fazStore._providersToBlock.push({
            re: cleanedHostname,
            categories: [categoryName],
            fullPath: false,
        });
    else if (!provider.isOverridden) {
        provider.categories = [categoryName];
        provider.isOverridden = true;
    } else if (!provider.categories.includes(categoryName))
        provider.categories.push(categoryName);
}

// Sweep what is already in the document before arming the observer.
//
// A MutationObserver has no retroactive view, and this runtime now arrives
// deferred — so every resource element the parser produced before this line ran
// is invisible to the observer that follows. While the bootstrap was
// downloading its own observer parked what it could see, but the bootstrap has
// no provider rules: it can only judge an origin. Anything it waved through, and
// anything that landed before it installed, would otherwise stay live and
// unparked for the whole page view, with no placeholder, no per-service reveal
// and no re-evaluation on a consent change. That is a permanent exposure, not a
// delayed one, which is why it is worth one querySelectorAll at startup.
//
// _fazParkResourceElementIfBlocked is idempotent — it skips an element that
// already carries the parking attribute — so a node the bootstrap parked is left
// exactly as it is.
try {
    document
        .querySelectorAll('img[src],img[srcset],source[src],source[srcset],iframe[src],iframe[srcdoc],link[href],link[imagesrcset],image,use,feImage,[background],'
            + 'video[src],video[poster],audio[src],embed[src],object[data],track[src],input[type="image"][src]')
        .forEach(_fazParkResourceElementIfBlocked);
    // Scripts are deliberately NOT swept. A parser-inserted <script src> has
    // already been fetched and executed by the time this deferred bundle runs,
    // so stamping its type changes nothing it could still prevent — while
    // marking it as blocked-by-us puts it into the restore machinery's path for
    // no reason. Measured: it broke restoring an allowed analytics script after
    // a preference save. Scripts keep the coverage they have: the server-side
    // blocker for parsed markup, and createElement + the src setter +
    // setAttribute + the handoff list for anything created at runtime.
} catch (_sweepError) {
    // A sweep that throws must not stop the observer from being installed.
    if (window.console && console.warn) console.warn('[FAZ Cookie Manager] Startup resource sweep failed', _sweepError);
}

_fazNodeListObserver = new MutationObserver(_fazMutationObserver);
_fazNodeListObserver.observe(document.documentElement, {
    childList: true,
    subtree: true,
    // Watch type-attribute flips too: a caching layer (LiteSpeed / WP Rocket
    // "Delay JS") restores a deferred placeholder's type IN PLACE, which
    // childList never sees. The attribute-mutation branch in _fazMutationObserver
    // re-blocks the real script if it is a tracker. (#158)
    attributes: true,
    attributeFilter: ["type"],
});
// A signed park inserted after the restore pass ran — "load more" markup a
// cache stored with its parks, arriving once the visitor has consented — was
// never looked at again: the pass runs on consent, and _fazNodeListObserver,
// which does not handle parked attributes anyway, is disconnected once nothing
// is blocked any more. This observer stays connected for the page's life and
// only notices a tag carrying data-faz-park-sig, then runs the restore pass
// once per batch. That pass is what judges it: the consent rules of each kind
// of park, and the park-proofs route for a key that is not this page's. Before
// consent nothing is restored and nothing is asked, as on the first pass.
var _fazLateParkScheduled = false;
function _fazWatchLateParks(mutations) {
    if (_fazLateParkScheduled) return;
    for (var i = 0; i < mutations.length; i++) {
        var added = mutations[i].addedNodes || [];
        for (var j = 0; j < added.length; j++) {
            var node = added[j];
            if (!node || node.nodeType !== 1) continue;
            if ((node.hasAttribute && node.hasAttribute("data-faz-park-sig"))
                || (node.querySelector && node.querySelector("[data-faz-park-sig]"))) {
                _fazLateParkScheduled = true;
                setTimeout(function () {
                    _fazLateParkScheduled = false;
                    // The same gate _fazUnblock() applies: under GDPR with no
                    // choice yet a category seeded "yes" from prior consent
                    // stays parked, here as on the consent pass.
                    if (_fazRestoreAllowed()) _fazUnblockServerSide();
                }, 0);
                return;
            }
        }
    }
}
if (typeof MutationObserver === "function" && _fazParkAsked) {
    new MutationObserver(_fazWatchLateParks).observe(document.documentElement, { childList: true, subtree: true });
}

function _fazCleanHostName(name) {
    return name.replace(/^www./, "");
}

var _fazDataUriDecodeMaxBytes = 65536;
function _fazCanInspectDataUriMeta(meta) {
    if (typeof meta !== "string") return true;
    var mediaType = meta.split(";")[0].trim().toLowerCase();
    if (!mediaType) return true;
    if (mediaType.indexOf("text/") === 0) return true;
    if (
        mediaType === "application/javascript" ||
        mediaType === "application/x-javascript" ||
        mediaType === "application/ecmascript" ||
        mediaType === "image/svg+xml"
    ) return true;
    if (mediaType.indexOf("javascript") !== -1 || mediaType.indexOf("ecmascript") !== -1) return true;
    return mediaType.slice(-4) === "+xml";
}

function _fazDecodeDataUriPayload(uri) {
    if (typeof uri !== "string" || !/^data:/i.test(uri)) return "";
    var commaIndex = uri.indexOf(",");
    if (commaIndex === -1) return "";

    var meta = uri.substring(5, commaIndex);
    var payload = uri.substring(commaIndex + 1);
    if (!payload || !_fazCanInspectDataUriMeta(meta)) return "";
    if (_fazDataUriDecodeMaxBytes > 0 && payload.length > _fazDataUriDecodeMaxBytes) return "";

    try {
        var decoded;
        if (meta.toLowerCase().indexOf(";base64") !== -1) {
            // Percent-decode first (e.g. %3D → =) for RFC 2397 conformance.
            try { payload = decodeURIComponent(payload); } catch (_e) { /* already clean */ }
            var binary = atob(payload);
            if (typeof TextDecoder !== "undefined") {
                var bytes = new Uint8Array(binary.length);
                for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i) & 0xff;
                decoded = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
            } else {
                decoded = decodeURIComponent(binary.split("").map(function (c) {
                    return "%" + ("00" + c.charCodeAt(0).toString(16)).slice(-2);
                }).join(""));
            }
        } else {
            decoded = decodeURIComponent(payload);
        }
        if (_fazDataUriDecodeMaxBytes > 0 && decoded.length > _fazDataUriDecodeMaxBytes) return "";
        return decoded;
    } catch (_unused) {
        return "";
    }
}

// A URL as the engine resolves it, for matching only — the same rules the
// server applies in Frontend::normalize_resource_url(): for a special scheme
// every `\` is a `/` (WHATWG), a scheme takes exactly two slashes whatever
// was written, and the host is what follows the authority's LAST `@`. Without
// this `https://site.test@tracker.test/p`, `https:\\tracker.test/p` and
// `\\tracker.test/p` were not recognised on restore or by the sweep while
// every engine fetched tracker.test; and dropping the userinfo is what lets
// the boundary check work on host and path alone, so an `@` in a path or a
// query (`/local.png?u=me@tracker.test`) is not a boundary and does not
// over-park, and `site.test\@tracker.test` is the first-party host it is.
function _fazNormalizeResourceUrl(url) {
    var s = String(url == null ? "" : url);
    // Tab, LF and CR are stripped anywhere by the URL parser before anything
    // is read; `https://tra\tcker.test/` is tracker.test to the engine.
    if (/[\t\n\r]/.test(s)) s = s.replace(/[\t\n\r]/g, "");
    if (!/^\s*(?:https?:|[\\\/]{2})/i.test(s)) return s;
    s = s.replace(/\\/g, "/");
    s = s.replace(/^(\s*https?:)\/*/i, "$1//");
    s = s.replace(/^(\s*(?:[a-z][a-z0-9+.\-]*:)?\/\/)([^\/?#\s]*)@/i, "$1");
    // The host is percent-decoded by the parser too: `tracker%2Etest` is
    // tracker.test. Authority only; the path keeps its bytes.
    return s.replace(/^(\s*(?:[a-z][a-z0-9+.\-]*:)?\/\/)([^\/?#\s]*)/i, function (m, scheme, authority) {
        if (authority.indexOf("%") === -1) return m;
        try { return scheme + decodeURIComponent(authority); } catch (e) { return m; }
    });
}
function _fazGetProviderMatchTarget(target) {
    if (!target || typeof target !== "string") return "";
    if (/^data:/i.test(target)) return _fazDecodeDataUriPayload(target);
    return _fazNormalizeResourceUrl(target);
}

// Instagram's media on Meta's shared CDN, read as if it were on Instagram's own
// (cdninstagram.com): the reasons, and which patterns read it so, are at the
// server's Frontend::instagram_media_as_cdninstagram(), which this mirrors.
function _fazInstagramMediaAsCdninstagram(target) {
    if (!/fbcdn\.net/i.test(target)) return target;
    return target.replace(
        /(^|[^a-z0-9.\-])(?:(?:[a-z0-9\-]+-)?instagram(?:\.[a-z0-9\-]+)*\.fbcdn\.net(?=[:\/])|(?:[a-z0-9\-]+\.)+fbcdn\.net(?=(?::\d+)?\/(?:[^\s"'?#,]*\/)?t51\.(?:2885-\d+|\d+-19)\/))/gi,
        "$1fbcdn.cdninstagram.com"
    );
}

// Whether a pattern or a whitelist entry names Instagram's own CDN.
function _fazIsInstagramCdnPattern(pattern) {
    var host = pattern.toLowerCase().replace(/^(?:https?:)?\/\//, "").split("/")[0];
    return _fazHostMatches(host, "cdninstagram.com");
}

function _fazHasProviderBoundary(target, index, length) {
    // `\` is a slash to every special-scheme URL parser; `@` is deliberately
    // NOT here, see _fazNormalizeResourceUrl.
    if (index > 0 && !/[\/\.\:\s"'`=;,(<{\[\\]/.test(target.charAt(index - 1))) return false;
    // A pattern ending on a separator already carries its own right-hand
    // boundary — `js.hs-scripts.com/` cannot be the prefix of a longer domain
    // label once the slash has closed it. Requiring a further separator after
    // it would only ever match at the end of a URL, leaving an ordinary
    // `js.hs-scripts.com/12345.js` unblocked. Mirrors the PHP
    // Frontend::has_provider_boundary().
    if (/[\/\.\:\?\#=&]/.test(target.charAt(index + length - 1))) return true;
    var afterPos = index + length;
    if (afterPos < target.length && !/[\/\.\:\?\#\s"'=;,&)<}\]\\]/.test(target.charAt(afterPos))) return false;
    return true;
}

function _fazIsCategoryToBeBlocked(category) {
    if (_fazGeoBootstrapPending()) {
        var pendingCategory = _fazStore._categories.find(function (cat) {
            return cat && cat.slug === category;
        });
        // Unknown tagged categories fail closed during the short bootstrap
        // window; the only category that may pass is explicitly necessary.
        return !pendingCategory || !pendingCategory.isNecessary;
    }
    const cookieValue = _fazRef._fazGetFromStore(category);
    return (
        cookieValue === "no" ||
        (cookieValue !== "yes" &&
            _fazStore._categories.some(
                (cat) => cat.slug === category && !cat.isNecessary
            ))
    );
}

/**
 * Build a lookup map from provider pattern → service IDs (lazily cached).
 * Used by _fazShouldBlockProvider when per-service consent is active.
 */
var _fazPatternServiceMap = null;
function _fazGetPatternServiceMap() {
    if (_fazPatternServiceMap) return _fazPatternServiceMap;
    // No prototype: the keys are patterns an administrator typed, and one
    // spelled like an Object.prototype member ("constructor", "toString")
    // read as an inherited function on a plain object. The build then called
    // indexOf on it and threw, the half-built map stayed cached, and every
    // later lookup of such a key (psMap[re] || []).slice() threw as well,
    // aborting the consent decision for the script being judged.
    _fazPatternServiceMap = Object.create(null);
    if (!_fazStore._services) return _fazPatternServiceMap;
    _fazStore._services.forEach(function(svc) {
        if (!svc.patterns) return;
        svc.patterns.forEach(function(p) {
            if (!_fazPatternServiceMap[p]) _fazPatternServiceMap[p] = [];
            if (_fazPatternServiceMap[p].indexOf(svc.id) === -1) {
                _fazPatternServiceMap[p].push(svc.id);
            }
        });
    });
    return _fazPatternServiceMap;
}

/**
 * Hand-declared services (#360) that name `pattern` as the script setting
 * their cookie. Read from _services, where the server lists them with
 * `declared: true` and the row's url_pattern in `patterns`.
 *
 * @param {string} pattern A _providersToBlock `re` value.
 * @return {string[]} Service ids, empty when no declared service owns it.
 */
function _fazGetDeclaredPatternOwners(pattern) {
    if (!pattern) return [];
    var owners = _fazGetPatternServiceMap()[pattern];
    if (!owners || !owners.length || !Array.isArray(_fazStore._services)) return [];
    return owners.filter(function (id) {
        return _fazStore._services.some(function (svc) {
            return svc && svc.id === id && svc.declared === true;
        });
    });
}

/*
 * Per-URL memo for _fazMatchingProviders(). The same URL is checked over and
 * over on a single page — a review widget re-assigning one star icon sent it
 * through the img src interceptor 665 times — and every call lowercased all
 * ~1,000 patterns again and walked the whole list: ~200 ms of main-thread
 * time per page load on desktop, several times that on a throttled phone.
 * The PHP matcher has precomputed lowercased patterns for the same reason.
 *
 * Only WHICH entries match a URL is memoised, never a consent decision: the
 * cache holds references to the live entries, so a category rewritten in
 * place by _fazAddProviderToList still reaches every caller. The list is
 * only ever replaced or appended to, so identity + length is enough to know
 * when the memo (and the lowercased patterns) went stale. #309
 */
// Created lazily on first use: an interceptor can call the matcher before
// script evaluation reaches this line, and a re-run of the declaration only
// drops the memo.
var _fazMatchState = null;
var _FAZ_MATCH_CACHE_MAX_ENTRIES = 1000;
// A data: URI can be a whole inline script; matching it is still correct, but
// it is not worth keeping a copy of it as a key.
var _FAZ_MATCH_CACHE_MAX_KEY_LENGTH = 2048;

function _fazMatchingProviders(formattedRE) {
    if (!formattedRE || typeof formattedRE !== "string") return [];
    var list = _fazStore._providersToBlock;
    if (!list || !list.length) return [];
    var state = _fazMatchState;
    if (!state || state.source !== list || state.length !== list.length) {
        state = _fazMatchState = {
            source: list,
            length: list.length,
            needles: list.map(function (provider) {
                return provider && provider.re ? String(provider.re).toLowerCase() : "";
            }),
            cache: new Map(),
        };
    }
    var cacheable = formattedRE.length <= (_FAZ_MATCH_CACHE_MAX_KEY_LENGTH || 2048);
    if (cacheable) {
        var cached = state.cache.get(formattedRE);
        if (cached) return cached.slice();
    }
    var matches = [];
    var matchTarget = _fazGetProviderMatchTarget(formattedRE);
    if (matchTarget) {
        var normalizedTarget = matchTarget.toLowerCase();
        var instagramTarget = _fazInstagramMediaAsCdninstagram(normalizedTarget);
        var isInstagramMedia = instagramTarget !== normalizedTarget;
        for (var i = 0; i < list.length; i++) {
            var needle = state.needles[i];
            if (!needle) continue;
            var haystack = isInstagramMedia && (needle === "fbcdn.net/" || _fazIsInstagramCdnPattern(needle))
                ? instagramTarget : normalizedTarget;
            var idx = haystack.indexOf(needle);
            if (idx === -1) continue;
            if (!_fazHasProviderBoundary(haystack, idx, needle.length)) continue;
            matches.push(list[i]);
        }
    }
    if (cacheable) {
        if (state.cache.size >= (_FAZ_MATCH_CACHE_MAX_ENTRIES || 1000)) state.cache.clear();
        state.cache.set(formattedRE, matches);
    }
    return matches.slice();
}

function _fazGetServiceConsentForTarget(formattedRE) {
    if (!_fazServiceChoicesApply()) return "";
    var providers = _fazMatchingProviders(formattedRE);
    if (!providers.length) return "";

    var psMap = _fazGetPatternServiceMap();
    var hasExplicitYes = false;
    for (var pi = 0; pi < providers.length; pi++) {
        // Ask EVERY owner of the matched pattern. The _providersToBlock entry
        // carries one service id only (the first owner the server met), so
        // reading it alone let that owner's "yes" release a script a second
        // owner of the same pattern had refused — two services on one booking
        // widget, or a hand-declared cookie (#360) naming a pattern a
        // catalogue provider also owns — while the server, which matches every
        // owner of a pattern (check_per_service_blocking()), held the script
        // on that "no". The pattern map lists the owners the page knows about.
        var serviceIds = (psMap[providers[pi].re] || []).slice();
        // The entry's own id is added because it can name an
        // enforceable-but-undetected provider that is in no _services row — a
        // clean server-allowed YouTube iframe after a reload, or a
        // dynamically-injected one — which must still resolve to its svc.<id>
        // instead of being re-blocked under the denied category. #134/#146.
        if (providers[pi].service && serviceIds.indexOf(providers[pi].service) === -1) {
            serviceIds.push(providers[pi].service);
        }
        for (var si = 0; si < serviceIds.length; si++) {
            var svcConsent = _fazRef._fazGetFromStore("svc." + serviceIds[si]);
            if (svcConsent === "no") return "no";
            if (svcConsent === "yes") hasExplicitYes = true;
        }
    }
    return hasExplicitYes ? "yes" : "";
}

/**
 * Whether a hand-declared service (#360) that names `target` as the script
 * setting its cookie was explicitly refused.
 *
 * Asked before an element's own data-faz-service grant is accepted. That grant
 * answers for the ONE service the element is tagged with; a declared service
 * owning the same URL has no tag of its own to be read from, so its "no" was
 * skipped by the early return and the script ran — while the server, matching
 * by URL, kept it parked. Only declared owners are consulted here: between two
 * catalogue providers the tag is what tells them apart (an Ads loader that also
 * matches the Analytics pattern must not be held by the Analytics refusal).
 *
 * @param {string} target URL or inline content the element would load.
 * @return {boolean}
 */
function _fazDeclaredOwnerRefusesTarget(target) {
    if (!_fazStore._perServiceConsent) return false;
    var providers = _fazMatchingProviders(target);
    for (var pi = 0; pi < providers.length; pi++) {
        var owners = _fazGetDeclaredPatternOwners(providers[pi].re);
        for (var oi = 0; oi < owners.length; oi++) {
            if (_fazRef._fazGetFromStore("svc." + owners[oi]) === "no") return true;
        }
    }
    return false;
}

/**
 * Whether the visitor refused a service that has a script pattern to block —
 * an owner in the pattern map, or the id named on a _providersToBlock entry.
 * While one is, the script interceptors still have something to hold even with
 * every category granted.
 *
 * @return {boolean}
 */
function _fazAnyPatternServiceRefused() {
    if (!_fazStore._perServiceConsent) return false;
    var refused = function (id) {
        return !!id && _fazRef._fazGetFromStore("svc." + id) === "no";
    };
    var psMap = _fazGetPatternServiceMap();
    for (var pattern in psMap) {
        if (Object.prototype.hasOwnProperty.call(psMap, pattern) && psMap[pattern].some(refused)) return true;
    }
    return Array.isArray(_fazStore._providersToBlock) && _fazStore._providersToBlock.some(function (provider) {
        return !!provider && refused(provider.service);
    });
}

/**
 * The provider of a gtag.js script the plugin itself printed, or "" (#371 review).
 *
 * Mirror of Google_Tag::own_tag_provider(). The Ads/Floodlight loader
 * (gtag/js?id=AW-…) also matches the google-analytics catalogue pattern, so
 * _fazShouldBlockResource() — which ORs in a provider match on the URL — kept
 * it parked for a visitor who accepted Marketing and rejected Analytics. The
 * server prints the real provider in data-faz-google-tag; it is trusted only
 * when the marker, the URL and every ID agree with the generated markup, and
 * for a parked copy only when data-faz-service names the same provider. Any
 * other script borrowing the attribute keeps the URL matching it always had.
 * The Tag Manager container is never trusted this way.
 *
 * @param {Element} script
 * @return {string} "google-analytics", "google-ads" or "".
 */
function _fazOwnGoogleTagProvider(script) {
    if (!script || typeof script.getAttribute !== "function") return "";
    var marker = script.getAttribute("data-faz-google-tag") || "";
    if (marker !== "google-analytics" && marker !== "google-ads") return "";
    var service = script.getAttribute("data-faz-service");
    if (service !== null && service !== marker) return "";
    var ids = [];
    var src = (script.getAttribute("src") || "").trim();
    if (src) {
        var loader = /^https:\/\/www\.googletagmanager\.com\/gtag\/js\?id=([A-Z0-9-]+)(?:&l=[A-Za-z0-9_%]+)?$/.exec(src);
        if (!loader) return "";
        ids.push(loader[1]);
    } else {
        var body = (script.textContent || "").trim();
        var boot = /^window\[("[A-Za-z0-9_$]+")\]=window\[\1\]\|\|\[\];function gtag\(\)\{window\[\1\]\.push\(arguments\);\}gtag\("js",new Date\(\)\);((?:gtag\("config","[A-Z0-9-]+"\);)+)$/.exec(body);
        if (!boot) return "";
        var re = /gtag\("config","([A-Z0-9-]+)"\);/g, m;
        while ((m = re.exec(boot[2]))) ids.push(m[1]);
    }
    if (!ids.length) return "";
    for (var i = 0; i < ids.length; i++) {
        var provider = /^(G|GT)-[A-Z0-9]{4,20}$/.test(ids[i]) ? "google-analytics"
            : (/^(AW|DC)-[A-Z0-9]{4,20}$/.test(ids[i]) ? "google-ads" : "");
        if (provider !== marker) return "";
    }
    return marker;
}

/**
 * Block decision for one of the plugin's own gtag.js scripts: its own service's
 * explicit choice, then its own category — never another provider's URL match.
 *
 * @param {string} category Category the script is parked under.
 * @param {string} provider _fazOwnGoogleTagProvider() result.
 * @return {boolean}
 */
function _fazShouldBlockOwnGoogleTag(category, provider) {
    var geoPending = _fazGeoBootstrapPending();
    if (!geoPending && _fazStore._perServiceConsent && _fazIsRecognizedService(provider)) {
        var explicit = _fazRef._fazGetFromStore("svc." + provider);
        if (explicit === "no") return true;
        if (explicit === "yes") return false;
    }
    if (!category) {
        // Two own tags carry no category (#371 review): the live markup
        // render() prints under the Advanced exemption, and the clone the
        // restore queue inserts (_fazBuildRestoredScript() drops the parking
        // attributes). Both reach the mutation observer, and treating "no
        // category" as "blocked" re-parked them for good.
        // Advanced: the live tag runs behind the denied consent default, as
        // _fazShouldBlockResource() lets any gtag.js URL — only the explicit
        // denial above holds it.
        if (!geoPending && _fazStore._gcmAdvanced) return false;
        // Otherwise judge it by its own provider's category, resolved from the
        // store only — category slugs are dynamic, so a literal "marketing"
        // could name a category this site does not have, which
        // _fazIsCategoryToBeBlocked() would read as "not blocked" (#371 review).
        // A provider whose category cannot be resolved to a configured one
        // stays parked.
        category = _fazUndetectedProviderCategory(provider) || _fazKnownServiceCategory(provider);
        if (!category || !_fazCategoryIsConfigured(category)) return true;
    }
    // The resource policy, so a tag parked under a category the banner does
    // not show is held like every other resource of that category.
    return _fazIsResourceCategoryBlocked(category);
}

/**
 * Whether a category the banner does not show may still be held.
 *
 * A page without the list of hidden categories (cached before the list
 * existed) cannot rule it out: there the resource policy holds any category
 * it does not know, so the answer is yes. An empty list says there is none.
 *
 * @return {boolean}
 */
function _fazAnyHiddenCategoryHeld() {
    var hidden = _fazStore._hiddenCategories;
    if (!Array.isArray(hidden)) return true;
    return hidden.some(function (cat) {
        return cat && cat.slug && _fazIsResourceCategoryBlocked(cat.slug);
    });
}

/**
 * Hidden categories whose cookies and storage the revocation cleanup removes.
 *
 * Two ways a hidden category is withdrawn. A save: it was allowed before the
 * save in progress and is held after it (read while the snapshot is alive).
 * A binding sale/share signal (GPC, a Do Not Sell request): it holds the
 * hidden sale/share categories on every page, with no save and so no
 * snapshot. Without this second case the signal stopped their scripts and
 * left the identifiers they had already written, in localStorage for good:
 * the server cannot delete those.
 *
 * @return {string[]}
 */
function _fazWithdrawnHiddenCategories() {
    var withdrawn = (_fazCategoriesBeforeConsent || []).filter(function (slug) {
        return !_fazCategoryIsConfigured(slug) && _fazIsResourceCategoryBlocked(slug);
    });
    if (!_fazPreviewEnabled()) {
        _fazHiddenSaleShareSlugs().forEach(function (slug) {
            if (!_fazGpcCloses(slug) && !_fazDnsmpiCookieActive()) return;
            if (withdrawn.indexOf(slug) === -1 && !_fazCategoryIsConfigured(slug) &&
                _fazIsResourceCategoryBlocked(slug)) withdrawn.push(slug);
        });
    }
    return withdrawn;
}

/** Hidden sale/share categories also participate in targeted granular revocation. */
function _fazHiddenSaleShareSlugs() {
    return (_fazStore._hiddenCategories || []).filter(function (cat) {
        return cat && cat.slug && cat.ccpaDoNotSell;
    }).map(function (cat) { return cat.slug; });
}

/**
 * Whether a hidden category is allowed before any choice: the resolved
 * ruleset's answer when it names the category, the law's otherwise (opt-out
 * allows, opt-in holds). The server's rule in compute_blocked_categories().
 *
 * @param {Object} cat Entry of _fazStore._hiddenCategories.
 * @return {boolean}
 */
function _fazHiddenCategoryDefaultGranted(cat) {
    if (typeof cat.rulesetDefault === "boolean") return cat.rulesetDefault;
    return _fazGetLaw() === "ccpa";
}

/**
 * Write the pre-consent default of the hidden categories into a consent
 * record that is being written.
 *
 * Once a record exists, both the server and _fazIsResourceCategoryBlocked()
 * read a category the record does not mention as denied. A hidden category
 * has no toggle, so no choice ever mentioned it: under an opt-out law its
 * tags ran on the first visit and stopped the moment the visitor clicked
 * Accept All, or the moment a GPC signal created a record. A visitor who has
 * refused nothing must not lose what was running. So the default that
 * applied before the record is carried into it.
 *
 * Only a default that allows is written. Under an opt-in law, where no
 * ruleset allows the category, nothing is: a hidden category is never
 * granted by a click on a banner that did not show it. A ruleset that allows
 * the category for the visitor's jurisdiction is the site's own answer that
 * it needs no consent there, and is carried like an opt-out default. A
 * Reject does not call this, and a sale/share opt-out passes the slugs it
 * withholds.
 *
 * @param {string[]} withheldSlugs Hidden slugs this record must not grant.
 */
function _fazCarryHiddenCategoryDefaults(withheldSlugs) {
    (_fazStore._hiddenCategories || []).forEach(function (cat) {
        if (!cat || !cat.slug || withheldSlugs.indexOf(cat.slug) !== -1) return;
        if (_fazRef._fazGetFromStore(cat.slug) === "yes") return;
        if (_fazHiddenCategoryDefaultGranted(cat)) _fazRef._fazSetInStore(cat.slug, "yes");
    });
}

/**
 * Block decision for a RESOURCE (script, frame, image) held under `category`,
 * using the same category policy as the server.
 *
 * Resources only, on purpose. _fazIsCategoryToBeBlocked() also governs the
 * cookie and storage shredders, whose category comes from the cookie map; that
 * map names categories the banner does not show, and failing closed there
 * would start deleting cookies (a WooCommerce cart or session among them)
 * that were never deleted before.
 *
 * Hidden is not deleted. The server parks tags only for categories that still
 * exist and lists the ones the banner does not show in `_hiddenCategories`. A
 * slug on neither list is a category the site no longer has: nothing is parked
 * under it and no choice can grant it, so holding it would be permanent (the
 * video lightbox, which falls back to `marketing`, stayed shut after Accept
 * All on a site that had deleted Marketing). A page without the list, cached
 * before the list existed, cannot tell the two apart and fails closed.
 *
 * @param {string} category Category slug the resource is held under.
 * @return {boolean}
 */
function _fazIsResourceCategoryBlocked(category) {
    if (_fazIsCategoryToBeBlocked(category)) return true;
    if (!category || category === "necessary" || _fazCategoryIsConfigured(category)) return false;
    var hidden = _fazStore._hiddenCategories;
    var stored = _fazRef._fazGetFromStore(category);
    // Older cached pages do not distinguish a hidden category from a deleted one.
    if (!Array.isArray(hidden)) return stored !== "yes";
    var hiddenCategory = hidden.find(function (cat) { return cat && cat.slug === category; });
    if (!hiddenCategory) return false;
    if (hiddenCategory.ccpaDoNotSell && !_fazPreviewEnabled() &&
        (_fazGpcCloses(category) || _fazDnsmpiCookieActive())) return true;
    if (stored === "yes") return false;
    // Once there is a record, a missing grant means denied. On a first visit
    // use the resolved jurisdiction default without persisting it as consent.
    if (_fazRef._fazGetFromStore("action")) return true;
    return !_fazHiddenCategoryDefaultGranted(hiddenCategory);
}

/** Whether a category slug is one of this site's configured categories. */
function _fazCategoryIsConfigured(slug) {
    var cats = _fazStore._categories || [];
    for (var i = 0; i < cats.length; i++) {
        if (cats[i] && cats[i].slug === slug) return true;
    }
    return false;
}

/**
 * Block decision for a script element: the plugin's own Google tag by its own
 * service and category, every other node by _fazShouldBlockResource(). Used by
 * every path that judges a script ELEMENT — the restore queue, the mutation
 * observer (which also sees the restored clone, still carrying its gtag.js
 * URL) and the backup-node pass — so one of them cannot re-park what another
 * released.
 */
function _fazShouldBlockScriptNode(node, category, target, serviceId) {
    var own = _fazOwnGoogleTagProvider(node);
    if (!own) return _fazShouldBlockResource(category, target, serviceId);
    // A hand-declared service (#360) that names this URL and was refused holds
    // the tag first, on every branch below: the parked copy, the released
    // clone and, under Advanced Consent Mode, the live tag. The own-tag path
    // reads its own provider's choice only, so that refusal was never asked
    // and the restore queue released a script the visitor had switched off.
    // Declared owners only, as for an element's own data-faz-service grant in
    // _fazShouldBlockResource(): the catalogue google-analytics pattern also
    // matches the Ads loader, and its refusal must not hold the Ads tag.
    if (_fazDeclaredOwnerRefusesTarget(target)) return true;
    // The clone the restore queue just released (data-faz-executed): it was
    // judged with its full category before release, and
    // _fazBuildRestoredScript() then dropped data-faz-category. Re-deciding it
    // from scratch is what re-parked it. Only what can change after release
    // still holds it: an explicit denial of its own service, or the geo
    // bootstrap not having resolved yet (#371 review).
    if (!category && node.getAttribute && node.getAttribute("data-faz-executed") === "1") {
        if (_fazGeoBootstrapPending()) return true;
        return !!(_fazStore._perServiceConsent && _fazIsRecognizedService(own)
            && _fazRef._fazGetFromStore("svc." + own) === "no");
    }
    return _fazShouldBlockOwnGoogleTag(category, own);
}

function _fazShouldBlockResource(category, target, serviceId) {
    if (_fazGeoBootstrapPending()) {
        if (category) return _fazIsCategoryToBeBlocked(category);
        if (_fazMatchingProviders(target).length) return true;
    }
    if (_fazServiceChoicesApply()) {
        if (serviceId && _fazIsRecognizedService(serviceId)) {
            // Honour an explicit per-service choice even when the service is not
            // in the scanner-detected _services list — a blocked element carries
            // a server-verified data-faz-service id, so its svc.<id>:yes|no must
            // win over the category fallback on block-first sites where the
            // provider's cookie was never observed. Gated on _fazIsRecognizedService
            // so a forged/unknown svc.<id> cannot override a denied category.
            // Mirrors the server-side get_enforceable_services() resolution. #134/#146.
            var explicit = _fazRef._fazGetFromStore("svc." + serviceId);
            if (explicit === "no") return true;
            // The grant is for the tagged service alone: a declared service
            // naming the same URL keeps its own refusal.
            if (explicit === "yes" && !_fazDeclaredOwnerRefusesTarget(target)) return false;
        }
        var targetConsent = _fazGetServiceConsentForTarget(target);
        if (targetConsent === "no") return true;
        if (targetConsent === "yes") return false;
    }

    // Advanced Consent Mode (#165): let Consent-Mode-aware Google tags load
    // gated by the denied `consent default`. gtm.js is matched only under the
    // container opt-in (#385). Placed AFTER the per-service checks so an
    // explicit svc.<id>:no (a deliberate rejection of this Google service)
    // still hard-blocks it — the exemption only covers the pre-consent /
    // category-default state.
    if (_fazIsAdvancedConsentExempt(target)) return false;

    // The server can attach only one category to a tag. That category is
    // not an exemption from other denied categories matching the same resource.
    if (_fazIsUserWhitelisted(target)) return false;
    return (category && _fazIsResourceCategoryBlocked(category)) || _fazShouldBlockProvider(target);
}

function _fazShouldBlockProvider(formattedRE) {
    var providers = _fazMatchingProviders(formattedRE);
    if (!providers.length) return false;
    if (_fazGeoBootstrapPending()) return true;

    var serviceConsent = _fazGetServiceConsentForTarget(formattedRE);
    if (serviceConsent === "yes") return false;
    if (serviceConsent === "no") return true;

    return providers.some(function(provider) {
        return provider.categories.some(function(category) {
            return _fazIsResourceCategoryBlocked(category);
        });
    });
}
/**
 * Check whether a URL or its element matches a user-defined whitelist pattern.
 * Defined at module scope so both _fazShouldChangeType, _fazMutationObserver,
 * and _fazNetworkInterceptors can all access it.
 */
function _fazWhitelistElementMatches(element, pattern) {
    if (!element || !pattern || pattern.indexOf('.') !== -1 || pattern.indexOf('/') !== -1) return false;
    if (typeof element.getAttribute !== "function") return false;

    var values = [element.getAttribute('id') || '', element.getAttribute('class') || ''];
    var needle = pattern.toLowerCase();
    var explicitPrefix = /[-_]$/.test(needle);
    for (var i = 0; i < values.length; i++) {
        var tokens = String(values[i]).toLowerCase().split(/\s+/);
        for (var j = 0; j < tokens.length; j++) {
            var token = tokens[j];
            if (!token) continue;
            if (token === needle) return true;
            if (explicitPrefix && token.indexOf(needle) === 0) return true;
            if (!explicitPrefix && (token.indexOf(needle + '-') === 0 || token.indexOf(needle + '_') === 0)) return true;
        }
    }
    return false;
}

/**
 * Commerce configuration that must execute independently of consent.
 *
 * PHP supplies exact WordPress handles. Match only the IDs WordPress derives
 * from those handles; substring matching would also exempt a look-alike such
 * as `wc-settings-tracker-js`.
 */
function _fazIsStrictlyNecessaryScript(element) {
    if (!element || typeof element.getAttribute !== "function") return false;
    var handles = _fazStore._strictlyNecessaryScripts;
    if (!Array.isArray(handles) || !handles.length) return false;

    var id = String(element.getAttribute("id") || "").toLowerCase();
    if (!id) return false;
    for (var i = 0; i < handles.length; i++) {
        var handle = typeof handles[i] === "string" ? handles[i].toLowerCase() : "";
        if (!handle) continue;
        if (
            id === handle ||
            id === handle + "-js" ||
            id === handle + "-js-before" ||
            id === handle + "-js-after"
        ) return true;
    }
    return false;
}

/**
 * The URL half of the server's matches_whitelist_pattern() contract, ported
 * line for line from class-frontend.php so that one operator entry yields one
 * verdict on both layers. This used to be a substring test on the raw URL —
 * query and fragment included, host unanchored — so `googleapis.com/youtube/v3`
 * exempted a runtime-inserted evilgoogleapis.com script, and an operator who
 * whitelisted their own domain released every GA/Meta beacon whose query
 * carried the page URL (`dl=https%3A%2F%2Fsite.test%2F`), while the identical
 * tag in server markup stayed parked. Three rules, in the server's order:
 *
 *   1. A whitelist token in the query or the fragment is not the resource:
 *      `pixel.png?x=jquery.min.js` is the pixel. Unless the pattern itself
 *      names a query or a fragment, the value is matched without them.
 *   2. A pattern whose pre-slash segment looks like a hostname (contains a
 *      dot) — `googleapis.com/maps/api/`, `hcaptcha.com/` — is HOST-ANCHORED:
 *      the value's host must equal it or be a sub-domain on a label boundary,
 *      and the path must begin with the pattern's path.
 *   3. Everything else that contains a dot or a slash — a filename
 *      (`jquery.min.js`), a path fragment (`wp-includes/`), a bare host with
 *      no slash — is a substring of host+path, as wp_parse_url() reads them.
 *
 * `value` is already lower-cased and normalised (_fazGetProviderMatchTarget).
 */
// _fazIsUserWhitelisted() tries every whitelist entry against the same URL,
// and each URL-pattern entry parsed that URL again. The last parse is kept:
// same input, same answer, since the protocol a "//" value inherits cannot
// change within a page view. Callers only read hostname and pathname; the
// shared URL object must stay read-only to them.
//
// Kept a hoisted function declaration on purpose: callers may run before this
// line does, and until it runs the two cache vars are undefined, which no
// string equals — the cache is simply cold, the function is always there.
// The vars are as writable from the page as the function itself (and
// _fazIsUserWhitelisted) already were, so they open nothing new.
var _fazWhitelistParsedKey = null;
var _fazWhitelistParsedUrl = null;
function _fazWhitelistParseUrl(value) {
    if (typeof value === "string" && value === _fazWhitelistParsedKey) return _fazWhitelistParsedUrl;
    var parsed;
    try {
        var full = value.indexOf("//") === 0 ? window.location.protocol + value : value;
        parsed = new URL(full);
    } catch (e) { parsed = null; }
    if (typeof value === "string") {
        _fazWhitelistParsedKey = value;
        _fazWhitelistParsedUrl = parsed;
    }
    return parsed;
}
function _fazWhitelistDomainMatches(value, patternHost, patternPath) {
    patternHost = String(patternHost || "").trim();
    if (!patternHost) return false;
    var parsed = _fazWhitelistParseUrl(value);
    var host = parsed ? String(parsed.hostname || "").toLowerCase() : "";
    // A relative URL (no host) can never satisfy a domain pattern.
    if (!host) return false;
    var hostOk = host === patternHost
        || (host.length > patternHost.length + 1 && host.slice(-(patternHost.length + 1)) === "." + patternHost);
    if (!hostOk) return false;
    if (!patternPath) return true;
    var path = String(parsed.pathname || "").toLowerCase().replace(/^\/+/, "");
    return path.indexOf(patternPath) === 0;
}
function _fazWhitelistUrlMatches(value, pattern) {
    value = String(value == null ? "" : value).trim();
    if (!value || !pattern) return false;
    if (_fazIsInstagramCdnPattern(pattern)) value = _fazInstagramMediaAsCdninstagram(value);
    if (!/[?#]/.test(pattern)) {
        var cut = value.search(/[?#]/);
        if (cut !== -1) value = value.slice(0, cut);
    }
    var slashPos = pattern.indexOf("/");
    if (slashPos !== -1) {
        var patternHost = pattern.slice(0, slashPos);
        if (patternHost.indexOf(".") !== -1) {
            return _fazWhitelistDomainMatches(value, patternHost, pattern.slice(slashPos + 1).replace(/^\/+/, ""));
        }
    }
    var needle = pattern.replace(/^\/+/, "");
    var pathOnly = value.replace(/^\/+/, "");
    var parsed = _fazWhitelistParseUrl(value);
    if (parsed) {
        var path = String(parsed.pathname || "").toLowerCase().replace(/^\/+/, "");
        var normalized = String(parsed.hostname || "").toLowerCase() + (path ? "/" + path : "");
        return normalized.indexOf(needle) !== -1 || pathOnly.indexOf(needle) !== -1;
    }
    return pathOnly.indexOf(needle) !== -1;
}
function _fazIsUserWhitelisted(url, element) {
    if (typeof url !== "string") return false;
    var wl = _fazStore._userWhitelist;
    if (!Array.isArray(wl) || !wl.length) return false;
    var target = String(_fazGetProviderMatchTarget(url) || url).toLowerCase();
    for (var i = 0; i < wl.length; i++) {
        if (typeof wl[i] !== "string" || !wl[i]) continue;
        var needle = wl[i].toLowerCase().trim();
        if (!needle) continue;
        if (_fazWhitelistElementMatches(element, needle)) return true;
        // URL matching is reserved for URL-fragment patterns — ones containing
        // "." or "/" — the same split matches_whitelist_pattern() makes. A bare
        // ID/class token must only match element attributes (whole-word,
        // above): substring-matching it against every URL meant a short entry
        // like "js" disabled client-side blocking wholesale. The 3-char floor
        // matches the documented minimum the PHP cookie-pattern path already
        // enforces.
        if (needle.length < 3) continue;
        if (needle.indexOf(".") === -1 && needle.indexOf("/") === -1) continue;
        if (_fazWhitelistUrlMatches(target, needle)) return true;
    }
    return false;
}
/**
 * Optimiser-deferred placeholder script types.
 *
 * "litespeed/javascript" (LiteSpeed Cache) and "rocketlazyloadjs" (WP Rocket
 * "Delay JS") are NON-executing placeholders a caching layer injects and later
 * flips back to a runnable type on its own schedule. FAZ must leave them to the
 * optimiser instead of rewriting them — otherwise the real script is destroyed
 * and never runs even after consent. The REAL script is re-evaluated when its
 * type flips back to a runnable value: the type setter below and the
 * attribute-mutation path in _fazMutationObserver both re-check it, so a tracker
 * delayed by the optimiser is still blocked on execution. (#158)
 *
 * Returns false for everything else — including native ES modules
 * (type="module"/"importmap"), which ARE executing scripts and are gated by the
 * normal tracker decision in _fazShouldChangeType (a genuine WP 6.5+
 * Interactivity API module is not a tagged/known tracker, so it is left intact;
 * a tracker shipped as type="module" is still blocked).
 *
 * No-op on installs that ship none of these caching layers, so older
 * WordPress / ClassicPress behaves exactly as before.
 */
function _fazIsDeferredPlaceholderType(type) {
    if (!type || typeof type !== "string") return false;
    var t = type.toLowerCase();
    return t === "litespeed/javascript" || t === "rocketlazyloadjs";
}
/**
 * Advanced Consent Mode (#165): whether a URL is a Consent-Mode-aware Google
 * tag (gtag.js / GA4 / Ads) that may load before consent. gtag-direct only —
 * the GTM container (gtm.js) is intentionally NOT matched here; it is
 * _fazIsGtmContainer()'s, consulted only under the #385 opt-in.
 * These URL patterns are kept in sync with is_gcm_managed_script() in
 * frontend/class-frontend.php; the PHP side additionally matches server-rendered
 * inline gtag bootstrap calls (gtag('config'/'js'), which have no client-side
 * equivalent because dynamically-created scripts are gated by their src URL).
 */
function _fazIsGcmManaged(u) {
    if (!u) return false;
    u = String(u).toLowerCase();
    // Host, not substring. A plain indexOf() answers yes for any URL that
    // merely CONTAINS one of these names — `https://tracker.example/?r=doubleclick.net`,
    // or a look-alike host like `doubleclick.net.evil.example` — and answering
    // yes here means "Consent Mode manages this tag, let it load before
    // consent". A substring match is the wrong test for the one question on
    // this path that decides whether a tracker runs before the visitor has
    // said anything. The gtag.js entry keeps a path, so it is matched on host
    // plus path prefix.
    var parts = _fazUrlParts(u);
    if (!parts.host) return false;
    if (_fazHostMatches(parts.host, 'googletagmanager.com')) {
        // The PATH, not the URL. Searching the whole URL for '/gtag/js' would
        // read `gtm.js?id=GTM-X&next=/gtag/js` as the tag library when it is
        // the GTM container, which must stay blocked — and the container is
        // the one thing this function has always been careful to exclude.
        return parts.path.indexOf('/gtag/js') === 0;
    }
    return _fazHostMatches(parts.host, 'googleadservices.com')
        || _fazHostMatches(parts.host, 'googlesyndication.com')
        || _fazHostMatches(parts.host, 'doubleclick.net');
}

/**
 * Advanced Consent Mode for the Google Tag Manager container (#385): whether a
 * URL is the container loader, googletagmanager.com (or a subdomain) with the
 * exact path /gtm.js. Not /ns.html (the noscript frame, which runs without any
 * Consent Mode default) and not /gtag/js (that is _fazIsGcmManaged()'s). Host
 * and path are read with _fazUrlParts(), so a look-alike host or the name in a
 * query string does not count. Kept in sync with is_gtm_container_script() in
 * frontend/class-frontend.php.
 *
 * @param {string} u URL.
 * @returns {boolean}
 */
function _fazIsGtmContainer(u) {
    if (!u) return false;
    var parts = _fazUrlParts(String(u).toLowerCase());
    if (!parts.host) return false;
    return _fazHostMatches(parts.host, 'googletagmanager.com') && parts.path === '/gtm.js';
}

/**
 * Whether Advanced Consent Mode lets a URL load before consent: a gtag-direct
 * Google tag (_fazIsGcmManaged) whenever Advanced mode is on, and the Tag
 * Manager container only when the site owner also opted it in
 * (_gcmAdvancedGtm, #385). The container answer still yields to an explicit
 * svc.<id>:no for the service its URL belongs to, because the container is
 * usually injected by an inline snippet that carries no data-faz-service the
 * callers' own per-service check could read. Mirrors
 * is_advanced_consent_exempt() in frontend/class-frontend.php.
 *
 * @param {string} u URL.
 * @returns {boolean}
 */
function _fazIsAdvancedConsentExempt(u) {
    if (!_fazStore._gcmAdvanced) return false;
    if (_fazIsGcmManaged(u)) return true;
    if (!_fazStore._gcmAdvancedGtm || !_fazIsGtmContainer(u)) return false;
    return _fazGetServiceConsentForTarget(u) !== "no";
}

/**
 * The host and path of a URL, or empty strings when there is none to read.
 *
 * Read with the browser's own parser rather than a regex, with the page's
 * origin as the base so a relative URL resolves the way the element would have
 * loaded it. Host and path are returned together because deciding whose tag a
 * URL is takes both, and parsing it twice invites the two answers to come from
 * two different readings. A URL that cannot be parsed has no host, and a caller
 * asking "is this host mine" must get no for an answer, never a guess.
 *
 * @param {string} u URL, absolute, protocol-relative or relative.
 * @returns {{host: string, path: string}} Lowercased hostname and path.
 */
function _fazUrlParts(u) {
    if (!u) return { host: '', path: '' };
    try {
        var base = (typeof location !== 'undefined' && location.href) ? location.href : 'https://example.invalid/';
        var parsed = new URL(String(u), base);
        return { host: parsed.hostname.toLowerCase(), path: parsed.pathname || '' };
    } catch (e) {
        return { host: '', path: '' };
    }
}

/**
 * Whether `host` is `domain` itself or a subdomain of it.
 *
 * The dot is what does the work: without it `notdoubleclick.net` and
 * `doubleclick.net.evil.example` both pass, which is the whole failure this
 * replaces.
 *
 * @param {string} host   Lowercased hostname.
 * @param {string} domain Lowercased registrable domain.
 * @returns {boolean}
 */
function _fazHostMatches(host, domain) {
    if (!host || !domain) return false;
    return host === domain || host.slice(-(domain.length + 1)) === '.' + domain;
}
function _fazShouldChangeType(element, src, typeOverride) {
    if (element.classList && element.classList.contains('faz-skip')) return false;
    if (_fazIsStrictlyNecessaryScript(element)) return false;
    var url = src ? src : element.src;
    if (_fazIsUserWhitelisted(url, element)) return false;
    // Resolve the effective type: the value being ASSIGNED (typeOverride, passed
    // by the createElement type setter) wins over the currently-committed
    // attribute, so a module→runnable or placeholder→runnable reassignment is
    // judged on the NEW type, never a stale one. (#158)
    // Distinguish "an override was provided" from "the override is truthy": a
    // script reassigned to type="" is a CLASSIC executable script, not the old
    // placeholder. Treating "" as unset would resurrect a stale
    // "litespeed/javascript" attribute and wrongly exempt the now-runnable
    // script. (#158)
    var hasTypeOverride = typeof typeOverride === "string";
    var effectiveType = hasTypeOverride
        ? typeOverride
        : ((element.getAttribute && element.getAttribute("type")) ||
            (typeof element.type === "string" ? element.type : ""));
    // Leave optimiser-deferred placeholders to the caching layer; the real
    // script is re-checked when its type flips back to a runnable value.
    if (_fazIsDeferredPlaceholderType(effectiveType)) return false;
    // Per-service override wins for dynamically-created scripts too: an explicit
    // svc.<id>:yes must unblock a script whose category is denied (and svc:no
    // must block one whose category is allowed). Without this the dynamic
    // document.createElement path ignored per-service choices.
    var serviceId = element.getAttribute ? (element.getAttribute("data-faz-service") || "") : "";
    // Derive the category from either tag the other blocker paths accept
    // (data-fazcookie OR data-faz-category), so a per-service override is always
    // validated against the element's declared category.
    var serviceCategory = "";
    if (element.getAttribute) {
        serviceCategory = (
            element.getAttribute("data-fazcookie") ||
            element.getAttribute("data-faz-category") ||
            ""
        ).replace("fazcookie-", "");
    }
    // When no category tag is (yet) set on a dynamically-created element,
    // resolve the service's catalogue category so the override is validated
    // against the registered category — matching _fazShouldBlockResource's
    // semantics — instead of letting an empty category short-circuit the check.
    if (!serviceCategory && serviceId) {
        serviceCategory = _fazKnownServiceCategory(serviceId);
    }
    // Until the live jurisdiction has resolved, the cache shell is a security
    // boundary: a stored grant belongs to an as-yet-unverified scope and cannot
    // override it. Keep every recognised optional category/provider inert; the
    // normal consent decision takes over immediately after reconciliation.
    if (_fazGeoBootstrapPending()) {
        if (serviceCategory && _fazIsCategoryToBeBlocked(serviceCategory)) return true;
        if (_fazMatchingProviders(url).length) return true;
    }
    // Gate the explicit per-service override on _fazIsRecognizedService (the
    // recognized-service allowlist), mirroring _fazShouldBlockResource — so an
    // svc.<id>:yes|no for a server-recognized-but-undetected service is honoured
    // first on the createElement path too, while a forged/unknown
    // data-faz-service id is still rejected by the allowlist. serviceCategory is
    // only consulted by the category fallback return below.
    if (serviceId && _fazServiceChoicesApply() && _fazIsRecognizedService(serviceId)) {
        var explicit = _fazRef._fazGetFromStore("svc." + serviceId);
        if (explicit === "no") return true;
        // As in _fazShouldBlockResource: the grant is for the tagged service
        // alone, a declared service naming the same URL keeps its refusal.
        if (explicit === "yes" && !_fazDeclaredOwnerRefusesTarget(url)) return false;
    }
    // An explicit refusal of a service that owns this URL is read BEFORE the
    // Advanced exemption, as _fazShouldBlockResource does. A dynamic gtag.js
    // script carries no data-faz-service, so the check above never sees it and
    // the exemption returned before _fazShouldBlockProvider() could ask its
    // owners: the visitor's "no" to that Google service did not hold it.
    if (_fazGetServiceConsentForTarget(url) === "no") return true;
    // Advanced Consent Mode (#165): let Consent-Mode-aware Google tags load
    // before consent (the synchronous denied `consent default` in <head> keeps
    // their pre-consent hits cookieless); mirrors the server-side
    // is_advanced_consent_exempt(). gtm.js stays blocked unless the site
    // owner opted the container in (#385).
    // Placed AFTER the per-service checks above so an svc.<id>:no
    // (deliberate rejection of this Google service) still hard-blocks it.
    if (_fazIsAdvancedConsentExempt(url)) return false;
    // Tracker decision (also the exemption gate): block when the element's
    // declared category is to be blocked OR its URL matches a known provider —
    // matching the MutationObserver path. A native ES module / first-party WP
    // Interactivity API script is NOT a tagged/known tracker, so this returns
    // false and the script is left intact; a tracker shipped as type="module"
    // is a known/tagged provider, so it is still blocked. (#158)
    return (
        (serviceCategory && _fazIsResourceCategoryBlocked(serviceCategory)) ||
        _fazShouldBlockProvider(url)
    );
}

/**
 * Extract a clean hostname+path from a URL string for provider matching.
 * Handles the https, http, wss and ws URL schemes.
 * Returns empty string on failure (non-blocking).
 *
 * At module scope because the bootstrap handoff matches URLs with the very
 * same rule as the network interceptors below. Matching the raw string there
 * instead meant a first-party request whose query carried a blocked domain —
 * /wp-json/x?return=https://www.facebook.com/ — was refused before consent and
 * allowed after it.
 */
// Module scope, deliberately: the bootstrap handoff policy and the runtime's own
// interceptors have to match URLs by the same rule, and the policy object is
// built at the very end of the `if (_fazStore)` block. It calls
// _fazCleanHostName, which is declared inside that block — a block-level
// function declaration, so the binding exists from block entry and this is safe
// for every caller that runs after the block has been entered. There is no
// caller outside it, and adding one would need the helper moved out too.
function _fazExtractEndpoint(url) {
    if (!url || typeof url !== "string") return "";
    try {
        url = _fazNormalizeResourceUrl(url);
        var full = url.startsWith("//") ? window.location.protocol + url : url;
        // Normalise WebSocket schemes to https so URL() can parse them.
        full = full.replace(/^wss?:\/\//i, 'https://');
        if (!/^https?:\/\//i.test(full)) return "";
        var u = new URL(full);
        return _fazCleanHostName(u.hostname + u.pathname);
    } catch (e) {
        return "";
    }
}

/**
 * The string a network call will actually be made to, read the way the engine
 * reads it. fetch() and the WebSocket constructor take a URL object natively,
 * sendBeacon() and XMLHttpRequest.open() take a USVString and WebIDL
 * stringifies whatever is passed — so a tracker that builds its endpoint with
 * `new URL()` reaches the network exactly as the string would. The gates below
 * used to read `input.url`, which a Request has and a URL does not (it has
 * `href`), or required a string outright: the endpoint came back "", the gate
 * took its passthrough branch, and the identical call with a string was
 * dropped. The bootstrap's hold window stringifies (local() does String(url)),
 * and so does the handoff policy at the end of this file; the live gates now
 * judge the same text those two do. _fazNetworkTarget() below is where that
 * reading is done, together with what is then passed on to the native.
 */

// The brand-checked readers of Request#url and URL#href, captured once. A
// genuine Request or URL answers through them; anything else — including an
// object built on Request.prototype with an own `url` — makes them throw.
var _fazRequestUrlGetter = (function () {
    try {
        var d = typeof Request === "function" && Object.getOwnPropertyDescriptor(Request.prototype, "url");
        return d && typeof d.get === "function" ? d.get : null;
    } catch (e) { return null; }
})();
var _fazUrlHrefGetter = (function () {
    try {
        var d = typeof URL === "function" && Object.getOwnPropertyDescriptor(URL.prototype, "href");
        return d && typeof d.get === "function" ? d.get : null;
    } catch (e) { return null; }
})();

/**
 * What a network gate judges, and what it then hands to the native.
 *
 * The decision used to be taken on a string read from the input while the
 * native received the input itself, and read it again. Any object whose
 * stringification has state — a toString() that answers the first-party API
 * once and the tracker the second time — was judged on one URL and sent to
 * another. Likewise an object with an own `url` property: the gate read
 * `.url`, while fetch() stringifies anything that is not a real Request.
 *
 * So the native receives exactly the text that was judged, except for a
 * genuine Request (brand-checked, not duck-typed): its URL lives in an
 * internal slot that cannot change, and it carries method, headers and body
 * a string would drop. A URL is reduced to its href at judgement time — the
 * object is mutable, the string is not.
 *
 * `error` is set when the input cannot be stringified at all; the caller
 * rethrows it rather than hand the native a value it would stringify a
 * second time, possibly differently.
 *
 * @param {*} input
 * @return {{url: string, pass: *, error: *}}
 */
function _fazNetworkTarget(input) {
    if (input == null) return { url: "", pass: input, error: null };
    if (typeof input === "string") return { url: input, pass: input, error: null };
    if (_fazRequestUrlGetter && typeof input === "object") {
        try {
            var requestUrl = _fazRequestUrlGetter.call(input);
            if (typeof requestUrl === "string") return { url: requestUrl, pass: input, error: null };
        } catch (e) { /* not a Request */ }
    }
    if (_fazUrlHrefGetter && typeof input === "object") {
        try {
            var href = _fazUrlHrefGetter.call(input);
            if (typeof href === "string") return { url: href, pass: href, error: null };
        } catch (e) { /* not a URL */ }
    }
    try {
        var text = String(input);
        return { url: text, pass: text, error: null };
    } catch (e) {
        return { url: "", pass: input, error: e };
    }
}

/**
 * Network-level consent enforcement.
 *
 * Wraps navigator.sendBeacon, fetch, XMLHttpRequest.open, and WebSocket to block
 * requests to known tracking endpoints when consent has not been given.
 * This is a defense-in-depth layer: even scripts that loaded before
 * the consent plugin can be prevented from phoning home.
 */
(function _fazNetworkInterceptors() {

    // --- sendBeacon ---
    if (navigator.sendBeacon) {
        var _fazOrigSendBeacon = navigator.sendBeacon.bind(navigator);
        navigator.sendBeacon = function (url, data) {
            var judged = _fazNetworkTarget(url);
            if (judged.error) throw judged.error;
            var target = judged.url;
            var endpoint = _fazExtractEndpoint(target);
            if (endpoint && !_fazIsUserWhitelisted(target) && _fazShouldBlockProvider(endpoint)) {
                return true; // Pretend success — silently drop.
            }
            return _fazOrigSendBeacon(judged.pass, data);
        };
    }

    // --- fetch ---
    if (window.fetch) {
        var _fazOrigFetch = window.fetch.bind(window);
        window.fetch = function (input, init) {
            var judged = _fazNetworkTarget(input);
            if (judged.error) return Promise.reject(judged.error);
            var url = judged.url;
            var endpoint = _fazExtractEndpoint(url);
            if (endpoint && !_fazIsUserWhitelisted(url) && _fazShouldBlockProvider(endpoint)) {
                return Promise.resolve(new Response("", { status: 200, statusText: "Blocked by consent" }));
            }
            return _fazOrigFetch(judged.pass, init);
        };
    }

    // --- XMLHttpRequest ---
    var _fazOrigXHROpen = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function (method, url) {
        // Clean up synthetic properties from a previous blocked request
        // so this XHR instance can be reused for a legitimate request.
        if (this._fazBlocked) {
            try { delete this.status; } catch (e) { /* non-configurable fallback */ }
            try { delete this.readyState; } catch (e) { /* non-configurable fallback */ }
            try { delete this.responseText; } catch (e) { /* non-configurable fallback */ }
        }
        var judged = _fazNetworkTarget(url);
        if (judged.error) throw judged.error;
        var target = judged.url;
        var endpoint = _fazExtractEndpoint(target);
        this._fazBlocked = !!(endpoint && !_fazIsUserWhitelisted(target) && _fazShouldBlockProvider(endpoint));
        var args = Array.prototype.slice.call(arguments);
        if (args.length > 1) args[1] = judged.pass;
        return _fazOrigXHROpen.apply(this, args);
    };
    var _fazOrigXHRSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.send = function (body) {
        if (this._fazBlocked) {
            Object.defineProperty(this, "status", { configurable: true, get: function () { return 200; } });
            Object.defineProperty(this, "readyState", { configurable: true, get: function () { return 4; } });
            Object.defineProperty(this, "responseText", { configurable: true, get: function () { return ""; } });
            if (typeof this.onreadystatechange === "function") {
                this.onreadystatechange();
            }
            this.dispatchEvent(new Event("load"));
            return;
        }
        return _fazOrigXHRSend.apply(this, arguments);
    };

    // --- WebSocket (secure wss + plain ws) ---
    // Some tracking SDKs (e.g. Mixpanel live-view, Segment, Hotjar) open a
    // WebSocket instead of, or in addition to, HTTP requests. Without
    // interception those connections bypass the fetch/XHR wrappers above.
    if (typeof WebSocket !== 'undefined') {
        var _fazOrigWebSocket = window.WebSocket;
        window.WebSocket = function (url, protocols) {
            var judged = _fazNetworkTarget(url);
            if (judged.error) throw judged.error;
            var target = judged.url;
            url = judged.pass;
            var endpoint = _fazExtractEndpoint(target);
            if (endpoint && !_fazIsUserWhitelisted(target) && _fazShouldBlockProvider(endpoint)) {
                // Build a mock that immediately transitions to CLOSED.
                // We set up the prototype chain from _fazOrigWebSocket so that
                // `instanceof WebSocket` checks still pass for callers that use them.
                var mock = Object.create(_fazOrigWebSocket.prototype);
                Object.defineProperty(mock, 'readyState',     { get: function () { return 3; /* CLOSED */ } });
                Object.defineProperty(mock, 'bufferedAmount', { get: function () { return 0; } });
                Object.defineProperty(mock, 'url',            { get: function () { return target; } });
                mock.send  = function () {};
                mock.close = function () {};

                // Proxy EventTarget API so callers using addEventListener() work
                // correctly (Object.create lacks native internal slots for dispatchEvent
                // etc., causing "Illegal invocation" errors in some SDKs).
                if (typeof EventTarget !== 'undefined') {
                    try {
                        var _et = new EventTarget();
                        mock.addEventListener    = function (t, l, o) { return _et.addEventListener(t, l, o); };
                        mock.removeEventListener = function (t, l, o) { return _et.removeEventListener(t, l, o); };
                        mock.dispatchEvent       = function (e)        { return _et.dispatchEvent(e); };
                        // Fire the close event asynchronously via both EventTarget
                        // and the onclose property so all listener styles are covered.
                        setTimeout(function () {
                            try {
                                var ev = new CloseEvent('close', { wasClean: false, code: 1001, reason: 'blocked' });
                                _et.dispatchEvent(ev);
                                if (typeof mock.onclose === 'function') { mock.onclose(ev); }
                            } catch (e) { /* ignore */ }
                        }, 0);
                    } catch (e) {
                        // EventTarget constructor failed (should not happen in modern browsers);
                        // fall through to the onclose-only path below.
                        setTimeout(function () {
                            try {
                                if (typeof mock.onclose === 'function') {
                                    mock.onclose(new CloseEvent('close', { wasClean: false, code: 1001, reason: 'blocked' }));
                                }
                            } catch (e2) { /* ignore */ }
                        }, 0);
                    }
                } else {
                    // Legacy environments without a constructable EventTarget.
                    setTimeout(function () {
                        try {
                            if (typeof mock.onclose === 'function') {
                                mock.onclose(new CloseEvent('close', { wasClean: false, code: 1001, reason: 'blocked' }));
                            }
                        } catch (e) { /* ignore */ }
                    }, 0);
                }
                return mock;
            }
            return typeof protocols !== 'undefined'
                ? new _fazOrigWebSocket(url, protocols)
                : new _fazOrigWebSocket(url);
        };
        // Copy static constants so code checking WebSocket.OPEN etc. still works.
        window.WebSocket.prototype   = _fazOrigWebSocket.prototype;
        window.WebSocket.CONNECTING  = _fazOrigWebSocket.CONNECTING;
        window.WebSocket.OPEN        = _fazOrigWebSocket.OPEN;
        window.WebSocket.CLOSING     = _fazOrigWebSocket.CLOSING;
        window.WebSocket.CLOSED      = _fazOrigWebSocket.CLOSED;
    }
})();

/**
 * Add readmore button to consent notice.
 *
 * @returns void
 */
function _fazAttachReadMore() {
    const readMoreButton = _fazStore._shortCodes.find(
        (code) => code.key === "faz_readmore"
    );
    if (!readMoreButton || !readMoreButton.status) return;
    const content = readMoreButton.content;
    const readMoreElement = document.querySelector(
        '[data-faz-tag="description"]'
    );
    if (!readMoreElement) return;
    // Append the readmore button/link via DOM nodes instead of insertAdjacentHTML.
    // The content is a PHP wp_kses-sanitized shortcode (<a> or <button> tag).
    var readMoreNodes = _fazParseHTML('\u00A0' + content);
    if (readMoreElement.childNodes.length > 1) {
        const innerElement = document.querySelector(
            '[data-faz-tag="description"] p:last-child'
        );
        if (innerElement) innerElement.appendChild(readMoreNodes);
    } else {
        readMoreElement.appendChild(readMoreNodes);
    }
    const placeHolders = document.querySelectorAll(
        `[data-faz-tag="readmore-button"]`
    );
    if (placeHolders.length < 1) return;
}

/**
 * Apply styles to show more/show less buttons.
 *
 * @returns void
 */
function _fazAttachShowMoreLessStyles() {
    // Styles handled via CSS custom properties (--faz-show-desc-button-*).
    // Inline style setting removed to allow theme CSS var overrides.
}

/**
 * Apply styles to Always Active text.
 *
 * @returns void
 */
function _fazAttachAlwaysActiveStyles() {
    // Color handled via CSS: .faz-always-active { color: var(--faz-always-active-color, #008000) }
}

/**
 * Apply styles to manually added links.
 *
 * @returns void
 */
function _fazAttachManualLinksStyles() {
    // Styles handled via CSS: .faz-notice-des a:not(.faz-policy), [data-faz-tag="detail"] a:not(.faz-policy)
    // using var(--faz-manual-link-color, #1863dc)
}

var _fazCategoriesBeforeConsent = null;
var _fazServicesBeforeConsent = null;

function _fazAfterConsent() {
    if (_fazGetLaw() === 'gdpr') _fazSetPreferenceCheckBoxStates(true);
    _fazUpdateServiceToggleStates();
    _fazUpdateVendorCheckboxStates();

    // GTM Data Layer integration — push consent state after every consent action (configurable).
    if (_fazStore._gtmDataLayer && typeof window.dataLayer !== 'undefined') {
        var consentData = { event: 'faz_consent_update' };
        var cats = _fazStore._categories || [];
        for (var i = 0; i < cats.length; i++) {
            consentData['faz_' + cats[i].slug] = _fazRef._fazGetFromStore(cats[i].slug) === 'yes' ? 'granted' : 'denied';
        }
        window.dataLayer.push(consentData);
    }

    // Scripts run before cookie cleanup intentionally: opt-out scripts read the
    // cookie value to pass user IDs to third parties before local deletion.
    _fazExecuteConsentScripts(_fazCategoriesBeforeConsent);

    // Clean up cookies from categories/services the user has not consented to.
    var revokedServiceCookie = _fazCleanupRevokedCookies();

    // A running third-party script cannot be unloaded. Reload on every
    // effective yes → no service transition, even when that service has not
    // created a cookie yet (cookie cleanup alone cannot detect that case).
    var serviceRevoked = false;
    if (_fazServicesBeforeConsent) {
        // Compare every service captured in the pre-consent snapshot — detected
        // services AND any explicit svc.<id> for an enforceable-but-undetected
        // provider — so a same-session accept-then-reject of any of them forces
        // the reload that unloads its already-running embed. #134/#146.
        var _fazDetectedById = {};
        (_fazStore._services || []).forEach(function (s) { if (s && s.id) _fazDetectedById[s.id] = s; });
        var _fazPrevIds = Object.keys(_fazServicesBeforeConsent);
        for (var sri = 0; sri < _fazPrevIds.length; sri++) {
            var _sid = _fazPrevIds[sri];
            if (_fazServicesBeforeConsent[_sid] !== "yes") continue;
            var _det = _fazDetectedById[_sid];
            var _nowEffective;
            if (_det) {
                _nowEffective = _fazServiceEffectiveConsent(_sid, _det.category);
            } else {
                // Undetected provider: resolve its category from _providersToBlock
                // and reuse _fazServiceEffectiveConsent's two-step svc-then-category
                // logic, so an Accept-All (which clears every svc.* token) inherits
                // the now-granted category instead of collapsing to "no" and firing
                // a spurious reload. A genuine Reject-All still yields "no" because
                // the category is denied. Fall back to the privacy-safe "no" when
                // no category is resolvable (forged/unknown id, or entry without a
                // category). #134/#146.
                var _undetCat = _fazUndetectedProviderCategory(_sid);
                _nowEffective = _undetCat
                    ? _fazServiceEffectiveConsent(_sid, _undetCat)
                    : (_fazRef._fazGetFromStore("svc." + _sid) || "no");
            }
            if (_nowEffective === "no") {
                serviceRevoked = true;
                break;
            }
        }
    }

    // Best-effort cleanup of IndexedDB databases and Cache Storage entries
    // that belong to blocked tracking providers (e.g. Mixpanel, PWA trackers).
    // Returns a Promise so callers can await completion before reloading.
    // Note: _fazExtractEndpoint is scoped inside _fazNetworkInterceptors, so we
    // use a local helper that mirrors its normalisation logic.
    var _storageCleanupPromise = (function _fazCleanupStorageAPIs() {
        function _fazHostFromString(s) {
            try {
                var url = (s.indexOf('://') === -1) ? 'https://' + s : s.replace(/^wss?:\/\//i, 'https://');
                return _fazCleanHostName(new URL(url).hostname);
            } catch (e) { return ''; }
        }
        var cleanupTasks = [];
        // IndexedDB: supported in all modern browsers; `databases()` returns a
        // list of {name, version} objects. Names are app-specific (not always
        // domain-based), so this catches well-known patterns only.
        if (typeof indexedDB !== 'undefined' && typeof indexedDB.databases === 'function') {
            cleanupTasks.push(
                indexedDB.databases().then(function (dbs) {
                    var dbDeleteTasks = [];
                    dbs.forEach(function (db) {
                        if (!db || !db.name) return;
                        var ep = _fazHostFromString(db.name);
                        if (ep && _fazShouldBlockProvider(ep)) {
                            dbDeleteTasks.push(new Promise(function (resolve) {
                                try {
                                    var req = indexedDB.deleteDatabase(db.name);
                                    req.onsuccess = resolve;
                                    req.onerror = resolve;
                                    req.onblocked = resolve;
                                } catch (e) {
                                    resolve();
                                }
                            }));
                        }
                    });
                    return Promise.all(dbDeleteTasks);
                }).catch(function () {})
            );
        }
        // Cache Storage (Service Worker caches): cache names are arbitrary strings
        // set by the SW; we try to match them against the provider list.
        if (typeof caches !== 'undefined' && typeof caches.keys === 'function') {
            cleanupTasks.push(
                caches.keys().then(function (names) {
                    var cacheDeleteTasks = [];
                    names.forEach(function (name) {
                        var ep = _fazHostFromString(name);
                        if (ep && _fazShouldBlockProvider(ep)) {
                            cacheDeleteTasks.push(caches.delete(name).catch(function () {}));
                        }
                    });
                    return Promise.all(cacheDeleteTasks);
                }).catch(function () {})
            );
        }
        return Promise.all(cleanupTasks);
    })();

    // Detect category revocation: executed JavaScript cannot be unloaded,
    // so we must reload the page for the server to omit those scripts.
    var revoked = false;
    if (_fazCategoriesBeforeConsent && _fazCategoriesBeforeConsent.length) {
        for (var ri = 0; ri < _fazCategoriesBeforeConsent.length; ri++) {
            if (_fazIsResourceCategoryBlocked(_fazCategoriesBeforeConsent[ri])) {
                revoked = true;
                break;
            }
        }
    }

    // Re-run server-side unblocking for newly accepted categories.
    _fazUnblockServerSide();

    if (revokedServiceCookie || serviceRevoked || revoked || _fazStore._bannerConfig.behaviours.reloadBannerOnAccept === true) {
        _fazCategoriesBeforeConsent = null;
        _fazServicesBeforeConsent = null;
        _fazKeepGpcNoticeForReload();
        _storageCleanupPromise.then(function() { window.location.reload(); });
        return;
    }

    // Clean up script interception if nothing remains blocked.
    // Revocations always trigger a page reload above, so the interceptors
    // will be reinstated on the fresh page load if needed.
    // A refused service with a script pattern keeps them too: a first save
    // that grants every category and switches one service off revokes
    // nothing, so no reload follows, and without the interceptors that
    // service's script injected later would load unchecked.
    // So does a held category the banner does not show: Accept All grants
    // every visible category and leaves a hidden one held under an opt-in
    // law, and a script tagged with it and injected later must stay parked.
    var anyBlocked = _fazStore._categories.some(
        function (cat) { return !cat.isNecessary && _fazIsCategoryToBeBlocked(cat.slug); }
    ) || _fazAnyHiddenCategoryHeld() || _fazAnyPatternServiceRefused();
    if (!anyBlocked) {
        _fazNodeListObserver.disconnect();
        document.createElement = _fazCreateElementBackup;
    }

    // Cross-domain consent forwarding: send consent to configured target domains.
    if (_fazStore._consentForwarding && _fazStore._consentForwarding.enabled) {
        var targets = _fazStore._consentForwarding.targets || [];
        var consentValue = _fazRef._fazGetCookie('fazcookie-consent');
        if (consentValue && targets.length > 0) {
            targets.forEach(function(targetUrl) {
                if (!_fazIsAllowedScheme(targetUrl)) return;
                var iframe = document.createElement('iframe');
                iframe.classList.add('faz-hidden');
                iframe.classList.add('faz-consent-bridge');
                // The marker must land in the query string: the receiver on
                // the target site only listens on that bridge URL. A target
                // that already has a query or a fragment kept the old
                // concatenation from reaching it there.
                var bridgeUrl = targetUrl + '?faz_consent_forward=1';
                try {
                    var parsedTarget = new URL(targetUrl, window.location.href);
                    parsedTarget.searchParams.set('faz_consent_forward', '1');
                    bridgeUrl = parsedTarget.href;
                } catch (e) { /* keep the plain concatenation */ }
                iframe.src = bridgeUrl;
                iframe.addEventListener('load', function() {
                    try {
                        iframe.contentWindow.postMessage({
                            type: 'faz_consent_forward',
                            consent: consentValue
                            // Resolve against the page URL so relative /
                            // protocol-relative targets (which _fazIsAllowedScheme
                            // accepts) yield a concrete origin instead of throwing.
                        }, new URL(targetUrl, window.location.href).origin);
                    } catch(e) { /* cross-origin error — ignore */ }
                    setTimeout(function() { if (iframe.parentNode) iframe.parentNode.removeChild(iframe); }, 1000);
                });
                document.body.appendChild(iframe);
            });
        }
    }

    // Reset snapshot so the next consent action starts with a clean diff.
    _fazCategoriesBeforeConsent = null;
    _fazServicesBeforeConsent = null;
}

/**
 * Delete a single cookie by name, trying multiple path and domain combinations
 * to ensure deletion regardless of how the cookie was originally set.
 */
function _fazDeleteCookie(name) {
    name = _fazCookieName(name);
    var paths = ['/', window.location.pathname];
    var hostname = window.location.hostname;
    var rootDomain = _fazStore._rootDomain || '';
    var domains = ['', hostname];
    if (hostname.indexOf('.') !== -1) {
        domains.push('.' + hostname);
    }
    if (rootDomain && domains.indexOf(rootDomain) === -1) {
        domains.push(rootDomain);
    }
    if (rootDomain && rootDomain.charAt(0) !== '.') {
        var dotRoot = '.' + rootDomain;
        if (domains.indexOf(dotRoot) === -1) {
            domains.push(dotRoot);
        }
    }

    var expires = '=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=';
    for (var pi = 0; pi < paths.length; pi++) {
        for (var di = 0; di < domains.length; di++) {
            var cookieStr = name + expires + paths[pi];
            if (domains[di]) cookieStr += ';domain=' + domains[di];
            document.cookie = cookieStr;
        }
    }
}

/**
 * Delete cookies belonging to categories the user has NOT consented to.
 * Uses the _cookieCategoryMap provided by the server (Known Providers cookie map).
 *
 * Skips the plugin's own consent-tracking cookies (fazcookie-consent,
 * fazVendorConsent, fazVendorLI, euconsent-v2) so that consent state is preserved.
 */
function _fazCleanupRevokedCookies() {
    var cookieMap = _fazStore._cookieCategoryMap;

    var hasCategoryMap = cookieMap && typeof cookieMap === "object";
    if (!hasCategoryMap && !_fazStore._perServiceConsent) return;

    // Plugin cookies that must never be deleted.
    var protectedCookies = ['fazcookie-consent', 'fazVendorConsent', 'fazVendorLI', 'euconsent-v2'];
    // The same protection applies to revocation cleanup, which walks the
    // browser jar independently of _fazRemoveDeadCookies().
    (_fazStore._categories || []).forEach(function (category) {
        (category.cookies || []).forEach(function (cookie) {
            if (cookie.neverDelete === true) protectedCookies.push(cookie.cookieID);
        });
    });
    var svcRevoked = false;
    // A hidden category this save has just withdrawn. The cleanup otherwise
    // leaves hidden categories alone (their cookies were never deleted, and
    // the cookie map names categories no banner shows), but a category that
    // was allowed until this click and is held after it has been revoked:
    // its cookies go, as those of a visible category do.
    var withdrawnHidden = _fazWithdrawnHiddenCategories();

    var currentCookies = document.cookie.split(";");

    for (var i = 0; i < currentCookies.length; i++) {
        var parts = currentCookies[i].split("=");
        var cookieName = (parts[0] || "").trim();
        if (!cookieName) continue;

        // Never delete the plugin's own cookies.
        if (_fazIsConsentCookieName(cookieName) || protectedCookies.indexOf(cookieName) !== -1) continue;

        var serviceDecision = _fazGetServiceCookieDecision(cookieName);
        // A general whitelist only overrides category denial. Explicit
        // service/cookie revocation remains authoritative.
        if (serviceDecision !== "no" && _fazIsCookieWhitelisted(cookieName)) continue;
        var shouldDelete = serviceDecision === "no";
        if (shouldDelete) {
            svcRevoked = true;
        } else if (serviceDecision !== "yes" && hasCategoryMap) {
            for (var pattern in cookieMap) {
                if (!cookieMap.hasOwnProperty(pattern)) continue;
                var category = cookieMap[pattern];
                if (!_fazIsCategoryToBeBlocked(category) && withdrawnHidden.indexOf(category) === -1) continue;
                if (_fazCookieNameMatches(cookieName, pattern)) {
                    shouldDelete = true;
                    break;
                }
            }
        }

        if (shouldDelete) {
            _fazDeleteCookie(cookieName);
        }
    }

    // Web Storage shredding: localStorage and sessionStorage.
    // Keys are collected before deletion to avoid index-shift bugs during removal.
    // Wrapped per-storage in try/catch: accessing storage throws SecurityError in
    // some embedded/privacy contexts (storage blocked, sandboxed iframes, etc.).
    ['localStorage', 'sessionStorage'].forEach(function (storageType) {
        try {
            var storage = window[storageType];
            if (!storage) return;
            var keysToDelete = [];
            for (var si = 0; si < storage.length; si++) {
                var key = storage.key(si);
                if (!key) continue;
                // Never shred internal plugin session keys regardless of user-defined patterns.
                if (key === 'faz_age_verified') continue;
                var storageServiceDecision = _fazGetServiceCookieDecision(key);
                if (storageServiceDecision !== "no" && _fazIsCookieWhitelisted(key)) continue;
                var del = storageServiceDecision === "no";
                if (del) {
                    svcRevoked = true;
                } else if (storageServiceDecision !== "yes" && hasCategoryMap) {
                    for (var kPat in cookieMap) {
                        if (!cookieMap.hasOwnProperty(kPat)) continue;
                        if (!_fazIsCategoryToBeBlocked(cookieMap[kPat]) && withdrawnHidden.indexOf(cookieMap[kPat]) === -1) continue;
                        if (_fazCookieNameMatches(key, kPat)) { del = true; break; }
                    }
                }
                if (del) keysToDelete.push(key);
            }
            keysToDelete.forEach(function (k) { storage.removeItem(k); });
        } catch (e) { /* SecurityError: storage blocked in this context */ }
    });

    return svcRevoked;
}

/**
 * Execute opt-in or opt-out scripts for cookies whose category consent changed.
 * Scripts are defined per-cookie in the admin and grouped by category slug in
 * _fazStore._cookieScripts. Called from _fazAfterConsent() with the list of
 * slugs accepted BEFORE the current consent action.
 *
 * @param {string[]} prevAccepted Category slugs accepted before this consent action.
 */
function _fazExecuteConsentScripts(prevAccepted) {
    var scripts = _fazStore._cookieScripts;
    if (!scripts || typeof scripts !== 'object') return;
    var cats = _fazStore._categories || [];
    for (var i = 0; i < cats.length; i++) {
        var slug  = cats[i].slug;
        var entry = scripts[slug];
        if (!entry) continue;
        var wasAccepted = Array.isArray(prevAccepted) && prevAccepted.indexOf(slug) !== -1;
        var isAccepted  = _fazRef._fazGetFromStore(slug) === 'yes';
        if (isAccepted && entry.opt_in && entry.opt_in.length) {
            entry.opt_in.forEach(function (item) {
                // Two ways an entry's consent goes no → yes in this action (#360):
                //  - its category was just accepted, and (per-service consent on)
                //    the owning declared service is not denied — the owner gate,
                //    not the category alone, decides;
                //  - its category was already accepted and only the owning
                //    service flipped from not-yes to yes in the preference
                //    centre. Read from the pre-consent snapshot, which holds the
                //    effective consent of every visible service (declared
                //    cookies included) and is empty with per-service off — so
                //    bare-string and owner-less entries, and every entry on a
                //    category-only site, keep the category transition alone.
                // The two are exclusive on wasAccepted, so an entry runs at most
                // once per action and never twice on the accept page.
                if (!_fazConsentScriptAllowed(item, slug)) return;
                var run = !wasAccepted;
                if (!run && item && typeof item === 'object' && item.service
                    && _fazServicesBeforeConsent && Object.prototype.hasOwnProperty.call(_fazServicesBeforeConsent, item.service)) {
                    run = _fazServicesBeforeConsent[item.service] !== 'yes';
                }
                if (run) _fazRunScript(_fazConsentScriptCode(item));
            });
        }
        // Run opt_out on any rejection — including first-visit Reject All where
        // wasAccepted is false. Opt-out scripts are cleanup routines (idempotent).
        if (!isAccepted && entry.opt_out && entry.opt_out.length) {
            entry.opt_out.forEach(function (item) { _fazRunScript(_fazConsentScriptCode(item)); });
        } else if (isAccepted && entry.opt_out && entry.opt_out.length) {
            // The mirror of the opt-in owner rule (#365 review): with the
            // category still granted, revoking only the owning declared service
            // is a rejection for that script — its widget's own cleanup must
            // run, or it is lost to the reload _fazAfterConsent() does on a
            // service revoke. Judged on the same pre-consent snapshot, which is
            // empty with per-service off, so a category-only site is unchanged.
            entry.opt_out.forEach(function (item) {
                if (!item || typeof item !== 'object' || !item.service) return;
                if (!_fazServicesBeforeConsent || !Object.prototype.hasOwnProperty.call(_fazServicesBeforeConsent, item.service)) return;
                if (_fazServicesBeforeConsent[item.service] === 'yes' && !_fazConsentScriptAllowed(item, slug)) {
                    _fazRunScript(_fazConsentScriptCode(item));
                }
            });
        }
    }
}

/**
 * The JavaScript source of a _cookieScripts entry.
 *
 * Entries are {code, service} objects; a bare string is a map the 12-hour
 * transient cached before the owner was shipped, and is read the same way.
 *
 * @param {Object|string} item List entry.
 * @return {string}
 */
function _fazConsentScriptCode(item) {
    if (typeof item === 'string') return item;
    return (item && typeof item.code === 'string') ? item.code : '';
}

/**
 * Whether a _cookieScripts entry may run now that its category is accepted.
 *
 * An entry that names its owning declared service is allowed only when that
 * service's effective consent is yes: an explicit svc.<id>:no wins over the
 * granted category (per-service consent on), and with no token the answer is
 * the category's — so with per-service consent off nothing changes. A bare
 * string or an empty owner (scanner-discovered row) stays category-gated,
 * which the caller has already established.
 *
 * @param {Object|string} item List entry.
 * @param {string}        slug Category slug the entry is filed under.
 * @return {boolean}
 */
function _fazConsentScriptAllowed(item, slug) {
    if (!item || typeof item === 'string' || !item.service) return true;
    // Per-service consent off: the category alone decides, like the server
    // (get_service_consent() returns nothing when the option is off). A
    // svc.<id>:no token left in the cookie from when the option WAS on must
    // not keep denying a script the category now grants.
    if (!_fazStore._perServiceConsent) return true;
    return _fazServiceEffectiveConsent(item.service, slug) === 'yes';
}

/**
 * Execute a single admin-defined script by injecting a <script> element.
 * This is the same pattern used by WordPress Custom HTML blocks and many
 * consent plugins. Only admin-authored code (gated by the unfiltered_html
 * capability — not manage_options; multisite site-admins lack
 * unfiltered_html by default and are intentionally excluded) reaches here:
 * Cookies_API::sanitize_script_field and sanitize_meta_for_current_user
 * both check current_user_can('unfiltered_html') before persisting any
 * opt_in_script / opt_out_script value.
 *
 * @param {string} code JavaScript source string.
 */
function _fazRunScript(code) {
    if (!code || typeof code !== 'string') return;
    try {
        var el = document.createElement('script');
        el.textContent = code;
        document.head.appendChild(el);
        // Remove immediately after execution — one-shot scripts should not
        // accumulate in the DOM across repeated consent changes.
        document.head.removeChild(el);
    } catch (e) {
        // CSP note: sites with script-src without 'unsafe-inline' will block this
        // silently. Admins must add 'unsafe-inline' or a nonce allowlist to their CSP.
        // Swallowed — admin script errors must not interrupt the consent flow.
    }
}

/**
 * Check if a cookie name matches a pattern (supports * wildcard).
 */
function _fazCookieNameMatches(name, pattern) {
    if (name === pattern) return true;
    if (pattern.indexOf("*") === -1) return false;
    // Glob match by walking literal segments split on "*" — no dynamic RegExp,
    // so there is zero ReDoS surface and no `new RegExp(variable)` lint. "*"
    // matches any run (including empty); the first/last segments anchor to the
    // start/end of the name only when the pattern doesn't begin/end with "*".
    var segs = pattern.split("*");
    var n = segs.length;
    // Prefix + suffix can't overlap (e.g. "abc*xyz" must not match "abxyz").
    if (segs[0].length + segs[n - 1].length > name.length) return false;
    // Anchored prefix.
    if (segs[0] !== "" && name.lastIndexOf(segs[0], 0) !== 0) return false;
    // Anchored suffix.
    if (segs[n - 1] !== "" && name.slice(name.length - segs[n - 1].length) !== segs[n - 1]) return false;
    // Interior segments must appear in order, after the prefix.
    var pos = segs[0].length;
    for (var i = 1; i < n - 1; i++) {
        if (segs[i] === "") continue;
        var idx = name.indexOf(segs[i], pos);
        if (idx === -1) return false;
        pos = idx + segs[i].length;
    }
    return true;
}

function _fazIsCookieWhitelisted(name) {
    var patterns = _fazStore._whitelistedCookiePatterns;
    if (!Array.isArray(patterns) || !patterns.length) return false;
    for (var i = 0; i < patterns.length; i++) {
        if (typeof patterns[i] === "string" && _fazCookieNameMatches(name, patterns[i])) return true;
    }
    return false;
}

function _fazAttachNoticeStyles() {
    // Template CSS is now injected by PHP via wp_add_inline_style() — no JS style injection needed.
}

function _fazFindCheckBoxValue(id = "") {
    const elementsToCheck = id
        ? [`fazSwitch`, `fazCategoryDirect`]
        : [`fazCCPAOptOut`];
    const anyExist = elementsToCheck.some((key) => document.getElementById(`${key}${id}`));
    if (anyExist) {
        return elementsToCheck.some((key) => {
            const checkBox = document.getElementById(`${key}${id}`);
            return checkBox && checkBox.checked;
        });
    }
    // Fallback when the banner / preference center are NOT rendered (e.g.,
    // _fazAcceptCategory() invoked programmatically from a click-to-consent
    // iframe placeholder while the visitor already has consent:yes,action:yes).
    // In that path no checkboxes exist in the DOM, so without a fallback the
    // previous code collapsed every category back to `no` regardless of what
    // _fazAcceptCategory had just written to the store — silently undoing the
    // API call.
    //
    // Two distinct fallbacks based on the call site:
    //   - id !== "" (GDPR category check, line ~1497): read the current store
    //     state for that category slug.
    //   - id === "" (CCPA opt-out check, lines 448 / 1477 / 1488): read the
    //     current `consent` store value — semantically that's whether the
    //     visitor has consented to sale of personal data, which is what the
    //     CCPA opt-out checkbox represents when present.
    if (id) {
        return _fazRef._fazGetFromStore && _fazRef._fazGetFromStore(id) === "yes";
    }
    return !!(_fazRef._fazGetFromStore && _fazRef._fazGetFromStore("consent") === "yes");
}

function _fazAddPlaceholder(htmlElm, uniqueID) {
    // Inject the consent placeholder for a blocked iframe, sized via a
    // fallback chain to survive page-builder wrappers that don't give
    // the iframe explicit dimensions.
    //
    // CRITICAL: the insert MUST happen synchronously on this call,
    // because _fazMutationObserver calls `node.remove()` on the iframe
    // immediately after this function returns (same tick). If we
    // deferred the insert to a requestAnimationFrame, the iframe would
    // be detached from the DOM before our retry runs and the
    // `parentNode` guard would silently swallow the placeholder —
    // exactly the empty-wrapper regression we're trying to fix.
    //
    // Sizing fallbacks (synchronous, in order):
    //   1. The iframe's own offsetWidth/offsetHeight.
    //   2. An ancestor wrapper that already has a measured box. Page
    //      builders (Bricks `.brxe-video`, Elementor
    //      `.elementor-video-wrapper`, Divi `.et_pb_video`) stage video
    //      elements inside a wrapper with `aspect-ratio: 16/9` and no
    //      explicit width/height on the iframe itself — the iframe's
    //      own metrics are 0 at MutationObserver time, but the wrapper
    //      already has a layout.
    //   3. CSS floor — if both (1) and (2) returned 0, inject with NO
    //      inline width/height and let `min-height: 200px` /
    //      `aspect-ratio: 16/9` from the placeholder CSS take over so
    //      the visitor always sees the call-to-action.
    //
    // After the synchronous insert we ALSO schedule one
    // requestAnimationFrame to remeasure: if layout settles in the
    // next frame and the iframe (still backed up by the observer in
    // _fazStore._backupNodes) reports a non-zero box, we update the
    // placeholder's inline width/height for a pixel-perfect fit. The
    // rAF only updates an existing placeholder; it never inserts.
    //
    // Reported on Bricks Builder + WP 6.9 by issue #87 / 3DRZ.
    var width  = htmlElm.offsetWidth;
    var height = htmlElm.offsetHeight;

    if (width === 0 || height === 0) {
        // (2) Walk up to 4 ancestors looking for a measured box.
        var probe = htmlElm.parentElement;
        var hops  = 0;
        while (probe && hops < 4 && (width === 0 || height === 0)) {
            if (probe.offsetWidth > 0) width  = probe.offsetWidth;
            if (probe.offsetHeight > 0) height = probe.offsetHeight;
            probe = probe.parentElement;
            hops++;
        }
    }

    var shortCodeData = _fazStore._shortCodes.find(
        function (code) { return code.key === 'faz_video_placeholder'; }
    );
    if (!shortCodeData) return;
    var videoPlaceHolderDataCode = shortCodeData.content;

    // Insert placeholder via DOM nodes instead of insertAdjacentHTML.
    // The HTML is a PHP wp_kses-sanitized shortcode template.
    var placeholderNodes = _fazParseHTML(
        `${videoPlaceHolderDataCode}`.replace("[UNIQUEID]", uniqueID)
    );
    if (!htmlElm.parentNode) return;
    htmlElm.parentNode.insertBefore(placeholderNodes, htmlElm);
    var addedNode = document.getElementById(uniqueID);
    if (!addedNode) return;

    // (3) Synchronous sizing — if width/height are both > 0 we can pin
    // the placeholder to the exact iframe/ancestor box; otherwise we
    // leave inline sizing OFF and let the CSS floor own the layout.
    if (width > 0)  addedNode.style.width  = `${width}px`;
    if (height > 0) addedNode.style.height = `${height}px`;

    // Post-insert layout-settled remeasure: at MutationObserver time
    // page builders may not have finished layout yet. Re-read the
    // iframe's own metrics on the next frame and tighten the placeholder
    // size if they have improved. This ONLY mutates style on the
    // already-inserted placeholder; it never re-runs the insert path.
    if ((width === 0 || height === 0) && typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(function () {
            // Look up by id — addedNode is captured in closure but the
            // placeholder is the source of truth in the DOM.
            var ph = document.getElementById(uniqueID);
            if (!ph) return;
            // Re-measure: the original iframe is detached by now (the
            // observer removed it after we returned), so probe the
            // ancestor chain again starting from the placeholder's own
            // parent — same chain that staged the iframe.
            var pw = 0;
            var ph2 = ph.parentElement;
            var hops2 = 0;
            while (ph2 && hops2 < 4 && (pw === 0)) {
                if (ph2.offsetWidth > 0)  pw = ph2.offsetWidth;
                ph2 = ph2.parentElement;
                hops2++;
            }
            if (pw > 0 && !ph.style.width)  ph.style.width  = `${pw}px`;
        });
    }

    var innerTextElement = document.querySelector(
        `#${uniqueID} .video-placeholder-text-normal`
    );
    if (innerTextElement) innerTextElement.classList.add('faz-hidden');
    var youtubeID = _fazGetYoutubeID(htmlElm.getAttribute('src') || htmlElm.getAttribute('data-faz-src') || htmlElm.src || '');
    if (!youtubeID) {
        _fazSetPlaceHolder(addedNode);
        return;
    }
    addedNode.classList.replace(
        "video-placeholder-normal",
        "video-placeholder-youtube"
    );
    if (innerTextElement) {
        innerTextElement.classList.replace(
            "video-placeholder-text-normal",
            "video-placeholder-text-youtube"
        );
    }
    _fazSetPlaceHolder(addedNode);
}
function _fazGetYoutubeID(src) {
    const match = src.match(
        /^.*(youtu\.be\/|v\/|u\/\w\/|embed\/|watch\?v=|\&v=)([^#\&\?]*).*/
    );
    if (match && Array.isArray(match) && match[2] && match[2].length === 11)
        return match[2];
    return false;
}

/** Placeholders that already carry the reopen listener (see _fazSetPlaceHolder()). */
var _fazPlaceholderReopenBound = typeof WeakSet === 'function'
    ? new WeakSet()
    : { has: function (el) { return !!el._fazReopenBound; }, add: function (el) { el._fazReopenBound = true; } };

function _fazSetPlaceHolder(container) {
    const status = _fazStore._bannerConfig.config.videoPlaceholder.status;
    const styles = _fazStore._bannerConfig.config.videoPlaceholder.styles;
    if (!status) return;
    const root = (container && typeof container.querySelectorAll === 'function') ? container : document;
    const placeHolders = root.querySelectorAll(
        `[data-faz-tag="placeholder-title"]`
    );
    if (placeHolders.length < 1) return;
    Array.from(placeHolders).forEach((placeHolder) => {
        placeHolder.classList.remove('faz-hidden');
        // _fazSetPlaceHolder() runs on every banner render, and a language
        // swap renders again; the placeholders live in the page content, not
        // in the banner, so they would collect one more listener each time
        // and a click would reopen the UI once per render.
        if (!_fazPlaceholderReopenBound.has(placeHolder)) {
            _fazPlaceholderReopenBound.add(placeHolder);
            placeHolder.addEventListener("click", () => {
                if (_fazRef._fazGetFromStore("action")) _revisitFazConsent(placeHolder);
            });
        }
        for (const style in styles) {
            if (!styles[style]) continue;
            placeHolder.style[style] = styles[style];
        }
    });
}
function _fazAddRtlClass() {
    if (!_fazStore._rtl) return;
    const rtlElements = ['notice', 'detail', 'optout-popup', 'revisit-consent', 'video-placeholder']
    rtlElements.forEach(function (item) {
        var el = _fazGetElementByTag(item);
        if (el) el.classList.add('faz-rtl');
    });
}

function _fazSetFocus(tagName) {
    const element = _fazGetElementByTag(tagName);
    if (!element) return;
    element.focus();
}

function _fazUpdateConsentId() {
    var anchor = document.querySelector('[data-faz-tag="detail-powered-by"]');
    var detail = document.querySelector('[data-faz-tag="detail"]');
    var body = detail && (detail.querySelector('.faz-preference-body-wrapper') || detail);
    var parent = body || (anchor && anchor.parentNode);
    var line = document.querySelector('[data-faz-tag="detail-consent-id"]');
    if (!line && parent) {
        line = document.createElement('label');
        line.setAttribute('data-faz-tag', 'detail-consent-id');
        var label = document.createElement('span');
        label.textContent = (_fazStore._i18n || {}).consent_id || 'Consent ID';
        var input = document.createElement('input');
        input.type = 'text';
        input.readOnly = true;
        input.addEventListener('click', function () { input.select(); });
        line.appendChild(label);
        line.appendChild(input);
        if (body) body.appendChild(line);
        else parent.insertBefore(line, anchor);
    }
    if (!line) return;
    var id = _fazRef._fazGetFromStore('consentid');
    line.hidden = !id;
    var field = line.querySelector('input');
    if (field) field.value = id;
}
function _fazSetPoweredBy() {
    _fazUpdateConsentId();
    // Layout handled via CSS: [data-faz-tag="detail-powered-by"], [data-faz-tag="optout-powered-by"] { display: flex; justify-content: flex-end; align-items: center; }
}
// Delegate clicks on .faz-consent-trigger elements (consent block, shortcodes):
// they reopen the banner, unlike [faz_cookie_settings], which opens the
// preference centre. Idempotent, because _fazInit() binds it before waiting
// for the page-language request (#424), so a click during that wait is queued
// by _revisitFazConsent() instead of following the link's href="#".
var _fazConsentTriggersBound = false;
function _fazRegisterConsentTriggers() {
    if (_fazConsentTriggersBound || !document.body) return;
    _fazConsentTriggersBound = true;
    document.body.addEventListener("click", function (event) {
        var trigger = event.target.closest(".faz-consent-trigger");
        if (!trigger) return;
        event.preventDefault();
        _revisitFazConsent(trigger);
    });
}
function _fazWatchBannerElement() {
    document.querySelector("body").addEventListener("click", (event) => {
        const selector = ".faz-banner-element, .faz-banner-element *";
        if (
            event.target.matches
                ? event.target.matches(selector)
                : event.target.msMatchesSelector(selector)
        )
            _revisitFazConsent();
    });

    _fazRegisterConsentTriggers();

    // Delegate clicks on placeholder "Accept cookies" buttons. Prefer the
    // specific service (#134): a YouTube placeholder enables only YouTube, not
    // the entire Marketing category. Fall back to the category when no service
    // id is present (older markup / non-service blocks).
    document.querySelector("body").addEventListener("click", function (event) {
        var btn = event.target.closest("[data-faz-accept]");
        if (!btn) return;
        // Provenance: wp_kses_post keeps data-* on every post tag, so an
        // Author or Contributor can write data-faz-accept on any element and
        // turn an ordinary click into a consent grant (and, under GPC, a GPC
        // exception). Only the server-built placeholder button carries the
        // response-local key (the same per-response secret that proves srcdoc
        // parks), which post content saved earlier cannot know.
        //
        // A placeholder built by a DIFFERENT response carries a different key:
        // content loaded later over AJAX (infinite scroll, "load more", AJAX
        // pagination) runs the_content in its own request, and a page cached
        // before the key existed has none. Granting from such a button would
        // reopen the hole above, and ignoring the click left a dead "Accept"
        // button. Open the preference center instead: the visitor consents in
        // FAZ's own dialog, so a forged button can only ever show it.
        if (!_fazStore._srcdocKey || btn.getAttribute("data-faz-accept-key") !== _fazStore._srcdocKey) {
            event.preventDefault();
            _revisitFazConsent();
            return;
        }
        var cat = btn.getAttribute("data-faz-accept");
        var serviceId = btn.getAttribute("data-faz-accept-service");
        if (
            _fazClickOpensServiceOnly(serviceId, cat) &&
            typeof window._fazAcceptService === "function"
        ) {
            // Trust the placeholder's provider id even when it is absent from the
            // scanner-detected _services list (block-first site): accept ONLY this
            // service, never the whole category. The server enforces the resulting
            // svc.<id>:yes for any real Known_Providers embed. #134/#146.
            _fazEmbedGrantFromPlaceholder = true;
            try {
                window._fazAcceptService(serviceId, cat, true);
            } finally {
                _fazEmbedGrantFromPlaceholder = false;
            }
            return;
        }
        if (cat && typeof window._fazAcceptCategory === "function") {
            window._fazAcceptCategory(cat);
        }
    });
}

function _fazRemoveAllDeadCookies() {
    // When per-service (svc.*) or per-cookie (ck.*) consent is on, a cookie can
    // be denied INSIDE a category the visitor otherwise accepted. The
    // category-only gate below would skip those accepted categories and leave
    // the individually-revoked cookie in place (it survived "save" client-side
    // even though the server shredder removes it on the next request). Run the
    // sweep over EVERY category in granular mode: _fazRemoveDeadCookies applies
    // explicit ck.* > svc.* decisions and falls back to category consent, so an
    // accepted category with no override is a no-op while an explicit
    // svc.<id>:no / ck.<svc>.<cookie>:no inside it gets shredded. #135 / #134/#146.
    var _fazGranularConsent = _fazStore._perCookieConsent || _fazStore._perServiceConsent;
    for (const category of _fazStore._categories) {
        if (_fazGranularConsent || _fazRef._fazGetFromStore(category.slug) !== "yes")
            _fazRemoveDeadCookies(category);
    }
}

/**
 * Clear the opt-out success countdown timers (interval + auto-close timeout).
 *
 * @return {void}
 */
function _fazClearOptoutSuccessTimers() {
    if ( _fazStore._optoutSuccessCountdownInterval ) {
        clearInterval( _fazStore._optoutSuccessCountdownInterval );
        _fazStore._optoutSuccessCountdownInterval = null;
    }
    if ( _fazStore._optoutSuccessAutoCloseTimer ) {
        clearTimeout( _fazStore._optoutSuccessAutoCloseTimer );
        _fazStore._optoutSuccessAutoCloseTimer = null;
    }
}

/**
 * Is the opt-out success message currently visible?
 *
 * @return {boolean}
 */
function _fazIsOptoutSuccessVisible() {
    const el = _fazGetElementByTag( "optout-success" );
    return !!( el && !el.classList.contains( "faz-hide" ) );
}

/**
 * Tear down the banner once the opt-out countdown completes (or is skipped).
 *
 * @return {void}
 */
function _fazDismissOptoutSuccessCountdown() {
    _fazRemoveBanner();
    _fazHidePreferenceCenter();
    _fazAfterConsent();
}

/**
 * Show the opt-out success UI after a confirmed opt-out: hide the action
 * buttons, reveal the success message, disable the opt-out controls, run a
 * countdown in the subtext, then auto-dismiss the banner. The message is
 * announced via aria-live="polite" and focused so assistive tech reports that
 * the opt-out was recorded (WCAG 2.2 SC 4.1.3).
 *
 * @return {void}
 */
function _fazShowOptoutSuccessMessage() {
    _fazClearOptoutSuccessTimers();

    const buttonWrapper = _fazGetElementByTag( "optout-buttons" );
    const successMessage = _fazGetElementByTag( "optout-success" );
    const countdownElement = _fazGetElementByTag( "optout-success-subtext" );
    const ccpaCheckbox = document.getElementById( "fazCCPAOptOut" );

    // Banners saved before this feature shipped have no success element — fall
    // back to the immediate dismiss so the opt-out still completes cleanly.
    if ( ! buttonWrapper || ! successMessage ) {
        _fazDismissOptoutSuccessCountdown();
        return;
    }

    buttonWrapper.style.display = "none";
    // Declare the live region BEFORE revealing the message so assistive tech
    // treats the headline as a fresh polite announcement (the element ships
    // role="status"; this reinforces it for combos that key off aria-live).
    // The countdown subtext is aria-hidden in the template so its per-second
    // updates don't flood the screen-reader queue.
    successMessage.setAttribute( "aria-live", "polite" );
    successMessage.classList.remove( "faz-hide" );
    successMessage.focus();
    if ( ccpaCheckbox ) ccpaCheckbox.disabled = true;
    _fazClassAdd( "=optout-option", "faz-disabled", false );

    const countdownTimerEl =
        ( countdownElement && countdownElement.querySelector( "#fazCountdownTimer" ) ) ||
        document.getElementById( "fazCountdownTimer" );

    // Localized countdown subtext. _fazTranslate falls back to the English
    // literal only when no translation is available at all, which is the same
    // behaviour every other visitor-facing string in this file already has.
    function _fazOptoutCountdownText( seconds ) {
        var tmpl = _fazTranslate( 'optout_autoclose_countdown', 'Banner closes automatically in %d s...' );
        return String( tmpl ).replace( /%d|\d+/, String( seconds ) );
    }

    let timeRemaining = _FAZ_OPTOUT_SUCCESS_SECONDS;
    // When the subtext has no countdown <span> (e.g. kses stripped the id),
    // memo its text once so we can swap the digit in place each tick.
    if ( countdownElement && ! countdownTimerEl && ! _fazStore._optoutSuccessSubtextTemplate ) {
        // The fallback goes through the localized payload: hardcoding English
        // here put "Banner closes automatically in 15 s..." under an Italian
        // success message whenever the template's subtext arrived empty.
        _fazStore._optoutSuccessSubtextTemplate =
            countdownElement.textContent ||
            _fazOptoutCountdownText( _FAZ_OPTOUT_SUCCESS_SECONDS );
    }
    const template = _fazStore._optoutSuccessSubtextTemplate;
    const hasDigit = template && /\d+/.test( template );
    const updateSubtext = function () {
        if ( ! countdownElement ) return;
        if ( countdownTimerEl ) {
            countdownTimerEl.textContent = String( timeRemaining );
            return;
        }
        countdownElement.textContent = hasDigit
            ? template.replace( /\d+/, String( timeRemaining ) )
            : _fazOptoutCountdownText( timeRemaining );
    };
    updateSubtext();

    _fazStore._optoutSuccessCountdownInterval = setInterval( function () {
        timeRemaining -= 1;
        if ( timeRemaining >= 0 ) updateSubtext();
    }, 1000 );

    _fazStore._optoutSuccessAutoCloseTimer = setTimeout(
        _fazDismissOptoutSuccessCountdown,
        _FAZ_OPTOUT_SUCCESS_DISMISS_MS
    );
}

/**
 * Reset the opt-out success UI (timers, visibility, checkbox, subtext) so a
 * re-opened popup starts clean. Called from _fazHidePreferenceCenter().
 *
 * @return {void}
 */
function _fazResetOptoutSuccessMessage() {
    _fazClearOptoutSuccessTimers();

    const buttonWrapper = _fazGetElementByTag( "optout-buttons" );
    const successMessage = _fazGetElementByTag( "optout-success" );
    const countdownElement = _fazGetElementByTag( "optout-success-subtext" );
    const ccpaCheckbox = document.getElementById( "fazCCPAOptOut" );

    if ( buttonWrapper ) buttonWrapper.style.display = "";
    if ( successMessage ) successMessage.classList.add( "faz-hide" );
    // A GPC signal keeps the box locked: re-opening the popup must not hand
    // back a control the note says cannot be changed.
    if ( ccpaCheckbox ) ccpaCheckbox.disabled = _fazGpcLocksOptOut();
    if ( ! _fazGpcLocksOptOut() ) _fazClassRemove( "=optout-option", "faz-disabled", false );

    const resetTimerEl =
        ( countdownElement && countdownElement.querySelector( "#fazCountdownTimer" ) ) ||
        document.getElementById( "fazCountdownTimer" );
    if ( resetTimerEl ) {
        resetTimerEl.textContent = "";
    } else if ( countdownElement && _fazStore._optoutSuccessSubtextTemplate ) {
        countdownElement.textContent = _fazStore._optoutSuccessSubtextTemplate;
    }
    // Drop the memoised template after restoring it, so a later show (e.g. after
    // a frontend language switch re-renders the banner with new copy) re-reads
    // the current subtext instead of replaying the previous language's string.
    _fazStore._optoutSuccessSubtextTemplate = "";
}

/**
 * Click handler factory for the opt-out "confirm" button.
 *
 * For a CCPA banner where the visitor has opted out, persist consent WITHOUT
 * closing the popup (so the success message can show), then run the success +
 * countdown UI. Every other case falls through to the normal save/close path.
 *
 * Persists with choice "custom" — the same value the pre-feature wiring used
 * (`_fazAcceptReject()` defaults `option` to "custom"). The default "all" would
 * grant every IAB TCF vendor consent on an opt-out and fire the
 * fazcookie_consent_update event with action:"all" instead of "custom".
 *
 * The opt-out is passed as an UNGATED accept (second arg `true`): a "Do Not
 * Sell" opt-out is a withdrawal/rejection of sale and must never sit behind the
 * age gate — gating a rejection would be unlawful and a dark pattern. So this
 * path never returns false for age reasons; the `=== false` guard remains only
 * as defence-in-depth (e.g. a future gate on a different axis) so the success
 * message is never shown without consent actually being recorded.
 *
 * @return {Function}
 */
function _fazHandleOptoutConfirm() {
    return function () {
        // No law gate: under the "Both" (gdpr_ccpa) encoding the banner's law
        // is 'gdpr' but this confirm button only exists inside the opt-out
        // popup, and a ticked Do-Not-Sell box is an opt-out under either
        // encoding. Gating on law === "ccpa" sent the 'both' case through the
        // ordinary (age-gateable) save path, where the revocation was lost.
        if ( ! _fazFindCheckBoxValue() ) {
            _fazAcceptReject()();
            return;
        }
        if ( _fazAcceptCookies( "custom", true ) === false ) {
            return;
        }
        // It speaks of an Accept All this answer has just replaced.
        _fazCloseGpcNotice();
        _fazShowOptoutSuccessMessage();
    };
}

/**
 * Close handler for the opt-out popup: if the success message is showing, treat
 * the close as "dismiss the countdown now" (consent already saved); otherwise
 * hide the popup normally.
 *
 * @return {void}
 */
function _fazHandleOptoutPopupClose() {
    if ( _fazIsOptoutSuccessVisible() ) {
        _fazRef._fazSetInStore( "action", "yes" );
        _fazDismissOptoutSuccessCountdown();
        return;
    }
    _fazHidePreferenceCenter();
}

/**
 * Whether a Global Privacy Control signal is binding on the opt-out popup.
 *
 * Not in preview, where the signal is not honoured either (see
 * _fazAcceptCookies), so the admin still sees the note and a working box.
 *
 * @returns {boolean}
 */
function _fazGpcLocksOptOut() {
    return !_fazPreviewEnabled() && _fazGpcActive();
}

/**
 * Whether a CCPA opt-out is the visitor's own, not one GPC put in the box.
 *
 * Under GPC the box is ticked and locked, and a save records it as consent:yes
 * like a Do Not Sell. "__scope.saleOptOut" tells the two apart: "gpc" for the
 * signal, "yes" for the visitor. A record without it that says consent:yes
 * predates the key and counts as the visitor's.
 *
 * @param {boolean} gpcActive Whether the signal is binding.
 * @param {boolean} boxValue  Value of the opt-out box.
 * @returns {boolean}
 */
function _fazIsOwnCcpaOptOut(gpcActive, boxValue) {
    if (!gpcActive) return !!boxValue;
    const origin = _fazRef._fazGetFromStore("__scope.saleOptOut");
    return origin === "yes" || (origin !== "gpc" && _fazRef._fazGetFromStore("consent") === "yes");
}

function _fazSavedOptOutChecked() {
    const key = _fazGetLaw() === "ccpa" ? "consent" : "__scope.saleOptOut";
    return _fazGpcLocksOptOut() || (!_fazPreviewEnabled() && _fazDnsmpiCookieActive()) ||
        _fazRef._fazGetFromStore(key) === "yes";
}

function _fazSetCCPAOptions() {
    // The GPC note says a signal WAS detected. The template always renders it
    // and the page may come from a cache, so only the browser knows whether the
    // signal is there: drop the note when it is not, instead of telling the
    // visitor something untrue, and keep it wherever the lock below applies.
    const gpcLocked = _fazGpcLocksOptOut();
    if (!gpcLocked && !_fazPreviewEnabled()) {
        document.querySelectorAll('[data-faz-tag="optout-gpc-option"]').forEach(function (note) {
            note.remove();
        });
    }
    var optOption = _fazStore._bannerConfig && _fazStore._bannerConfig.config && _fazStore._bannerConfig.config.optOption;
    if (!optOption) return;
    const toggle = optOption.toggle;
    if (gpcLocked) _fazClassAdd("=optout-option", "faz-disabled", false);
    else _fazClassRemove("=optout-option", "faz-disabled", false);
    const toggleDataCode = _fazStore._shortCodes.find(
        (code) => code.key === "faz_optout_toggle_label"
    );
    const optOutTitle = _fazStore._shortCodes.find(
        (code) => code.key === "faz_optout_option_title"
    );
    if (!toggleDataCode || !optOutTitle) return;
    const formattedLabel = toggleDataCode.content.replace(
        `[faz_optout_option_title]`,
        optOutTitle.content
    );
    // With GPC the opt-out is already in force (_fazApplyGpcOptOut), but the
    // signal records it as consent:no, so reading the key alone showed an
    // unticked box that the visitor could flip to no effect. Show the opt-out
    // that applies and lock it, as the GPC note promises.
    const checked = _fazSavedOptOutChecked();
    _fazSetCheckBoxInfo(
        document.getElementById(`fazCCPAOptOut`),
        formattedLabel,
        {
            checked,
            disabled: gpcLocked,
            addListeners: true,
        },
        true
    );
}
function _fazSetCheckBoxInfo(
    boxElem,
    formattedLabel,
    { checked, disabled, addListeners },
    isCCPA = false
) {
    if (!boxElem) return;
    if (isCCPA && addListeners)
        _fazAttachListener("=optout-option-title", () => boxElem.click());
    boxElem.checked = checked;
    boxElem.disabled = disabled;
    _fazSetCheckBoxAriaLabel(boxElem, checked, formattedLabel, isCCPA);
    if (!addListeners) return;
    boxElem.addEventListener("change", ({ currentTarget: elem }) => {
        const isChecked = elem.checked;
        _fazSetCheckBoxAriaLabel(boxElem, isChecked, formattedLabel, isCCPA);
    });
}

window.revisitFazConsent = () => _revisitFazConsent();

/**
 * Render per-service toggles inside each category accordion (if per-service consent enabled).
 */
function _fazRenderServiceToggles() {
    if (!_fazStore._perServiceConsent) return;
    // Populate `_services` from the providers present on this page — server-
    // rendered placeholders (data-faz-service) and already-blocked embeds —
    // before rendering toggles, so a toggle appears for every such provider
    // without dumping the whole catalogue. Embeds that go live at runtime are
    // handled separately (see _fazSyncPresentServicesData's JSDoc). #134/#146.
    _fazSyncPresentServicesData();
    // Register the category->service sync listeners BEFORE the no-services
    // early return below. On a block-first site the first render has zero
    // services, but _fazInjectServiceToggle() can add one later (a runtime-
    // blocked embed). If the listeners were gated on this render having
    // services, a category rejection would never deselect that late-injected
    // svc.<id> toggle, letting service consent override the category revocation
    // (#134/#146). _fazBindServiceCategorySync is idempotent.
    if (Array.isArray(_fazStore._categories)) {
        _fazStore._categories.forEach(_fazBindServiceCategorySync);
    }
    if (!Array.isArray(_fazStore._services) || !_fazStore._services.length) return;

    if (_fazStore._perCookieConsent) _fazInjectCookieToggleStyles();

    _fazStore._categories.forEach(function(category) {
        if (category.isNecessary || category.slug === 'necessary') return;

        // Find the accordion body for this category.
        var accordionEl = document.getElementById('fazDetailCategory' + category.slug);
        if (!accordionEl) return;
        var accordionBody = accordionEl.querySelector('.faz-accordion-body');
        if (!accordionBody) return;

        // Get services for this category.
        var categoryServices = _fazStore._services.filter(function(s) { return s.category === category.slug; });
        if (!categoryServices.length) return;

        // Create service toggles container. aria-live="polite" so a provider
        // revealed AFTER this render (a below-the-fold embed scrolled into view,
        // a dynamically-injected one blocked) — appended to this same list by
        // _fazInjectServiceToggle — is announced to screen-reader users. This
        // first render runs with the modal closed, so it never spams on open.
        var serviceList = document.createElement('div');
        serviceList.className = 'faz-service-list';
        serviceList.setAttribute('data-faz-category', category.slug);
        serviceList.setAttribute('aria-live', 'polite');
        // aria-atomic so a runtime-revealed row is announced in full (label +
        // state), not just the changed text node. #134/#146 (F021).
        serviceList.setAttribute('aria-atomic', 'true');

        var serviceTitle = document.createElement('div');
        serviceTitle.classList.add('faz-service-list-title');
        serviceTitle.textContent = _fazTranslate('services', 'Services');
        serviceList.appendChild(serviceTitle);

        categoryServices.forEach(function(service) {
            _fazBuildServiceRow(service, serviceList);
        });

        accordionBody.appendChild(serviceList);
    });
}

/**
 * Register the "when a category toggle changes, mirror it onto all that
 * category's service (and per-cookie) toggles" listener. Extracted from
 * _fazRenderServiceToggles so it can also run for categories that had no
 * services at first render but receive one later via _fazInjectServiceToggle
 * (runtime-blocked embeds on block-first sites). Idempotent: the
 * data-faz-service-sync-bound marker prevents binding the same toggle twice
 * when called from both the full render and an incremental injection. #134/#146.
 *
 * @param {Object} category {slug,isNecessary}.
 */
function _fazBindServiceCategorySync(category) {
    if (!category || category.isNecessary || category.slug === 'necessary') return;

    ['fazSwitch', 'fazCategoryDirect'].forEach(function(prefix) {
        var catToggle = document.getElementById(prefix + category.slug);
        if (!catToggle || catToggle.getAttribute('data-faz-service-sync-bound') === '1') return;
        catToggle.setAttribute('data-faz-service-sync-bound', '1');
        catToggle.addEventListener('change', function() {
            var isChecked = catToggle.checked;
            document.querySelectorAll('.faz-service-toggle[data-category="' + _fazCssAttrValue(category.slug) + '"]')
                .forEach(function(svcToggle) {
                    svcToggle.checked = isChecked;
                });
            if (_fazStore._perCookieConsent) {
                document.querySelectorAll('.faz-cookie-toggle[data-category="' + _fazCssAttrValue(category.slug) + '"]')
                    .forEach(function(ckToggle) {
                        ckToggle.checked = isChecked;
                    });
            }
        });
    });
}

/**
 * Build one service row (+ its nested per-cookie toggles) and append it to the
 * given .faz-service-list container. Extracted from _fazRenderServiceToggles so
 * the same row markup can be injected incrementally when a provider is blocked
 * at runtime (see _fazInjectServiceToggle). #134/#146.
 *
 * @param {Object} service     {id,label,category,cookies,third_party}.
 * @param {Element} serviceList The .faz-service-list to append into.
 */
function _fazBuildServiceRow(service, serviceList) {
    if (!service || !service.id || !serviceList) return;

    var row = document.createElement('div');
    row.classList.add('faz-service-row');

    var label = document.createElement('span');
    label.classList.add('faz-service-row-label');
    label.textContent = service.label;
    row.appendChild(label);

    // Toggle switch (same visual structure as category toggles).
    var switchWrap = document.createElement('div');
    switchWrap.classList.add('faz-switch');

    var checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.className = 'faz-service-toggle';
    checkbox.setAttribute('data-service', service.id);
    checkbox.setAttribute('data-category', service.category);
    checkbox.setAttribute('aria-label', _fazTranslate('service_consent_label', 'Service consent') + ': ' + service.label);

    // Determine checked state: explicit service consent > category consent.
    var svcConsent = _fazRef._fazGetFromStore('svc.' + service.id);
    var catConsent = _fazRef._fazGetFromStore(service.category);
    checkbox.checked = svcConsent ? svcConsent === 'yes' : catConsent === 'yes';

    checkbox.addEventListener('change', function() {
        // When a service is unchecked but category is checked, keep the category
        // on — individual service opt-out within an accepted category.
        // Flipping a service mirrors to its per-cookie toggles so the
        // nested rows stay coherent with the service they belong to.
        if (_fazStore._perCookieConsent) {
            var on = checkbox.checked;
            document.querySelectorAll('.faz-cookie-toggle[data-service="' + _fazCssAttrValue(service.id) + '"]')
                .forEach(function(ckToggle) { ckToggle.checked = on; });
        }
    });

    switchWrap.appendChild(checkbox);
    row.appendChild(switchWrap);
    serviceList.appendChild(row);

    // Per-cookie toggles nested under the service (issue #135). Rendered
    // only when the admin enabled per-cookie consent AND the service
    // declares cookies. Enforcement is by cookie shredding — see
    // _fazCleanupRevokedCookies — since the service script, not the
    // individual cookie, is what gets gated.
    if (_fazStore._perCookieConsent && Array.isArray(service.cookies) && service.cookies.length) {
        var cookieList = document.createElement('div');
        cookieList.className = 'faz-cookie-list';
        cookieList.setAttribute('data-faz-service', service.id);

        // Embedded third-party widgets (YouTube, Vimeo, Maps, social…) set their
        // cookies on the EMBED's own domain, which the first-party shredder
        // (document.cookie on this site's root domain) can never delete. Their
        // per-cookie toggles are therefore enforced by allowing/blocking the
        // whole embed, not by deleting individual cookies — say so rather than
        // implying a granular control the browser's same-origin rules forbid.
        var ckNoteId = 'faz-ck-note-' + service.id;
        if (service.third_party) {
            var ckNote = document.createElement('p');
            ckNote.className = 'faz-cookie-list-note';
            ckNote.id = ckNoteId;
            ckNote.setAttribute('data-faz-service', service.id);
            ckNote.textContent = _fazTranslate(
                'third_party_cookie_note',
                'These cookies are set by the embedded service on its own domain and are controlled by allowing or blocking the embed above — they cannot be removed individually.'
            );
            cookieList.appendChild(ckNote);
        }

        service.cookies.forEach(function(cookieName, idx) {
            var cRow = document.createElement('div');
            cRow.classList.add('faz-cookie-row');

            var cLabel = document.createElement('span');
            cLabel.classList.add('faz-cookie-row-label');
            cLabel.textContent = cookieName;
            cRow.appendChild(cLabel);

            var cSwitchWrap = document.createElement('div');
            cSwitchWrap.classList.add('faz-switch');

            var cBox = document.createElement('input');
            cBox.type = 'checkbox';
            cBox.className = 'faz-cookie-toggle';
            cBox.setAttribute('data-cookie-index', String(idx));
            cBox.setAttribute('data-cookie-name', cookieName);
            cBox.setAttribute('data-service', service.id);
            cBox.setAttribute('data-category', service.category);
            cBox.setAttribute('aria-label', _fazTranslate('cookie_consent_label', 'Cookie consent') + ': ' + cookieName);
            cBox.checked = _fazCookieEffectiveConsent(service.id, service.category, cookieName) === 'yes';
            // Third-party embed: the cookie lives on the embed's domain and the
            // first-party shredder can't delete it, so a per-cookie toggle can't
            // enforce anything — only the service-level block does. Disable it
            // (it still reflects the service's state) so the control isn't a
            // false affordance; the note above explains why. The service toggle
            // stays interactive.
            if (service.third_party) {
                cBox.disabled = true;
                cBox.setAttribute('aria-disabled', 'true');
                cBox.setAttribute('aria-describedby', ckNoteId);
                cRow.classList.add('faz-cookie-row--locked');
            }

            cSwitchWrap.appendChild(cBox);
            cRow.appendChild(cSwitchWrap);
            cookieList.appendChild(cRow);
        });

        serviceList.appendChild(cookieList);
    }
}

/**
 * Resolve the service id of a blocked embed. Prefers the server-verified
 * data-faz-service attribute; otherwise matches the cleaned target URL against
 * _providersToBlock (whose entries carry .service when per-service is on). #134/#146.
 *
 * @param {string} target      Cleaned hostname+path of the blocked resource.
 * @param {string} nodeService data-faz-service attribute value (may be empty).
 * @return {string} Service id, or "". A non-empty nodeService is returned
 *   verbatim; it is only ever used as a _serviceCatalogue whitelist key (an
 *   unknown value simply fails to resolve) and is sanitize_key'd server-side.
 */
function _fazResolveServiceId(target, nodeService) {
    if (nodeService) return nodeService;
    var matches = _fazMatchingProviders(target);
    for (var i = 0; i < matches.length; i++) {
        if (matches[i] && matches[i].service) return matches[i].service;
    }
    return "";
}

/**
 * Fold a present (blocked) provider into the visible per-service list, looking
 * up its label/cookies in the server-shipped _serviceCatalogue, then inject its
 * toggle if the preference center is already built. Idempotent: a service
 * already in _services (scanner-detected or previously revealed) is skipped.
 * Presentation-only — enforcement already covers the broad enforceable set. #134/#146.
 *
 * @param {string} serviceId Sanitised service id.
 */
function _fazRevealService(serviceId) {
    if (!serviceId || !_fazStore._perServiceConsent) return;
    var catalogue = _fazStore._serviceCatalogue;
    if (!catalogue || typeof catalogue !== 'object') return;
    if (!Array.isArray(_fazStore._services)) _fazStore._services = [];
    if (_fazStore._services.some(function(s) { return s && s.id === serviceId; })) return;
    var entry = catalogue[serviceId];
    if (!entry || !entry.id || !entry.category) return;
    var service = {
        id: entry.id,
        label: entry.label || entry.id,
        category: entry.category,
        cookies: Array.isArray(entry.cookies) ? entry.cookies.slice() : [],
        third_party: !!entry.third_party
    };
    _fazStore._services.push(service);
    _fazInjectServiceToggle(service);
}

/**
 * Inject a single service's toggle into an already-rendered preference center.
 * No-op when the category accordion isn't built yet (a later full render of
 * _fazRenderServiceToggles picks the service up from _services) or when its
 * toggle already exists. #134/#146.
 *
 * @param {Object} service {id,label,category,cookies,third_party}.
 */
function _fazInjectServiceToggle(service) {
    if (!service || !service.id || !service.category) return;
    var accordionEl = document.getElementById('fazDetailCategory' + service.category);
    if (!accordionEl) return;
    var accordionBody = accordionEl.querySelector('.faz-accordion-body');
    if (!accordionBody) return;
    if (accordionBody.querySelector('.faz-service-toggle[data-service="' + _fazCssAttrValue(service.id) + '"]')) return;

    if (_fazStore._perCookieConsent) _fazInjectCookieToggleStyles();

    var serviceList = accordionBody.querySelector('.faz-service-list[data-faz-category="' + _fazCssAttrValue(service.category) + '"]');
    if (!serviceList) {
        serviceList = document.createElement('div');
        serviceList.className = 'faz-service-list';
        serviceList.setAttribute('data-faz-category', service.category);
        // Announce rows appended at runtime: a provider revealed while the
        // preference center is already open (a below-the-fold embed scrolled
        // into view, a dynamically-injected one blocked) must be perceivable to
        // screen-reader users, who otherwise never hear the new toggle. The
        // first full render happens with the modal closed, so polite does not
        // spam an opening visitor.
        serviceList.setAttribute('aria-live', 'polite');
        // aria-atomic so a runtime-revealed row is announced in full (label +
        // state), not just the changed text node. #134/#146 (F021).
        serviceList.setAttribute('aria-atomic', 'true');
        var serviceTitle = document.createElement('div');
        serviceTitle.classList.add('faz-service-list-title');
        serviceTitle.textContent = _fazTranslate('services', 'Services');
        serviceList.appendChild(serviceTitle);
        accordionBody.appendChild(serviceList);
    }
    _fazBuildServiceRow(service, serviceList);

    // Bind the category->service sync for this category in case the full render
    // bailed early (no services at first paint) and never registered it — else
    // rejecting the category would not deselect this just-injected toggle.
    // Idempotent via data-faz-service-sync-bound. #134/#146.
    _fazBindServiceCategorySync({ slug: service.category });
}

/**
 * Sync the visible service list with providers actually blocked on the page so
 * a block-first site shows toggles even with no scanner-detected cookie. Two
 * passes, both data-only (no DOM injection — the caller renders):
 *   1. data-faz-service markers the blocker leaves on server-rendered
 *      placeholders / blocked iframes.
 *   2. lazy/deferred embeds whose real URL sits in data-src/data-lazy-src/…
 *      (never a live <iframe src>, so the MutationObserver never fired on
 *      them), resolved to their provider via _providersToBlock.
 * Embeds that DO go live at runtime are handled separately at block time by the
 * MutationObserver via _fazRevealService. #134/#146.
 */
function _fazSyncPresentServicesData() {
    if (!_fazStore._perServiceConsent) return;
    var catalogue = _fazStore._serviceCatalogue;
    if (!catalogue || typeof catalogue !== 'object') return;
    if (!Array.isArray(_fazStore._services)) _fazStore._services = [];

    var seen = {};
    function addService(id) {
        if (!id || seen[id]) return;
        seen[id] = true;
        if (_fazStore._services.some(function(s) { return s && s.id === id; })) return;
        var entry = catalogue[id];
        if (!entry || !entry.id || !entry.category) return;
        _fazStore._services.push({
            id: entry.id,
            label: entry.label || entry.id,
            category: entry.category,
            cookies: Array.isArray(entry.cookies) ? entry.cookies.slice() : [],
            third_party: !!entry.third_party
        });
    }

    // 1) Server-rendered placeholders + already-blocked nodes carry the resolved id.
    document.querySelectorAll('[data-faz-service]').forEach(function(el) {
        addService(el.getAttribute('data-faz-service'));
    });

    // 2) Lazy/deferred embeds: a lazy-loader keeps the real URL in a data-*
    // attribute until the element scrolls into view, so it's not yet a live
    // <iframe src> and the MutationObserver hasn't fired. Resolve those URLs to
    // their provider now, so a below-the-fold YouTube/Vimeo is controllable from
    // the preference center BEFORE the visitor scrolls. Matched against the same
    // _providersToBlock set used for enforcement, so no false toggles. #134/#146.
    var lazyAttrs = ['data-src', 'data-lazy-src', 'data-lazy', 'data-litespeed-src', 'data-ll-src', 'data-orig-src'];
    document.querySelectorAll('iframe[data-src],iframe[data-lazy-src],iframe[data-lazy],iframe[data-litespeed-src],iframe[data-ll-src],iframe[data-orig-src]').forEach(function(el) {
        for (var a = 0; a < lazyAttrs.length; a++) {
            var url = el.getAttribute(lazyAttrs[a]);
            if (!url) continue;
            var matches = _fazMatchingProviders(url);
            for (var i = 0; i < matches.length; i++) {
                if (matches[i] && matches[i].service) addService(matches[i].service);
            }
        }
    });
}

/**
 * Update per-service toggle states from the consent store (e.g., on revisit).
 */
function _fazUpdateServiceToggleStates() {
    if (!_fazStore._perServiceConsent || !_fazStore._services) return;

    document.querySelectorAll('.faz-service-toggle').forEach(function(toggle) {
        var serviceId = toggle.getAttribute('data-service');
        var category = toggle.getAttribute('data-category');
        var svcConsent = _fazRef._fazGetFromStore('svc.' + serviceId);
        var catConsent = _fazRef._fazGetFromStore(category);
        var isChecked = svcConsent ? svcConsent === 'yes' : catConsent === 'yes';
        toggle.checked = isChecked;
    });

    if (_fazStore._perCookieConsent) {
        document.querySelectorAll('.faz-cookie-toggle').forEach(function(toggle) {
            var serviceId = toggle.getAttribute('data-service');
            var category = toggle.getAttribute('data-category');
            var cookieName = toggle.getAttribute('data-cookie-name');
            toggle.checked = _fazCookieEffectiveConsent(serviceId, category, cookieName) === 'yes';
        });
    }
}

/**
 * Inject the per-cookie toggle stylesheet once. The base banner CSS lives in the
 * cached banner template; keeping these few nested-list rules here avoids
 * coupling an optional sub-feature to the template-regeneration pipeline.
 *
 * @return {void}
 */
function _fazInjectCookieToggleStyles() {
    if (document.getElementById('faz-cookie-toggle-styles')) return;
    var style = document.createElement('style');
    style.id = 'faz-cookie-toggle-styles';
    style.textContent =
        '.faz-cookie-list{margin:2px 0 8px 14px;padding-left:10px;border-left:1px solid rgba(0,0,0,.08);}' +
        '.faz-cookie-list-note{margin:2px 0 6px;font-size:11px;line-height:1.4;color:inherit;opacity:.75;font-style:italic;}' +
        '.faz-cookie-row--locked{opacity:.6;cursor:not-allowed;}' +
        '.faz-cookie-row{display:flex;align-items:center;justify-content:space-between;padding:2px 0;}' +
        '.faz-cookie-row-label{font-size:12px;color:#666;word-break:break-all;padding-right:8px;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;}' +
        '.faz-cookie-row .faz-switch{flex-shrink:0;transform:scale(.82);transform-origin:right center;}';
    document.head.appendChild(style);
}

/**
 * Render IAB vendor section in preference center (if IAB enabled).
 */
function _fazRenderVendorSection() {
    if (!_fazStore._iabEnabled || !_fazStore._iabVendors || !_fazStore._iabVendors.length) return;

    // Insert vendor section into the scrollable body area (not the footer).
    const scrollBody = document.querySelector('.faz-preference-body-wrapper') ||
                       document.querySelector('.faz-preference-wrapper') ||
                       document.querySelector('.faz-modal');
    if (!scrollBody) return;

    // Insert after the accordion wrapper (categories), inside the scrollable area.
    const accordionWrapper = scrollBody.querySelector('.faz-accordion-wrapper') ||
                             scrollBody.querySelector('[data-faz-tag="detail-categories"]');

    const section = document.createElement('div');
    section.classList.add('faz-iab-vendors-section');
    section.classList.add('faz-iab-section');

    const heading = document.createElement('h4');
    heading.className = 'faz-preference-title';
    heading.classList.add('faz-iab-section-heading');
    heading.textContent = _fazTranslate('iab_vendor_consent', 'IAB Vendor Consent');
    section.appendChild(heading);

    const count = document.createElement('p');
    count.classList.add('faz-iab-section-count');
    count.textContent = _fazStore._iabVendors.length + ' vendor' +
        (_fazStore._iabVendors.length !== 1 ? 's' : '') + ' use your data for advertising and measurement purposes';
    section.appendChild(count);

    // Build purpose name lookup.
    const purposeNames = {};
    if (_fazStore._iabPurposes) {
        _fazStore._iabPurposes.forEach(function(p) { purposeNames[p.id] = p.name; });
    }

    // Read existing vendor consent and the Right-to-Object record.
    const existingConsent = _fazReadVendorConsent();
    const existingLI = _fazReadVendorLI();
    const liDefault = _fazLIDefaultEstablished();
    // Whether legitimate interest is still established for a purpose or a
    // vendor: the record decides when there is one; otherwise the default of
    // _fazLIDefaultEstablished() — off before any action (never pre-ticked),
    // and for an earlier choice made before the switches existed, whatever
    // that choice signalled.
    const liEstablished = function (map, id) {
        if (existingLI) return !map || map[id] !== false;
        return liDefault;
    };
    const liLabel = _fazTranslate('iab_legitimate_interest', 'Legitimate Interest');

    // Right to Object, per purpose (IAB TCF Policies, Appendix B; GDPR
    // Art. 21). Every purpose any selected vendor declares under legitimate
    // interest gets a switch; off means "I object", and tcf-cmp.js then emits
    // a negative LI signal for that purpose. Before these switches existed the
    // CMP set the LI bit for every such purpose with no visitor input at all.
    const liPurposeIds = [];
    _fazStore._iabVendors.forEach(function(vendor) {
        (vendor.legIntPurposes || []).forEach(function(pid) {
            if (liPurposeIds.indexOf(pid) === -1) liPurposeIds.push(pid);
        });
    });
    liPurposeIds.sort(function(a, b) { return a - b; });
    if (liPurposeIds.length) {
        _fazInjectIabLiStyles();
        const liBlock = document.createElement('div');
        liBlock.className = 'faz-iab-li-section';
        const liHeading = document.createElement('h4');
        liHeading.className = 'faz-preference-title faz-iab-section-heading';
        liHeading.textContent = liLabel;
        liBlock.appendChild(liHeading);
        const liNote = document.createElement('p');
        liNote.className = 'faz-iab-section-count';
        liNote.textContent = _fazTranslate('iab_legitimate_interest_note', 'Some vendors process your data on the basis of legitimate interest rather than consent. You have the right to object: switch a purpose off to object to that processing.');
        liBlock.appendChild(liNote);
        liPurposeIds.forEach(function(pid) {
            const row = document.createElement('div');
            row.className = 'faz-iab-li-row';
            const text = document.createElement('span');
            text.className = 'faz-iab-li-row-label';
            text.textContent = purposeNames[pid] || ('Purpose ' + pid);
            row.appendChild(text);
            const sw = document.createElement('div');
            sw.className = 'faz-switch';
            const liCb = document.createElement('input');
            liCb.type = 'checkbox';
            liCb.id = 'fazPurposeLISwitch' + pid;
            liCb.setAttribute('aria-label', liLabel + ': ' + (purposeNames[pid] || ('Purpose ' + pid)));
            liCb.checked = liEstablished(existingLI && existingLI.purposes, pid);
            sw.appendChild(liCb);
            row.appendChild(sw);
            liBlock.appendChild(row);
        });
        section.appendChild(liBlock);
    }

    _fazStore._iabVendors.forEach(function(vendor) {
        const accordion = document.createElement('div');
        accordion.className = 'faz-accordion';
        accordion.id = 'fazVendor' + vendor.id;

        const item = document.createElement('div');
        item.className = 'faz-accordion-item';

        // Chevron (matches category accordions).
        const chevron = document.createElement('div');
        chevron.className = 'faz-accordion-chevron';
        const chevronIcon = document.createElement('i');
        chevronIcon.className = 'faz-chevron-right';
        chevron.appendChild(chevronIcon);
        item.appendChild(chevron);

        // Header wrapper (matches category accordions).
        const headerWrapper = document.createElement('div');
        headerWrapper.className = 'faz-accordion-header-wrapper';

        const header = document.createElement('div');
        header.className = 'faz-accordion-header';

        const nameBtn = document.createElement('button');
        nameBtn.className = 'faz-accordion-btn';
        nameBtn.type = 'button';
        nameBtn.textContent = vendor.name;
        nameBtn.setAttribute('aria-label', vendor.name);
        nameBtn.setAttribute('aria-expanded', 'false');
        header.appendChild(nameBtn);

        // Toggle switch (same structure as category toggles).
        const switchWrap = document.createElement('div');
        switchWrap.className = 'faz-switch';
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.id = 'fazVendorSwitch' + vendor.id;
        cb.setAttribute('aria-label', _fazTranslate('vendor_consent_label', 'Vendor consent') + ': ' + vendor.name);
        cb.checked = existingConsent[vendor.id] === true;
        switchWrap.appendChild(cb);
        header.appendChild(switchWrap);
        headerWrapper.appendChild(header);

        // Short purpose summary (matches category description area).
        const purposeLabels = (vendor.purposes || []).map(function(pid) {
            return purposeNames[pid] || ('Purpose ' + pid);
        });
        const liLabels = (vendor.legIntPurposes || []).map(function(pid) {
            return purposeNames[pid] || ('Purpose ' + pid);
        });
        const allPurposeCount = purposeLabels.length + liLabels.length;
        if (allPurposeCount > 0) {
            const desc = document.createElement('div');
            desc.className = 'faz-accordion-header-des';
            const descP = document.createElement('p');
            descP.textContent = allPurposeCount + ' purpose' + (allPurposeCount !== 1 ? 's' : '') +
                (vendor.features && vendor.features.length ? ', ' + vendor.features.length + ' feature' + (vendor.features.length !== 1 ? 's' : '') : '');
            desc.appendChild(descP);
            headerWrapper.appendChild(desc);
        }

        item.appendChild(headerWrapper);

        // Expandable body (details on click).
        const bodyId = 'fazVendor' + vendor.id + 'Body';
        const body = document.createElement('div');
        body.className = 'faz-accordion-body';
        body.id = bodyId;
        body.classList.add('faz-iab-vendor-body');
        nameBtn.setAttribute('aria-controls', bodyId);

        let safePolicyUrl = '';
        if (vendor.policyUrl) {
            try {
                const parsedUrl = new URL(vendor.policyUrl, window.location.origin);
                if (parsedUrl.protocol === 'http:' || parsedUrl.protocol === 'https:') {
                    safePolicyUrl = parsedUrl.href;
                }
            } catch (_unused) { /* invalid URL */ }
        }
        if (safePolicyUrl) {
            const pLink = document.createElement('a');
            pLink.href = safePolicyUrl;
            pLink.target = '_blank';
            pLink.rel = 'noopener noreferrer';
            pLink.textContent = _fazTranslate('privacy_policy', 'Privacy Policy');
            pLink.classList.add('faz-iab-privacy-link');
            body.appendChild(pLink);
            body.appendChild(document.createElement('br'));
        }

        function appendDetail(parent, label, text) {
            const p = document.createElement('p');
            p.classList.add('faz-iab-detail');
            const b = document.createElement('strong');
            b.textContent = label + ': ';
            p.appendChild(b);
            p.appendChild(document.createTextNode(text));
            parent.appendChild(p);
        }
        if (purposeLabels.length) appendDetail(body, _fazTranslate('iab_consent', 'Consent'), purposeLabels.join(', '));
        if (liLabels.length) {
            appendDetail(body, liLabel, liLabels.join(', '));
            // Right to Object, per vendor. Off = "I object to this vendor's
            // legitimate-interest processing". Switching the vendor's consent
            // off also objects: nobody who turned a vendor off meant "but keep
            // processing my data under legitimate interest", and the save path
            // enforces the same rule whatever this switch says.
            _fazInjectIabLiStyles();
            const vendorLiRow = document.createElement('div');
            vendorLiRow.className = 'faz-iab-li-row faz-iab-vendor-li-row';
            const vendorLiText = document.createElement('span');
            vendorLiText.className = 'faz-iab-li-row-label';
            vendorLiText.textContent = _fazTranslate('iab_vendor_legitimate_interest_label', 'Allow processing based on legitimate interest');
            vendorLiRow.appendChild(vendorLiText);
            const vendorLiSwitch = document.createElement('div');
            vendorLiSwitch.className = 'faz-switch';
            const vendorLiCb = document.createElement('input');
            vendorLiCb.type = 'checkbox';
            vendorLiCb.id = 'fazVendorLISwitch' + vendor.id;
            vendorLiCb.setAttribute('aria-label', liLabel + ': ' + vendor.name);
            vendorLiCb.checked = liEstablished(existingLI && existingLI.vendors, vendor.id);
            vendorLiSwitch.appendChild(vendorLiCb);
            vendorLiRow.appendChild(vendorLiSwitch);
            body.appendChild(vendorLiRow);
            cb.addEventListener('change', function() {
                if (!cb.checked) vendorLiCb.checked = false;
            });
        }
        if (vendor.features && vendor.features.length) {
            appendDetail(body, _fazTranslate('iab_features', 'Features'), vendor.features.map(function(fid) { return 'Feature ' + fid; }).join(', '));
        }
        if (vendor.cookieMaxAgeSeconds != null) {
            appendDetail(body, _fazTranslate('iab_cookie_retention', 'Cookie retention'), Math.round(vendor.cookieMaxAgeSeconds / 86400) + ' days');
        }

        accordion.appendChild(item);
        accordion.appendChild(body);

        // Toggle body on chevron/name click (uses .faz-accordion-active like category accordions).
        function toggleBody() {
            const isOpen = accordion.classList.contains('faz-accordion-active');
            accordion.classList.toggle('faz-accordion-active');
            nameBtn.setAttribute('aria-expanded', isOpen ? 'false' : 'true');
            if (isOpen) {
                chevronIcon.classList.remove('faz-chevron-down');
                chevronIcon.classList.add('faz-chevron-right');
            } else {
                chevronIcon.classList.remove('faz-chevron-right');
                chevronIcon.classList.add('faz-chevron-down');
            }
        }
        nameBtn.addEventListener('click', toggleBody);
        chevron.addEventListener('click', toggleBody);

        section.appendChild(accordion);
    });

    if (accordionWrapper) {
        // Insert right after the category accordion list, inside the scrollable area.
        accordionWrapper.parentNode.insertBefore(section, accordionWrapper.nextSibling);
    } else {
        scrollBody.appendChild(section);
    }
}

/**
 * Byte budget for each of the two vendor records (fazVendorConsent and
 * fazVendorLI). They travel in the same Cookie header as fazcookie-consent
 * (up to 3500 bytes) and euconsent-v2, and the common server limit is on the
 * whole header line (nginx large_client_header_buffers 8k, Apache
 * LimitRequestFieldSize 8190): a record allowed to grow to 3800 bytes, as the
 * old per-pair format was, put the header past that on its own. The compact
 * format needs one character per six vendor ids, so this holds a list whose
 * highest id is above 3000 even for a custom choice.
 *
 * A function, not a const: the record is read at module start-up (see
 * _fazVendorRecordStale), above any const declared down here.
 *
 * @return {number}
 */
function _fazVendorRecordBudget() {
    return 1200;
}

/**
 * Encode a set of vendor ids as a base64url bitfield: bit (id - 1), most
 * significant bit first, six bits per character — the alphabet and bit order
 * the TC string itself uses. Trailing all-zero characters are dropped, so an
 * empty set encodes to "".
 *
 * @param {number[]} ids
 * @return {string}
 */
function _fazEncodeVendorBits(ids) {
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    const set = {};
    let max = 0;
    for (let i = 0; i < ids.length; i++) {
        const id = parseInt(ids[i], 10);
        if (!(id > 0) || id > 65535) continue;
        set[id] = true;
        if (id > max) max = id;
    }
    let out = '';
    for (let base = 1; base <= max; base += 6) {
        let value = 0;
        for (let bit = 0; bit < 6; bit++) value = (value << 1) | (set[base + bit] ? 1 : 0);
        out += alphabet.charAt(value);
    }
    return out.replace(/A+$/, '');
}

/**
 * Decode _fazEncodeVendorBits() output. Returns null when the text is not a
 * bitfield at all, so a damaged record is told apart from an empty set.
 *
 * @param {string} text
 * @return {number[]|null}
 */
function _fazDecodeVendorBits(text) {
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    if (typeof text !== 'string') return null;
    const ids = [];
    for (let i = 0; i < text.length; i++) {
        const value = alphabet.indexOf(text.charAt(i));
        if (value === -1) return null;
        for (let bit = 0; bit < 6; bit++) {
            if (value & (32 >> bit)) ids.push(i * 6 + bit + 1);
        }
    }
    return ids;
}

/**
 * Parse a fazVendorConsent value.
 *
 * Two formats are read:
 *  - compact (written since 1.34.2): `d:<bitfield>,c:<bitfield|*>`. `d` is
 *    every vendor DISCLOSED in the preference center when the visitor chose,
 *    `c` the ones consented, `*` meaning all of the disclosed ones (Accept All).
 *  - per pair (earlier releases): `id:yes|no`, one pair per disclosed vendor.
 *
 * The per-pair format needed about nine bytes per vendor, and the record was
 * not written at all past 3800 bytes: with ~420 selected vendors Accept All
 * produced no record, so tcf-cmp.js (which consents only what the record
 * says) signalled no vendor consent at all, and the visitor was never asked
 * again. The compact one is bounded by the highest vendor id, not the count.
 *
 * @param {string} raw Cookie value.
 * @return {{disclosed: Object<number, boolean>, consent: Object<number, boolean>}|null}
 *         null when there is no usable record.
 */
function _fazParseVendorRecord(raw) {
    if (typeof raw !== 'string' || raw === '') return null;
    const disclosed = {};
    const consent = {};
    let compactDisclosed = null;
    let compactConsent = null;
    let legacy = false;
    raw.split(',').forEach(function (pair) {
        const idx = pair.indexOf(':');
        if (idx === -1) return;
        const key = pair.substring(0, idx).trim();
        const value = pair.substring(idx + 1).trim();
        if (key === 'd') { compactDisclosed = value; return; }
        if (key === 'c') { compactConsent = value; return; }
        const id = parseInt(key, 10);
        if (!(id > 0)) return;
        legacy = true;
        disclosed[id] = true;
        consent[id] = value === 'yes';
    });
    if (compactDisclosed !== null) {
        const disclosedIds = _fazDecodeVendorBits(compactDisclosed);
        if (!disclosedIds) return null;
        const all = compactConsent === '*';
        const consentIds = all ? [] : (_fazDecodeVendorBits(compactConsent || '') || []);
        const granted = {};
        consentIds.forEach(function (id) { granted[id] = true; });
        const out = { disclosed: {}, consent: {} };
        disclosedIds.forEach(function (id) {
            out.disclosed[id] = true;
            // A consent bit for a vendor that was not disclosed is ignored.
            out.consent[id] = all || granted[id] === true;
        });
        return out;
    }
    return legacy ? { disclosed: disclosed, consent: consent } : null;
}

/**
 * The fazVendorConsent record of this browser, parsed, or null.
 *
 * @return {{disclosed: Object<number, boolean>, consent: Object<number, boolean>}|null}
 */
function _fazReadVendorRecord() {
    return _fazParseVendorRecord((_fazRef._fazGetCookieMap()[_fazCookieName("fazVendorConsent")] || ""));
}

/**
 * Read vendor consent from cookie: id → consented, for every vendor the
 * record names (both formats, see _fazParseVendorRecord).
 */
function _fazReadVendorConsent() {
    const record = _fazReadVendorRecord();
    return record ? record.consent : {};
}

/**
 * Whether a visitor who already decided has to be asked again because of the
 * TCF vendor list.
 *
 * The vendor record is the proof of what was disclosed. A selected vendor
 * missing from it was never shown to this visitor — the operator added it,
 * the first GVL download auto-selected the list, or TCF was switched on after
 * the visitor had answered (then there is no record at all) — and tcf-cmp.js
 * rightly signals no consent for it. Without a new question that is the
 * visitor's state for the rest of the cookie's life, and the operator who
 * added the vendor gets nothing for it, silently. So the choice is asked
 * again, through the same invalidation a consent-revision bump uses.
 *
 * A vendor REMOVED from the list does not trigger it: the remaining vendors'
 * consents were given knowing about them, and a smaller recipient list asks
 * for nothing new. That is why the record carries the disclosed set itself
 * and not a hash of it — a hash cannot tell an addition from a removal.
 *
 * Not for an opt-out law (the CCPA family): there the consumer's earlier
 * decision stands and 11 CCR 7026(k) is against asking again — the same
 * exception the undecided-record re-prompt makes. Not for a record a privacy
 * signal created before the visitor answered (undecided), which keeps showing
 * the banner anyway, nor for a non-`yes` action (the PMP member state).
 *
 * @param {string} action    The stored `action`.
 * @param {string} undecided The stored `undecided` marker.
 * @return {boolean}
 */
function _fazVendorRecordStale(action, undecided) {
    if (!_fazStore || !_fazStore._iabEnabled) return false;
    const vendors = _fazStore._iabVendors;
    if (!Array.isArray(vendors) || !vendors.length) return false;
    if (action !== 'yes' || undecided === '1') return false;
    if (_fazCurrentLaw() === 'ccpa') return false;
    const record = _fazReadVendorRecord();
    if (!record) return true;
    for (let i = 0; i < vendors.length; i++) {
        const id = parseInt(vendors[i] && vendors[i].id, 10);
        if (id > 0 && record.disclosed[id] !== true) return true;
    }
    return false;
}

/**
 * Read the Right-to-Object record from the fazVendorLI cookie.
 *
 * Format: fazVendorLI=p2:no,p7:yes,v:<bitfield> — `p<purposeId>` for the
 * purpose switches, `no` meaning the visitor objected; `v` the vendors the
 * visitor objected to, as a bitfield (_fazEncodeVendorBits). Records written
 * before 1.34.2 carry one `<vendorId>:no` pair per objected vendor instead;
 * both are read. Only objected vendors are recorded, so an absent vendor means
 * "not objected". Returns null when there is no record, so callers can apply
 * the default (see _fazLIDefaultEstablished).
 *
 * @return {{purposes: Object<number, boolean>, vendors: Object<number, boolean>}|null}
 */
function _fazReadVendorLI() {
    const value = (_fazRef._fazGetCookieMap()[_fazCookieName("fazVendorLI")] || "");
    if (!value) return null;
    const result = { purposes: {}, vendors: {} };
    value.split(',').forEach(function(pair) {
        const kv = pair.split(':');
        if (kv.length !== 2) return;
        const key = kv[0].trim();
        const established = kv[1].trim() === 'yes';
        if (key === 'v') {
            (_fazDecodeVendorBits(kv[1].trim()) || []).forEach(function (vid) {
                result.vendors[vid] = false;
            });
        } else if (key.charAt(0) === 'p') {
            const pid = parseInt(key.substring(1), 10);
            if (!isNaN(pid)) result.purposes[pid] = established;
        } else {
            const vid = parseInt(key, 10);
            if (!isNaN(vid)) result.vendors[vid] = established;
        }
    });
    return result;
}

/**
 * Default state of the legitimate-interest switches when no record exists.
 *
 * A visitor who has not acted yet sees the switches OFF. TCF treats legitimate
 * interest as established until the visitor objects, but a switch that arrives
 * already on is a pre-ticked box to the visitor and to every regulator that
 * reads the screen (EDPB 03/2022 on deceptive patterns, Garante 2021): the
 * preference centre must not decide for them. Nothing is signalled before an
 * action anyway; the first action decides — Accept All establishes every
 * legitimate interest, Reject All objects to all of it, and saving the
 * preference centre records exactly what the switches show.
 *
 * A visitor who already acted but has no record made that choice before the
 * switches existed; when that choice granted nothing beyond strictly-necessary
 * — Reject All — it is read as an objection to everything, which is the
 * EDPB/CNIL reading and the one tcf-cmp.js applies to the signal. Any other
 * earlier choice keeps legitimate interest established, as it was signalled.
 *
 * @return {boolean} true = established (switch on).
 */
function _fazLIDefaultEstablished() {
    if (_fazRef._fazGetFromStore('action') !== 'yes' || _fazRef._fazGetFromStore('undecided') === '1') return false;
    const categories = _fazStore._categories || [];
    for (let i = 0; i < categories.length; i++) {
        const category = categories[i];
        if (!category || category.isNecessary || category.slug === 'necessary') continue;
        if (_fazRef._fazGetFromStore(category.slug) === 'yes') return true;
    }
    return false;
}

/**
 * Inject the few rules the legitimate-interest rows need, once. The base
 * banner CSS lives in the cached template; these rows are built here.
 *
 * @return {void}
 */
function _fazInjectIabLiStyles() {
    if (document.getElementById('faz-iab-li-styles')) return;
    const style = document.createElement('style');
    style.id = 'faz-iab-li-styles';
    style.textContent =
        '.faz-iab-li-row{display:flex;align-items:center;justify-content:space-between;padding:4px 0;}' +
        '.faz-iab-li-row-label{font-size:12px;padding-right:8px;}' +
        '.faz-iab-li-row .faz-switch{flex-shrink:0;}' +
        '.faz-iab-vendor-li-row{margin-top:6px;}';
    document.head.appendChild(style);
}

/**
 * Sync vendor checkbox UI states from the fazVendorConsent cookie, and the
 * legitimate-interest switches from the fazVendorLI record.
 * Called after Accept All / Reject All and when reopening the preference center.
 */
function _fazUpdateVendorCheckboxStates() {
    if (!_fazStore._iabEnabled || !_fazStore._iabVendors || !_fazStore._iabVendors.length) return;
    const consent = _fazReadVendorConsent();
    const li = _fazReadVendorLI();
    const liDefault = _fazLIDefaultEstablished();
    const liEstablished = function (map, id) {
        if (li) return !map || map[id] !== false;
        return liDefault;
    };
    _fazStore._iabVendors.forEach(function(vendor) {
        const cb = document.getElementById('fazVendorSwitch' + vendor.id);
        if (cb) cb.checked = consent[vendor.id] === true;
        const liCb = document.getElementById('fazVendorLISwitch' + vendor.id);
        if (liCb) liCb.checked = liEstablished(li && li.vendors, vendor.id);
    });
    const purposeSwitches = document.querySelectorAll('input[id^="fazPurposeLISwitch"]');
    for (let i = 0; i < purposeSwitches.length; i++) {
        const pid = parseInt(purposeSwitches[i].id.substring('fazPurposeLISwitch'.length), 10);
        if (!isNaN(pid)) purposeSwitches[i].checked = liEstablished(li && li.purposes, pid);
    }
}

/**
 * Save vendor consent and the Right-to-Object record based on choice.
 *
 * fazVendorConsent: `d:<bitfield>,c:<bitfield|*>` (see _fazParseVendorRecord)
 * — every vendor disclosed in the preference center, and the ones consented.
 * tcf-cmp.js treats a vendor absent from `d` as NOT consented: the record is
 * the proof the vendor was disclosed when the visitor chose, and
 * _fazVendorRecordStale() asks again when the list has grown since.
 *
 * fazVendorLI: `p<purposeId>:yes|no` for every legitimate-interest purpose on
 * the page and `v:<bitfield>` of the vendors the visitor objected to (a vendor
 * switched off counts as objected). Reject All objects to all of it; Accept
 * All objects to nothing. Only objected vendors are recorded; an absent
 * vendor means "not objected".
 *
 * Both records used one pair per vendor, about nine bytes each, and were not
 * written past 3800 bytes — Accept All with a few hundred selected vendors
 * left NO vendor record, which tcf-cmp.js reads as no vendor consent.
 *
 * @param {string} choice 'all', 'reject', or 'custom'
 */
function _fazSaveVendorConsent(choice) {
    if (!_fazStore._iabEnabled || !_fazStore._iabVendors || !_fazStore._iabVendors.length) return;

    const disclosedIds = [];
    const consentedIds = [];
    const liObjectedIds = [];
    const liPurposeIds = [];
    _fazStore._iabVendors.forEach(function(vendor) {
        const vid = parseInt(vendor && vendor.id, 10);
        if (!(vid > 0)) return;
        let value = 'no';
        const cb = document.getElementById('fazVendorSwitch' + vendor.id);
        if (choice === 'all') {
            value = 'yes';
        } else if (choice === 'reject') {
            value = 'no';
        } else {
            // Custom: read checkbox state.
            value = (cb && cb.checked) ? 'yes' : 'no';
        }
        disclosedIds.push(vid);
        if (value === 'yes') consentedIds.push(vid);

        const lis = vendor.legIntPurposes || [];
        if (!lis.length) return;
        lis.forEach(function(pid) {
            if (liPurposeIds.indexOf(pid) === -1) liPurposeIds.push(pid);
        });
        let liEstablished;
        if (choice === 'all') {
            liEstablished = true;
        } else if (choice === 'reject') {
            liEstablished = false;
        } else {
            const liCb = document.getElementById('fazVendorLISwitch' + vendor.id);
            // Vendor off → objected, whatever the LI switch says.
            liEstablished = value === 'yes' && (liCb ? liCb.checked : true);
        }
        if (!liEstablished) liObjectedIds.push(vid);
    });

    liPurposeIds.sort(function(a, b) { return a - b; });
    const liPurposeParts = liPurposeIds.map(function(pid) {
        let established;
        if (choice === 'all') {
            established = true;
        } else if (choice === 'reject') {
            established = false;
        } else {
            const liCb = document.getElementById('fazPurposeLISwitch' + pid);
            established = liCb ? liCb.checked : true;
        }
        return 'p' + pid + ':' + (established ? 'yes' : 'no');
    });

    const expiry = _fazStore._expiry || 180;
    const date = new Date();
    date.setTime(date.getTime() + (expiry * 24 * 60 * 60 * 1000));
    // Same scope as the consent cookie: the configured domain only where this
    // host can store it (_fazCookieDomainForHost()), host-only elsewhere.
    let domain = '';
    const scopedDomain = _fazCookieDomainForHost(_fazStore._rootDomain, location.hostname);
    if (scopedDomain) {
        domain = ';domain=' + scopedDomain;
    }
    const secure = location.protocol === 'https:' ? ';Secure' : '';
    const budget = _fazVendorRecordBudget();

    if (liPurposeParts.length) {
        // Purposes first: they are few (at most 24) and an objection to every
        // purpose already ends every vendor's LI, so if the vendor bitfield
        // does not fit the budget the purpose-level record alone still carries
        // the visitor's objections.
        const liVendorParts = liObjectedIds.length ? ['v:' + _fazEncodeVendorBits(liObjectedIds)] : [];
        let liPayload = liPurposeParts.concat(liVendorParts).join(',');
        if (liPayload.length > budget) {
            console.warn('fazVendorLI record too large (' + liPayload.length + ' bytes), keeping purpose-level objections only.');
            liPayload = liPurposeParts.join(',');
        }
        document.cookie = _fazCookieName('fazVendorLI') + '=' + liPayload + ';expires=' + date.toUTCString() + ';path=/' + domain + ';SameSite=Lax' + secure;
    }

    const payload = 'd:' + _fazEncodeVendorBits(disclosedIds) + ',c:' +
        (consentedIds.length === disclosedIds.length ? '*' : _fazEncodeVendorBits(consentedIds));
    if (payload.length > budget) {
        // Not written, and the previous record removed: tcf-cmp.js then treats
        // every vendor as not consented (fail closed). Leaving the old record
        // in place would keep an earlier Accept All standing after a Reject.
        console.warn('fazVendorConsent cookie too large (' + payload.length + ' bytes), vendor consent not recorded.');
        _fazDeleteCookie('fazVendorConsent');
        return;
    }
    document.cookie = _fazCookieName('fazVendorConsent') + '=' + payload + ';expires=' + date.toUTCString() + ';path=/' + domain + ';SameSite=Lax' + secure;
}

/**
 * Accept one detected service without granting its entire category.
 */
window._fazAcceptService = function (serviceId, categorySlug, trustService) {
    if (!categorySlug) {
        categorySlug = _fazKnownServiceCategory(serviceId);
    }
    // Only grant for a service the site actually RECOGNISES — a scanner-detected
    // service OR a configured blockable provider (_providersToBlock carries the
    // id when per-service is on, so a real-but-undetected provider like YouTube
    // on a block-first site is accepted). A forged/unknown data-faz-accept-service
    // must NOT mint an arbitrary svc.<id>:yes — and it must NOT silently grant the
    // whole category either (a visitor who clicked "Accept <service>" would get
    // category-wide consent they never asked for). Do nothing but a diagnosable
    // no-op. (`trustService` is retained for call-site compatibility but the
    // recognition allowlist is now authoritative.) #134/#146.
    if (!_fazIsRecognizedService(serviceId)) {
        console.warn('FAZ: ignoring accept for unrecognized service id "' + serviceId + '" — not granting category to avoid silent over-consent.');
        return;
    }
    // With per-service consent off there is no single-service grant to record,
    // but for the click on an embed's own placeholder under GPC.
    if (!_fazStore._perServiceConsent &&
        !(_fazEmbedGrantFromPlaceholder && _fazClickOpensServiceOnly(serviceId, categorySlug))) {
        console.warn('FAZ: ignoring accept for service "' + serviceId + '": per-service consent is off.');
        return;
    }

    var serviceToggle = document.querySelector(
        '.faz-service-toggle[data-service="' + _fazCssAttrValue(serviceId) + '"][data-category="' + _fazCssAttrValue(categorySlug) + '"]'
    );
    var syntheticToggle = null;
    if (!serviceToggle) {
        // The preference center has not rendered this service's toggle (the embed
        // was accepted from its placeholder before opening the panel). Drive the
        // same svc.<id>:yes flow via a detached toggle so we grant the SERVICE,
        // not the whole category.
        syntheticToggle = document.createElement('input');
        syntheticToggle.type = 'checkbox';
        syntheticToggle.className = 'faz-service-toggle';
        syntheticToggle.setAttribute('data-service', serviceId);
        syntheticToggle.setAttribute('data-category', categorySlug);
        syntheticToggle.style.display = 'none';
        document.body.appendChild(syntheticToggle);
        serviceToggle = syntheticToggle;
    }
    var _fazCleanupSyntheticToggle = function () {
        if (syntheticToggle && syntheticToggle.parentNode) {
            syntheticToggle.parentNode.removeChild(syntheticToggle);
        }
    };

    _fazCategoriesBeforeConsent = [];
    var categories = _fazStore._categories || [];
    for (var ci = 0; ci < categories.length; ci++) {
        if (categories[ci].slug !== 'necessary' && !_fazIsCategoryToBeBlocked(categories[ci].slug)) {
            _fazCategoriesBeforeConsent.push(categories[ci].slug);
        }
    }
    _fazServicesBeforeConsent = _fazGetServiceConsentSnapshot();

    var previousChecked = serviceToggle.checked;
    serviceToggle.checked = true;
    serviceToggle.dispatchEvent(new Event('change', { bubbles: true }));

    _fazEmbedGrantServiceId = serviceId;
    var _fazEmbedSaved;
    try {
        _fazEmbedSaved = _fazAcceptCookies("custom", false, "embed");
    } finally {
        // Reset whatever happens: a stale id would turn the NEXT save into a
        // GPC exception for a service the visitor did not click.
        _fazEmbedGrantServiceId = "";
    }
    if (_fazEmbedSaved === false) {
        serviceToggle.checked = previousChecked;
        serviceToggle.dispatchEvent(new Event('change', { bubbles: true }));
        _fazCleanupSyntheticToggle();
        _fazCategoriesBeforeConsent = null;
        _fazServicesBeforeConsent = null;
        // Age gate intercepted: queue this exact grant so ticking the
        // affirmation checkbox replays it (along with any other queued grant)
        // without a second embed click.
        _fazPendingAgeGatedGrants.push({
            type: 'service',
            serviceId: serviceId,
            categorySlug: categorySlug,
            trustService: trustService,
            // Where the click came from has to travel with the parked grant:
            // the replay happens after the age box is ticked, long after the
            // placeholder handler reset the flag, and without it the replayed
            // grant would not be a GPC exception and the binding pass would
            // drop it — the embed would stay blocked for a visitor who did
            // everything right.
            fromPlaceholder: _fazEmbedGrantFromPlaceholder
        });
        return;
    }

    _fazCleanupSyntheticToggle();
    _fazRemoveBanner();
    _fazHidePreferenceCenter();
    _fazAfterConsent();
};

/**
 * Accept a single consent category programmatically (used by iframe placeholders).
 */
window._fazAcceptCategory = function (categorySlug) {
    var matched = false;
    // Snapshot the currently-accepted categories BEFORE mutating the store so
    // _fazAcceptCookies can detect which categories are truly newly accepted.
    // _fazAcceptCookies skips its own snapshot when this is already populated.
    _fazCategoriesBeforeConsent = [];
    _fazServicesBeforeConsent = _fazGetServiceConsentSnapshot();
    var _preCats = _fazStore._categories || [];
    for (var _pi = 0; _pi < _preCats.length; _pi++) {
        if (_preCats[_pi].slug !== 'necessary' && !_fazIsCategoryToBeBlocked(_preCats[_pi].slug)) {
            _fazCategoriesBeforeConsent.push(_preCats[_pi].slug);
        }
    }
    var categorySlugToRollback = null;
    var previousCategoryValue = "";
    for (const cat of _fazStore._categories) {
        if (cat.slug === categorySlug && !cat.isNecessary) {
            matched = true;
            categorySlugToRollback = cat.slug;
            previousCategoryValue = _fazRef._fazGetFromStore(cat.slug);
            _fazRef._fazConsentStore.set(cat.slug, "yes");
            // Sync checkbox so _fazAcceptCookies("custom") reads the correct state.
            var cb = document.getElementById("fazSwitch" + cat.slug);
            if (cb) cb.checked = true;
            var cbDirect = document.getElementById("fazCategoryDirect" + cat.slug);
            if (cbDirect) cbDirect.checked = true;
            // Sync service toggles for this category.
            document.querySelectorAll('.faz-service-toggle[data-category="' + _fazCssAttrValue(cat.slug) + '"]')
                .forEach(function(svcToggle) { svcToggle.checked = true; });
            break;
        }
    }
    if (!matched) {
        _fazCategoriesBeforeConsent = null;
        _fazServicesBeforeConsent = null;
        return;
    }
    if (_fazAcceptCookies("custom", false, "embed") === false) {
        // Age gate blocked the accept — rollback store and UI to original state.
        if (categorySlugToRollback) {
            _fazRef._fazConsentStore.set(categorySlugToRollback, previousCategoryValue);
            var cbR = document.getElementById("fazSwitch" + categorySlugToRollback);
            if (cbR) cbR.checked = previousCategoryValue === "yes";
            var cbDirectR = document.getElementById("fazCategoryDirect" + categorySlugToRollback);
            if (cbDirectR) cbDirectR.checked = previousCategoryValue === "yes";
            document.querySelectorAll('.faz-service-toggle[data-category="' + _fazCssAttrValue(categorySlugToRollback) + '"]')
                .forEach(function(svcToggle) { svcToggle.checked = previousCategoryValue === "yes"; });
        }
        _fazCategoriesBeforeConsent = null;
        _fazServicesBeforeConsent = null;
        // Age gate intercepted: queue this exact grant so ticking the
        // affirmation checkbox replays it (along with any other queued grant)
        // without a second embed click.
        _fazPendingAgeGatedGrants.push({ type: 'category', categorySlug: categorySlug });
        return;
    }
    _fazRemoveBanner();
    _fazHidePreferenceCenter();
    _fazAfterConsent();
    // Reset so the next direct call to _fazAcceptCookies takes a fresh snapshot.
    _fazCategoriesBeforeConsent = null;
    _fazServicesBeforeConsent = null;
};

window.getFazConsent = function () {
    const cookieConsent = {
        activeLaw: "",
        categories: {},
        // Declared here, not only assigned inside the try below: the whole block
        // shares one catch, so a single missing field elsewhere would otherwise
        // hand the caller `services === undefined` instead of an empty map, and
        // `getFazConsent().services[id]` would throw in their code rather than
        // read false.
        services: {},
        isUserActionCompleted: false,
        consentID: "",
        languageCode: ""
    };

    try {
        cookieConsent.activeLaw = _fazGetLaw();

        _fazStore._categories.forEach(category => {
            cookieConsent.categories[category.slug] = _fazRef._fazGetFromStore(category.slug) === "yes";
        });

        cookieConsent.isUserActionCompleted = _fazRef._fazGetFromStore("action") === "yes";
        cookieConsent.consentID = _fazRef._fazGetFromStore("consentid") || "";
        cookieConsent.languageCode = _fazStore._language || "";
        cookieConsent.services = _fazPublicServiceConsentMap();
    } catch (_unused) { /* consent data unavailable */ }

    return cookieConsent;
};

/**
 * Every service the visitor can be asked about on THIS site, with its effective
 * consent resolved.
 *
 * With per-service consent off the server ships no provider list, so only the
 * administrator's hand-declared cookies (#360) are listed, each answered with
 * its category's consent; on a site that declares none the map is empty, which
 * says there is nothing finer than the category to report.
 *
 * @return {Object} serviceId → true|false.
 */
function _fazPublicServiceConsentMap() {
    var out = {};
    // With per-service consent off only declared cookies are listed, and a
    // stale svc.<id> token (from when the option was on) must not speak for
    // them: the category decides, as it does server-side.
    var perService = !!_fazStore._perServiceConsent;
    _fazEachDeclaredService(function (service) {
        if (!service || !service.id || Object.prototype.hasOwnProperty.call(out, service.id)) return;
        // defineProperty, not out[id] = …: a declared id may legally be
        // "__proto__" (sanitize_key keeps underscores), and a plain assignment
        // would set the prototype instead of a key, so services.__proto__ read
        // back Object.prototype rather than false (#365 review). The map keeps
        // its ordinary prototype, so integrators' services.hasOwnProperty()
        // calls go on working.
        Object.defineProperty(out, service.id, {
            value: perService
                ? _fazServiceEffectiveConsent(service.id, service.category || "") === "yes"
                : _fazRef._fazGetFromStore(service.category || "") === "yes",
            enumerable: true, writable: true, configurable: true,
        });
    });
    return out;
}

/**
 * Walk every service declared to the client, from both lists.
 *
 * _services is the scanner-detected set that the preference center renders;
 * _serviceCatalogue is the broader enforceable set used for runtime-revealed
 * toggles (#134/#146). A cookie can be declared by a service in the second and
 * not the first, so a lookup that consulted only _services would answer "I do
 * not know about this cookie" for something the plugin actively blocks.
 *
 * @param {Function} fn Receives each service object.
 */
function _fazEachDeclaredService(fn) {
    // _declaredServices (#360) is the administrator's own cookie declarations
    // surfaced as services. It is shipped even when per-service consent is off
    // — the first two lists are empty then — so getFazConsent().services can
    // still answer for a hand-declared cookie with its category's consent.
    var lists = [_fazStore._services, _fazStore._serviceCatalogue, _fazStore._declaredServices];
    for (var li = 0; li < lists.length; li++) {
        var list = lists[li];
        if (!list) continue;
        if (Array.isArray(list)) {
            for (var i = 0; i < list.length; i++) fn(list[i]);
        } else if (typeof list === "object") {
            // _serviceCatalogue is keyed by service id, not an array.
            for (var key in list) {
                if (Object.prototype.hasOwnProperty.call(list, key)) fn(list[key]);
            }
        }
    }
}

/**
 * Effective consent for one declared cookie, by name.
 *
 * Resolution order is the same one the blocker and the shredder apply, so this
 * cannot disagree with what actually happens to the cookie: a per-cookie
 * override wins over the per-service decision, which wins over the category.
 * Most restrictive wins when several services declare a matching pattern —
 * a denied service anywhere means the cookie is denied.
 *
 * @param {string} cookieName Exact cookie name (patterns are matched for you).
 * @return {boolean|null} true = allowed, false = denied, null = this site
 *         declares no service for that cookie, so ask about the category
 *         instead. With per-service consent off only hand-declared cookies
 *         (#360) get an answer — their category's consent — and every other
 *         name is null.
 */
window.getFazCookieConsent = function (cookieName) {
    if (!cookieName || typeof cookieName !== "string") return null;
    var decided = null;
    try {
        _fazEachDeclaredService(function (service) {
            if (decided === false) return; // Already denied; most restrictive wins.
            if (!service || !service.id || !Array.isArray(service.cookies)) return;
            for (var ci = 0; ci < service.cookies.length; ci++) {
                var pattern = service.cookies[ci];
                if (!pattern || !_fazCookieNameMatches(cookieName, pattern)) continue;
                var decision = "";
                if (_fazStore._perCookieConsent) {
                    decision = _fazRef._fazGetFromStore(_fazCkKey(service.id, pattern));
                }
                if (decision !== "yes" && decision !== "no") {
                    // Per-service consent off: the category decides, as in
                    // getFazConsent().services, the script gate and the server.
                    // A svc.<id> token left from when the option was on must
                    // not make this API disagree with them (#365 review).
                    decision = _fazStore._perServiceConsent
                        ? _fazServiceEffectiveConsent(service.id, service.category || "")
                        : (_fazRef._fazGetFromStore(service.category || "") === "yes" ? "yes" : "no");
                }
                if (decision === "no") { decided = false; return; }
                if (decision === "yes" && decided === null) decided = true;
            }
        });
    } catch (_unused) { return null; }
    return decided;
};

// Cross-domain consent forwarding: listen for incoming consent from other domains.
window.addEventListener('message', function(event) {
    if (!_fazStore._consentForwarding || !_fazStore._consentForwarding.enabled) return;
    // Only the bridge receives. The sender (_fazAcceptCookies above) loads
    // this site in a hidden iframe at `?faz_consent_forward=1` and posts into
    // that frame from the page that embeds it, so a genuine forward always
    // arrives in a framed bridge document and always comes from its parent.
    // Without both checks every page of this site, in any tab, took a forward
    // from any window of an allowed origin that held a reference to it (an
    // opener, a popup it opened, a frame of it).
    if (window.parent === window || event.source !== window.parent) return;
    if (!/[?&]faz_consent_forward=1(?:&|$)/.test(String(window.location.search || ''))) return;
    var targets = _fazStore._consentForwarding.targets || [];
    // Origin allow-list: event.origin is compared directly, in this handler
    // body, against each configured target's origin. Any message from an
    // origin not on the list is dropped before its data is ever read.
    var originAllowed = false;
    for (var _ti = 0; _ti < targets.length; _ti++) {
        var _allowedOrigin = null;
        // Resolve against the page URL so relative / protocol-relative targets
        // yield a concrete origin to compare against event.origin (matching the
        // sender side), instead of throwing and silently dropping the target.
        try { _allowedOrigin = new URL(targets[_ti], window.location.href).origin; } catch (e) { _allowedOrigin = null; }
        if (_allowedOrigin !== null && event.origin === _allowedOrigin) {
            originAllowed = true;
            break;
        }
    }
    if (!originAllowed) return;

    if (event.data && event.data.type === 'faz_consent_forward' && event.data.consent) {
        // Validate consent string format and length before writing to cookie.
        // The charset must stay in lockstep with faz_parse_consent_cookie()
        // (PHP) and the cookie writer: key:value pairs joined by ",", where
        // value can be base64 (e.g. future vendor-specific payloads, TCF
        // consent strings forwarded across domains) — base64 uses A-Za-z0-9
        // plus "+", "/" and "=" padding, and the consentid itself can be
        // base64. Allowing those characters here does not widen the attack
        // surface: the overall payload is still bounded (length cap above)
        // and written verbatim as a cookie value, not interpreted as HTML.
        var consent = event.data.consent;
        // Bound the forwarded value to the same ceiling the consent cookie uses
        // (FAZ_COOKIE_VALUE_BUDGET = 3500 encoded bytes); the old 2048 cap
        // silently dropped valid choices carrying many svc.* / ck.* overrides.
        if (typeof consent !== 'string' || encodeURIComponent(consent).length > 3500) return;
        if (!/^[A-Za-z0-9._:+/=\-]+(,[A-Za-z0-9._:+/=\-]+)*$/.test(consent)) return;

        // Require that the source user actually took a consent action (action:yes
        // present in the forwarded string). This prevents default/unconsented state
        // from being forwarded and also makes XSS-forged forwards harder — the
        // attacker would need to know the exact cookie format to include action:yes.
        if (!/(?:^|,)action:yes(?:,|$)/.test(consent)) return;

        // Do not override an explicit local user action: if this page already has
        // action:yes the visitor has already chosen; forwarding must not upgrade
        // their choice (e.g. reject → accept) without their knowledge.
        if (_fazRef._fazGetFromStore("action") === "yes") return;

        // Idempotency / anti-reload-loop guard: if the forwarded consent is
        // byte-for-byte identical to the cookie already stored on this domain,
        // there is nothing to apply. Without this, two domains that each
        // forward to the other could trigger an endless reload ping-pong, and
        // a single allowed origin re-posting the same message would needlessly
        // reload the page on every event.
        if (_fazRef._fazGetCookie('fazcookie-consent') === consent) return;

        // Clear any vendor/TCF cookies the recipient domain may have from
        // a previous (possibly more permissive) choice. Without this, a
        // cross-domain forward that downgrades the consent state would
        // overwrite only fazcookie-consent, and the stale fazVendorConsent
        // or euconsent-v2 would resurface after the reload — producing an
        // inconsistent state where the main cookie says "deny marketing"
        // but TCF vendors are still flagged as consented.
        ["fazVendorConsent", "fazVendorLI", "euconsent-v2"].forEach(_fazDeleteCookie);
        // Apply forwarded consent cookie.
        _fazRef._fazSetCookie('fazcookie-consent', consent, _fazStore._expiry || 180);
        // Reload to apply the forwarded consent state.
        window.location.reload();
    }
});

// ─────────────────────────────────────────────────────────────────────────
// Click-time interceptor for page-builder lightbox links
// ─────────────────────────────────────────────────────────────────────────
//
// Some page builders ship a "lightbox" link variant that embeds a video
// inside a modal opened on click. The video URL is materialised into the
// DOM only AFTER the click — meaning at page-render time there is no
// `<iframe>` for the MutationObserver to gate. By the time the iframe
// appears in the modal, the user has already seen content load and the
// privacy contract is broken.
//
// Known shapes:
//   • Bricks Builder        — `<a class="bricks-lightbox" data-pswp-video-url="...">`
//   • Elementor Pro Lightbox — `<a class="elementor-clickable" data-elementor-lightbox-video="...">`
//   • Divi video lightbox    — `<a class="et_pb_lightbox_video" href="...">` (when href is YouTube/Vimeo)
//   • Generic data-attribute fallback — anything with `data-video-url` / `data-youtube` / `data-vimeo`
//
// We intercept the click in CAPTURE phase so we run before the page
// builder's own listener. If the URL would be blocked by an unconsented
// category, preventDefault() and surface an inline placeholder under
// the link.
function _fazExtractLightboxUrl(el) {
    if (!el || el.nodeType !== 1) return '';
    var attrs = [
        'data-pswp-video-url',           // Bricks
        'data-elementor-lightbox-video', // Elementor Pro
        'data-video-url',                // generic
        'data-youtube',                  // generic / themes
        'data-vimeo',                    // generic / themes
        'data-src',                      // some lightbox plugins
    ];
    for (var i = 0; i < attrs.length; i++) {
        var v = el.getAttribute(attrs[i]);
        if (v) return v;
    }
    // Bricks lightbox without explicit data-pswp-video-url: href IS the video.
    if (el.classList && el.classList.contains('bricks-lightbox')) {
        return el.getAttribute('href') || '';
    }
    // Divi lightbox: the href on .et_pb_lightbox_video is the video URL.
    if (el.classList && el.classList.contains('et_pb_lightbox_video')) {
        return el.getAttribute('href') || '';
    }
    return '';
}

// Host-based fallback for the lightbox interceptor: Known_Providers maps
// `youtube.com/embed` (the iframe URL the lightbox eventually inserts),
// not the WATCH-style URL the lightbox link itself carries
// (`youtube.com/watch?v=…`, `youtu.be/<id>`, `vimeo.com/<id>`). For the
// click intercept we therefore match by HOST, not path — the modal will
// inject an embed-style iframe a moment later, but we want to block the
// modal-open BEFORE that iframe ever exists.
function _fazIsKnownVideoUrl(url) {
    if (!url || typeof url !== 'string') return false;
    try {
        var u = new URL(url, window.location.href);
        return _FAZ_VIDEO_HOST_SERVICE.hasOwnProperty(u.hostname);
    } catch (_e) {
        return Object.keys(_FAZ_VIDEO_HOST_SERVICE).some(function (h) { return url.indexOf(h) !== -1; });
    }
}

// Map a video HOST to its per-service id. The lightbox link carries a WATCH-
// style URL (youtube.com/watch?v=…, youtu.be/<id>, vimeo.com/<id>) that the
// _providersToBlock patterns (which target the EMBED URL) don't match, so the
// per-service reveal needs a host fallback to resolve the provider — mirroring
// why _fazIsKnownVideoUrl matches by host, not path. #134/#146.
var _FAZ_VIDEO_HOST_SERVICE = {
    'youtube.com': 'youtube', 'www.youtube.com': 'youtube', 'youtu.be': 'youtube',
    'youtube-nocookie.com': 'youtube', 'www.youtube-nocookie.com': 'youtube',
    'vimeo.com': 'vimeo', 'www.vimeo.com': 'vimeo', 'player.vimeo.com': 'vimeo',
    'dailymotion.com': 'dailymotion', 'www.dailymotion.com': 'dailymotion', 'dai.ly': 'dailymotion',
    'wistia.com': 'wistia', 'fast.wistia.net': 'wistia', 'fast.wistia.com': 'wistia',
    'twitch.tv': 'twitch', 'www.twitch.tv': 'twitch', 'player.twitch.tv': 'twitch',
};

// Resolve the per-service id of a lightbox video link: try the pattern-based
// resolver first (covers youtu.be / player.vimeo.com whose host IS a pattern),
// then fall back to the host map for WATCH-style URLs. Returns "" if unknown.
function _fazResolveLightboxServiceId(blockingTarget, rawUrl) {
    var byPattern = _fazResolveServiceId(blockingTarget, '');
    if (byPattern) return byPattern;
    try {
        var u = new URL(rawUrl, window.location.href);
        return _FAZ_VIDEO_HOST_SERVICE[u.hostname] || '';
    } catch (_e) {
        return '';
    }
}

document.addEventListener('click', function (event) {
    // Walk up to find the closest lightbox-link candidate. We deliberately
    // DON'T limit to <a> — Bricks Container can be `tag=a` but other
    // builders use `<button>` or `<div>` with the same data attrs.
    var node = event.target;
    var hops = 0;
    var match = null;
    while (node && hops < 6) {
        if (node.nodeType === 1) {
            var url = _fazExtractLightboxUrl(node);
            if (url) {
                match = { el: node, url: url };
                break;
            }
        }
        node = node.parentElement;
        hops++;
    }
    if (!match) return;

    // Resolve which category the URL would belong to via the same
    // helper the MutationObserver uses for blocked iframes.
    var blockingTarget = match.url;
    try {
        var u = new URL(match.url, window.location.href);
        blockingTarget = _fazCleanHostName(u.hostname + u.pathname);
    } catch (_e) { /* keep raw URL */ }

    if (_fazIsUserWhitelisted(match.url, match.el)) return;

    // Watch links often miss the embed pattern. Resolve the service first
    // so the click and the eventual iframe honour the same explicit choice.
    var lightboxSvc = _fazResolveLightboxServiceId(blockingTarget, match.url);
    var lightboxCat = _fazKnownServiceCategory(lightboxSvc) || _fazUndetectedProviderCategory(lightboxSvc)
        || (_fazStore._serviceCatalogue && _fazStore._serviceCatalogue[lightboxSvc]
            && _fazStore._serviceCatalogue[lightboxSvc].category) || 'marketing';
    var hostCategory = _fazIsKnownVideoUrl(match.url) ? lightboxCat : '';
    if (!_fazShouldBlockResource(hostCategory, blockingTarget, lightboxSvc)) return;

    // Block the lightbox open.
    event.preventDefault();
    event.stopPropagation();
    if (typeof event.stopImmediatePropagation === 'function') {
        event.stopImmediatePropagation();
    }

    // Mark the link so the user understands why nothing happened, and
    // so the iframe injected by the lightbox (if it ever runs) is also
    // gated by the existing `data-faz-src` rewrite path on unblock.
    if (!match.el.dataset.fazLightboxIntercepted) {
        match.el.dataset.fazLightboxIntercepted = '1';
        match.el.setAttribute('data-faz-src', match.url);
        // Reveal the per-service toggle for the provider behind this lightbox,
        // the same way blocked iframes/placeholders do. Without this, a video
        // opened only via a page-builder lightbox link (youtube.com/watch?…)
        // is blocked but never surfaces its toggle in the preference center.
        // Mark the link with data-faz-service / data-faz-category too, so
        // _fazSyncPresentServicesData also picks it up on a later render. #134/#146.
        if (lightboxSvc) {
            match.el.setAttribute('data-faz-service', lightboxSvc);
            match.el.setAttribute('data-faz-category', lightboxCat);
            _fazRevealService(lightboxSvc);
        }
        // Best-effort visual hint: surface the standard placeholder
        // INSIDE the link so the user sees the consent CTA. The
        // existing CSS floor (`min-height: 200px`,
        // `aspect-ratio: 16/9` on `.faz-placeholder--video`) makes it
        // usable even when the link itself has odd dimensions.
        try {
            var uniqueID = 'faz-lightbox-' + Math.random().toString(36).slice(2, 10);
            _fazAddPlaceholder(match.el, uniqueID);
            // Remember the injected placeholder's id on the link so that, once
            // consent is granted, _fazUnblockServerSide can remove this orphan
            // CTA (it otherwise persists and re-opens the preference center
            // instead of letting the now-allowed video play). #134/#146 (F025).
            match.el.dataset.fazLightboxPlaceholder = uniqueID;
        } catch (_pe) { /* placeholder injection is best-effort */ }
    }
}, true /* capture phase — beats the page-builder listener */);

// Drain the bootstrap only after every permanent interceptor is installed.
if (window._fazBootstrap) window._fazBootstrap.finish({
    script: _fazGuardScriptElement,
    node: function (node) {
        if (node.nodeName === 'SCRIPT' && _fazShouldChangeType(node)) {
            // Same stamp rememberOriginalType() writes, and for the same two
            // reasons: data-faz-original-type is only written when there is
            // nothing saved yet — writing it unconditionally overwrote the real
            // original with "javascript/blocked" on a second pass — and
            // data-faz-blocked-by-us is what the src/type setters and the
            // mutation observer read to tell our block from a third party's.
            // Without it a script blocked here was never unblocked again.
            // text/plain is excluded as the observer excludes it: it is the
            // parked form (the server's, and the bootstrap's for a refused
            // script), not the author's type, and recording it would restore
            // an inert clone.
            var type = node.getAttribute('type');
            if (type && type !== 'javascript/blocked' && type !== 'text/plain' && !node.getAttribute('data-faz-original-type')) {
                node.setAttribute('data-faz-original-type', type);
            }
            node.setAttribute('data-faz-blocked-by-us', '1');
            node.setAttribute('type', 'javascript/blocked');
        } else {
            _fazParkResourceElementIfBlocked(node);
        }
    },
    url: function (url) {
        var endpoint = _fazExtractEndpoint(String(url));
        if (!endpoint) return false;
        return !_fazIsUserWhitelisted(String(url)) && _fazShouldBlockProvider(endpoint);
    },
    // The bootstrap parks a cross-origin URL before this runtime exists and
    // therefore cannot name its category, while every restore selector requires
    // one. This is the answer to that: the same resolution the parser backstop
    // uses, so an element parked during the download is restored on exactly the
    // consent that would have released it had it arrived a moment later.
    category: function (url) { return _fazImgCategory(String(url)); },
    // A srcdoc the bootstrap's backstop parked is MARKUP, not a URL: `url`
    // above cannot judge it (it reads as a relative path). This is the same
    // judgement the runtime's own srcdoc gates make — the category the
    // document would be parked under, or "" when nothing in it is blocked.
    markup: function (el, markup) { return _fazMarkupBlockedCategory(el, String(markup == null ? '' : markup)); }
});

} // end: if ( _fazStore ) — null-safety guard for deferred _fazConfig
