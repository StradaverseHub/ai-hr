#!/usr/bin/env node
/**
 * Board 0364a272 — move catalog strings in the given namespaces onto organisation-name tokens.
 *
 *   node scripts/organisation-names/tokenize-catalogs.mjs --scope rewards,rewardDesk --write
 *   node scripts/organisation-names/tokenize-catalogs.mjs --scope rewards            (dry run: report only)
 *
 * `--scope` takes catalog key prefixes (a top-level namespace, or a dotted path; a trailing `*` matches a namespace
 * prefix such as `reward*`). `--skip` takes exact keys or prefixes to leave untouched (statutory wording, tenant data,
 * a level name that already means the new level). Every message is parsed as ICU and only LITERAL text is rewritten,
 * so argument names (`{company}`), select keys and rich-text tag names never change. Lines outside the converted
 * keys are left byte-identical, so the change merges beside other branches' catalog edits.
 *
 * English is converted by rule. A translation is converted only where its English key was, and only to the terms the
 * English text used: each language's previous words for those terms (lib/organisation-names.ts) are replaced. Forms
 * a rule cannot place (an inflected Tamil noun, a word the English did not use) are reported, never guessed.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(join(root, 'node_modules/next-intl/package.json'));
let parse;
try { ({ parse } = require('@formatjs/icu-messageformat-parser')); }
catch { ({ parse } = createRequire(join(root, 'node_modules/.pnpm/node_modules/@formatjs/icu-messageformat-parser/package.json'))('@formatjs/icu-messageformat-parser')); }

const args = Object.fromEntries(process.argv.slice(2).reduce((out, arg, i, all) => {
  if (arg.startsWith('--')) out.push([arg.slice(2), all[i + 1] && !all[i + 1].startsWith('--') ? all[i + 1] : true]);
  return out;
}, []));
const scopes = String(args.scope ?? '').split(',').map(s => s.trim()).filter(Boolean);
const skips = String(args.skip ?? '').split(',').map(s => s.trim()).filter(Boolean);
if (!scopes.length) { console.error('--scope is required'); process.exit(2); }
const inScope = key => scopes.some(s => s.endsWith('*') ? key.startsWith(s.slice(0, -1)) : key === s || key.startsWith(`${s}.`))
  && !skips.some(s => key === s || key.startsWith(`${s}.`));

/* ─── English rules: ordered, longest phrase first ─── */
const t = term => `[[${term}]]`;
const EN_RULES = [
  [/\bBusiness Unit Heads\b/g, `${t('role.businessGroupHead')}s`], [/\bBusiness Unit Head\b/g, t('role.businessGroupHead')],
  [/\bProxy BU CEO\b/g, t('role.businessGroupCeoProxy')], [/\bBU CEO proxy\b/g, t('role.businessGroupCeoProxy')],
  [/\bBU CEO[’']s proxy\b/g, t('role.businessGroupCeoProxy')],
  [/\bCompany CEOs\b/g, `${t('role.legalEntityCeo')}s`], [/\bCompany CEO\b/g, t('role.legalEntityCeo')],
  [/\bBU CEOs\b/g, `${t('role.businessGroupCeo')}s`], [/\bBU CEO\b/g, t('role.businessGroupCeo')],
  [/\bBusiness Units\b/g, t('businessGroup.other')], [/\bBusiness Unit\b/g, t('businessGroup.one')],
  [/\bBusiness units\b/g, t('businessGroup.other')], [/\bBusiness unit\b/g, t('businessGroup.one')],
  [/\bbusiness units\b/g, t('businessGroup.otherLower')], [/\bbusiness unit\b/g, t('businessGroup.oneLower')],
  [/\bBUs\b/g, `${t('businessGroup.short')}s`], [/\bBU\b/g, t('businessGroup.short')],
  [/\bBusiness groups\b/g, t('groupRoot.other')], [/\bBusiness group\b/g, t('groupRoot.one')],
  [/\bbusiness groups\b/g, t('groupRoot.otherLower')], [/\bbusiness group\b/g, t('groupRoot.oneLower')],
  [/\bCompanies\b/g, t('legalEntity.other')], [/\bCompany\b/g, t('legalEntity.one')],
  [/\bcompanies\b/g, t('legalEntity.otherLower')], [/\bcompany\b/g, t('legalEntity.oneLower')],
];
/** Old words the rules do not convert on purpose, reported for a person to decide. */
const EN_REPORT = [/\bCOMPAN(Y|IES)\b/, /\bBusiness Group\b/, /\bBUSINESS UNIT\b/];

/* ─── Each language's previous words, read from the owner so the two cannot drift ─── */
const namesSource = readFileSync(join(root, 'lib/organisation-names.ts'), 'utf8');
const previousBlock = namesSource.slice(namesSource.indexOf('export const PREVIOUS_ORGANISATION_NAMES'), namesSource.indexOf('export const DECIDED_ORGANISATION_NAMES'));
function previousNames(locale) {
  const block = previousBlock.slice(previousBlock.indexOf(`  ${locale}: flatten({`));
  const body = block.slice(0, block.indexOf('  }),'));
  const levels = {};
  for (const m of body.matchAll(/(groupRoot|businessGroup|legalEntity): level\(([^)]*)\)/g)) {
    const [one, other, oneLower, otherLower, short] = [...m[2].matchAll(/'([^']*)'/g)].map(x => x[1]);
    Object.assign(levels, { [`${m[1]}.one`]: one, [`${m[1]}.other`]: other, [`${m[1]}.oneLower`]: oneLower, [`${m[1]}.otherLower`]: otherLower, [`${m[1]}.short`]: short });
  }
  const roles = /role: \{([^}]*)\}/.exec(body)[1];
  for (const m of roles.matchAll(/(\w+): '([^']*)'/g)) levels[`role.${m[1]}`] = m[2];
  return levels;
}

