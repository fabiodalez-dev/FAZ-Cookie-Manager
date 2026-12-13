/**
 * Bundles printed inline must carry no markup-looking "<" in their literals.
 *
 * The consent bootstrap is always printed inline in <head> (and every other
 * bundle is under the inline-bundle option). Page optimisers scan the raw HTML
 * with regular expressions, so a literal "<style" inside a script body reads to
 * them as a stylesheet. A theme filter that rewrites the page HTML (seen on a
 * ThemeREX site behind LiteSpeed Cache, with CSS combine off) cut the bootstrap
 * from its first "<style" literal to its "</style>" literal, moved that ~38 KB
 * into <head> as visible text, and left the bootstrap a syntax error — the
 * page showed JavaScript and nothing held trackers before consent.
 *
 * scripts/escape-inline-markup.mjs (run by `npm run build:min`) spells those
 * "<" as \x3c. This suite pins the escaper's rules and checks that every
 * shipped .min.js has been through it.
 *
 * Run: node tests/unit/js/inline-markup-literals.test.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { escapeInlineMarkup } from '../../../scripts/escape-inline-markup.mjs';

let passed = 0;
const ok = (label) => {
  ++passed;
  console.log('  PASS ' + label);
};
const value = (expr) => new Function('return (' + expr + ');')();

// 1. What the escaper rewrites, and that the value is unchanged.
for (const [label, src, expected] of [
  ['double-quoted string', '"<style>"', '"\\x3cstyle>"'],
  ['single-quoted closing tag', "'</style>'", "'\\x3c/style>'"],
  ['comment opener', '"<!--"', '"\\x3c!--"'],
  ['identity escape \\< rewritten whole', '"\\<p"', '"\\x3cp"'],
  // An escaped backslash, then markup: the "\\" pair is copied whole and the
  // "<" after it is rewritten on its own, so the value keeps one backslash.
  ['escaped backslash before markup', String.raw`"\\<style>"`, String.raw`"\\\x3cstyle>"`],
  ['template literal and its substitution', '`<b>${1<2?"</i>":""}`', '`\\x3cb>${1<2?"\\x3c/i>":""}`'],
]) {
  const out = escapeInlineMarkup(src);
  assert.equal(out, expected, label);
  assert.equal(value(out), value(src), label + ': same value');
  ok(label);
}

{
  const src = '/<style\\b/i';
  const out = escapeInlineMarkup(src);
  assert.equal(out, '/\\x3cstyle\\b/i');
  for (const s of ['<style>', '<STYLE media=x>', '<styles', 'style']) {
    assert.equal(value(out).test(s), value(src).test(s), 'regex verdict on ' + s);
  }
  ok('regex literal keeps its verdicts');
}

{
  const src = '/(?<name>a)(?<=b)(?<!c)\\k<name>[<]/u';
  assert.equal(escapeInlineMarkup(src), src);
  ok('regex syntax (?<name>, (?<=, (?<!, \\k<name> left alone');
}

{
  // A named group, with or without u, makes "\k<name>" a back-reference.
  const src = '/(?<style>a)\\k<style>/';
  assert.equal(escapeInlineMarkup(src), src);
  assert.equal(value(src).test('aa'), true);
  ok('\\k<name> beside a named group stays a back-reference without u');
}

// Regex text that only looks like syntax: an escaped "\(", a "(" inside a
// class, an escaped backslash before "k<", and the identity escape "\<!".
for (const [src, expected, samples] of [
  ['/\\(?<style>/', '/\\(?\\x3cstyle>/', ['(<style>', '<style>', 'style>']],
  ['/[(?<style>]/', '/[(?\\x3cstyle>]/', ['(', '<', 's', 'x']],
  ['/\\\\k<style/', '/\\\\k\\x3cstyle/', ['\\k<style', 'k<style']],
  ['/\\<!--/', '/\\x3c!--/', ['<!--', '!--']],
  // No u/v flag and no named group: "\k" is a plain "k" (Annex B).
  ['/\\k<style>/', '/\\k\\x3cstyle>/', ['k<style>', '<style>', 'kstyle>']],
  ['/(?<=a)\\k<style>/', '/(?<=a)\\k\\x3cstyle>/', ['ak<style>', 'k<style>']],
  // Group-looking text that declares nothing: "\k" stays a plain "k".
  ['/\\(?<style>\\k<style>/', '/\\(?\\x3cstyle>\\k\\x3cstyle>/', ['(<style>k<style>', '<style>k<style>', 'style>k<style>']],
  ['/[(?<style>]\\k<style>/', '/[(?\\x3cstyle>]\\k\\x3cstyle>/', ['(k<style>', '<k<style>', 'sk<style>', 'k<style>']],
]) {
  const out = escapeInlineMarkup(src);
  assert.equal(out, expected, src);
  for (const s of samples) assert.equal(value(out).test(s), value(src).test(s), src + ' on ' + s);
  ok('regex text, not syntax: ' + src);
}

// Templates: what is a tag and what is not.
assert.equal(escapeInlineMarkup('if(ok)`<b>`'), 'if(ok)`\\x3cb>`');
ok('a template after an if (…) head is untagged and escaped');
for (const src of ['this`<b>`', 'f()`<b>`', 'a[0]`<b>`', 'a.default`<b>`', 'a.true`<b>`']) {
  assert.throws(() => escapeInlineMarkup(src), /tagged template/, src);
}
ok('this, calls and member accesses tag templates, including keyword property names');

for (const src of ['if(a<b)c()', 'for(var i=0;i<n;i++);', 'x=a<script', '"a < b"', '"a<1"']) {
  assert.equal(escapeInlineMarkup(src), src, src);
}
ok('code comparisons and non-markup "<" left alone');

assert.throws(() => escapeInlineMarkup('tag`<b>`'), /tagged template/);
ok('a tagged template with markup is refused, not silently changed');

{
  const once = escapeInlineMarkup('var a="<style>",r=/<\\/style/;');
  assert.equal(escapeInlineMarkup(once), once);
  ok('idempotent');
}

// 2. Every shipped bundle went through the escaper and leaves nothing an
// HTML-regex optimiser would read as a tag. The regexes are the shapes
// LiteSpeed, WP Rocket and Autoptimize use to find styles, scripts, links,
// lazy-loadable media and comments in the page.
const dir = new URL('../../../frontend/js/', import.meta.url);
const bundles = readdirSync(dir).filter((f) => f.endsWith('.min.js'));
assert.ok(bundles.includes('bootstrap.min.js'), 'bootstrap.min.js is among the bundles');
const TAG_SHAPES = /<\/?(?:style|script|link|iframe|img|noscript|template|textarea|video|audio|source|picture)\b|<!--/i;
for (const f of bundles) {
  const src = readFileSync(new URL(f, dir), 'utf8');
  assert.equal(escapeInlineMarkup(src), src, f + ' is not escaped: run npm run build:min');
  const hit = src.match(TAG_SHAPES);
  assert.equal(hit, null, f + ' still contains ' + (hit && JSON.stringify(src.slice(hit.index - 30, hit.index + 30))));
  ok(f + ' carries no markup-looking literal');
}

// 3. The failure as it happened: the CSS pass's style-block regex over the
// bootstrap printed inside its <script> finds nothing to lift out.
{
  const boot = readFileSync(new URL('bootstrap.min.js', dir), 'utf8');
  const page = '<head><script id="faz-cookie-manager-js-before">' + boot + '</script></head>';
  assert.equal(/<style\b[^>]*>[\s\S]*?<\/style\s*>/i.test(page), false);
  ok('no <style>…</style> block found inside the inline bootstrap');
}

console.log(`inline-markup-literals: ${passed} passed, 0 failed`);
