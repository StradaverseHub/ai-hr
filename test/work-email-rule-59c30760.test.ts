/**
 * Board 59c30760: how a name becomes an address (lib/work-email-rule.ts). Pure, no database. The example name is the one the
 * request was written with; every other name is invented, and every domain is an example domain.
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  isGeneratedWorkEmail, normalizeWorkEmail, normalizeWorkEmailDomain, WORK_EMAIL_DOMAIN_MAX, WORK_EMAIL_USERNAME_MAX, WORK_EMAIL_USERNAME_RULES, WORK_EMAIL_WHEN_TAKEN,
  workEmailCandidates, workEmailExample, workEmailNames, workEmailUsername, type WorkEmailRandom, type WorkEmailRule, type WorkEmailUsernameRule,
} from '../lib/work-email-rule';

const DOMAIN = 'example.com';
const template = (over: Partial<WorkEmailRule> = {}): WorkEmailRule => ({ rule: 'initials', whenTaken: 'number', domain: DOMAIN, ...over });
const username = (name: string, rule: WorkEmailUsernameRule = 'initials') => {
  const formed = workEmailUsername(name, rule);
  return formed.ok ? formed.username : formed.problem;
};
/** A dice that gives the numbers in the list, over and over. */
const dice = (...numbers: number[]): WorkEmailRandom => { let i = 0; return (below) => numbers[i++ % numbers.length] % below; };

describe('the eight rules', () => {
  it('Law Yi Wei', () => {
    expect(Object.fromEntries(WORK_EMAIL_USERNAME_RULES.map((rule) => [rule, username('Law Yi Wei', rule)]))).toEqual({
      first: 'law', last: 'wei', first_initial: 'l', last_initial: 'w', first_last: 'lawwei', first_initial_last: 'lwei', first_last_initial: 'laww', initials: 'lyw',
    });
  });

  it.each([
    ['Ahmad bin Ali', 'aa', 'ahmadali'],
    ['Siti Nur Aisyah binti Rahman', 'snar', 'sitirahman'],
    ['Kumar a/l Raju', 'kr', 'kumarraju'],
    ['Priya A/P Mani', 'pm', 'priyamani'],
    ['Priya A / P Mani', 'pm', 'priyamani'],
    ['Dayang anak Jelani', 'dj', 'dayangjelani'],
    ['Arjun S/O Dev', 'ad', 'arjundev'],
    // Between two names only: "Bin" at the end is a name of its own.
    ['Lim Soon Bin', 'lsb', 'limbin'],
    ['  Tan   Mei \t Ling ', 'tml', 'tanling'],
    ['TAN MEI LING', 'tml', 'tanling'],
    ["Mary-Jane O'Neil", 'mo', 'maryjaneoneil'],
    ['José Núñez', 'jn', 'josenunez'],
    ['Søren Łuka', 'sl', 'sorenluka'],
    ['Đặng Văn Ân', 'dva', 'dangan'],
    // Another name of the same person, and a name in characters beside the Latin one.
    ['Chong Wai Kit @ Daniel', 'cwk', 'chongkit'],
    ['陈美玲 Tan Mei Ling', 'tml', 'tanling'],
    ['Lee 2 Hui', 'lh', 'leehui'],
  ])('%s', (name, initials, firstLast) => {
    expect([username(name), username(name, 'first_last')]).toEqual([initials, firstLast]);
  });

  it('says why a name does not fit, and only for the rules it does not fit', () => {
    for (const rule of WORK_EMAIL_USERNAME_RULES) {
      expect(username('', rule)).toBe('name_missing');
      expect(username('   ', rule)).toBe('name_missing');
      expect(username('陈美玲', rule)).toBe('no_letters');
      expect(username('12345', rule)).toBe('no_letters');
    }
    expect(Object.fromEntries(WORK_EMAIL_USERNAME_RULES.map((rule) => [rule, username('Madonna', rule)]))).toEqual({
      first: 'madonna', last: 'needs_two_names', first_initial: 'm', last_initial: 'needs_two_names', first_last: 'needs_two_names',
      first_initial_last: 'needs_two_names', first_last_initial: 'needs_two_names', initials: 'm',
    });
    expect(workEmailNames(null)).toEqual([]);
  });

  it('a long name keeps the address valid, with and without a number after it', () => {
    const long = `${'a'.repeat(80)} ${'b'.repeat(80)}`;
    expect(username(long, 'first_last')).toHaveLength(WORK_EMAIL_USERNAME_MAX);
    for (const whenTaken of WORK_EMAIL_WHEN_TAKEN) for (const round of [0, 1] as const)
      for (const email of workEmailCandidates(username(long, 'first_last'), template({ rule: 'first_last', whenTaken }), round))
        expect(email.split('@')[0].length).toBeLessThanOrEqual(WORK_EMAIL_USERNAME_MAX);
  });
});

