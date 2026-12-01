'use server';
/** Board 179689a3 — First-time login temporary password (Security Center > Users > View/Edit, Pending Activation).
 * One action for both places: a person waiting for a login (mode "create", the activation page) and a login that has
 * never been used (mode "replace", the account page). The owner (core/first-login-password.ts) re-proves everything.
 * The result carries the organisation code, username and expiry only: never the password, which stays in the panel
 * that typed or generated it. Nothing is redirected, so no value reaches a URL; failures are a fixed code. */
import {revalidatePath} from 'next/cache';
import {getSession} from '@/lib/session';
import {FirstLoginPasswordError,replaceFirstLoginPassword,setFirstLoginPasswordForPerson,type FirstLoginErrorCode} from '@/core/first-login-password';

export type FirstLoginActionState={status:'idle'}|{status:'saved';username:string;organization:string;expiresAt:number}|{status:'failed';code:FirstLoginErrorCode|'failed'};
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const text=(data:FormData,name:string)=>{const value=data.get(name);return typeof value==='string'?value:'';};

export async function firstLoginPasswordAction(_state:FirstLoginActionState,data:FormData):Promise<FirstLoginActionState>{
 const mode=text(data,'mode'),target=text(data,'targetId');
 if((mode!=='create'&&mode!=='replace')||!UUID.test(target))return {status:'failed',code:'invalid'};
 try{
  const ctx=await getSession();
  const common={password:text(data,'password'),confirmPassword:text(data,'confirmPassword'),hours:text(data,'hours')};
  const result=mode==='create'
   ?await setFirstLoginPasswordForPerson(ctx,{...common,id:text(data,'id'),personId:target,username:text(data,'username'),role:text(data,'role'),
     companyId:text(data,'companyId')||null,attested:text(data,'attested')==='true'})
   :await replaceFirstLoginPassword(ctx,target,{...common,username:text(data,'username')||null});
  // The activation page is not refreshed: the person now has a login, and the panel must stay to copy the details once.
  revalidatePath('/admin/users');
  if(mode==='replace')revalidatePath(`/admin/users/${target}/account`);
  return {status:'saved',username:result.username,organization:result.organization,expiresAt:result.expiresAt};
 }catch(error){
  return {status:'failed',code:error instanceof FirstLoginPasswordError?error.code:'failed'};
 }
}
