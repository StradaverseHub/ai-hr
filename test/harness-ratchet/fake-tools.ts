/** Fictional tool bindings for harness tests that need no database. Same names and input schemas as the real
 * offer (reads from the semantic model, context tools from core/product-context), fixed fictional outputs,
 * and a log of exactly what each owner was asked to run. The runner's gate and offer policy still apply. */
import {SUGGEST_TYPE_NAME_DETAILS,typeNameInputsOf,type ToolBinding,type ToolProvider,type ToolRun} from '../../core/harness/tools';
import {contextToolSpecs} from '../../core/semantic-model/generate';
import {SEMANTIC_READS} from '../../core/semantic-model/entities';
import {CONTEXT_TOOL_SPECS} from '../../core/product-context/tools';
import type {AiToolSpec} from '../../lib/ai/types';
import type {TurnDisclosure} from '../../core/harness/disclosure';
import {openDisclosure} from '../helpers/turn-disclosure';

export const FICTIONAL={ownEmployment:'11111111-1111-4111-8111-111111111111',leaveType:'22222222-2222-4222-8222-222222222222',
 otherEmployment:'33333333-3333-4333-8333-333333333333',company:'Fictional Ceria Sdn Bhd'} as const;
export type Dispatch=Readonly<{tool:string;input:Readonly<Record<string,unknown>>}>;
type Outputs=Partial<Record<string,(input:Record<string,unknown>)=>ToolRun>>;

const balances=(leaveType='Annual Leave'):ToolRun=>({ok:true,content:{ok:true,employments:[{employmentId:FICTIONAL.ownEmployment,company:FICTIONAL.company,
 balances:[{leaveTypeId:FICTIONAL.leaveType,leaveType,accrued:17.25,taken:3,pending:1,available:13.25,sharedPoolName:null,balance:14.25,notShown:[]}]}]}});
export const DEFAULT_OUTPUTS:Outputs={
 my_leave_balances:()=>balances(),
 leave_entitlement_explain:input=>input.leave_type_id===FICTIONAL.leaveType
  ?{ok:true,content:{ok:true,leaveTypeId:FICTIONAL.leaveType,asOf:input.as_of,employments:[{employmentId:FICTIONAL.ownEmployment,company:FICTIONAL.company,leaveType:'Annual Leave',
   cycleStart:'2026-01-01',totalEntitlement:17.25,currentYearEntitlement:17.25,withheld:false,
   transactions:{rows:[{effectiveOn:'2026-01-01',entryType:'accrual',days:17.25,sourceRequestId:null,reason:'Opening fictional accrual'}],truncated:false,totalRows:1}}]}}
  :{ok:false,refusal:'no_data',content:{ok:false,refusal:'no_data',message:'No entitlement on that leave type.'}},
 employee_profile:input=>input.employment_id===FICTIONAL.ownEmployment
  ?{ok:true,content:{ok:true,employee:{employmentId:FICTIONAL.ownEmployment,employeeCode:'EMP-0042',name:'Fictional Aina',company:FICTIONAL.company,gradeName:'G5',
   holidayGroupName:'Selangor',workState:'Selangor',hiredOn:'2020-01-01',joinDate:'2020-01-01',terminatedOn:null}}}
  :{ok:false,refusal:'not_visible',content:{ok:false,refusal:'not_visible',message:'That employee is not visible to the asking user.'}},
 my_payslip_summary:()=>({ok:true,content:{ok:true,rows:[{payPeriod:'2026-09',company:FICTIONAL.company,runType:'regular',gross:5234.5,deductions:812.25,net:4422.25}],truncated:false,totalRows:1}}),
 product_destinations:()=>({ok:true,content:[{href:'/leave',label:'Leave',module:'leave'},{href:'/me/payslip',label:'My payslips',module:'payroll'}]}),
 product_guidance:()=>({ok:true,content:[{title:'Applying for leave',section:'Open Leave and choose Apply.',href:'/leave'}]}),
 available_actions:()=>({ok:true,content:[{id:'leave.apply',purpose:'Apply for leave for yourself.',reviewRoute:'/assistant/leave',collects:['leaveTypeId','reason']}]}),
 approval_queue:()=>({ok:true,content:{waiting:[]}}),
 // Privacy fixes (November 2026): module rows carry an employee code, another person's name and an undeclared field;
 // who_is_away carries a colleague's name, code and a health-indicative leave type. None of these may be sent.
 my_module_work:()=>({ok:true,content:{ok:true,module:'org',capability:'org.read',scope:'current-caller',data:{rows:[{employmentId:FICTIONAL.ownEmployment,company:FICTIONAL.company,
  employeeCode:'FX-0042',reportingLines:[{lineType:'administrative',name:'Fictional Manager Rahim',employeeCode:'FX-0099'}],privateNote:'Fictional undeclared note'}],truncated:false},humanActions:[]}}),
 who_is_away:()=>({ok:true,content:{ok:true,from:'2026-11-02',to:'2026-11-08',people:[{personName:'Fictional Colleague Mei',employeeCode:'FX-0007',employmentIds:[FICTIONAL.otherEmployment],
  absences:[{leaveType:'Medical Leave',status:'approved',startDate:'2026-11-05',endDate:'2026-11-06',days:2}]}]}}),
};
const SUGGEST_SPEC:AiToolSpec={name:'suggest_action',description:'Point the person to the page where they complete and confirm one change from available_actions. Nothing is prepared or submitted.',
 inputSchema:{type:'object',properties:{action:{type:'string',enum:['leave.apply']},details:{type:'object',additionalProperties:{type:'string'}}},required:['action'],additionalProperties:false} as AiToolSpec['inputSchema']};

