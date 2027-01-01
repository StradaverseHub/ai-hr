import {PAY_FORMULA_PERSONNEL_ADAPTERS} from './pay-formula-personnel';
/** The closed, typed variable vocabulary shared by both formula editors and authorized providers. */
export type FormulaType = 'decimal' | 'string' | 'boolean' | 'date';
export type FormulaValue = {type:'decimal';value:string}|{type:'string';value:string}|{type:'boolean';value:boolean}|{type:'date';value:string};
export type FormulaParameter = {name:string;type:FormulaType;literal?:boolean;choices?:readonly string[];optional?:boolean};
export type FormulaFunction = {code:string;aliases:readonly string[];category:string;label:string;description:string;returns:FormulaType|'field';parameters:readonly FormulaParameter[];source:string};
export const PAY_FORMULA_REGISTRY_VERSION = 'payroll-formula-1';
/** Bump when Native source selection, authorization or numeric boundary semantics change. */
export const PAY_FORMULA_PROVIDER_VERSION = 'native-payroll-sources-1';
export const PAY_FORMULA_FIELD_TYPES:Readonly<Record<'profile'|'employee',Readonly<Record<string,FormulaType>>>> = {
 profile:{joinDate:'date',groupJoinDate:'date',resignationDate:'date',confirmationDate:'date',lastWorkingDate:'date',employmentType:'string',employeeNo:'string',departmentCode:'string',positionCode:'string',gradeCode:'string',...Object.fromEntries(PAY_FORMULA_PERSONNEL_ADAPTERS.filter(a=>a.group==='profile').map(a=>[a.key,a.type]))},
 employee:{dateOfBirth:'date',gender:'string',nationality:'string',maritalStatus:'string',...Object.fromEntries(PAY_FORMULA_PERSONNEL_ADAPTERS.filter(a=>a.group==='employee').map(a=>[a.key,a.type]))},
};
const code:FormulaParameter={name:'Pay Item Code',type:'string',literal:true};
const item=(codeName:string,category:string,label:string,description:string,source:string,aliases:string[]=[]):FormulaFunction=>({code:codeName,aliases,category,label,description,returns:'decimal',parameters:[code],source});
export const PAY_FORMULA_VARIABLE_CATEGORIES = [
 {code:'payItem',label:'Pay Items Code (Prorated)'},{code:'payItemNoProrate',label:'Pay Item Code (No Prorate)'},{code:'payItemInput',label:'Pay Items Input Value'},
 {code:'basic',label:'Basic Salary'},{code:'profile',label:'Employee Profile'},{code:'employee',label:'Employee Information'},
 {code:'input',label:'Input'},{code:'inputType',label:'Input Type'},{code:'joinDate',label:'Join Date'},
 {code:'groupJoinDate',label:'Group Join Date'},{code:'resignationDate',label:'Resignation Date'},{code:'history',label:'Another Pay Items'},
 {code:'rounding',label:'Rounding'},{code:'serviceLength',label:'Service Length'},
] as const;
export const PAY_FORMULA_FUNCTIONS:readonly FormulaFunction[] = [
 item('PayItem','payItem','Calculated Pay Item','Calculated and prorated value in this employee/run dependency plan. A Pay Item the employee does not have in this run counts as 0.','current-run calculated pay item',['PayItems','PayItemsCode']),
 item('PayItemNoProrate','payItemNoProrate','Unprorated Pay Item','Calculated value before the owner applies this run’s proration. A Pay Item the employee does not have in this run counts as 0.','current-run unprorated pay item',['PayItemCodeNoProrate']),
 item('PayItemInput','payItemInput','Pay Item input','Saved input before this payroll run evaluates its rule. Individual transactions supply their authoritative saved monetary amount; descriptive hours are not inferred. A Pay Item the employee does not have in this run counts as 0; one the employee has whose input cannot be determined is still refused.','current-run original input',['PayItemsInputValue']),
 {code:'Basic',aliases:['BasicSalary'],category:'basic',label:'Basic salary',description:'Native period-end basic salary for a selected payroll run; standalone tests use the chosen effective record date.',returns:'decimal',parameters:[],source:'effective compensation'},
 {code:'EmployeeProfile',aliases:['Profile'],category:'profile',label:'Employment field',description:'An allowlisted employment field. Dated assignments use the selected date; other recorded fields use their current owner snapshot.',returns:'field',parameters:[{name:'Field',type:'string',literal:true,choices:Object.keys(PAY_FORMULA_FIELD_TYPES.profile)}],source:'effective employment information'},
 {code:'EmployeeInformation',aliases:['Employee'],category:'employee',label:'Personal information',description:'An allowlisted personal field; underlying field permission is still required.',returns:'field',parameters:[{name:'Field',type:'string',literal:true,choices:Object.keys(PAY_FORMULA_FIELD_TYPES.employee)}],source:'permission-scoped person information'},
 {code:'Input',aliases:[],category:'input',label:'Current input',description:'Original input for the current Pay Item.',returns:'decimal',parameters:[],source:'current pay-item input'},
 {code:'InputType',aliases:[],category:'inputType',label:'Current input type',description:'Configured input type of the current Pay Item.',returns:'string',parameters:[],source:'current pay-item configuration'},
 {code:'JoinDate',aliases:[],category:'joinDate',label:'Company join date',description:'Recorded company join date at the effective payroll date.',returns:'date',parameters:[],source:'employment date owner'},
 {code:'GroupJoinDate',aliases:[],category:'groupJoinDate',label:'Group join date',description:'Recorded group service date at the effective payroll date.',returns:'date',parameters:[],source:'employment date owner'},
 {code:'ResignationDate',aliases:[],category:'resignationDate',label:'Resignation date',description:'Recorded resignation date; missing evidence is unavailable, not an invented date.',returns:'date',parameters:[],source:'employment movement owner'},
 {code:'AnotherPayItems',aliases:['History','PayItemHistory'],category:'history',label:'Historical Pay Item',description:'Exact saved item contribution for the selected period, cycle and result reference.',returns:'decimal',parameters:[code,{name:'Period',type:'string',literal:true},{name:'Cycle',type:'string',literal:true},{name:'Result reference',type:'string',literal:true}],source:'effective payroll-history result'},
 {code:'Rounding',aliases:['Round'],category:'rounding',label:'Round half away from zero',description:'Round an exact decimal to 0–12 decimal places, with ties away from zero.',returns:'decimal',parameters:[{name:'Value',type:'decimal'},{name:'Decimal places',type:'decimal',literal:true,optional:true}],source:'bounded exact-decimal evaluator'},
 {code:'ServiceLength',aliases:[],category:'serviceLength',label:'Service length',description:'Completed years, months or days using the selected recorded service date.',returns:'decimal',parameters:[{name:'Unit',type:'string',literal:true,choices:['years','months','days']},{name:'Basis',type:'string',literal:true,choices:['hiredOn','groupJoinDate','joinDate']}],source:'HR date and service-length owner'},
 {code:'Accumulation',aliases:[],category:'payItem',label:'Accumulation group',description:'Sum the explicitly configured, authorized Pay Item accumulation group. A member the employee does not have in this run counts as 0.',returns:'decimal',parameters:[{name:'Group code',type:'string',literal:true}],source:'configured payroll accumulation group'},
 ...(['Payrate','OrdinaryRate','HoursPerDay','Rate'] as const).map((name):FormulaFunction=>({code:name,aliases:[],category:'input',label:name,description:'Effective payroll context. Payrate uses Monthly, Daily, Hourly or Custom Period; explicit numeric bindings come from the selected Pay Item.',returns:name==='Payrate'?'string':'decimal',parameters:[],source:'effective payroll rate context'})),
 // 02472802 round 2: additive only. Formulas saved before these existed cannot name them, so their
 // parse, plan and results are unchanged.
 {code:'CalendarDays',aliases:[],category:'input',label:'Calendar days',description:'Number of calendar days in the payroll month (28–31), from the same period owner the payroll run uses.',returns:'decimal',parameters:[],source:'payroll period calendar'},
 {code:'FixedAllowances',aliases:[],category:'payItem',label:'Fixed allowances',description:'Total of this employee’s fixed allowances: the same Pay Items that count towards the overtime rate (never Basic, statutory lines, deductions or rule-driven items).',returns:'decimal',parameters:[],source:'fixed-allowance aggregate (payItemFeedsOvertimeOrp)'},
 // db45b286: additive in the same way. The items of each total are the ticked ones on Pay Items (core/pay-rule.ts
 // planOrpTotals); the amounts are what this payroll holds for the employee, one-off entries included.
 {code:'UnpaidLeaveORP',aliases:[],category:'payItem',label:'Unpaid Leave ORP (with Basic Salary)',description:'Basic Salary plus the actual amounts in this payroll of the Pay Items ticked for the unpaid leave rate: fixed, individual and formula amounts. Nothing entered counts as 0. Deductions, benefits not paid in cash and statutory contributions never count.',returns:'decimal',parameters:[],source:'unpaid leave ORP total (planOrpTotals, sumOrpTotal)'},
 {code:'OvertimeORP',aliases:[],category:'payItem',label:'Overtime ORP (with Basic Salary)',description:'Basic Salary plus the actual amounts in this payroll of the Pay Items ticked for the overtime rate: fixed, individual and formula amounts. Nothing entered counts as 0. Deductions, benefits not paid in cash and statutory contributions never count.',returns:'decimal',parameters:[],source:'overtime ORP total (planOrpTotals, sumOrpTotal)'},
 ...(['JoinedThisMonth','GroupJoinedThisMonth','ResignedThisMonth'] as const).map((name):FormulaFunction=>({code:name,aliases:[],category:name==='JoinedThisMonth'?'joinDate':name==='GroupJoinedThisMonth'?'groupJoinDate':'resignationDate',label:name,description:'Whether the corresponding recorded lifecycle date falls in this payroll month.',returns:'boolean',parameters:[],source:'HR date owner and selected payroll period'})),
 {code:'Date',aliases:[],category:'profile',label:'Calendar date',description:'A literal ISO calendar date for typed comparisons.',returns:'date',parameters:[{name:'ISO date',type:'string',literal:true}],source:'calendar-date validator'},
];
/** db45b286 — the variables that read an ORP total, and which one. */
export const ORP_TOTAL_FUNCTIONS:Readonly<Record<string,'unpaid_leave_orp'|'overtime_orp'|undefined>>={UnpaidLeaveORP:'unpaid_leave_orp',OvertimeORP:'overtime_orp'};
export function payFormulaFunction(code:string):FormulaFunction|undefined{return PAY_FORMULA_FUNCTIONS.find(fn=>[fn.code,...fn.aliases].some(name=>name.toLowerCase()===code.toLowerCase()));}
