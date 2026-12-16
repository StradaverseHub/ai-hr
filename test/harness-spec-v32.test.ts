/** Spec v32 (AI-native S6a, owner decision of 14 December 2026; ADR-0169 addendum of that date) — the typedNames
 * section: names in the person's own words leave as text placeholders (core/harness/typed-names.ts). Nothing else
 * changes: no instruction line, gate pattern, budget, offer or disclosure class, and every earlier digest is kept.
 * What the step does to typed words, and a whole turn, are in test/harness-typed-names.test.ts. */
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {describe,expect,it} from 'vitest';
import {HARNESS_SPEC,HARNESS_SPEC_DIGESTS,harnessSpecDigest} from '../core/harness/spec';
import {TYPED_NAME_LISTS} from '../core/harness/typed-names';
import {v31ShapedSpec,v32ShapedSpec} from './harness-spec-shapes';

const TYPED_NAMES={rule:1,source:'@person-words',maxChars:200_000,maxMillis:2_000,
 note:'A placeholder such as {{T1}} in the person\'s own words, in the conversation goal or in an earlier turn stands for a name they typed; the name itself was not sent to you. Write the same placeholder wherever you refer to that person, and pass it unchanged where a tool asks for a name. Never guess who it is, and never say whether such a person exists or works here unless a tool result shows it.',
 failureReply:'I could not prepare that message safely just now, so nothing was sent. Please try again in a moment, or open the page in the product where this is shown.',
 unsentQuestion:'[The person\'s message could not be prepared safely; it was not sent.]'};

describe('spec v32',()=>{
 it('is v31 with the typedNames section added, and keeps every earlier digest',()=>{
  const v31=v31ShapedSpec();
  expect(v31.version).toBe(31);expect('typedNames' in v31).toBe(false);
  expect(harnessSpecDigest(v31)).toBe(HARNESS_SPEC_DIGESTS[31]);
  expect(HARNESS_SPEC_DIGESTS[31]).toBe('72e606d0853616c03d0c406fa0c8478996caa31de90c571ee32103758d308246');
  // v33 (S6b) adds its own section after this one: the v32-shaped spec is today's with that section removed.
  const v32=v32ShapedSpec();
  expect(v32).toEqual({...v31,version:32,typedNames:TYPED_NAMES});
  expect(harnessSpecDigest(v32)).toBe(HARNESS_SPEC_DIGESTS[32]);
  expect(HARNESS_SPEC_DIGESTS[32]).toBe('d0e596b148e39b7bb35bba5bddac101a34fe8073fa90da402256be1502f1bfb7');
  expect(HARNESS_SPEC.typedNames).toEqual(TYPED_NAMES);
 });
 it('adds no instruction line and leaves the pre-read gate, the budgets, the offer and the disclosure section as they were',()=>{
  const v31=v31ShapedSpec();
  expect(HARNESS_SPEC.instructions).toEqual(v31.instructions);expect(HARNESS_SPEC.instructions.length).toBeGreaterThan(0);
  expect(HARNESS_SPEC.gateRevision).toBe(4);
  expect(HARNESS_SPEC.budgets).toEqual(v31.budgets);expect(HARNESS_SPEC.offer).toEqual(v31.offer);expect(HARNESS_SPEC.disclosure).toEqual(v31.disclosure);
  expect(HARNESS_SPEC.disclosure.textPlaceholder).toBe('{{T#}}');
 });
 it('names a source no tool can have, a bound above the history budget, and a note that shows the placeholder\'s shape',()=>{
  // A tool's name is letters, digits, _ and - (lib/ai/teras-harness-policy.ts NAME), so no tool can be the source.
  expect(HARNESS_SPEC.typedNames.source).not.toMatch(/^[A-Za-z_][A-Za-z0-9_-]{0,63}$/);
  expect(HARNESS_SPEC.typedNames.maxChars).toBeGreaterThan(HARNESS_SPEC.budgets.maxHistoryChars+HARNESS_SPEC.memory.maxGoalChars);
  expect(HARNESS_SPEC.typedNames.note).toContain(HARNESS_SPEC.disclosure.textPlaceholder.replace('#','1'));
  // The fixed reply and the history marker carry no placeholder, path or name of their own.
  for(const text of [HARNESS_SPEC.typedNames.failureReply,HARNESS_SPEC.typedNames.unsentQuestion])expect(text).not.toMatch(/\{\{|\/[a-z]/);
  // The time ceiling is far above what a turn's text takes and far below a turn's own time.
  expect(HARNESS_SPEC.typedNames.maxMillis).toBe(2_000);
 });
 it('pins the word lists of the name rule to its rule number: a word added, removed or moved needs a new rule',()=>{
  // The spec digest covers the spec, not the lists the rule reads (core/harness/typed-names.ts). This hash does. When it
  // changes, raise typedNames.rule and the spec version with it, then pin the new pair here.
  const lists=Object.entries(TYPED_NAME_LISTS).map(([name,words])=>[name,[...words].sort()] as const);
  const pinned={rule:HARNESS_SPEC.typedNames.rule,lists:createHash('sha256').update(JSON.stringify(lists)).digest('hex')};
  expect(pinned).toEqual({rule:1,lists:'594b1bc9c54263f27f8f6f027d25700db64c22e02ee3e0ab75a2b69132ba3063'});
  // Every list the source declares is in the pinned set, so a new list cannot stand outside the hash.
  const declared=[...readFileSync('core/harness/typed-names.ts','utf8').matchAll(/^const ([A-Z_]+)=list\(/gm)].map(match=>match[1]);
  expect(declared).toEqual(Object.keys(TYPED_NAME_LISTS));
  expect(declared).toHaveLength(22);
  expect(lists.map(([name,words])=>[name,words.length])).toEqual([['VOCAB',3523],['NAMES',683],['ALWAYS',4],['SLASH',4],['WEAK',4],['TITLES',33],['EVERYDAY_TITLES',5],['MONTHS',5],
   ['OPENERS',7],['LEAN',3],['PRONOUNS',19],['FOLLOW',64],['OPENING_FOLLOW',9],['ASKED',24],['BEFORE',31],['DATE_WORDS',16],['AWAY',7],['LEAVE_WORDS',14],['BARE',46],['AUX',12],['STATE',38],['ORDINALS',5]]);
  for(const [name,words] of lists)for(const word of words)expect(word,name).toMatch(/^[a-z'/]+$/);
 });
});
