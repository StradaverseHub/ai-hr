/** AI-native rebuild P4-4 — a saved ask's rules, with no database (core/teams/saved-ask-rules.ts).
 *
 *  1. The tools a saved ask may choose are exactly the catalogue's registered read contracts: no preview, no change, and a
 *     new read tool fails here until it is listed (and titled in every language).
 *  2. A good input comes back cleaned: one-line words, tools in the list's order.
 *  3. The instruction: 1 to 500 characters (as the database counts them), no control or bidirectional characters.
 *  4. The tools: 1 to 10, each once, each a read tool; an unknown name, a preview, a change or anything not a name is refused.
 *  5. The limits: ten saved asks a team, as migration 10510's CHECK holds. All words are invented. */
import {readFileSync} from 'node:fs';
import {describe,expect,it} from 'vitest';
import {toolCatalogue} from '../core/tool-catalogue';
import {MAX_SAVED_ASKS,MAX_SAVED_ASK_INSTRUCTION,MAX_SAVED_ASK_TOOLS,SAVED_ASK_TOOLS,isSavedAskTool,parseSavedAskInput} from '../core/teams/saved-ask-rules';
import en from '../messages/ai-centre/en.json';

const GOOD={instruction:'Which leave requests wait for my decision this week?',tools:['leave.requests_to_decide','leave.team_away']};
const problem=(patch:Record<string,unknown>)=>{const r=parseSavedAskInput({...GOOD,...patch});return r.ok?null:r.problem;};

describe('the tools a saved ask may choose',()=>{
 it('are exactly the catalogue\'s read contracts, in name order',()=>{
  const reads=toolCatalogue().filter(entry=>entry.effect==='read').map(entry=>entry.name).sort();
  expect(reads.length).toBeGreaterThan(30);
  expect([...SAVED_ASK_TOOLS]).toEqual(reads);
  expect([...SAVED_ASK_TOOLS]).toEqual([...SAVED_ASK_TOOLS].sort());
  // Nothing that previews or changes, and nothing the catalogue does not have.
  const others=toolCatalogue().filter(entry=>entry.effect!=='read').map(entry=>entry.name);
  expect(others).toContain('leave.preview_application');expect(others).toContain('leave.apply');
  for(const name of others)expect(isSavedAskTool(name),name).toBe(false);
  for(const name of ['fictional.no_such_tool','leave','find','read','',null,7])expect(isSavedAskTool(name),String(name)).toBe(false);
 });
 it('each has a title in English, under its pack',()=>{
  const words=(en as unknown as {aiCentre:{teams:{asks:{tool:Record<string,Record<string,string>>;pack:Record<string,string>}}}}).aiCentre.teams.asks;
  for(const name of SAVED_ASK_TOOLS){
   const [pack,tool]=name.split('.');
   expect(typeof words.tool[pack]?.[tool],name).toBe('string');
   expect(typeof words.pack[pack],pack).toBe('string');
  }
  expect(Object.values(words.tool).flatMap(Object.keys)).toHaveLength(SAVED_ASK_TOOLS.length);
 });
});

describe('a saved ask as written',()=>{
 it('comes back cleaned, its tools in the list\'s order, each once',()=>{
  expect(parseSavedAskInput({instruction:'  Which leave\n requests\twait?  ',tools:['leave.team_away','attendance.team_today'],extra:'ignored'}))
   .toEqual({ok:true,value:{instruction:'Which leave requests wait?',tools:['attendance.team_today','leave.team_away']}});
  expect(parseSavedAskInput({...GOOD,tools:[...SAVED_ASK_TOOLS].slice(0,MAX_SAVED_ASK_TOOLS).reverse()}))
   .toMatchObject({ok:true,value:{tools:SAVED_ASK_TOOLS.slice(0,MAX_SAVED_ASK_TOOLS)}});
 });
 it('takes an instruction of 1 to 500 characters, counted as the database counts them',()=>{
  expect(problem({instruction:'x'})).toBeNull();
  expect(problem({instruction:'x'.repeat(MAX_SAVED_ASK_INSTRUCTION)})).toBeNull();
  expect(problem({instruction:'x'.repeat(MAX_SAVED_ASK_INSTRUCTION+1)})).toBe('instruction');
  // One character each, though two UTF-16 units.
  expect(problem({instruction:'\u{1F4C5}'.repeat(MAX_SAVED_ASK_INSTRUCTION)})).toBeNull();
  for(const instruction of ['','   ',null,undefined,42,['a'],'Hidden\u0007bell','Turned \u202Earound'])expect(problem({instruction}),JSON.stringify(instruction)).toBe('instruction');
 });
 it('takes 1 to 10 read tools, each once, and refuses an unknown name, a preview or a change',()=>{
  expect(problem({tools:SAVED_ASK_TOOLS.slice(0,MAX_SAVED_ASK_TOOLS)})).toBeNull();
  expect(problem({tools:SAVED_ASK_TOOLS.slice(0,MAX_SAVED_ASK_TOOLS+1)})).toBe('tools');
  for(const tools of [[],null,undefined,'leave.balance',['leave.balance','leave.balance'],['fictional.no_such_tool'],['leave.preview_application'],['leave.apply'],
   ['leave.balance','leave.decide_request'],['LEAVE.BALANCE'],[7]])expect(problem({tools}),JSON.stringify(tools)).toBe('tools');
 });
 it('names the first wrong field, instruction before tools',()=>{
  expect(parseSavedAskInput({instruction:'',tools:[]})).toEqual({ok:false,problem:'instruction'});
  expect(parseSavedAskInput(null)).toEqual({ok:false,problem:'instruction'});
 });
});

describe('the limits',()=>{
 it('are ten asks a team, 500 characters and ten tools, as migration 10510 holds them',()=>{
  expect({MAX_SAVED_ASKS,MAX_SAVED_ASK_INSTRUCTION,MAX_SAVED_ASK_TOOLS}).toEqual({MAX_SAVED_ASKS:10,MAX_SAVED_ASK_INSTRUCTION:500,MAX_SAVED_ASK_TOOLS:10});
  const migration=readFileSync('db/migrations/10510_ai_own_team_saved_asks.sql','utf8');
  expect(migration).toContain('jsonb_array_length(asks) <= 10');
  expect(migration).toContain('@.tools.size() <= 10');
  // A first and last character that are not spaces around at most 498 between: 500 at most.
  expect(migration).toContain('^[^[:space:]](.{0,249}.{0,249}[^[:space:]])?$');
  expect(migration).toMatch(/SET LOCAL lock_timeout = '5s';/);
  expect(migration).toMatch(/NOT VALID;[\s\S]*VALIDATE CONSTRAINT ai_own_team_asks_check;/);
 });
});
