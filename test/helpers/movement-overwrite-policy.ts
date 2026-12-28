/** Board af21d85f — a fictional payroll policy of one company, assigned to one employee; returns its id. */
import type {SessionContext} from '../../db/client';
import {assignPolicy,createPolicy} from '../../packs/payroll/service';

export async function setPayrollPolicyFixture(ctx:SessionContext,companyId:string,employmentId:string){
 const {id}=await createPolicy(ctx,{companyId,name:'Fictional monthly policy',policyType:'monthly'});
 await assignPolicy(ctx,{employmentId,policyId:id});
 return id;
}