describe('what is tried when the address is taken', () => {
  it('a number: 1, 2, 3 and on to 999, in two questions with nothing left out or asked twice', () => {
    const [first, second] = ([0, 1] as const).map((round) => workEmailCandidates('lyw', template(), round));
    expect(first.slice(0, 4)).toEqual(['lyw@example.com', 'lyw1@example.com', 'lyw2@example.com', 'lyw3@example.com']);
    expect(first.length).toBeLessThanOrEqual(1000);
    expect(second.length).toBeLessThanOrEqual(1000);
    expect([...first, ...second]).toEqual(['lyw@example.com', ...Array.from({ length: 999 }, (_, i) => `lyw${i + 1}@example.com`)]);
  });

  it('a random number: three digits, no repeats, and the second question holds every one of them', () => {
    const rule = template({ whenTaken: 'random_number' });
    const first = workEmailCandidates('lyw', rule, 0);
    expect(first[0]).toBe('lyw@example.com');
    expect(first.slice(1).every((email) => /^lyw[1-9]\d{2}@example\.com$/.test(email))).toBe(true);
    expect(new Set(first).size).toBe(first.length);
    const all = workEmailCandidates('lyw', rule, 1);
    expect([...all].sort()).toEqual(Array.from({ length: 900 }, (_, i) => `lyw${100 + i}@example.com`).sort());
    expect(workEmailCandidates('lyw', rule, 0, dice(0)).slice(0, 3)).toEqual(['lyw@example.com', 'lyw100@example.com', 'lyw101@example.com']);
  });

  it('a random username: the plain one first, then eight letters and numbers that cannot be misread', () => {
    const found = workEmailCandidates('lyw', template({ whenTaken: 'random_username' }), 0);
    expect(found[0]).toBe('lyw@example.com');
    expect(found.length).toBeGreaterThan(50);
    for (const email of found.slice(1)) expect(email).toMatch(/^[a-km-np-z][a-km-np-z2-9]{7}@example\.com$/);
  });
});

describe('which addresses count as generated', () => {
  it('only one the rule gives for that name', () => {
    const says = (email: string, name = 'Law Yi Wei', over: Partial<WorkEmailRule> = {}) => isGeneratedWorkEmail(email, name, template(over));
    for (const email of ['lyw@example.com', ' LYW@Example.com ', 'lyw1@example.com', 'lyw61@example.com', 'lyw999@example.com']) expect(says(email), email).toBe(true);
    for (const email of ['', 'lyw', 'lyw@example.org', 'lyw@sub.example.com', 'lyw0@example.com', 'lyw01@example.com', 'lyw1000@example.com', 'boss@example.com', 'lyw.1@example.com', 'lyw@example.com@example.com'])
      expect(says(email), email).toBe(false);
    expect(says('lyw@example.com', 'Tan Mei Ling')).toBe(false);
    expect(says('lyw12@example.com', 'Law Yi Wei', { whenTaken: 'random_number' })).toBe(false);
    expect(says('lyw583@example.com', 'Law Yi Wei', { whenTaken: 'random_number' })).toBe(true);
    expect(says('kq7m4xpa@example.com', 'Law Yi Wei', { whenTaken: 'random_username' })).toBe(true);
    expect(says('kq7m4xp0@example.com', 'Law Yi Wei', { whenTaken: 'random_username' })).toBe(false);
    expect(says('ling7@example.com', 'Tan Ling7', { rule: 'last' })).toBe(true);
    expect(says('ling71@example.com', 'Tan Ling7', { rule: 'last' })).toBe(true);
  });

  it('every address the generator itself tries', () => {
    const long = `${'c'.repeat(70)} Ng`;
    for (const name of ['Law Yi Wei', 'Tan Ling9', long]) for (const rule of WORK_EMAIL_USERNAME_RULES) for (const whenTaken of WORK_EMAIL_WHEN_TAKEN) {
      const over = { rule, whenTaken };
      for (const email of workEmailCandidates(username(name, rule), template(over), 0)) expect(isGeneratedWorkEmail(email, name, template(over)), `${name} ${rule} ${whenTaken} ${email}`).toBe(true);
    }
  });
});

