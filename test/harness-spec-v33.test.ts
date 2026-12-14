/** Spec v33 (AI-native S6b part B, owner decision of 14 December 2026; ADR-0169 addendum of that date) — the
 * disclosurePolicy section: a type's name leaves only when no type marked sensitive shows it, and a company set to strict
 * sends no names at all, with a plain notice to the person (core/harness/disclosure.ts, core/harness/turn-disclosure.ts).
 * Nothing else changes: no instruction line, gate pattern, budget, offer, disclosure class or typedNames entry, and
 * every earlier digest is kept. The behaviour is in test/harness-type-marks.test.ts and
 * test/harness-turn-disclosure-db.test.ts. */
import {describe,expect,it} from 'vitest';
import {HARNESS_SPEC,HARNESS_SPEC_DIGESTS,harnessSpecDigest} from '../core/harness/spec';
import {AI_TYPE_NAMES_MAX} from '../core/ai-sensitivity';
import {v32ShapedSpec} from './harness-spec-shapes';

const DISCLOSURE_POLICY={rule:1,typeNames:'ai_sensitive_mark',maxTypeNames:20_000,onReadFailure:'strict_no_type_names',
 strictNote:'No person\'s name is sent to you in this turn: every name, in the person\'s words or in what a tool returns, is a placeholder such as {{T1}}. Write the same placeholder wherever you refer to that person, and never ask for or guess the name.',
 strictNotice:'Strict privacy is on for your company, so no names were sent to the AI service. It received your question and the record details needed to answer, with each person\'s name replaced by a placeholder. The names you see here were filled back in on this screen only.'};

describe('spec v33',()=>{
 it('is v32 with the disclosurePolicy section added, and keeps every earlier digest',()=>{
  const v32=v32ShapedSpec();
  expect(v32.version).toBe(32);expect('disclosurePolicy' in v32).toBe(false);
  expect(harnessSpecDigest(v32)).toBe(HARNESS_SPEC_DIGESTS[32]);
  expect(HARNESS_SPEC_DIGESTS[32]).toBe('d0e596b148e39b7bb35bba5bddac101a34fe8073fa90da402256be1502f1bfb7');
  expect(HARNESS_SPEC).toEqual({...v32,version:33,disclosurePolicy:DISCLOSURE_POLICY});
  expect(HARNESS_SPEC.version).toBe(33);expect(harnessSpecDigest()).toBe(HARNESS_SPEC_DIGESTS[33]);
  expect(HARNESS_SPEC_DIGESTS[33]).toBe('0c340abca64ddd84b4763c9bec029fc1ec0cfe8600b303877573e128186d0842');
  expect(Object.keys(HARNESS_SPEC_DIGESTS).map(Number).at(-1)).toBe(33);
 });
 it('adds no instruction line and leaves the gate, the budgets, the offer, the disclosure section and the typed names as they were',()=>{
  const v32=v32ShapedSpec();
  expect(HARNESS_SPEC.instructions).toEqual(v32.instructions);expect(HARNESS_SPEC.instructions.length).toBeGreaterThan(0);
  expect(HARNESS_SPEC.gateRevision).toBe(4);
  expect(HARNESS_SPEC.budgets).toEqual(v32.budgets);expect(HARNESS_SPEC.offer).toEqual(v32.offer);
  expect(HARNESS_SPEC.disclosure).toEqual(v32.disclosure);expect(HARNESS_SPEC.typedNames).toEqual(v32.typedNames);
 });
 it('names the bound the reader enforces, and wording with no placeholder, path or name of its own in the notice',()=>{
  expect(HARNESS_SPEC.disclosurePolicy.maxTypeNames).toBe(AI_TYPE_NAMES_MAX);
  expect(HARNESS_SPEC.disclosurePolicy.strictNote).toContain(HARNESS_SPEC.disclosure.textPlaceholder.replace('#','1'));
  expect(HARNESS_SPEC.disclosurePolicy.strictNotice).not.toMatch(/\{\{|\/[a-z]|Fictional/);
  // Plain words: short sentences, no product-internal term.
  expect(HARNESS_SPEC.disclosurePolicy.strictNotice).not.toMatch(/harness|ledger|disclosure|model|token/i);
 });
});
