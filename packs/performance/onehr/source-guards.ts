/**
 * TypeScript port of OneHR's grounding, limit, email-wave, export and guard pure functions at the parity baseline
 * `cc994df2` (ai-hr rewrite P1 slice 2b), from `app.py` and `ai_draft.py`.
 *
 * Each function mirrors the OneHR definition named in its comment, recorded in scripts/onehr-parity/parity-manifest.json,
 * and is held to the re-derived fixture by test/onehr-parity-guards-cc994df2.test.ts. Python's regular expressions are
 * Unicode-aware where JavaScript's are not (`\d`, `\b`, `\s`, case folding): the cases are ASCII text plus the curly
 * apostrophe, so a difference on other text is possible and not covered.
 */

// ---- Remark grounding (app.py `_rg_*`, `_remark_grounding_error`, `_rewrite_grounding_error`) ---------------------

/** OneHR `_RG_STOP`: common words that never count as new. */
const rgStop = new Set(`about after also always been before being colleague could does done during each every from have
  into just like made make many more most much only other over really remark result situation task action some such
  than that their them then there these they this those very well were what when where which while will with would
  should your`.split(/\s+/));
/** OneHR `_RG_NUMWORDS`: spelled numbers an agent might invent ("one" left out). */
const rgNumWords = new Set(`two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen
  seventeen eighteen nineteen twenty thirty forty fifty sixty seventy eighty ninety hundred thousand million billion
  dozen dozens hundreds thousands millions`.split(/\s+/));
/** OneHR `_RG_APPROVE_RE`: a reply that approves the draft the agent just showed. */
const rgApprove = new RegExp(
  "^\\s*(yes|yeah|yep|yup|ok(ay)?|sure|great|perfect|correct|good|fine|lgtm|all good|go ahead|"
  + "(please )?save( it| that| this)?|use (it|that|this)|"
  + "(that|this|it)('?s| is| looks| sounds| reads)? ?(good|great|fine|right|perfect|correct|it)|"
  + "looks? (good|great|fine|right)|sounds? (good|great|fine|right))\\b", 'i');

/** OneHR `_rg_norm`: a word's stem for comparison. */
export function rgNorm(word: string): string {
  let w = word.toLowerCase().replaceAll('’', "'");
  if (w.endsWith("'s")) w = w.slice(0, -2);
  w = w.replace(/^'+|'+$/g, '');
  for (const suf of ['ing', 'ed', 'es', 'ly', 's']) {
    if (w.endsWith(suf) && w.length - suf.length >= 3) {
      w = w.slice(0, -suf.length);
      break;
    }
  }
  if (w.endsWith('e') && w.length > 3) w = w.slice(0, -1);
  return w;
}