/** S6b: the fictional types above whose sensitive marks are cleared, so their names may be sent. Medical Leave, Zakat
 * and every other name stay marked: they leave as placeholders. */
export const FAKE_RELEASED_TYPE_NAMES=Object.freeze(['Annual Leave','Annual','Unpaid Leave','Compassionate Leave','Travel','Basic Salary','Basic','BASIC']);

/** `admin` adds the administrator-only context tools; `outputs` overrides any binding's result. S6b: `disclosure` is the
 * turn's policy; by default the names above (and a poisoned leave type, whose fence the ratchet checks) are released and
 * no company is strict. */
export function fakeTools(options:Readonly<{admin?:boolean;outputs?:Outputs;poisonLeaveType?:string;disclosure?:TurnDisclosure}>={}):{provider:ToolProvider;dispatched:Dispatch[]}{
 const dispatched:Dispatch[]=[];
 const outputs:Outputs={...DEFAULT_OUTPUTS,...(options.poisonLeaveType?{my_leave_balances:()=>balances(options.poisonLeaveType)}:{}),...options.outputs};
 // S6b follow-up: the same type-name inputs as the real bindings (core/harness/tools.ts), so a placeholder goes back to a
 // name exactly where it would in production.
 const bind=(name:string,kind:ToolBinding['kind'],spec:AiToolSpec,entity:ToolBinding['entity'],identifierInputs:readonly string[],typeNames:readonly string[]=[]):ToolBinding=>({name,kind,spec,entity,identifierInputs,
  typeNameInputs:()=>typeNames,
  async run(input){dispatched.push({tool:name,input:{...input}});const output=outputs[name];
   if(name==='suggest_action'&&!output)return input.action==='leave.apply'?{ok:true,content:{suggested:true,action:'leave.apply',reviewRoute:'/assistant/leave',inlineCard:true},suggestion:{action:'leave.apply',reviewRoute:'/assistant/leave',inlineCard:true}}
    :{ok:false,refusal:'not_available',content:{suggested:false,reason:'not_available'}};
   return output?output(input):{ok:true,content:{ok:true,rows:[],truncated:false,totalRows:0}};}});
 const reads=contextToolSpecs().map(spec=>{const read=SEMANTIC_READS.find(row=>row.name===spec.name)!;return bind(spec.name,'read',spec,read.entity,read.input.filter(input=>input.identifier).map(input=>input.name),typeNameInputsOf(read));});
 const context=(['product_destinations','product_guidance','available_actions','approval_queue',...(options.admin?['setup_readiness','company_setup'] as const:[])] as const)
  .map(name=>bind(name,'context',CONTEXT_TOOL_SPECS[name],null,[]));
 const disclosure=options.disclosure??openDisclosure(...FAKE_RELEASED_TYPE_NAMES,...(options.poisonLeaveType?[options.poisonLeaveType]:[]));
 const provider:ToolProvider=async(_ctx,_scope,actions)=>({bindings:[...context,...reads,...(actions?[bind('suggest_action','suggest',SUGGEST_SPEC,'suggested_action',[],SUGGEST_TYPE_NAME_DETAILS)]:[])],
  reviewRoutes:['/assistant/leave'],destinations:['/leave','/me/payslip','/assistant','/approvals'],disclosure});
 return{provider,dispatched};
}
