/** Board 77cc26d7 — Payroll Process › Validation: approved overtime that is in no payroll is a warning that stops nothing. It arrives
 * together with the result of the check, so it never pushes the page down afterwards; a check that fails says so. */
import {afterEach,describe,expect,it,vi} from 'vitest';
import {act,cleanup,render,screen,waitFor} from '@testing-library/react';
import {NextIntlClientProvider} from 'next-intl';
import en from '../messages/en.json';

const server=vi.hoisted(()=>({advisory:vi.fn(),overtime:vi.fn()}));
vi.mock('../app/payroll/process/actions',()=>({validatePayrollSelection:server.advisory,checkPayrollCycleReadiness:()=>Promise.resolve([]),checkUnattachedForSelection:()=>Promise.resolve([])}));
vi.mock('../app/payroll/process/overtime-not-sent-action',()=>({checkOvertimeNotSent:server.overtime}));
import {StepValidation} from '../app/payroll/process/steps/step-validation';

const CLEAR={missingCompensation:[],unpayablePayMode:[],zeroBasic:[],staleBasicComponent:[],missingStatutory:[],missingBank:[],currencyMismatch:[],hrdfSubjectUnregistered:[],tp3YearMismatch:[]};
const MISSING=[{companyId:'co-1',company:'Contoh Retail',employees:2,days:3,href:'/attendance/payroll-results?month=2026-05&company=co-1&show=unsent'}];
const open=(intendedRunType?:string)=>{const seen:{loading:boolean;hasBlockers:boolean}[]=[];
 render(<NextIntlClientProvider locale="en" messages={en as never} onError={error=>{throw error;}}><StepValidation companyIds={['co-1']} payPeriod="2026-05" employmentIds={['e1','e2']} {...(intendedRunType?{intendedRunType}:{}) as object} onStatusChange={status=>seen.push(status)}/></NextIntlClientProvider>);return seen;};
const warning=()=>document.querySelector('[data-overtime-not-sent]');
afterEach(()=>{cleanup();vi.resetAllMocks();});

describe('77cc26d7 · the warning before processing',()=>{
 it('names the company, the employees and the dates, links to the list, and leaves Process enabled',async()=>{
  server.advisory.mockResolvedValue(CLEAR);server.overtime.mockResolvedValue(MISSING);const seen=open();
  await waitFor(()=>expect(seen.at(-1)).toEqual({loading:false,hasBlockers:false}));
  expect(warning()).toHaveTextContent('Approved overtime is not in Payroll');expect(warning()).toHaveTextContent('Contoh Retail: 2 employees, 3 dates.');expect(screen.getByRole('link',{name:'Open the list'})).toHaveAttribute('href',MISSING[0].href);
  // All is clear otherwise: the warning is counted into neither blockers nor warnings.
  expect(screen.getByText(new RegExp(en.payroll.process.validationAllClear))).toBeInTheDocument();
  expect(server.overtime).toHaveBeenCalledWith({companyIds:['co-1'],payPeriod:'2026-05',employmentIds:['e1','e2']});
 });
 it('is there when the result appears, never later',async()=>{
  server.advisory.mockResolvedValue(CLEAR);let answer!:(rows:typeof MISSING)=>void;server.overtime.mockReturnValue(new Promise(resolve=>{answer=resolve;}));const seen=open();
  await act(async()=>{await Promise.resolve();});expect(seen.at(-1)).toEqual({loading:true,hasBlockers:false});expect(screen.queryByText(new RegExp(en.payroll.process.validationAllClear))).toBeNull();
  await act(async()=>{answer(MISSING);});expect(warning()).not.toBeNull();expect(screen.getByText(new RegExp(en.payroll.process.validationAllClear))).toBeInTheDocument();
 });
 it('says that it could not check when the check fails, and still lets the payroll go on',async()=>{
  server.advisory.mockResolvedValue(CLEAR);server.overtime.mockRejectedValue(new Error('offline'));const seen=open();
  await waitFor(()=>expect(seen.at(-1)).toEqual({loading:false,hasBlockers:false}));expect(warning()).toHaveTextContent('It could not be checked whether approved overtime is missing from Payroll. You can continue.');
 });
 it('says nothing when nothing is missing, and does not ask for a run that takes no overtime',async()=>{
  server.advisory.mockResolvedValue(CLEAR);server.overtime.mockResolvedValue([]);const seen=open('regular');await waitFor(()=>expect(seen.at(-1)).toEqual({loading:false,hasBlockers:false}));expect(warning()).toBeNull();expect(server.overtime).toHaveBeenCalledTimes(1);
  cleanup();const bonus=open('bonus');await waitFor(()=>expect(bonus.at(-1)).toEqual({loading:false,hasBlockers:false}));expect(server.overtime).toHaveBeenCalledTimes(1);expect(warning()).toBeNull();
 });
});
