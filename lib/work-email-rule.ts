/**
 * HOW A WORK EMAIL IS FORMED FROM A NAME (board 59c30760, migration 11050; docs/adr/2026-12-29-work-email-generator.md).
 *
 * Pure: no database and nothing server-only, so the settings page shows an example with the same code that fills in the form.
 * Whether an address is free is not decided here (core/work-email-generator.ts asks app.work_emails_taken).
 *
 * THE NAME. The Full Name is the only name every employee has: first, last and preferred names are optional and independent of
 * it, so they are not used. Its first word is the first name and its last word the last name. A word that only joins two names
 * (bin, binti, a/l, a/p) is not a name, and what follows an @ is another name of the same person, so neither counts.
 */

/** The username rules, in the order the page lists them. The database holds the same list (work_email_template_username_rule_check). */
export const WORK_EMAIL_USERNAME_RULES = ['first', 'last', 'first_initial', 'last_initial', 'first_last', 'first_initial_last', 'first_last_initial', 'initials'] as const;
export type WorkEmailUsernameRule = (typeof WORK_EMAIL_USERNAME_RULES)[number];
/** What to do when the address is taken (work_email_template_when_taken_check). */
export const WORK_EMAIL_WHEN_TAKEN = ['number', 'random_number', 'random_username'] as const;
export type WorkEmailWhenTaken = (typeof WORK_EMAIL_WHEN_TAKEN)[number];

/** The part of a template that forms an address. */
export type WorkEmailRule = { rule: WorkEmailUsernameRule; whenTaken: WorkEmailWhenTaken; domain: string };

/** The most characters before the @ (RFC 5321), and the longest domain that keeps the whole address within 254. */
export const WORK_EMAIL_USERNAME_MAX = 64;
export const WORK_EMAIL_DOMAIN_MAX = 189;

/** Two spellings of one address are the same address: spaces around it and capital letters do not count. */
export const normalizeWorkEmail = (email: string | null | undefined): string => (email ?? '').trim().toLowerCase();

const DOMAIN = /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])$/;
/** The domain as it is stored, or null when it is not one. "@Example.com" is example.com. */
export function normalizeWorkEmailDomain(raw: string | null | undefined): string | null {
  const domain = (raw ?? '').trim().toLowerCase().replace(/^@/, '');
  return domain.length <= WORK_EMAIL_DOMAIN_MAX && DOMAIN.test(domain) ? domain : null;
}

/** Words that join two names. Each of these can also be a name of its own ("Lim Soon Bin"), so it is skipped only between two others. */
const JOINING = new Set(['bin', 'binti', 'bte', 'bt', 'bnti', 'ibni', 'anak']);
/** Written with a slash, it is never a name: a/l, a/p, s/o, d/o, a/k. */
const JOINING_SLASH = /^(a\/l|a\/p|a\/k|s\/o|d\/o)$/;
/** Latin letters that do not come apart into a letter and an accent. */
const LETTERS: Record<string, string> = { ß: 'ss', æ: 'ae', œ: 'oe', ø: 'o', đ: 'd', ð: 'd', ł: 'l', ı: 'i', þ: 'th', ħ: 'h', ŋ: 'n' };

/** One word as it can stand in an address: small letters a to z and digits, accents removed. '' when nothing is left. */
function plain(word: string): string {
  return word.normalize('NFKD').toLowerCase().replace(/[ßæœøđðłıþħŋ]/g, (c) => LETTERS[c]).replace(/[^a-z0-9]/g, '');
}

/** The names in a Full Name, in order. A word without a Latin letter (Chinese characters, a number) is left out. */
export function workEmailNames(fullName: string | null | undefined): string[] {
  const words = (fullName ?? '').split('@')[0].replace(/\b([asd])\s*\/\s*([lpok])\b/gi, '$1/$2').split(/\s+/).filter(Boolean)
    .filter((word) => !JOINING_SLASH.test(word.toLowerCase().replace(/[.,]+$/, '')))
    .map(plain).filter((word) => /[a-z]/.test(word));
  return words.filter((word, i) => i === 0 || i === words.length - 1 || !JOINING.has(word));
}

export type WorkEmailNameProblem = 'name_missing' | 'no_letters' | 'needs_two_names';
/** Every rule that uses the last name. "Initials" does not: it takes the names there are. */
const NEEDS_LAST: ReadonlySet<WorkEmailUsernameRule> = new Set(['last', 'last_initial', 'first_last', 'first_initial_last', 'first_last_initial']);

/** The username a rule gives for a Full Name, or why it gives none. Never longer than 64 characters. */
export function workEmailUsername(fullName: string | null | undefined, rule: WorkEmailUsernameRule): { ok: true; username: string } | { ok: false; problem: WorkEmailNameProblem } {
  if (!(fullName ?? '').trim()) return { ok: false, problem: 'name_missing' };
  const names = workEmailNames(fullName);
  if (names.length === 0) return { ok: false, problem: 'no_letters' };
  if (names.length === 1 && NEEDS_LAST.has(rule)) return { ok: false, problem: 'needs_two_names' };
  const first = names[0];
  const last = names[names.length - 1];
  const username = {
    first,
    last,
    first_initial: first[0],
    last_initial: last[0],
    first_last: first + last,
    first_initial_last: first[0] + last,
    first_last_initial: first + last[0],
    initials: names.map((name) => name[0]).join(''),
  }[rule];
  return { ok: true, username: username.slice(0, WORK_EMAIL_USERNAME_MAX) };
}