describe('addresses and domains', () => {
  it('spaces and capital letters do not make another address', () => {
    expect(normalizeWorkEmail('  Law.Wei@Example.COM ')).toBe('law.wei@example.com');
    expect(normalizeWorkEmail(null)).toBe('');
  });
  it('a domain is stored without the @ and in small letters, or refused', () => {
    expect(['example.com', '@Example.com', ' mail.example.co.uk ', 'xn--bcher-kva.example'].map(normalizeWorkEmailDomain)).toEqual(['example.com', 'example.com', 'mail.example.co.uk', 'xn--bcher-kva.example']);
    for (const bad of ['', 'example', 'example.', '.example.com', '-a.example', 'a-.example', 'exa mple.com', 'example.com/x', 'law@example.com', 'example.c', 'exämple.com', null, undefined, `${'a.'.repeat(100)}example.com`])
      expect(normalizeWorkEmailDomain(bad), String(bad)).toBeNull();
    const longest = `${'a'.repeat(63)}.${'b'.repeat(63)}.${'c'.repeat(WORK_EMAIL_DOMAIN_MAX - 128 - 4)}.com`;
    expect(longest).toHaveLength(WORK_EMAIL_DOMAIN_MAX);
    expect(normalizeWorkEmailDomain(longest)).toBe(longest);
    expect(normalizeWorkEmailDomain('d' + longest)).toBeNull();
  });
  it('the database holds the same lists and the same shape of a domain', () => {
    const sql = fs.readFileSync(path.resolve(__dirname, '../db/migrations/11050_work_email_generator.sql'), 'utf8');
    const listed = (check: string) => [...(new RegExp(`${check} CHECK \\(\\w+ IN\\s*\\(([^)]*)\\)`).exec(sql)?.[1] ?? '').matchAll(/'([^']+)'/g)].map((m) => m[1]);
    expect(listed('work_email_template_username_rule_check')).toEqual([...WORK_EMAIL_USERNAME_RULES]);
    expect(listed('work_email_template_when_taken_check')).toEqual([...WORK_EMAIL_WHEN_TAKEN]);
    const pattern = /domain ~ '([^']+)'/.exec(sql)?.[1];
    expect(pattern).toBeTruthy();
    expect(fs.readFileSync(path.resolve(__dirname, '../lib/work-email-rule.ts'), 'utf8')).toContain(`const DOMAIN = /${pattern}/;`);
    expect(sql).toContain(`char_length(domain) <= ${WORK_EMAIL_DOMAIN_MAX}`);
  });
});

describe('the example on the settings page', () => {
  it('is what the generator does, and never changes by itself', () => {
    expect(workEmailExample(template())).toEqual({ address: 'lyw@example.com', next: ['lyw1@example.com', 'lyw2@example.com'] });
    for (const rule of WORK_EMAIL_USERNAME_RULES) for (const whenTaken of WORK_EMAIL_WHEN_TAKEN) {
      const over = template({ rule, whenTaken });
      const example = workEmailExample(over);
      expect(workEmailExample(over)).toEqual(example);
      expect(example.next.length).toBeGreaterThan(0);
      for (const email of [example.address, ...example.next]) expect(isGeneratedWorkEmail(email, 'Law Yi Wei', over), email).toBe(true);
    }
  });
});
