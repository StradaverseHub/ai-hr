/**
 * Wall-clock ceilings on shared gate runners.
 *
 * A read step's "no slower" comparison has two kinds of check. Deterministic ones (row counts, answers, plan shape,
 * buffers) fail at once and are never measured again. The wall-clock ceiling (new within `factor`x + `slackMs` of old) is
 * a ceiling only: identical work measured past it on shared runners (gates 46746882286 and 46750793319), so a breach of
 * the ceiling alone, with every deterministic check passing, is measured again, at most TIMING_RETAKES times, and every
 * attempt is printed. The ceilings themselves never change here.
 */
export const TIMING_RETAKES=2;

/** One attempt's verdict: `deterministic` and `timing` hold the breach text, or null when that check passes. */
export type TimingJudgement={deterministic:string|null;timing:string|null};

/** Only a timing-only breach is measured again. */
export const timingRetake=(j:TimingJudgement)=>j.deterministic===null&&j.timing!==null;

const round=(ms:number)=>Math.round(ms*1000)/1000;

/** The ceiling breach text, or null within `old * factor + slackMs` (equal to the ceiling passes). */
export const ceilingBreach=(what:string,oldMs:number,newMs:number,factor:number,slackMs:number)=>
 newMs>oldMs*factor+slackMs?`${what}: ${round(newMs)} ms > ${round(oldMs*factor+slackMs)} ms (${factor}x + ${slackMs} ms of ${round(oldMs)})`:null;

/** Every breach of a per-name comparison, joined; null when all hold. */
export const ceilingBreaches=(what:string,oldMs:Record<string,number>,newMs:Record<string,number>,factor:number,slackMs:number)=>{
 const breaches=Object.keys(oldMs).map(name=>ceilingBreach(`${what} ${name}`,oldMs[name],newMs[name],factor,slackMs)).filter((b):b is string=>b!==null);
 return breaches.length?breaches.join('; '):null;
};

/**
 * Measure, judge, and measure again only while the breach is timing-only (at most TIMING_RETAKES more times). Every attempt
 * is printed as `TIMING_ATTEMPT {label, attempt, deterministic, timing}`. The caller asserts on the returned judgement.
 */
export async function measureWithTimingRetake<T>(label:string,measure:(attempt:number)=>Promise<T>,judge:(result:T)=>TimingJudgement,
 log:(line:string)=>void=line=>console.info(line)):Promise<{result:T;judgement:TimingJudgement;attempts:number}>{
 for(let attempt=0;;attempt++){
  const result=await measure(attempt);
  const judgement=judge(result);
  log(`TIMING_ATTEMPT ${JSON.stringify({label,attempt,...judgement})}`);
  if(timingRetake(judgement)&&attempt<TIMING_RETAKES)continue;
  return{result,judgement,attempts:attempt+1};
 }
}

/** Records one measured time against its unchanged limit (equal to the limit passes). */
export type Within=(what:string,ms:number,limitMs:number)=>void;

/**
 * One measured case of an access-rule timing test: `work` measures, asserts everything that is not a clock reading with
 * `expect` (row counts, role, plan shape, loops, buffers) and hands each clock reading to `within`. An `expect` that fails,
 * in any attempt, fails the case at once. Only a case whose sole fault is a clock reading over its limit is measured again,
 * from the start, at most TIMING_RETAKES times; it fails if every attempt was over. The limits are the caller's and never
 * change here. Full gates 51276132095, 51543942302, 51741612240, 52020281073 and 52064798788 each failed on one such
 * reading, in five different tests, that the same commit did not repeat.
 */
export async function measureAgainWhenSlow<T>(label:string,work:(within:Within)=>Promise<T>,
 log:(line:string)=>void=line=>console.info(line)):Promise<T>{
 let slowSeen=false;
 const {result,judgement,attempts}=await measureWithTimingRetake(label,async()=>{
  const slow:string[]=[];
  const value=await work((what,ms,limitMs)=>{
   if(!Number.isFinite(ms)||!Number.isFinite(limitMs))throw new Error(`${what}: no time was measured (${ms} against ${limitMs})`);
   if(ms>limitMs)slow.push(`${what}: ${round(ms)} ms > ${round(limitMs)} ms`);
  });
  slowSeen||=slow.length>0;
  return{value,slow};
 },({slow})=>({deterministic:null,timing:slow.length?slow.join('; '):null}),line=>{if(slowSeen)log(line);});
 if(judgement.timing!==null)throw new Error(`${label}: over its time limit in all ${attempts} measurements. Last: ${judgement.timing}`);
 return result.value;
}
