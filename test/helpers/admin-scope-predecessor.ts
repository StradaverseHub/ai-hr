/** 9660 (access-primitive sweep Part 1.2) replaced app.is_admin_for, app.can_admin_payroll_for and app.has_role_for in
 * place and kept each previous body byte for byte as an owner-only _legacy copy (9660 pins their md5). Migrations
 * written before it pin those previous bodies (5054 and 8470 pin app.can_admin_payroll_for), so a test that replays
 * their actual bytes installs the previous definitions first, inside its rehearsal transaction, and the current ones
 * afterwards: both are read from the database, never retyped here. */
type Tx={unsafe:(q:string)=>Promise<unknown>};
export const ADMIN_SCOPE_FUNCTIONS=['app.is_admin_for(uuid)','app.can_admin_payroll_for(uuid)','app.has_role_for(text,uuid)'] as const;
export type AdminScopeFunction=(typeof ADMIN_SCOPE_FUNCTIONS)[number];
const legacyOf=(fn:AdminScopeFunction)=>fn.replace('(','_legacy(');
const nameOf=(fn:string)=>fn.slice(0,fn.indexOf('('));
/** SQL that installs the previous definitions of `functions`, and SQL that reinstalls the current ones. Run both in the
 * same transaction as the replay; CREATE OR REPLACE keeps each function's oid, owner and grants. */
export async function adminScopeDefinitions(tx:Tx,functions:readonly AdminScopeFunction[]=ADMIN_SCOPE_FUNCTIONS):Promise<{predecessor:string;current:string}>{
 const predecessor:string[]=[],current:string[]=[];
 for(const fn of functions){
  const legacy=legacyOf(fn);
  const[row]=await tx.unsafe(`select pg_get_functiondef('${fn}'::regprocedure) as current,pg_get_functiondef('${legacy}'::regprocedure) as legacy`) as {current:string;legacy:string}[];
  const from=`FUNCTION ${nameOf(legacy)}(`,to=`FUNCTION ${nameOf(fn)}(`;
  if(row.legacy.split(from).length!==2)throw new Error(`${legacy}: expected one "${from}" in its definition`);
  predecessor.push(row.legacy.replace(from,to)+';\n');current.push(row.current+';\n');
 }
 return{predecessor:predecessor.join(''),current:current.join('')};
}
