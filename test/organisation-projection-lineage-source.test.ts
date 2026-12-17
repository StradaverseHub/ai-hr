import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {getTableColumns} from 'drizzle-orm';
import {expect,it} from 'vitest';
import {assignment} from '../db/schema';
import {ASSIGNMENT_PROJECTION_IMAGE_KEYS} from '../lib/assignment-projection-image';
import {OrganisationProjectionLineageError} from '../core/organisation-projection-lineage';
import {isTransientBulkJobError} from '../core/bulk-job-worker';

it('covers every persisted Assignment field except its later supersession marker',()=>{
 expect([...ASSIGNMENT_PROJECTION_IMAGE_KEYS].sort()).toEqual(Object.keys(getTableColumns(assignment)).filter(key=>key!=='supersededAt').sort());
});
it('retains the actual pre-proposal native body in its legacy-population fixture',()=>{
 const source=readFileSync(new URL('./fixtures/legacy-org-projection-owner.ts',import.meta.url),'utf8');
 const start=source.indexOf('export async function projectEmploymentOrganisationAssignmentTx('),end=source.indexOf('\n}',start)+2;
 expect(start).toBeGreaterThan(0);expect(end).toBeGreaterThan(start);
 expect(createHash('sha256').update(source.slice(start,end)).digest('hex')).toBe('045ac99e9e712e2db9efc6814f4a15332ef1e1caa7f216a28719a73994dbdfc7');
});
it('classifies an unprovable native projection as reconciliation, not a transient retry',()=>{
 const error=new OrganisationProjectionLineageError();
 expect(isTransientBulkJobError(error)).toBe(false);
 expect(error.message).toContain('reconcile');
});
it('keeps passive Org evidence outside the original native Movement business-event allowlist',()=>{
 const source=readFileSync(new URL('../core/movement.ts',import.meta.url),'utf8');
 const start=source.indexOf('const MOVEMENT_EVENT_TYPES = ['),end=source.indexOf('\n];',start)+3;
 expect(start).toBeGreaterThan(0);expect(end).toBeGreaterThan(start);
 const list=source.slice(start,end);
 let legacyList=list;
 // Board f3d30999 — INFORMATION_CORRECTION_WITHDRAWN_EVENT (a deleted information correction) is recorded Movement
 // evidence about an Information-Only Correction, not passive Org evidence; it is stripped like the recorded events above.
 // Board 0fa3eb53 step 1 — MOVEMENT_HISTORY_REPLACED_EVENT (a movement import removed the existing events) is recorded
 // Movement evidence that projects no row, not passive Org evidence; it is stripped the same way.
 for(const recorded of ['MOVEMENT_HISTORY_EDITED_EVENT', "'reporting-line.superseded'", "'reporting-line.ended'", 'INFORMATION_CORRECTION_WITHDRAWN_EVENT', 'MOVEMENT_HISTORY_REPLACED_EVENT']){
  const entry='  '+recorded+',\n';
  expect(legacyList.split(entry)).toHaveLength(2);
  legacyList=legacyList.replace(entry,'');
 }
 expect(createHash('sha256').update(legacyList).digest('hex')).toBe('519fd1a3e19ac1940d31514b44406e754e5323cb77f14fc73323a323a3351d07');
});
