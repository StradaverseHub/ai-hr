// The Grade H helper: what a leader's message asks for, and the words of each answer. No database and no model.
// It is read on the server, so no message and no name leaves it. It never picks a band, submits or signs off.
import { GRADEH_PERF_BANDS, GRADEH_POT_BANDS } from './gradeh-model';

export const LIST_MAX = 25;

export type HelperCard =
  | { type: 'move'; employmentId: string; name: string; bands: { pot?: string; perf?: string } }
  | { type: 'sign' };
/** One row of the thread: theirs or the helper's. */
export type HelperTurn = { mine: boolean; text: string; card?: HelperCard };
export type HelperReply = { say: string; card?: HelperCard; closed?: boolean };

export type Subject = { employmentId: string; name: string; sub: string | null };

export type Ask =
  | { kind: 'move'; who: string; pot?: string; perf?: string }
  | { kind: 'sign' | 'hods' | 'boxes' | 'fit' | 'help' }
  | { kind: 'curve'; axis: 'pot' | 'perf' | null }
  | { kind: 'who'; what: 'all' | 'nolm' | 'moved' | 'need' }
  | { kind: 'whoBand'; pot?: string; perf?: string }
  | { kind: 'whoBox'; box: string }
  | { kind: 'explain'; who: string };

const fold = (s: string) => s.normalize('NFKC').toLocaleLowerCase('en').replace(/\s+/g, ' ').trim();

/** The bands named in a few words. The two parts share no band name, so each says which part it is. Null: two for one part. */
function bandsIn(text: string): { pot?: string; perf?: string } | null {
  const found: { pot?: string; perf?: string } = {};
  for (const word of text.split(/[^a-z]+/i)) {
    const pot = GRADEH_POT_BANDS.find((b) => b.toLowerCase() === word.toLowerCase());
    const perf = GRADEH_PERF_BANDS.find((b) => b.toLowerCase() === word.toLowerCase());
    if (pot) { if (found.pot && found.pot !== pot) return null; found.pot = pot; }
    if (perf) { if (found.perf && found.perf !== perf) return null; found.perf = perf; }
  }
  return found;
}

const MOVE = /^(?:(?:please|pls|can you|could you)\s+)*(?:move|change|set|put)\s+(.+?)\s+(?:to|as|at|in)\s+([^?]+?)[.!]*$/i;

/** `boxes` are the talent status names; `names` the people on the page, so a message naming one is about them. */
export function parseAsk(message: string, names: readonly string[], boxes: readonly string[]): Ask {
  const text = message.replace(/\s+/g, ' ').trim(), low = fold(text);
  const move = MOVE.exec(text);
  if (move) {
    const bands = bandsIn(move[2]);
    const who = move[1].replace(/(?:['’]s)?\s+(?:performance|potential)?\s*(?:band|rating)?$/i, '').replace(/['’]s$/, '').trim();
    if (who && bands && (bands.pot || bands.perf)) return { kind: 'move', who, ...bands };
  }
  const named = names.filter((n) => low.includes(fold(n)));
  if (named.length === 1) return { kind: 'explain', who: named[0] };
  if (/\bfit\b.*\bcurve\b|\bfit\b.*\bai\b/.test(low) && !/\boff\b/.test(low)) return { kind: 'fit' };
  if (/\bhods?\b.*\b(submit|submitted|sign|signed)/.test(low)) return { kind: 'hods' };
  if (/\bneed\b.*\b(submit|sign)|\bbefore i (submit|sign)/.test(low)) return { kind: 'who', what: 'need' };
  if (/^(?:(?:please|can you|could you|i want to|i'd like to|ready to)\s+)*(submit|sign ?off)\b/.test(low)) return { kind: 'sign' };
  if (/\bline manager (input|rating|band)/.test(low) && /\b(no|without|missing)\b/.test(low)) return { kind: 'who', what: 'nolm' };
  if (/\bdid i (move|change)\b/.test(low)) return { kind: 'who', what: 'moved' };
  const listing = /^(who|list|show( me)?|name)\b/.test(low);
  if (listing) {
    // Longest first, so "super star" is not read as "star".
    const box = [...boxes].sort((a, b) => b.length - a.length).find((b) => low.includes(fold(b)) || fold(b).split('/').some((part) => low.includes(part)));
    if (box) return { kind: 'whoBox', box };
    if (/\b(moved|changed)\b/.test(low)) return { kind: 'who', what: 'moved' };
  }
  if (/\b(curve|spread|distribution|ratio)\b/.test(low)) {
    return { kind: 'curve', axis: /\bpotential\b/.test(low) ? 'pot' : /\bperformance\b/.test(low) ? 'perf' : null };
  }
  if (/\b(summary|summarise|summarize|boxes|talent box)\b/.test(low)) return { kind: 'boxes' };
  if (listing) {
    const band = bandsIn(text.replace(/^(who|list|show( me)?|name)\b/i, '').replace(/\bshow me\b/i, ''));
    if (band && (band.pot || band.perf)) return { kind: 'whoBand', ...band };
    if (/\b(my people|everyone|everybody|all)\b/.test(low)) return { kind: 'who', what: 'all' };
  }
  const about = /^(?:explain|tell me about|what about|why is|how is|open)\s+(.+?)[?.!]*$/i.exec(text)
    ?? /^should i (?:move|change)\s+(.+?)(?:\s+to\b.*?)?[?.!]*$/i.exec(text);
  if (about) return { kind: 'explain', who: about[1].trim() };
  return { kind: 'help' };
}

/** The one person these words name, by full name or part of one. */
export function subjectOf<T extends Subject>(people: readonly T[], words: string): { person: T } | { why: string } {
  const low = fold(words);
  let hit = people.filter((p) => fold(p.name) === low);
  if (!hit.length && low.length > 1) hit = people.filter((p) => fold(p.name).includes(low));
  if (hit.length === 1) return { person: hit[0] };
  if (!hit.length) return { why: 'Nobody called that is in your Grade H list.' };
  return { why: `More than one person matches: ${hit.slice(0, 6).map((p) => (p.sub ? `${p.name} (${p.sub})` : p.name)).join('; ')}. Say the full name.` };
}

export const people = (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`;

/** One name a line. Past the limit the rest is a count. */
export function listReply(head: string, rows: readonly { name: string; fact?: string | null }[]): string {
  if (!rows.length) return `${head}: nobody.`;
  const lines = rows.slice(0, LIST_MAX).map((r) => (r.fact ? `- ${r.name} — ${r.fact}` : `- ${r.name}`));
  if (rows.length > LIST_MAX) lines.push(`and ${rows.length - LIST_MAX} more on the page.`);
  return [`${head}: ${people(rows.length)}.`, ...lines].join('\n');
}

export function spreadReply(title: string, rows: readonly { band: string; count: number; target: number; gap: number; off: boolean }[]): string {
  return [`${title}, people against the curve:`, ...rows.map((r) =>
    `- ${r.band} — ${people(r.count)}, expected ${r.target}%, ${r.gap === 0 ? 'as expected' : `${Math.abs(r.gap)} ${r.gap > 0 ? 'under' : 'over'}`}${r.off ? ' (off the curve)' : ''}`,
  )].join('\n');
}