/* ─── Literal ranges of an ICU message ─── */
function literalRanges(message) {
  let ast;
  try { ast = parse(message, { captureLocation: true, ignoreTag: false }); } catch { return null; }
  const out = [];
  const walk = nodes => { for (const node of nodes) {
    if (node.type === 0 && node.location) out.push([node.location.start.offset, node.location.end.offset]);
    if (node.options) for (const option of Object.values(node.options)) walk(option.value);
    if (node.children) walk(node.children);
  } };
  walk(ast);
  return out;
}
function rewriteLiterals(message, rewrite) {
  const ranges = literalRanges(message);
  if (!ranges) return { text: message, unparsable: true };
  let text = '', at = 0;
  for (const [start, end] of ranges) { text += message.slice(at, start) + rewrite(message.slice(start, end)); at = end; }
  return { text: text + message.slice(at) };
}
const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/* ─── Catalog lines with their key paths (2-space pretty JSON) ─── */
function* stringLines(lines) {
  const stack = [];
  for (let i = 0; i < lines.length; i++) {
    const open = lines[i].match(/^( *)"((?:[^"\\]|\\.)*)": \{$/);
    if (open) { const depth = open[1].length / 2; stack.length = depth - 1; stack[depth - 1] = JSON.parse(`"${open[2]}"`); continue; }
    const leaf = lines[i].match(/^( *)"((?:[^"\\]|\\.)*)": ("(?:[^"\\]|\\.)*")(,?)$/);
    if (leaf) { const depth = leaf[1].length / 2; yield { i, key: [...stack.slice(0, depth - 1), JSON.parse(`"${leaf[2]}"`)].join('.'), indent: leaf[1], rawKey: leaf[2], value: JSON.parse(leaf[3]), comma: leaf[4] }; }
  }
}
const lineOf = (entry, value) => `${entry.indent}"${entry.rawKey}": ${JSON.stringify(value)}${entry.comma}`;

/** Other words a language's catalogs already use for a level, beside the owner's previous name (converted the same way). */
const EXTRA_WORDS = { zh: { businessGroup: ['业务单元'] } };
/** Suffixes written onto a noun (Malay -nya: "syarikatnya" is "its company"); the token keeps the suffix after it. */
const SUFFIXES = { ms: ['nya'] };

