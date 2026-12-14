/** AI-native rebuild, slice S4 — "do it" ships dormant (ADR 2026-12-14, S4 addendum; build adjustment 14). Two switches,
 * both off, and only an owner's change turns either on:
 *  - the code constant AGENT_DO_IT_ENABLED (core/agent-run/agents.ts) is false, and production runs every step at
 *    PHASE_ZERO_DIAL ('ask_first'), whose rule never answers "do it";
 *  - the database gate (app.ai_agent_release_gate) is created off by migration 9520, and nothing but that one INSERT and
 *    the commit definer's read names it; the live value is asserted off in test/agent-run-acting.test.ts, the only test
 *    that turns it on, inside one case, and back off in a finally.
 * And the runner's `dial` option is for tests: no source file other than the runner itself mentions a dial next to the
 * agent runner. Static: reads the source, needs no database. */
import {readFileSync,readdirSync,statSync} from 'node:fs';
import {join} from 'node:path';
import {describe,expect,it} from 'vitest';
import {AGENT_DO_IT_ENABLED} from '../core/agent-run/agents';
import {PHASE_ZERO_DIAL} from '../core/checkpoint/contract-path';
import {decideCheckpoint,CHECKPOINT_INPUT_DOMAINS} from '../core/checkpoint/rule';

const root=new URL('..',import.meta.url).pathname;
const SOURCE=['app','components','core','db','i18n','lib','localization','packs','scripts'];
function walk(dir:string,out:string[]=[]):string[]{
 for(const name of readdirSync(dir)){
  if(name==='node_modules'||name.startsWith('.'))continue;
  const path=join(dir,name);
  if(statSync(path).isDirectory())walk(path,out);
  else if(/\.(ts|tsx|mjs|js|sql)$/.test(name))out.push(path.slice(root.length));
 }
 return out;
}
const files=SOURCE.flatMap(dir=>{try{return walk(join(root,dir));}catch{return [];}});
const read=(file:string)=>readFileSync(join(root,file),'utf8');

describe('"do it" is dormant',()=>{
 it('scans a non-empty source tree',()=>{
  expect(files.length).toBeGreaterThan(500);
  expect(files).toContain('core/agent-run/runner.ts');
  expect(files).toContain('db/migrations/9520_ai_agent_runs.sql');
 });
 it('keeps the code constant off and production at "ask first", whose rule never answers "do it"',()=>{
  expect(AGENT_DO_IT_ENABLED).toBe(false);
  expect(PHASE_ZERO_DIAL).toBe('ask_first');
  // Every combination of facts at "ask first": the rule's answer is never "do it".
  let combinations=0;
  const d=CHECKPOINT_INPUT_DOMAINS;
  for(const alwaysAPerson of d.alwaysAPerson)for(const run of d.run)for(const holdsAuthority of [false,true])for(const otherDecider of [false,true])
   for(const undo of [false,true])for(const movesMoney of [false,true])for(const regulated of [false,true])for(const decision of [false,true])
    for(const affects of d.affects)for(const unusual of [false,true,null]){
     combinations++;
     const answer=decideCheckpoint({alwaysAPerson,run,holdsAuthority,otherDecider,undo,movesMoney,regulated,decision,affects,unusual,
      changesControls:false,outsideText:false,dial:PHASE_ZERO_DIAL}).answer;
     expect(answer).not.toBe('do_it');
    }
  expect(combinations).toBeGreaterThan(1000);
 });
 it('creates the database gate off, and nothing but the migration\'s INSERT and the commit definer\'s read names it',()=>{
  const migration=read('db/migrations/9520_ai_agent_runs.sql');
  expect(migration).toContain('INSERT INTO app.ai_agent_release_gate(id,do_it_enabled) VALUES(true,false);');
  expect(migration).not.toMatch(/UPDATE\s+app\.ai_agent_release_gate/i);
  // The header's note, the column, the INSERT and the commit definer's read.
  expect(migration.match(/do_it_enabled/g)).toHaveLength(4);
  expect(migration).toMatch(/SELECT g\.do_it_enabled FROM app\.ai_agent_release_gate g WHERE g\.id/);
  const naming=files.filter(file=>file!=='db/migrations/9520_ai_agent_runs.sql'&&/ai_agent_release_gate|do_it_enabled/.test(read(file)));
  // core/agent-run/agents.ts names it in the comment beside the constant; nothing writes it.
  expect(naming).toEqual(['core/agent-run/agents.ts']);
  expect(read('core/agent-run/agents.ts')).not.toMatch(/(update|insert)\s+[^\n]*release_gate/i);
 });
 it('leaves the runner\'s dial to tests: no source file but the runner mentions a dial beside the agent runner',()=>{
  const agentRun=files.filter(file=>file.startsWith('core/agent-run/')||/from\s+'[^']*agent-run(\/[a-z-]+)?'/.test(read(file)));
  expect(agentRun).toContain('core/agent-run/handler.ts');
  const withDial=agentRun.filter(file=>/\bdial\b/.test(read(file)));
  expect(withDial).toEqual(['core/agent-run/runner.ts']);
  // The mandate path's only caller is the runner.
  const callers=files.filter(file=>file!=='core/checkpoint/contract-path.ts'&&/(prepare|commit)MandateContractChange/.test(read(file)));
  expect(callers).toEqual(['core/agent-run/runner.ts']);
  // The runner's only dial is the option's fallback to PHASE_ZERO_DIAL; the job handler passes no options at all.
  expect(read('core/agent-run/runner.ts').match(/dial:options\.dial\?\?PHASE_ZERO_DIAL/g)).toHaveLength(1);
  expect(read('core/agent-run/handler.ts')).toMatch(/runAgentUnit\(ctx,\{id:job\.id,input:job\.input\},unit,planner\)/);
 });
});
