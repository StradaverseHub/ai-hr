/** Access sweep Part 1.2 follow-up: one saving statement for many people.
 *
 * Every statement that writes `person` or `employment` moves the tenant's company_organisation_source_epoch once
 * (migration 10010), and each move leaves one more version of that row in the writing transaction. The employee import
 * runs the same owners for every person (updatePerson, setPersonComplianceFields, setEmploymentInfo and the rest), so a
 * file of N people used to write N statements per optional column.
 *
 * A caller that owns a group of rows runs ONE owner for every row of the group through `runRowBlockTx`. Each row keeps
 * its own locks, authority checks, validation, history rows and event; only its final single-row UPDATE is held back
 * and all of them are saved in one `UPDATE … FROM`. The owners opt in with `queueRowUpdate`; outside a block it does
 * nothing and the owner writes its own statement exactly as before.
 *
 * The batch belongs to one transaction object (a WeakMap key, never ambient state): code handed another transaction,
 * or a nested savepoint of this one, is not affected and writes directly. Nothing here decides a refusal. A row
 * refused by its owner, a save the database refuses, or a save that does not reach every row throws, and the caller
 * rolls the group back to its savepoint. */
import {randomUUID} from 'node:crypto';
import {getTableColumns,getTableName,sql,type SQL} from 'drizzle-orm';
import type {PgTable} from 'drizzle-orm/pg-core';
import type {Tx} from './client';
import type {AppendEventArgs} from './events';

type Queued={table:PgTable;id:string;set:Record<string,unknown>};
type Batch={row:number;updates:Queued[];after:{row:number;run:()=>Promise<unknown>}[];events:AppendEventArgs[][]};
const batches=new WeakMap<object,Batch>();

/** True when the update was queued (the caller is inside a row block of this transaction); false: write it yourself. */
export function queueRowUpdate(tx:Tx,table:PgTable,id:string,set:Record<string,unknown>):boolean{
 const batch=batches.get(tx);
 if(!batch)return false;
 batch.updates.push({table,id,set:{...set}});
 return true;
}
/** For an owner that must read its own row back after writing it: runs now, or once the group's rows are saved. */
export async function afterRowSaved<T>(tx:Tx,run:()=>Promise<T>):Promise<T|undefined>{
 const batch=batches.get(tx);
 if(!batch)return run();
 batch.after.push({row:batch.row,run});
 return undefined;
}
/** Inside a row block the event joins its row's list, which the caller appends in row order; returns its id. */
export function queueRowEvent(tx:Tx,event:AppendEventArgs):string|null{
 const batch=batches.get(tx);
 if(!batch)return null;
 const id=event.id??randomUUID();
 batch.events[batch.row].push({...event,id});
 return id;
}

/** Runs `write` for each listed row (indexes into `events`), then saves their queued updates with one statement per
 * table. `events[i]` receives row i's events in the order its owner appended them. */
export async function runRowBlockTx(tx:Tx,events:AppendEventArgs[][],rows:readonly number[],write:(row:number)=>Promise<unknown>):Promise<void>{
 if(!rows.length)return;
 if(batches.has(tx))throw new Error('row_write_batch.nested');
 const batch:Batch={row:rows[0],updates:[],after:[],events};
 batches.set(tx,batch);
 try{
  for(const row of rows){batch.row=row;await write(row);}
  await saveQueuedTx(tx,batch);
  const after=batch.after.splice(0);
  for(const step of after){batch.row=step.row;await step.run();}
  if(batch.updates.length||batch.after.length)throw new Error('row_write_batch.write_after_save');
 }finally{batches.delete(tx);}
}

async function saveQueuedTx(tx:Tx,batch:Batch){
 const updates=batch.updates.splice(0);
 for(const table of new Set(updates.map(u=>u.table)))await updateRowsTx(tx,table,updates.filter(u=>u.table===table));
}

/** One UPDATE for many rows of one table. Values go through the column's own driver mapping and the table's own row
 * type, so each is stored as its single-row UPDATE would store it; a column a row did not set keeps its value. */
async function updateRowsTx(tx:Tx,table:PgTable,updates:readonly Queued[]){
 const columns=getTableColumns(table);
 const used=new Map<string,string>(),records=new Map<string,Record<string,unknown>>();
 for(const u of updates){
  // Two saves of one row in one block would depend on their order; no owner does it.
  if(records.has(u.id))throw new Error('row_write_batch.duplicate_row');
  const record:Record<string,unknown>={id:u.id};
  for(const [key,value] of Object.entries(u.set)){
   if(value===undefined)continue;
   const column=columns[key];
   if(!column||key==='id'||column.dataType==='json'||(typeof value==='object'&&value!==null&&'getSQL' in value))throw new Error('row_write_batch.unsupported_value');
   record[column.name]=value===null?null:column.mapToDriverValue(value);
   used.set(column.name,key);
  }
  records.set(u.id,record);
 }
 if(!used.size)throw new Error('row_write_batch.empty_update');
 const all=[...records.values()];
 const assignments:SQL[]=[...used.keys()].map(name=>all.every(r=>name in r)
  ?sql`${sql.identifier(name)}=r.${sql.identifier(name)}`
  :sql`${sql.identifier(name)}=case when v.j ? ${sql.raw(`'${name.replace(/'/g,"''")}'`)} then r.${sql.identifier(name)} else t.${sql.identifier(name)} end`);
 const target=sql`public.${sql.identifier(getTableName(table))}`;
 const saved=await tx.execute(sql`update ${target} t set ${sql.join(assignments,sql`, `)}
  from jsonb_array_elements(${JSON.stringify(all)}::jsonb) as v(j) cross join lateral jsonb_populate_record(null::${target},v.j) as r where t.id=r.id`);
 // Row security would leave a hidden row unwritten without an error; the per-row path then decides that row.
 if((saved as unknown as {count:number}).count!==all.length)throw new Error('row_write_batch.rows_not_saved');
}
