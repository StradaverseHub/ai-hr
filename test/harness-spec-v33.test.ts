/** Spec v33 (AI-native S6b part B, owner decision of 14 December 2026; ADR-0169 addendum of that date) — the
 * disclosurePolicy section: a type's name leaves only when no type marked sensitive shows it, and a strict turn (its
 * chat's company, or a strict company the caller administers) sends no person's or type's name (core/harness/disclosure.ts,
 * core/harness/turn-disclosure.ts). The person's notice is a translated messages key (aiCentre.conversation.privacy),
 * not part of the spec. v33 was not released when the part B review changed it, so it was amended in place, and again
 * after the S6b follow-up review of 15 December 2026 (rule 2: tenantStrictTypeNames and typeNameArguments). The digest
 * below is the twice-amended one, recomputed outside the repository and checked here. Nothing else changes: no instruction
 * line, gate pattern, budget, offer, disclosure class or typedNames entry, and every earlier digest is kept. The behaviour
 * is in test/harness-type-marks.test.ts and test/harness-turn-disclosure-db.test.ts. */
import {readFileSync} from 'node:fs';
import {describe,expect,it} from 'vitest';
import {HARNESS_SPEC,HARNESS_SPEC_DIGESTS,harnessSpecDigest} from '../core/harness/spec';
import {AI_TYPE_NAMES_MAX} from '../core/ai-sensitivity';
import {v32ShapedSpec,v33ShapedSpec} from './harness-spec-shapes';

const DISCLOSURE_POLICY={rule:2,typeNames:'ai_sensitive_mark',maxTypeNames:20_000,onReadFailure:'strict_no_type_names',
 strictScope:'chat_company_or_administered',strictTypeNames:'none',tenantStrictTypeNames:'none',typeNameArguments:'declared_inputs',
 strictNote:'No name is sent to you in this turn: every person\'s name, in the person\'s words or in what a tool returns, and every leave, claim or pay item type\'s name a tool returns is a placeholder such as {{T1}}. Write the same placeholder wherever you refer to that name, and never ask for or guess it.'};

describe('spec v33',()=>{
 it('is v32 with the disclosurePolicy section added, and keeps every earlier digest',()=>{
  const v32=v32ShapedSpec();
  expect(v32.version).toBe(32);expect('disclosurePolicy' in v32).toBe(false);
  expect(harnessSpecDigest(v32)).toBe(HARNESS_SPEC_DIGESTS[32]);
  expect(HARNESS_SPEC_DIGESTS[32]).toBe('d0e596b148e39b7bb35bba5bddac101a34fe8073fa90da402256be1502f1bfb7');
  // v34 (S5) adds its own section after this one: the v33-shaped spec is today's with that section removed.
  const v33=v33ShapedSpec();
  expect(v33).toEqual({...v32,version:33,disclosurePolicy:DISCLOSURE_POLICY});
  expect(harnessSpecDigest(v33)).toBe(HARNESS_SPEC_DIGESTS[33]);
  expect(HARNESS_SPEC_DIGESTS[33]).toBe('6d63cc3560e82a360a998147f4efa93b71bc399c3b283cee44b349561674c1b5');
  expect(HARNESS_SPEC.disclosurePolicy).toEqual(DISCLOSURE_POLICY);
 });
 it('adds no instruction line and leaves the gate, the budgets, the offer, the disclosure section and the typed names as they were',()=>{
  const v32=v32ShapedSpec();
  expect(HARNESS_SPEC.instructions).toEqual(v32.instructions);expect(HARNESS_SPEC.instructions.length).toBeGreaterThan(0);
  expect(HARNESS_SPEC.gateRevision).toBe(4);
  expect(HARNESS_SPEC.budgets).toEqual(v32.budgets);expect(HARNESS_SPEC.offer).toEqual(v32.offer);
  expect(HARNESS_SPEC.disclosure).toEqual(v32.disclosure);expect(HARNESS_SPEC.typedNames).toEqual(v32.typedNames);
 });
 it('names the bound the reader enforces, uses the ledger\'s placeholder, and holds no text for the person',()=>{
  expect(HARNESS_SPEC.disclosurePolicy.maxTypeNames).toBe(AI_TYPE_NAMES_MAX);
  expect(HARNESS_SPEC.disclosurePolicy.strictNote).toContain(HARNESS_SPEC.disclosure.textPlaceholder.replace('#','1'));
  expect('strictNotice' in HARNESS_SPEC.disclosurePolicy).toBe(false);
 });
 it('gives the person a notice in every locale, in plain words with no placeholder, path or name of its own',()=>{
  for(const locale of ['en','ms','zh','vi','ta','th']){
   const privacy=JSON.parse(readFileSync(`messages/ai-centre/${locale}.json`,'utf8')).aiCentre.conversation.privacy as Record<string,string>;
   expect(Object.keys(privacy).sort(),locale).toEqual(['strict','unavailable']);
   for(const [key,text] of Object.entries(privacy)){
    expect(text.length,locale+' '+key).toBeGreaterThan(40);
    expect(text,locale+' '+key).not.toMatch(/\{\{|\/[a-z]|Fictional|harness|ledger|token/i);
   }
   expect(privacy.strict).not.toBe(privacy.unavailable);
  }
 });
});