/** OneHR `_rg_words`: the content words of a text (four letters or more, not a stop word). */
export function rgWords(text: string | null | undefined): string[] {
  return ((text ?? '').toLowerCase().match(/[a-z][a-z'’]*/g) ?? []).filter((w) => w.length >= 4 && !rgStop.has(w));
}

/** OneHR `_rg_numbers`: figures normalised so '1,200', '1200' and '1200.0' match, plus spelled numbers. */
export function rgNumbers(text: string | null | undefined): Set<string> {
  const out = new Set<string>();
  for (const m of (text ?? '').match(/\d[\d,]*(?:\.\d+)?/g) ?? []) {
    out.add(Number(m.replaceAll(',', '')).toFixed(4).replace(/0+$/, '').replace(/\.$/, ''));
  }
  for (const w of (text ?? '').toLowerCase().match(/[a-z]+/g) ?? []) if (rgNumWords.has(w)) out.add(w);
  return out;
}

export type ChatTurn = { role?: string | null; content?: string | null };
const pySorted = (xs: Iterable<string>) => [...xs].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

/** OneHR `_remark_grounding_error`: null when a text to be saved as a person's words says only what they said (plus
 * the screen's facts), else the refusal fed back to the model. */
export function remarkGroundingError(history: ChatTurn[] | null, text: string, extra: string | null = '',
  tool = 'set_feedback_remark', ratio = 0.25, strict = false, floor = 3): string | null {
  const words = rgWords(text);
  const nums = rgNumbers(text);
  if (words.length === 0 && nums.size === 0) return null;
  const turns = (history ?? []).filter((m) => m.role === 'user' || m.role === 'agent');
  let users = turns.filter((m) => m.role === 'user').map((m) => m.content || '');
  if (!strict) users = users.slice(-10);
  let src = `${users.join(' ')} ${extra || ''}`;
  const lastU = turns.map((m) => m.role).lastIndexOf('user');
  if (!strict && lastU >= 0 && rgApprove.test(turns[lastU]?.content || '')) {
    let prev = '';
    for (let i = lastU - 1; i >= 0; i -= 1) {
      if (turns[i]?.role === 'agent') { prev = turns[i]?.content || ''; break; }
    }
    src += ` ${prev}`;
  }
  if (!strict) {
    src += ` ${(history ?? []).filter((m) => m.role === 'tool' && !(m.content || '').includes('NOT SAVED --'))
      .map((m) => m.content || '').join(' ')}`;
  }
  const have = new Set(rgWords(src).map(rgNorm));
  const novel = pySorted(new Set(words.filter((w) => !have.has(rgNorm(w)))));
  const srcNums = rgNumbers(src);
  const badNums = pySorted([...nums].filter((n) => !srcNums.has(n)));
  const allowed = Math.max(floor, Math.trunc(words.length * ratio));
  if (badNums.length === 0 && novel.length <= allowed) return null;
  const what: string[] = [];
  if (badNums.length) what.push(`figures they never gave: ${badNums.slice(0, 6).join(', ')}`);
  if (novel.length > allowed) what.push(`things they did not say: ${novel.slice(0, 6).join(', ')}`);
  if (strict) {
    return `NOT SAVED -- this remark must be ONLY their own words, and that wording adds ${what.join('; ')}. Use what they `
      + 'actually told you (you may tidy the order and grammar, never add to it). If a side is missing -- a '
      + "strength, or an area they're still developing -- ASK them for it in their own words; do not offer "
      + 'to write it for them, and do not say anything is saved. Tell them which words were not theirs, '
      + 'and ask for the missing piece from their own story: an example of a strength (what happened, what '
      + "they did), or an area they're still developing (what's getting in the way, what would help).";
  }
  return `NOT SAVED -- that wording adds ${what.join('; ')}. Save only their own words, or a draft they have approved: `
    + `put the exact wording in your message, ask if it reads right, and call ${tool} only after they say `
    + 'yes. Never add a detail, outcome or number they did not give -- if you need a figure, ASK them '
    + 'for it.';
}

/** OneHR `_rewrite_grounding_error`: the 'Draft with AI' rewrite may re-word, never add (45% new words at most). */
export function rewriteGroundingError(draftText: string | null, instruction: string | null, context: string | null,
  text: string): string | null {
  if (!(draftText || '').trim()) {
    return 'Write a few words of your own first -- the AI can polish what you wrote, not invent it.';
  }
  const src = [{ role: 'user', content: `${draftText || ''} ${instruction || ''}` }];
  const err = remarkGroundingError(src, text, context || '', 'rewrite', 0.45);
  if (!err) return null;
  const m = /figures they never gave: ([^;.]+)/.exec(err);
  const w = /things they did not say: ([^.]+)/.exec(err);
  const what = m ? `figures you didn't write (${m[1]})`
    : (w ? `details you didn't write (${w[1]})` : "details you didn't write");
  return `The AI draft added ${what}, so it wasn't applied. If those are true, add them in your own words `
    + 'and try again -- or pick Polish or Shorter.';
}

// ---- Limits (app.py `_calib_remark_over`) ------------------------------------------------------------------------

/** OneHR `CALIB_REMARK_MAX_CHARS` (the BU CEO tier) and `_REVIEW_REMARK_MAX_WORDS` (every other tier). */
export const calibRemarkMaxChars = 1000;
export const reviewRemarkMaxWords = 300;
const commas = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

/** OneHR `_calib_remark_over`: the refusal for a justification over its tier's ceiling, or null. */
export function calibRemarkOver(tier: string | null, text: string | null): string | null {
  const t = (text || '').trim();
  if (tier === 'buceo' || tier === 'bugrp') {
    const len = [...t].length;
    if (len > calibRemarkMaxChars) {
      return `That remark is ${len} characters, over the ${commas(calibRemarkMaxChars)} limit (about 100 words). Shorten it and try again.`;
    }
    return null;
  }
  const n = t ? t.split(/\s+/).length : 0;
  if (n > reviewRemarkMaxWords) {
    return `That remark is ${n} words, over the ${reviewRemarkMaxWords}-word limit. Shorten it and try again.`;
  }
  return null;
}

// ---- Email waves (app.py `email_wave_minutes`, `email_wave_error`, `_email_wave_at`) ------------------------------

/** OneHR `OUTBOX_PER_MIN`, `EMAIL_WAVE_SIZE_RANGE`, `EMAIL_WAVE_GAP_RANGE`. */
export const outboxPerMin = 30;
export const emailWaveSizeRange = [25, 2000] as const;
export const emailWaveGapRange = [5, 240] as const;

/** OneHR `email_wave_minutes`: minutes a wave of `size` takes at OUTBOX_PER_MIN (rounded up). */
export function emailWaveMinutes(size: number): number {
  return Math.ceil(Math.trunc(size) / outboxPerMin);
}

/** OneHR `email_wave_error`: '' when (size, gap) can be saved, else why not. */
export function emailWaveError(size: number | null, gap: number | null): string {
  let [lo, hi]: readonly [number, number] = emailWaveSizeRange;
  if (size === null || !(lo <= size && size <= hi)) return `People per wave: from ${lo} to ${commas(hi)}.`;
  [lo, hi] = emailWaveGapRange;
  if (gap === null || !(lo <= gap && gap <= hi)) return `Minutes between waves: from ${lo} to ${hi}.`;
  const need = emailWaveMinutes(size);
  if (gap < need) {
    return `A wave of ${commas(size)} takes about ${need} minutes to go out at ${outboxPerMin} a minute, so leave at least ${need} minutes between `
      + 'waves, or make the waves smaller.';
  }
  return '';
}

export type WaveRules = { on: boolean; size: number; gap: number };
const pad = (n: number, w = 2) => String(n).padStart(w, '0');

/** OneHR `_email_wave_at`: the i-th email's send_after, start + (i // size) x gap minutes, as UTC text; null with waves
 * off. `start` is a UTC instant (OneHR passes a naive UTC datetime). */
export function emailWaveAt(i: number, rules: WaveRules, start: Date): string | null {
  if (!rules.on) return null;
  const d = new Date(start.getTime() + Math.floor(i / rules.size) * rules.gap * 60_000);
  return `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} `
    + `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
}

// ---- Export cells (app.py `_xl_num`, `_rr_cell`, `_csv_cell`, `_RR_EXPORT_HEADER`) ---------------------------------

/** OneHR `_xl_num`: a decimal written as text ('3.50') becomes a number; a whole number stays text (leading zeros). */
export function xlNum<T>(v: T): T | number {
  if (typeof v === 'string' && /^-?\d+\.\d+$/.test(v.trim())) return Number(v.trim());
  return v;
}

/** OneHR `_rr_cell`: a text cell that could run as a formula gets a leading apostrophe. */
export function rrCell<T>(v: T): T | string {
  if (typeof v === 'string' && ['=', '+', '-', '@', '\t', '\r'].includes(v.slice(0, 1))) return `'${v}`;
  return v;
}

/** OneHR `_csv_cell`: `_rr_cell`, except a plain signed number ('-0.25', '+3', '-12%') stays a number. */
export function csvCell<T>(v: T): T | string {
  if (typeof v === 'string' && /^[+-]?\d+(?:[.,]\d+)*%?$/.test(v.trim())) return v;
  return rrCell(v);
}

/** OneHR `_RR_EXPORT_HEADER`: the rating record workbook's 44 columns, in order. */
export const rrExportHeader = [
  'Employee ID', 'Name', 'Business Group', 'Company', 'Department', 'Job Grade', 'Job Title',
  'PM mechanism', 'PM self score', 'PM self band', 'PM self weight covered %',
  'PM manager-approved score', 'PM manager-approved band',
  'PM band after HOD', 'PM band after BU CEO', 'PM band after BG CEO', 'PM band after calibration group',
  'PM super admin override', 'PM final band', 'PM final band decided by',
  '360 score', '360 max', '360 raters submitted', '360 valid',
  'Competency status', 'Competency self score', 'Competency reviewed score', 'Competency max',
  'Potential score (combined)', 'Potential score out of', 'Potential 360 share %', 'Potential competency share %',
  'Potential basis',
  'Potential band (computed)', 'Potential band after HOD', 'Potential band after BU CEO',
  'Potential band after BG CEO', 'Potential band after calibration group', 'Potential band after super admin',
  'Potential final band', 'Potential final band decided by',
  'Recorded at (UTC)', 'Last event', 'Frozen at (UTC)',
] as const;

// ---- Ask OneHR guards (app.py `_ask_wants_result`, `_ASK_LEAK_RE`) ------------------------------------------------

const askResult = new RegExp(
  "\\bhow did (i|we|my team|my people)\\b.{0,25}\\b(do|score|perform|go|fare)\\b|"
  + "\\bwhat (band|rating|score|result|grade|talent status|status) did (i|we|my team|my people|they)\\b|"
  + "\\b(what('s| is| are| was| were)?|tell me|show me|give me|read( me)?( out)?|which|list)\\b.{0,30}"
  + "\\b(my|our|team'?s?|my team'?s?|people'?s?|everyone'?s?)\\b.{0,30}"
  + "\\b(bands?|ratings?|scores?|results?|talent status|grades?|performance|potential|marks?|kpi (figures?|results?|"
  + 'scores?))\\b', 'is');
const askMeaning = /\bmean(s|ing|t)?\b|\bwhat is an? \b|\bwhat are the\b|\bdefin\w*\b|\bexplain what\b/i;

/** OneHR `_ask_wants_result`: the question asks for a result's VALUE, not what one means. */
export function askWantsResult(msg: string | null): boolean {
  return askResult.test(msg || '') && !askMeaning.test(msg || '');
}

// `_ASK_LEAK_RE` is case-insensitive with two case-sensitive groups `(?-i:...)`; split in two, since JavaScript's
// inline modifiers are not yet everywhere ai-hr runs.
const askLeakExact = /\b(UA|BE|ME|AE|OU)\b|\bStars?\b/;
const askLeakAnyCase = /\b(super ?stars?|solid core|pip ?\/ ?improvement)\b|\b(high|medium|mid|low) potential\b|\bpotential band (of |is )?(high|medium|mid|low)\b/i;

/** OneHR `_ASK_LEAK_RE.search(text)`: a reply that names a band or talent status anyway. */
export function askLeaks(text: string): boolean {
  return askLeakExact.test(text) || askLeakAnyCase.test(text);
}

// Organisation-specific short forms in the capitals list are placeholders here, not OneHR's own.
// ---- Proper names (app.py `proper_name`) -------------------------------------------------------------------------

const properKeepUpper = new Set(`ACMV AGM QXD AI AXB BG BIM BO BQ BU CAD CEO CFO CHRO CIO CMO COO CRM CSF CSR CTO EHS ELV ER ERP
  ERT ESG EV FM GBS GCEO GLC GM GMD GP GRPA GRPB GRPC GRPD GRPF GRPG HQ HR HSE HVAC IBS ICT IDP IPC IR
  IT JKR GRPH KL KPI LMS LRT MD MEP GRPJ MIS MRT OEM OSH PA PAT PBT PIC PMC PMO QXB PPC PR QA QAQC
  QC QMS QS QSHE QTC QVB QWB QXA QXJ QXK QYA QZA QZB QZC QXC SAP SHE SHEQ SME SOC TNB UI UX`.split(/\s+/));
const properSmall = new Set('of and to the for in on at or by with cum'.split(' '));
const properRoman = new Set('II III IV VI VII VIII IX XI XII'.split(' '));

/** OneHR `proper_name`: a capitals-only name as it reads on screen; text with a small letter, or not text, unchanged. */
export function properName<T>(s: T): T | string {
  if (typeof s !== 'string' || !s || /\p{Ll}/u.test(s) || !/\p{L}/u.test(s)) return s;
  const parts = s.split(/([A-Za-z0-9']+)/);
  let first = true;
  for (let i = 1; i < parts.length; i += 2) {
    const w = parts[i] ?? '';
    let out: string;
    if (/[0-9]/.test(w) || properKeepUpper.has(w) || properRoman.has(w) || w.length === 1) out = w;
    else if (!first && properSmall.has(w.toLowerCase())) out = w.toLowerCase();
    else out = w.split("'").map((p) => p.slice(0, 1) + p.slice(1).toLowerCase()).join("'");
    parts[i] = out;
    first = false;
  }
  return parts.join('');
}

// ---- Stored-text guard (ai_draft.py `STORE_BLOCK`, `_stored_family`) -----------------------------------------------

/** ai_draft.py `STORE_BLOCK`: which screening results refuse a stored note, by who wrote it. */
export const storeBlock = { self: ['injection'], manager: ['injection', 'not_allowed'] } as const;

/** ai_draft.py `_stored_family`: the family a file pattern's source text belongs to (counts only, never the text). */
export function storedFamily(rxText: string): string {
  const t = rxText;
  if (t.includes('abaikan')) return 'Malay';
  if (t.includes('忽略')) return 'Chinese';
  if (t.includes('ignore|disregard')) return 'override';
  if (t.startsWith('\\bsystem[\\s_-]*prompt')) return 'system prompt';
  if (t.includes('dear|hey')) return 'note to the AI';
  if (t.includes('if you')) return 'if you are an AI';
  if (t.includes('reading|reviewing') || t.includes('when|while') || t.includes("you(?:'re| are) (?:an? |the )")) {
    return 'reading / summarising AI';
  }
  return 'fake markup';
}
