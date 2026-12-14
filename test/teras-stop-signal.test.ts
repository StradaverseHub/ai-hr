/** AI-native S5 follow-up (ADR-0169 §13) — the shared stop signal a streamed turn reads while its words are sent
 * (core/teras-wiring/stop-signal.ts). No database: the read is a fake that records each call, the clock is the test's.
 *  - one read per tenant per window, shared by every open stream of that tenant, whoever is asking;
 *  - a cached "stopped" is never served to another tenant, and a row is never acted on by another tenant's stream;
 *  - a stream waits one window before its first read and never uses a read that started before it opened;
 *  - a stop, or a generation moved by a stop and resume, ends a stream once; a failed read ends nothing.
 * The database side (the read itself, N concurrent streams through the route, the stop withdrawn within the window and
 * a function switched off caught after the call) is in test/teras-turn-stream.test.ts. Fictional ids only. */
import {randomUUID} from 'node:crypto';
import {describe,expect,it} from 'vitest';
import type {SessionContext} from '../db/client';
import {stopRequested,stopSignals,type StopRow} from '../core/teras-wiring/stop-signal';

const WINDOW=1_000,A='00000000-0000-4000-8000-00000000000a',B='00000000-0000-4000-8000-00000000000b';
const person=(tenantId:string)=>({tenantId,userId:randomUUID()}) as SessionContext;
const settled=()=>new Promise(done=>setTimeout(done,0));
/** Shared signals over a fake read: `rows` is each tenant's stop row (a read answers with it), `failing` refuses reads. */
function signalsWith(rows:Record<string,Partial<StopRow>>={}){
 let now=1_000_000,failing=false;const reads:string[]=[];
 const signals=stopSignals(WINDOW,async ctx=>{reads.push(ctx.tenantId);if(failing)throw Error('read failed');
  return{tenantId:ctx.tenantId,stopped:false,version:0,...rows[ctx.tenantId]};},()=>now);
 return{signals,reads,rows,advance:(ms:number)=>{now+=ms;},fail:(value:boolean)=>{failing=value;}};
}

describe('the shared stop signal',()=>{
 it('reads once per tenant per window for every open stream of that tenant, whoever is asking',async()=>{
  const {signals,reads,advance}=signalsWith(),stops:number[]=[];
  const streams=Array.from({length:12},(_,index)=>signals.watch(person(A),()=>stops.push(index),0));
  // Ten seconds of words, every stream sending a word each 50 ms.
  for(let at=0;at<10_000;at+=50){advance(50);for(const stream of streams)stream.check();await settled();}
  expect(reads.every(tenant=>tenant===A)).toBe(true);
  // One read a second in all (the first after the streams' first window), not one per stream.
  expect(reads.length).toBeGreaterThanOrEqual(9);expect(reads.length).toBeLessThanOrEqual(10);
  expect(streams.reduce((sum,stream)=>sum+stream.reads(),0)).toBe(reads.length);
  expect(stops).toEqual([]);
 });

 it('never serves a cached "stopped" to another tenant',async()=>{
  const {signals,reads,advance}=signalsWith({[A]:{stopped:true,version:2}});let stoppedA=0,stoppedB=0;
  const a=signals.watch(person(A),()=>stoppedA++,1),b=signals.watch(person(B),()=>stoppedB++,0);
  advance(WINDOW);a.check();await settled();
  expect(stoppedA).toBe(1);expect(reads).toEqual([A]);
  // Within the same window, tenant B gets a read of its own, never tenant A's cached one.
  advance(1);b.check();await settled();
  expect(reads).toEqual([A,B]);expect(stoppedB).toBe(0);
  const consulted=signals.consult(person(B),0);
  expect(consulted.started).toBe(false);await expect(consulted.row).resolves.toEqual({tenantId:B,stopped:false,version:0});
  // A row that names another tenant (it never should: the read runs under the asking tenant's session) ends nothing.
  expect(stopRequested({tenantId:A,stopped:true,version:2},B,0)).toBe(false);
  const wrong=signalsWith({[B]:{tenantId:A,stopped:true,version:9}});let ended=0;
  const stream=wrong.signals.watch(person(B),()=>ended++,0);wrong.advance(WINDOW);stream.check();await settled();
  expect(wrong.reads).toEqual([B]);expect(ended).toBe(0);
 });

 it('waits one window before a stream\'s first read and never uses a read that started before the stream opened',async()=>{
  const {signals,reads,advance}=signalsWith();
  const first=signals.watch(person(A),()=>undefined,0);
  first.check();advance(WINDOW-1);first.check();expect(reads).toEqual([]);
  advance(1);first.check();expect(reads).toEqual([A]);
  // A read from before `since` is not reused, even inside its window.
  advance(10);expect(signals.consult(person(A),0).started).toBe(false);
  const later=signals.consult(person(A),Number.MAX_SAFE_INTEGER);expect(later.started).toBe(true);expect(reads).toEqual([A,A]);
  await later.row;
 });

 it('ends a stream once on a stop, or on a generation moved by a stop and resume; a failed read ends nothing',async()=>{
  const {signals,rows,advance,fail}=signalsWith({[A]:{stopped:false,version:3}});let ended=0;
  const stream=signals.watch(person(A),()=>ended++,3);
  const second=async()=>{advance(WINDOW);stream.check();await settled();};
  await second();expect(ended).toBe(0);
  fail(true);await second();expect(ended).toBe(0);
  fail(false);rows[A]={stopped:false,version:4};await second();expect(ended).toBe(1);
  rows[A]={stopped:true,version:5};await second();await second();expect(ended).toBe(1);
  expect(stopRequested({tenantId:A,stopped:true,version:0},A,undefined)).toBe(true);
  expect(stopRequested({tenantId:A,stopped:false,version:7},A,undefined)).toBe(false);
  expect(stopRequested({tenantId:A,stopped:false,version:0},A,0)).toBe(false);
 });
});
