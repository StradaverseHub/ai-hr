import {describe,it,expect} from 'vitest';
import {readyProductionBaseline} from '../scripts/gate-impact-git';

// aihr-announced-unlaunched-recovery/v1 (.github/ci/announced-recovery.mjs) admits the announced-but-unlaunched
// state through its own explicit route. The normal deploy's baseline rule must keep refusing that state unchanged.
const candidate='d50f6a9f51279bb523629459f5ae67acb30b409c',baseline='cf442368dd70a4b186dca825baf522c78b5b700f',build='ytOO14uPUYdZGmy0gPEKA';
const incident={state:'incomplete',phase:'done',ref:candidate,exit_code:'0',build_id:build,built_ref:baseline,built_build_id:build,stale_build:'1'};

describe('normal deploy baseline after an announced, unlaunched release',()=>{
 it('still refuses the incomplete state the recovery route exists for',()=>{
  expect(()=>readyProductionBaseline(incident)).toThrow('Production has no complete, stable deployed baseline');
  expect(()=>readyProductionBaseline({...incident,ref:baseline})).toThrow('Production has no complete, stable deployed baseline');
  expect(()=>readyProductionBaseline({...incident,state:'ok',stale_build:'1',ref:baseline})).toThrow('Production has no complete, stable deployed baseline');
 });
 it('accepts only the complete stable record, unchanged',()=>{
  expect(readyProductionBaseline({...incident,state:'ok',ref:baseline,stale_build:'0'})).toBe(baseline);
 });
});
