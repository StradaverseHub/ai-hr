/** Board 77cc26d7 — thousands of fictional employees from one real one: copies of stored rows, made by the database itself with triggers off.
 * Test data only. Every stored shape is a real one, because the row that is copied was written by the real services. */
import {owner} from '../harness';

/** Copies of the rows of `table` that `where` chooses, one for each row of `over`, with the columns of `set` replaced. */
export async function copies(table:string,where:string,over:string,set:Record<string,string>){
 const names=(await owner.client<{name:string}[]>`select column_name as name from information_schema.columns where table_schema='public' and table_name=${table} and is_generated='NEVER' and is_identity='NO' order by ordinal_position`).map(row=>`"${row.name}"`).join(',');
 await owner.client.begin(async tx=>{
  await tx`set local session_replication_role = replica`;
  await tx.unsafe(`insert into ${table}(${names}) select ${names.split(',').map(name=>`r.${name}`).join(',')} from ${table} t cross join ${over} cross join lateral jsonb_populate_record(t,jsonb_build_object(${Object.entries(set).flatMap(([name,value])=>[`'${name}'`,value]).join(',')})) r where ${where}`);
 });
}
/** An id that is worked out from its parts, so that the copies of two tables find each other. */
export const madeId=(kind:string,...parts:string[])=>`md5('${kind}'||${parts.join("||'|'||")})::uuid`;
