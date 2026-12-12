#!/usr/bin/env node
/**
 * escape-inline-markup.mjs — spell every markup-looking "<" inside the string,
 * template and regular-expression literals of a built bundle as \x3c.
 *
 * Why: several bundles are printed INLINE in the page (the consent bootstrap
 * always, the others under the inline-bundle option). Page optimisers read the
 * raw HTML with regular expressions, not with an HTML parser, so a literal
 * "<style" inside a script body looks to them like the start of a stylesheet.
 * LiteSpeed Cache's CSS combine lifted everything between the bootstrap's
 * first "<style" literal and its "</style>" literal out of the <script>, moved
 * it into <head> as visible text, and left the bootstrap a syntax error — so
 * the page showed ~38 KB of JavaScript and nothing held trackers before
 * consent. data-no-optimize on the <script> does not help: the CSS pass never
 * asks which element it is inside.
 *
 * "\x3c" is the same character in a string, a template and a regex (with or
 * without the u/v flags), so the bundle behaves identically, and no "<tag"
 * text is left for an optimiser to find. Code (`a<b`) is never touched, nor
 * the "<" of regex syntax: (?<name>, (?<=, (?<! and \k<name> (an escaped "\("
 * or a "(" inside a character class is text, not syntax).
 *
 * Runs after terser in `npm run build:min` (terser prints \x3c back as "<").
 * Idempotent. Usage: node scripts/escape-inline-markup.mjs <file.js>...
 */
import { tokenizer, tokTypes as tt } from 'acorn';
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

// A regex literal is walked with its own grammar: an escape is a pair, a
// character class runs to its unescaped "]", and only an unescaped "(" outside
// a class followed by "?<" opens group syntax ((?<name>, (?<=, (?<!), as only
// "\k<" outside a class names a back-reference. Every other markup "<" is text.
function escapeRegex(raw) {
	let out = '';
	let inClass = false;
	for (let i = 0; i < raw.length; i++) {
		const ch = raw[i];
		if (ch === '\\') {
			const next = raw[i + 1];
			if (next === '<' && MARKUP_NEXT.test(raw[i + 2] || '')) {
				out += '\\x3c';
				i++;
				continue;
			}
			if (next === 'k' && raw[i + 2] === '<' && !inClass) {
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
	const stack = []; // 'T' = inside a template (tagged flag alongside), '{' = brace / ${
	const parens = []; // per open "(": does it hold an if/for/while/with head?
	let lastParenControl = false;
	let prev = null;
	for (const tok of tokenizer(src, { ecmaVersion: 'latest', sourceType: 'script', allowHashBang: true })) {
		if (tok.type === tt.backQuote) {
			const top = stack[stack.length - 1];
			if (top && top.kind === 'T') {
				stack.pop();
			} else {
				// A tag is any expression: a name, this, super, a call, a member
				// access, another template. A ")" closing an if/for/while/with
				// head ends a statement header instead: `if(ok)\`<b>\`` is untagged.
				const tagged = !!prev && (
					[tt.name, tt._this, tt._super, tt.bracketR, tt.backQuote].includes(prev.type)
					|| (prev.type === tt.parenR && !lastParenControl)
				);
				stack.push({ kind: 'T', tagged });
			}
		} else if (tok.type === tt.dollarBraceL || tok.type === tt.braceL) {
			stack.push({ kind: '{' });
		} else if (tok.type === tt.braceR) {
			stack.pop();
		} else if (tok.type === tt.parenL) {
			parens.push(!!prev && [tt._if, tt._for, tt._while, tt._with].includes(prev.type));
		} else if (tok.type === tt.parenR) {
			lastParenControl = parens.length ? parens.pop() : false;
		}
		const isTemplate = tok.type === tt.template || tok.type === tt.invalidTemplate;
		if (tok.type === tt.string || tok.type === tt.regexp || isTemplate) {
			const raw = src.slice(tok.start, tok.end);
			const next = tok.type === tt.regexp ? escapeRegex(raw) : escapeString(raw);
			if (next !== raw) {
				const top = stack[stack.length - 1];
				if (isTemplate && top && top.tagged) {
					// A tag function reads the raw text, where \x3c is four characters.
					throw new Error('escape-inline-markup: markup "<" in a tagged template at offset ' + tok.start + '; spell it differently in the source');
				}
				edits.push([tok.start, tok.end, next]);
			}
		}
		prev = tok;
	}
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
