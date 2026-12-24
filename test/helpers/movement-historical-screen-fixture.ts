/** Board 8753bcbc — one check of a "Historical records only" file as the server returns it, with every kind of row the
 * screen explains. Fictional employees, companies and amounts. Shared by the DOM and the browser test. */
import type {MovementImportEmployee,MovementImportPreview,MovementImportResult,MovementImportRow} from '../../lib/movement-import-contract';

const row=(n:number,employeeCode:string,eventType:string,effectiveDate:string,status:MovementImportRow['status'],more:Partial<MovementImportRow>={}):MovementImportRow=>({
 row:n,employeeCode,eventType,effectiveDate,status,errors:[],source:{sheet:'Movements',row:n},sourceRows:[n],...more});
const employee=(employeeCode:string,name:string|null,rows:MovementImportRow[],more:Partial<MovementImportEmployee>={}):MovementImportEmployee=>({
 employeeCode,name,rows,employmentId:name?`employment-${employeeCode}`:null,fingerprint:name?`print-${employeeCode}`:null,key:`company-a|${employeeCode}`,companyId:name?'company-a':null,companyName:name?'EXT · Fictional Example Sdn Bhd':null,...more});
export const historicalPreview:MovementImportPreview={inputHash:'bound',selection:[2,3,4,5,6,7,8,9,10,11],fileErrors:[],valid:6,excluded:4,historicalRecords:true,employees:[
 employee('FX-0101','Fictional Person One',[
  row(2,'FX-0101','hired','2021-03-01','excluded',{historical:{skipped:'hired'}}),
  row(3,'FX-0101','confirmation','2021-09-01','valid',{historical:{behaviour:'confirmation'}}),
  row(4,'FX-0101','increment','2022-01-01','valid',{historical:{behaviour:'increment',blank:['basicSalary']}}),
  row(5,'FX-0101','transfer','2023-04-01','valid',{historical:{behaviour:'transfer',given:[{column:'departmentId',value:'Logistics - North'},{column:'positionId',value:'Senior Clerk'}],ignored:['joinDate']}}),
  row(6,'FX-0101','promotion','31-Feb-2024','invalid',{errors:['historical_date_invalid']}),
  row(7,'FX-0101','transfer','2023-04-01','excluded',{historical:{skipped:'repeated',behaviour:'transfer'}}),
 ]),
 employee('FX-0102','Fictional Person Two',[
  row(8,'FX-0102','salaryAdjustment','2022-07-01','valid',{historical:{behaviour:'salaryAdjustment',payKept:['basicSalary','payMode']}}),
  row(9,'FX-0102','promotion','2023-07-01','valid',{historical:{behaviour:'promotion',payNotUsable:['basicSalary']}}),
  row(10,'FX-0102','transfer','2024-01-01','valid',{historical:{behaviour:'transfer',payWithheld:true,afterExit:'2023-12-31'}}),
 ]),
 employee('FX-0999',null,[row(11,'FX-0999','transfer','2024-02-01','invalid',{errors:['historical_employee_unknown']})]),
]};
export const historicalResult:MovementImportResult={attemptId:'attempt-1',batchId:'attempt-1',imported:6,failed:0,excluded:4,byEventType:[],historicalRecords:true,
 employees:historicalPreview.employees.map(e=>({...e,rows:e.rows.map(r=>({...r,status:r.status==='valid'?'imported' as const:'excluded' as const}))}))};