/** The username with something after it, shortened first when the two together would be too long. */
const withSuffix = (username: string, suffix: string) => username.slice(0, WORK_EMAIL_USERNAME_MAX - suffix.length) + suffix;

/** A whole number from 0 up to, not including, `below`. Replaced in tests. */
export type WorkEmailRandom = (below: number) => number;
const random: WorkEmailRandom = (below) => Math.floor((globalThis.crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32) * below);

/** Without l, o, 0 and 1, which are easily mistaken for one another when an address is read out. */
const RANDOM_LETTERS = 'abcdefghijkmnpqrstuvwxyz';
const RANDOM_CHARACTERS = RANDOM_LETTERS + '23456789';
export const RANDOM_USERNAME_LENGTH = 8;
const randomUsername = (pick: WorkEmailRandom) => RANDOM_LETTERS[pick(RANDOM_LETTERS.length)]
  + Array.from({ length: RANDOM_USERNAME_LENGTH - 1 }, () => RANDOM_CHARACTERS[pick(RANDOM_CHARACTERS.length)]).join('');

/** How many addresses the first question asks about, and the most any question may (the database refuses more than 1,000). */
const FIRST_ROUND = 60;
const LAST_NUMBER = 999;
/**
 * The addresses to try, best first; the first one that is free is the answer. Round 0 starts with the plain username and is one
 * question to the database. Round 1 exists for the rare name whose first 60 numbers are all taken, and is the last.
 */
export function workEmailCandidates(username: string, rule: WorkEmailRule, round: 0 | 1, pick: WorkEmailRandom = random): string[] {
  const at = (local: string) => `${local}@${rule.domain}`;
  const own = round === 0 ? [at(username)] : [];
  if (rule.whenTaken === 'number') {
    const [from, to] = round === 0 ? [1, FIRST_ROUND] : [FIRST_ROUND + 1, LAST_NUMBER];
    return [...own, ...Array.from({ length: to - from + 1 }, (_, i) => at(withSuffix(username, String(from + i))))];
  }
  if (rule.whenTaken === 'random_number') {
    // 100 to 999 in a random order: all of them in the last round, so "none left" is a fact and not bad luck.
    const numbers = Array.from({ length: 900 }, (_, i) => 100 + i);
    const wanted = round === 0 ? FIRST_ROUND : numbers.length;
    for (let i = 0; i < Math.min(wanted, numbers.length - 1); i++) {
      const j = i + pick(numbers.length - i);
      [numbers[i], numbers[j]] = [numbers[j], numbers[i]];
    }
    return [...own, ...numbers.slice(0, wanted).map((n) => at(withSuffix(username, String(n))))];
  }
  return [...own, ...new Set(Array.from({ length: FIRST_ROUND }, () => at(randomUsername(pick))))];
}

/**
 * Whether this is an address the rule gives for this name, taken or not. The save uses it to decide if an address was generated:
 * the browser may say so, but only the name and the rule prove it.
 */
export function isGeneratedWorkEmail(email: string | null | undefined, fullName: string | null | undefined, rule: WorkEmailRule): boolean {
  const formed = workEmailUsername(fullName, rule.rule);
  const [local, domain, ...rest] = normalizeWorkEmail(email).split('@');
  if (!formed.ok || rest.length || domain !== rule.domain) return false;
  if (local === formed.username) return true;
  if (rule.whenTaken === 'random_username') return new RegExp(`^[${RANDOM_LETTERS}][${RANDOM_CHARACTERS}]{${RANDOM_USERNAME_LENGTH - 1}}$`).test(local);
  const suffix = (rule.whenTaken === 'number' ? /([1-9]\d{0,2})$/ : /([1-9]\d{2})$/).exec(local)?.[1];
  // A name can end in a digit of its own ("Tan 3rd2"), so every split of the closing digits is tried.
  return !!suffix && Array.from({ length: suffix.length }, (_, i) => suffix.slice(i))
    .some((s) => s[0] !== '0' && (rule.whenTaken === 'number' || s.length === 3) && local === withSuffix(formed.username, s));
}

/** The name in the example on the settings page: the one the request was written with. */
export const WORK_EMAIL_EXAMPLE_NAME = 'Law Yi Wei';
/** What the example says: the address, and what follows when it is taken. The random ones are written out, not drawn. */
export function workEmailExample(rule: WorkEmailRule): { address: string; next: string[] } {
  const formed = workEmailUsername(WORK_EMAIL_EXAMPLE_NAME, rule.rule);
  const username = formed.ok ? formed.username : '';
  const at = (local: string) => `${local}@${rule.domain}`;
  const next = { number: [`${username}1`, `${username}2`], random_number: [`${username}583`, `${username}927`], random_username: ['kq7m4xpa'] }[rule.whenTaken];
  return { address: at(username), next: next.map(at) };
}

/** What a refused save tells the form: the address somebody has, and the next free one when it was generated. */
export type WorkEmailRefusal = { email: string; suggestion: string | null };
/** The hidden mark the record page posts beside a work email the button filled in. */
export const WORK_EMAIL_GENERATED_FIELD = 'workEmailGenerated';
