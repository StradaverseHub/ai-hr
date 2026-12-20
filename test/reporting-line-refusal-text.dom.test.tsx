/** Board 2f9404ea — the New Event / Edit refusal for a termination that a later reporting line blocks: the actual
 * component with the actual English catalogue and fictional data. The database read is proven in
 * termination-reporting-line-blocker.test.ts. */
import {afterEach,describe,expect,it} from 'vitest';
import type {ReactNode} from 'react';
import {cleanup,render,screen} from '@testing-library/react';
import {NextIntlClientProvider,createTranslator,type AbstractIntlMessages} from 'next-intl';
import en from '../messages/en.json';
import {MovementRefusalText} from '../app/admin/personnel/[employmentId]/movement-refusal-text';
import {reportingLineBlockedMessage,withReportingLineBlockedLink,type BlockedReportingLine} from '../lib/reporting-line-blocked-message';
import {withMovementRecordMarker} from '../lib/assignment-blocked-message';

const SELF='1f2e3d4c-5b6a-4978-8a9b-0c1d2e3f4a5b',OTHER='5d1b2c3a-4e5f-4a6b-8c7d-9e0f1a2b3c4d',ROW='7a8b9c0d-1e2f-4a3b-9c4d-5e6f7a8b9c0d';
const t=createTranslator({locale:'en',messages:en as unknown as AbstractIntlMessages,namespace:'people.detail'} as Parameters<typeof createTranslator>[0]) as unknown as (key:string,values?:Record<string,string>)=>string;
const dmy=(d:string)=>({'2026-11-13':'13-Nov-2026','2026-11-16':'16-Nov-2026','2026-11-18':'18-Nov-2026'} as Record<string,string>)[d]??d;
const visible:BlockedReportingLine={role:'reports',kind:'hire',effectiveDate:'2026-11-16',otherEmploymentId:OTHER,otherCode:'FX0101',otherName:'SAMPLE JOINER',otherVisible:true,movementId:null};
const hidden:BlockedReportingLine={...visible,otherEmploymentId:null,otherCode:null,otherName:null,otherVisible:false};
const ownChange:BlockedReportingLine={role:'own',kind:'directSuperiorChange',effectiveDate:'2026-11-18',otherEmploymentId:null,otherCode:null,otherName:null,otherVisible:true,movementId:ROW};
const ownCorrection:BlockedReportingLine={...ownChange,kind:'correction',movementId:null};
const refusal=(b:BlockedReportingLine)=>withReportingLineBlockedLink(reportingLineBlockedMessage([b],'2026-11-13',t,dmy),[b]);
const wrap=(node:ReactNode)=>render(<NextIntlClientProvider locale="en" messages={en} timeZone="Asia/Kuala_Lumpur">{node}</NextIntlClientProvider>);
const open=en.people.detail.reportingLineBlocked.openRecord;
afterEach(()=>cleanup());

describe('the termination refusal that names a reporting line',()=>{
 it('names the other employee and links to their Employment History',()=>{
  const {container}=wrap(<MovementRefusalText message={refusal(visible)} employmentId={SELF}/>);
  const text=reportingLineBlockedMessage([visible],'2026-11-13',t,dmy);
  expect(text).toContain('employee FX0101 SAMPLE JOINER starts reporting to this employee (set when they were hired)');
  expect(container.textContent).toBe(text+' '+open);
  expect(screen.getByRole('link',{name:open})).toHaveAttribute('href','/admin/personnel/'+OTHER+'/movement/history');
 });
 it('withholds an employee the viewer may not see, and offers no link',()=>{
  const {container}=wrap(<MovementRefusalText message={refusal(hidden)} employmentId={SELF}/>);
  expect(container.textContent).toContain('16-Nov-2026, when an employee in a company you do not manage starts reporting to this employee');
  expect(container.textContent).not.toContain('FX0101');
  expect(container.textContent).not.toContain('SAMPLE JOINER');
  expect(container.textContent).not.toContain('[[');
  expect(screen.queryByRole('link')).toBeNull();
 });
 it('links the employee’s own Changed Direct Superior to its Employment History row, and a correction to the Direct Superior card',()=>{
  wrap(<MovementRefusalText message={refusal(ownChange)} employmentId={SELF} context={{showCorrected:'1'}}/>);
  expect(screen.getByRole('link',{name:open})).toHaveAttribute('href','/admin/personnel/'+SELF+'/movement/history?showCorrected=1#movement-row-'+ROW);
  cleanup();
  wrap(<MovementRefusalText message={refusal(ownCorrection)} employmentId={SELF}/>);
  expect(screen.getByText(/Direct Superior correction/)).toBeInTheDocument();
  expect(screen.getByRole('link',{name:open})).toHaveAttribute('href','/admin/personnel/'+SELF+'?tab=job#section-direct-superior');
 });
 it('keeps the assignment record link of board eb01800b unchanged',()=>{
  wrap(<MovementRefusalText message={withMovementRecordMarker('A later record blocks this date.',ROW)} employmentId={SELF}/>);
  const link=screen.getByRole('link',{name:en.people.detail.assignmentBlocked.goToRecord});
  expect(link).toHaveAttribute('href','/admin/personnel/'+SELF+'/movement/history#movement-record-'+ROW);
  expect(link).toHaveAttribute('data-movement-record-link',ROW);
 });
});
