/** Test-only helpers for comparing a database function with the body a migration replaced: read that body from the
 * migration file as written (and its md5, the value a predecessor guard pins), and run work in a transaction that is
 * always rolled back, so a test can install the previous body, read through it and leave the database as it was. */
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import type postgres from 'postgres';
import {owner} from '../harness';

export type Identity=Readonly<{sql:string;params:readonly unknown[]}>;

/** The CREATE FUNCTION statement of `name` (schema-qualified) in `file`, as CREATE OR REPLACE, with its body and the
 * body's md5. */
export function functionStatement(file:string,name:string):{statement:string;body:string;md5:string}{
 const text=readFileSync(file,'utf8');
 const start=text.search(new RegExp(`CREATE (?:OR REPLACE )?FUNCTION ${name.replace(/\./g,'\\.')}\\(`));
 if(start<0)throw new Error(`${name} is not defined in ${file}`);
 const tag=/AS\s+(\$[A-Za-z_]*\$)/.exec(text.slice(start));
 if(!tag)throw new Error(`${name} has no dollar-quoted body in ${file}`);
 const bodyStart=start+tag.index+tag[0].length,bodyEnd=text.indexOf(tag[1],bodyStart);
 if(bodyEnd<0)throw new Error(`${name} body is not closed in ${file}`);
 const body=text.slice(bodyStart,bodyEnd);
 return{statement:text.slice(start,bodyEnd+tag[1].length).replace(/^CREATE FUNCTION/,'CREATE OR REPLACE FUNCTION'),body,
  md5:createHash('md5').update(body).digest('hex')};
}

class RolledBack<T>{constructor(readonly value:T){}}
/** Runs `work` on the owner connection in one transaction and rolls it back, returning what `work` returned. */
export async function rolledBack<T>(work:(tx:postgres.TransactionSql)=>Promise<T>):Promise<T>{
 try{
  await owner.client.begin(async tx=>{throw new RolledBack(await work(tx));});
 }catch(error){
  if(error instanceof RolledBack)return error.value as T;
  throw error;
 }
 throw new Error('The rolled-back transaction returned without its value.');
}

/** Replays a captured identity statement in `tx` (transaction-local settings). */
export async function asIdentity(tx:postgres.TransactionSql,identity:Identity){
 await tx.unsafe(identity.sql,identity.params as never[]);
}