const report = { converted: {}, untouchedOldWords: [], untranslatedForms: [], unparsable: [] };
function convertFile(path, locale, englishTerms) {
  const raw = readFileSync(path, 'utf8');
  const lines = raw.split('\n');
  const termsByKey = {};
  let changed = 0;
  const previous = locale === 'en' ? null : previousNames(locale);
  for (const entry of stringLines(lines)) {
    if (!inScope(entry.key)) continue;
    let next;
    if (locale === 'en') {
      const result = rewriteLiterals(entry.value, text => EN_RULES.reduce((s, [re, to]) => s.replace(re, to), text));
      if (result.unparsable) { report.unparsable.push(`${path}:${entry.key}`); continue; }
      next = result.text;
      for (const re of EN_REPORT) if (re.test(next)) report.untouchedOldWords.push(`${path}:${entry.key}: ${next}`);
      if (next !== entry.value) termsByKey[entry.key] = [...next.matchAll(/\[\[([^\]]+)\]\]/g)].map(m => m[1]);
    } else {
      const terms = englishTerms[entry.key];
      if (!terms) continue;
      // 1. Untranslated English inside a translation takes the English rules.
      // 2. This language's previous word for each level the English used: the case of the match picks the form
      //    (capitalised → name, lower case → in a sentence) and the English order picks singular or plural.
      const levels = [...new Set(terms.filter(term => !term.startsWith('role.')).map(term => term.split('.')[0]))];
      const queue = [...terms];
      const variants = [];
      for (const level of levels) {
        const words = new Set([previous[`${level}.one`], previous[`${level}.other`], previous[`${level}.oneLower`], previous[`${level}.otherLower`]]);
        for (const extra of EXTRA_WORDS[locale]?.[level] ?? []) words.add(extra);
        for (const word of [...words]) { words.add(word[0].toUpperCase() + word.slice(1)); words.add(word[0].toUpperCase() + word.slice(1).toLowerCase()); words.add(word.toLowerCase()); }
        for (const word of words) variants.push([level, word]);
      }
      for (const term of terms.filter(term => term.startsWith('role.'))) if (previous[term]) variants.push([term, previous[term]]);
      variants.sort((a, b) => b[1].length - a[1].length);
      const pick = (level, word) => {
        if (level.startsWith('role.')) { queue.splice(queue.indexOf(level), 1); return level; }
        const plural = [previous[`${level}.other`], previous[`${level}.otherLower`]].some(w => w.toLowerCase() === word.toLowerCase())
          && ![previous[`${level}.one`], previous[`${level}.oneLower`]].some(w => w.toLowerCase() === word.toLowerCase());
        const next = queue.find(q => q.startsWith(`${level}.`) && !q.endsWith('.short'));
        if (next) queue.splice(queue.indexOf(next), 1);
        const many = plural || (next ? /\.other/.test(next) : false);
        const lower = word[0] !== word[0].toUpperCase() || word[0] === word[0].toLowerCase() && /^[^A-Za-z]/.test(word) && next && /Lower$/.test(next);
        return `${level}.${many ? 'other' : 'one'}${lower ? 'Lower' : ''}`;
      };
      const result = rewriteLiterals(entry.value, text => {
        // Languages written without spaces (zh, th) have no word boundary to test; elsewhere a match must be a whole word.
        const bounded = !['zh', 'th'].includes(locale);
        const suffix = (SUFFIXES[locale] ?? []).map(x => `${x}(?![\\p{L}\\p{M}])|`).join('');
        const wordRe = word => new RegExp(bounded ? `(?<![\\p{L}\\p{M}\\[.])${escapeRe(word)}(?=${suffix}(?![\\p{L}\\p{M}\\]]))` : `(?<!\\[\\[[^\\]]*)${escapeRe(word)}`, 'gu');
        let out = text;
        // Role titles first: a translated title can contain an English one ("Proksi BU CEO").
        for (const [level, word] of variants.filter(([level]) => level.startsWith('role.'))) out = out.replace(wordRe(word), () => `[[${pick(level, word)}]]`);
        out = EN_RULES.reduce((s, [re, to]) => s.replace(re, to), out);
        for (const [level, word] of variants.filter(([level]) => !level.startsWith('role.'))) out = out.replace(wordRe(word), match => `[[${pick(level, match)}]]`);
        return out;
      });
      if (result.unparsable) { report.unparsable.push(`${path}:${entry.key}`); continue; }
      next = result.text;
      // A language with one word for both numbers (ms, zh, th, vi) writes an English plural with the singular token.
      const samePlural = level => previous[`${level}.one`] === previous[`${level}.other`];
      const present = term => {
        if (next.includes(`[[${term.replace(/Lower$/, '')}`) || next.includes(`[[${term}]]`)) return true;
        const [level, form] = term.split('.');
        return !term.startsWith('role.') && samePlural(level) && next.includes(`[[${level}.${form.replace(/^other/, 'one')}`);
      };
      const missing = terms.filter(term => !present(term));
      if (missing.length && entry.value !== '') report.untranslatedForms.push(`${path}:${entry.key}: needs ${[...new Set(missing)].join(', ')} — ${entry.value}`);
    }
    if (next !== entry.value) { lines[entry.i] = lineOf(entry, next); changed++; }
  }
  const out = lines.join('\n');
  JSON.parse(out);
  report.converted[path] = changed;
  if (args.write && changed) writeFileSync(path, out);
  return termsByKey;
}

for (const catalog of ['messages', 'messages/ai-centre']) {
  const english = convertFile(join(root, catalog, 'en.json'), 'en');
  for (const locale of ['ms', 'zh', 'th', 'vi', 'ta']) convertFile(join(root, catalog, `${locale}.json`), locale, english);
}
const rel = s => s.replace(`${root}/`, '');
console.log(JSON.stringify({
  write: !!args.write, scopes, skips,
  converted: Object.fromEntries(Object.entries(report.converted).map(([k, v]) => [rel(k), v])),
  untouchedOldWords: report.untouchedOldWords.map(rel), untranslatedForms: report.untranslatedForms.map(rel), unparsable: report.unparsable.map(rel),
}, null, 2));
