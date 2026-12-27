/** The rule for measuring a slow case again (test/helpers/timing-retake.ts): a clock reading alone gets another chance,
 * nothing else does, and a case that is always slow still fails. */
import {describe,expect,it} from 'vitest';
import {measureAgainWhenSlow,TIMING_RETAKES} from './helpers/timing-retake';

/** Runs a case whose attempts read `times` in turn, and tells how often it was measured and what was printed. */
async function run(times:number[],limit=100,check:(attempt:number)=>void=()=>{}){
 const lines:string[]=[];let attempts=0;
 const outcome=await measureAgainWhenSlow('case',async within=>{const attempt=attempts++;within('read',times[attempt],limit);check(attempt);return times[attempt];},line=>lines.push(line))
  .then(value=>({value}),(error:Error)=>({error:error.message}));
 return{outcome,attempts,lines};
}

describe('measuring a slow case again',()=>{
 it('measures once, and prints nothing, when the time is within the limit or equal to it',async()=>{
  expect(await run([99])).toEqual({outcome:{value:99},attempts:1,lines:[]});
  expect(await run([100])).toEqual({outcome:{value:100},attempts:1,lines:[]});
 });
 it('takes the later measurement after a slow one, and prints both',async()=>{
  const {outcome,attempts,lines}=await run([424,3]);
  expect(outcome).toEqual({value:3});expect(attempts).toBe(2);expect(lines).toHaveLength(2);
  expect(lines[0]).toContain('424 ms > 100 ms');
 });
 it('fails a case that is slow every time, after the fixed number of measurements',async()=>{
  const {outcome,attempts}=await run([101,102,103,1]);
  expect(TIMING_RETAKES).toBe(2);expect(attempts).toBe(3);
  expect(outcome).toEqual({error:'case: over its time limit in all 3 measurements. Last: read: 103 ms > 100 ms'});
 });
 it('fails at once on a wrong answer, also when that attempt was slow or was already a second one',async()=>{
  const wrong=(at:number)=>(attempt:number)=>{if(attempt===at)throw new Error('wrong rows');};
  expect(await run([1,1],100,wrong(0))).toMatchObject({outcome:{error:'wrong rows'},attempts:1});
  expect(await run([500,1],100,wrong(0))).toMatchObject({outcome:{error:'wrong rows'},attempts:1});
  expect(await run([500,1,1],100,wrong(1))).toMatchObject({outcome:{error:'wrong rows'},attempts:2});
 });
 it('does not take a missing time for a fast one',async()=>{
  expect(await run([Number.NaN,1])).toMatchObject({outcome:{error:'read: no time was measured (NaN against 100)'},attempts:1});
  expect(await run([null as unknown as number,1])).toMatchObject({attempts:1,outcome:{error:'read: no time was measured (null against 100)'}});
 });
});
