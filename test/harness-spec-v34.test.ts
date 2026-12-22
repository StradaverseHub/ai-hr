/** Spec v34 (AI-native S5; ADR 2026-12-14-ai-native-rebuild, S5 addendum) — the stream section: the first-token and idle
 * limits of a streamed call, the release rule's revision and the closed list of progress keys. Nothing the model is sent
 * changes: no instruction line, gate pattern, budget, offer, disclosure class, typedNames or disclosurePolicy entry, and
 * every earlier digest is kept. The behaviour is in test/harness-stream-turn.test.ts, test/harness-stream-release.test.ts
 * and test/teras-turn-stream.test.ts. */
import {readFileSync} from 'node:fs';
import {describe,expect,it} from 'vitest';
import {HARNESS_SPEC,HARNESS_SPEC_DIGESTS,harnessSpecDigest} from '../core/harness/spec';
import {OPENROUTER_STREAM_LIMITS} from '../lib/ai/providers/openrouter-stream';
import {v33ShapedSpec,v34ShapedSpec} from './harness-spec-shapes';

const STREAM={rule:1,firstTokenMs:15_000,idleMs:20_000,
 progress:{start:'reading',final:'writing',tools:{read:'looking_up',context:'checking',suggest:'preparing'}}};

describe('spec v34',()=>{
 it('is v33 with the stream section added, and keeps every earlier digest',()=>{
  const v33=v33ShapedSpec();
  expect(v33.version).toBe(33);expect('stream' in v33).toBe(false);
  expect(harnessSpecDigest(v33)).toBe(HARNESS_SPEC_DIGESTS[33]);
  // v35 (AI-native P2-7, test/harness-spec-v35.test.ts) adds the fixedTools section; v34 is the spec without it.
  const v34=v34ShapedSpec();
  expect(v34).toEqual({...v33,version:34,stream:STREAM});
  expect(v34.version).toBe(34);expect(harnessSpecDigest(v34)).toBe(HARNESS_SPEC_DIGESTS[34]);
  expect(HARNESS_SPEC_DIGESTS[34]).toBe('87fff822db692f71b18d91ba33146d94dd9778f1440e538ea7c72337e3d36fda');
 });
 it('sends the model nothing new: the instructions, gate, budgets, offer, disclosure, typed names and disclosure policy are v33\'s',()=>{
  const v33=v33ShapedSpec();
  expect(HARNESS_SPEC.instructions).toEqual(v33.instructions);expect(HARNESS_SPEC.instructions.length).toBeGreaterThan(0);
  expect(HARNESS_SPEC.gateRevision).toBe(v33.gateRevision);expect(HARNESS_SPEC.budgets).toEqual(v33.budgets);expect(HARNESS_SPEC.offer).toEqual(v33.offer);
  expect(HARNESS_SPEC.disclosure).toEqual(v33.disclosure);expect(HARNESS_SPEC.typedNames).toEqual(v33.typedNames);
  expect(HARNESS_SPEC.disclosurePolicy).toEqual(v33.disclosurePolicy);expect(HARNESS_SPEC.retryNotes).toEqual(v33.retryNotes);
 });
 it('keeps both stream limits inside the call timeout, equal to the transport\'s own defaults',()=>{
  expect(HARNESS_SPEC.stream.firstTokenMs).toBeLessThan(HARNESS_SPEC.budgets.callTimeoutMs);
  expect(HARNESS_SPEC.stream.idleMs).toBeLessThan(HARNESS_SPEC.budgets.callTimeoutMs);
  expect({firstTokenMs:HARNESS_SPEC.stream.firstTokenMs,idleMs:HARNESS_SPEC.stream.idleMs}).toEqual(OPENROUTER_STREAM_LIMITS);
  // The gateway client passes the spec's limits to every streamed call.
  expect(readFileSync('core/teras-wiring/model-client.ts','utf8')).toMatch(/firstTokenMs:HARNESS_SPEC\.stream\.firstTokenMs,idleMs:HARNESS_SPEC\.stream\.idleMs/);
 });
 it('names every progress key in every locale, in plain words with no placeholder, path or name',()=>{
  const keys=[HARNESS_SPEC.stream.progress.start,HARNESS_SPEC.stream.progress.final,...Object.values(HARNESS_SPEC.stream.progress.tools)].sort();
  expect(new Set(keys).size).toBe(keys.length);
  for(const locale of ['en','ms','zh','vi','ta','th']){
   const stream=JSON.parse(readFileSync(`messages/ai-centre/${locale}.json`,'utf8')).aiCentre.conversation.stream as {progress:Record<string,string>;retracted:string;interrupted:string};
   expect(Object.keys(stream.progress).sort(),locale).toEqual(keys);
   for(const text of [...Object.values(stream.progress),stream.retracted,stream.interrupted]){
    expect(text.length,locale).toBeGreaterThan(3);
    expect(text,locale).not.toMatch(/\{|\}|\/[a-z]|Fictional|harness|token|model/i);
   }
   expect(stream.retracted).not.toBe(stream.interrupted);
  }
 });
});
