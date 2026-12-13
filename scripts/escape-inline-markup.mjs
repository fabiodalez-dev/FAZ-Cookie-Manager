#!/usr/bin/env node
/**
 * escape-inline-markup.mjs — spell every markup-looking "<" inside the string,
 * template and regular-expression literals of a built bundle as \x3c.
 *
 * Why: several bundles are printed INLINE in the page (the consent bootstrap
 * always, the others under the inline-bundle option). Page optimisers read the
 * raw HTML with regular expressions, not with an HTML parser, so a literal
 * "<style" inside a script body looks to them like the start of a stylesheet.
 * A theme filter that rewrites the page HTML (seen on a ThemeREX site behind
 * LiteSpeed Cache, with CSS combine off) lifted everything between the
 * bootstrap's first "<style" literal and its "</style>" literal out of the
 * <script>, moved it into <head> as visible text, and left the bootstrap a
 * syntax error — so the page showed ~38 KB of JavaScript and nothing held
 * trackers before consent. data-no-optimize on the <script> does not help:
 * such a pass never asks which element it is inside.
 *
 * "\x3c" is the same character in a string, a template and a regex (with or
 * without the u/v flags), so the bundle behaves identically, and no "<tag"
 * text is left for an optimiser to find. Code (`a<b`) is never touched, nor
 * the "<" of regex syntax: (?<name>, (?<=, (?<! and \k<name> (an escaped "\("
 * or a "(" inside a character class is text, not syntax; "\k" is a
 * back-reference only under u/v or beside a named group, else it is a "k").
 *
 * Runs after terser in `npm run build:min` (terser prints \x3c back as "<").
 * Idempotent. Usage: node scripts/escape-inline-markup.mjs <file.js>...
 */
import { parse } from 'acorn';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const MARKUP_NEXT = /[A-Za-z\/!?]/;

function escapeString(raw) {
	let out = '';
	for (let i = 0; i < raw.length; i++) {
		const ch = raw[i];
		if (ch === '\\') {
			// "\<" is an identity escape of "<": rewrite it whole, never split.
			if (raw[i + 1] === '<' && MARKUP_NEXT.test(raw[i + 2] || '')) {
				out += '\\x3c';
			} else {
				out += ch + (raw[i + 1] === undefined ? '' : raw[i + 1]);
			}
			i++;
			continue;
		}
		out += ch === '<' && MARKUP_NEXT.test(raw[i + 1] || '') ? '\\x3c' : ch;
	}
	return out;
}

// Does the pattern declare a named group? Walked with the same grammar as
// escapeRegex, so an escaped "\(" or a "(" inside a class does not count.
function hasNamedGroup(raw) {
	let inClass = false;
	for (let i = 0; i < raw.length; i++) {
		const ch = raw[i];
		if (ch === '\\') {
			i++;
		} else if (inClass) {
			if (ch === ']') inClass = false;
		} else if (ch === '[') {
			inClass = true;
		} else if (ch === '(' && raw[i + 1] === '?' && raw[i + 2] === '<' && raw[i + 3] !== '=' && raw[i + 3] !== '!') {
			return true;
		}
	}
	return false;
}

// A regex literal is walked with its own grammar: an escape is a pair, a
// character class runs to its unescaped "]", and only an unescaped "(" outside
// a class followed by "?<" opens group syntax ((?<name>, (?<=, (?<!), as only
// "\k<" outside a class names a back-reference. Every other markup "<" is text.
function escapeRegex(raw) {
	let out = '';
	let inClass = false;
	// "\k<" names a back-reference only under the u/v flags or when the pattern
	// declares a named group. Otherwise (Annex B) "\k" is an identity escape of
	// "k" and the "<" after it is text, escaped like any other.
	const flags = raw.slice(raw.lastIndexOf('/') + 1);
	const namedRefs = /[uv]/.test(flags) || hasNamedGroup(raw.slice(1, raw.lastIndexOf('/')));
	for (let i = 0; i < raw.length; i++) {
		const ch = raw[i];
		if (ch === '\\') {
			const next = raw[i + 1];
			if (next === '<' && MARKUP_NEXT.test(raw[i + 2] || '')) {
				out += '\\x3c';
				i++;
				continue;
			}
			if (next === 'k' && raw[i + 2] === '<' && !inClass && namedRefs) {
				out += '\\k<';
				i += 2;
				continue;
			}
			out += ch + (next === undefined ? '' : next);
			i++;
			continue;
		}
		if (inClass) {
			if (ch === ']') inClass = false;
		} else if (ch === '[') {
			inClass = true;
		} else if (ch === '(' && raw[i + 1] === '?' && raw[i + 2] === '<') {
			out += '(?<';
			i += 2;
			continue;
		}
		out += ch === '<' && MARKUP_NEXT.test(raw[i + 1] || '') ? '\\x3c' : ch;
	}
	return out;
}

export function escapeInlineMarkup(src) {
	const edits = [];
	const ast = parse(src, { ecmaVersion: 'latest', sourceType: 'script', allowHashBang: true });

	function rewrite(node, escape, tagged = false) {
		const raw = src.slice(node.start, node.end);
		const next = escape(raw);
		if (next === raw) return;
		if (tagged) {
			throw new Error('escape-inline-markup: markup "<" in a tagged template at offset ' + node.start + '; spell it differently in the source');
		}
		edits.push([node.start, node.end, next]);
	}

	function visit(node, parent) {
		if (node.type === 'Literal') {
			if (node.regex) rewrite(node, escapeRegex);
			else if (typeof node.value === 'string') rewrite(node, escapeString);
		} else if (node.type === 'TemplateElement') {
			rewrite(node, escapeString, parent && parent.type === 'TaggedTemplateExpression');
			return;
		}
		for (const value of Object.values(node)) {
			if (Array.isArray(value)) {
				for (const child of value) {
					if (child && typeof child.type === 'string') visit(child, child.type === 'TemplateElement' ? parent : node);
				}
			} else if (value && typeof value.type === 'string') {
				visit(value, node);
			}
		}
	}

	visit(ast, null);
	edits.sort((a, b) => a[0] - b[0]);
	let out = src;
	for (let k = edits.length - 1; k >= 0; k--) {
		const [s, e, text] = edits[k];
		out = out.slice(0, s) + text + out.slice(e);
	}
	return out;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
	const files = process.argv.slice(2);
	if (!files.length) {
		console.error('usage: node scripts/escape-inline-markup.mjs <file.js>...');
		process.exit(2);
	}
	for (const file of files) {
		const src = readFileSync(file, 'utf8');
		const out = escapeInlineMarkup(src);
		if (out !== src) {
			writeFileSync(file, out);
			console.log('escaped markup literals in ' + file);
		}
	}
}
