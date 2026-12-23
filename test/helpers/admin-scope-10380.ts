/** Migration 10380 (board 0bf0b3f9 follow-up): the rule texts it installs, read from the migration file, so the tests
 * that pin installed policies compare against the reviewed bytes instead of a second copy of them. */
import {readFileSync} from 'node:fs';

export const MIGRATION_10380=readFileSync('db/migrations/10380_admin_scope_followup.sql','utf8');

/** The rules 10380 restates: table, policy, and which clauses it sets. */
export const RULES_10380=[
 {table:'employee_tp3',policy:'employee_tp3_rls',using:true,check:true},
 {table:'tp1_relief',policy:'tp1_relief_rls',using:true,check:true},
 {table:'employee_dependent',policy:'employee_dependent_rls',using:true,check:true},
 {table:'person_emergency_contact',policy:'person_emergency_contact_rls',using:true,check:true},
 {table:'person_photo',policy:'person_photo_rls',using:true,check:true},
 {table:'overtime_pattern_assignment_employment',policy:'overtime_assignment_employment_read',using:true,check:false},
 {table:'payroll_employee_result_history',policy:'payroll_employee_result_history_rls',using:true,check:true},
 {table:'pii_key',policy:'pii_key_rls',using:true,check:true},
 {table:'person',policy:'person_rls',using:false,check:true},
 {table:'employee_statutory_my',policy:'employee_statutory_my_rls',using:false,check:true},
] as const;

/** The USING and WITH CHECK source texts of one ALTER POLICY statement of 10380 (null where it sets none). */
export function rule10380(table:string,policy:string):{using:string|null;check:string|null}{
 const head=`ALTER POLICY ${policy} ON public.${table}\n`;
 const start=MIGRATION_10380.indexOf(head);
 if(start<0||MIGRATION_10380.indexOf(head,start+1)>=0)throw new Error(`10380 restates ${table}.${policy} exactly once`);
 const end=MIGRATION_10380.indexOf('\n--> statement-breakpoint',start);
 const lines=MIGRATION_10380.slice(start+head.length,end<0?undefined:end).split('\n');
 let using:string|null=null,check:string|null=null;
 for(const raw of lines){
  const line=raw.replace(/;$/,'');
  if(line==='')continue; // the file's final newline after the last statement
  if(line.startsWith(' USING ('))using=line.slice(' USING ('.length,-1);
  else if(line.startsWith(' WITH CHECK ('))check=line.slice(' WITH CHECK ('.length,-1);
  else throw new Error(`unexpected line in 10380 ${table}.${policy}: ${raw}`);
 }
 return {using,check};
}

type Sql={begin:(fn:(tx:{unsafe:(q:string)=>Promise<unknown>})=>Promise<unknown>)=>Promise<unknown>};
/** PostgreSQL's rendering (pg_policies) of a USING / WITH CHECK pair on `table`, through a scratch policy that is always
 * rolled back. */
export async function deparsedRule(client:Sql,table:string,cmd:'ALL'|'SELECT',using:string|null,check:string|null):Promise<{qual:string|null;with_check:string|null}>{
 const rollback=new Error('deparse rollback');let out:{qual:string|null;with_check:string|null}|undefined;
 try{
  await client.begin(async tx=>{
   await tx.unsafe(`create policy admin_scope_10380_scratch on public.${table} for ${cmd}${using===null?'':` using (${using})`}${check===null?'':` with check (${check})`}`);
   const rows=await tx.unsafe(`select qual,with_check from pg_policies where schemaname='public' and tablename='${table}' and policyname='admin_scope_10380_scratch'`) as {qual:string|null;with_check:string|null}[];
   out=rows[0];throw rollback;
  });
 }catch(error){if(error!==rollback)throw error;}
 if(!out)throw new Error('deparse produced nothing');
 return out;
}
