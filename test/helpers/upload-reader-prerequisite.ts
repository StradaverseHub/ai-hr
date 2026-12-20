/** Restricted-owner replays apply 8690 (app.reward_upload_checker_recipients, owned by the confined
 * ai_hr_reward_upload_reader) the way an installation does: the DBA prerequisite, the migration as ai_hr_owner, then the
 * DBA cleanup. Role membership is cluster-wide, and other test files running in parallel assert that ai_hr_owner holds no
 * purpose-role membership, so the three steps run in ONE superuser transaction on the target database: the prerequisite
 * and cleanup bodies verbatim (their own BEGIN/COMMIT removed), the migration under SET LOCAL ROLE ai_hr_owner (the same
 * current_user, and so the same privilege checks, as the literal login). The membership is revoked before COMMIT, so no
 * other session ever sees it. Every other migration of the journal still runs through the literal restricted login.
 * Precedent: test/helpers/rewards-creator-owner-upgrade.ts (4100). */
import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import type postgres from 'postgres';
import {drizzle} from 'drizzle-orm/postgres-js';
import {migrate} from 'drizzle-orm/postgres-js/migrator';
import {expect} from 'vitest';

export const UPLOAD_READER_MIGRATION='8690_reward_upload_checker_rule';
const body=(file:string)=>{
 const text=readFileSync(join('deploy/runner-control',file),'utf8');
 const lines=text.split('\n'),begin=lines.indexOf('BEGIN;'),commit=lines.lastIndexOf('COMMIT;');
 expect(begin,file+' opens one transaction').toBeGreaterThan(0);expect(commit,file+' commits it').toBeGreaterThan(begin);
 expect(lines.filter(line=>line==='BEGIN;'||line==='COMMIT;'),file+' has exactly one BEGIN and one COMMIT').toHaveLength(2);
 return lines.slice(begin+1,commit).join('\n');
};
const membership=async(sql:Pick<postgres.Sql,'unsafe'>)=>(await sql.unsafe<{member:boolean;usage:boolean;set:boolean}[]>(`select
 pg_has_role('ai_hr_owner','ai_hr_reward_upload_reader','MEMBER') as member,pg_has_role('ai_hr_owner','ai_hr_reward_upload_reader','USAGE') as usage,
 pg_has_role('ai_hr_owner','ai_hr_reward_upload_reader','SET') as set`))[0];
const closed={member:false,usage:false,set:false};

type Journal={entries:{tag:string}[]}&Record<string,unknown>;

/** Migrates `folder` (which already holds every journal file) to the full `journal`: the literal restricted login up to
 * 8690, 8690 inside the DBA prerequisite/cleanup transaction on `superuser` (connected to the same database), then the
 * literal login for the rest. Without 8690 in the journal it is one ordinary literal-login migrate. */
export async function migrateRestrictedWithUploadReaderStep(literal:postgres.Sql,superuser:postgres.Sql,folder:string,journal:Journal){
 const write=(entries:Journal['entries'])=>writeFileSync(join(folder,'meta/_journal.json'),JSON.stringify({...journal,entries}));
 const at=journal.entries.findIndex(entry=>entry.tag===UPLOAD_READER_MIGRATION);
 if(at<0){write(journal.entries);await migrate(drizzle(literal),{migrationsFolder:folder});return;}
 const prerequisite=body('reward-upload-reader-prerequisite.sql'),cleanup=body('reward-upload-reader-cleanup.sql');
 write(journal.entries.slice(0,at));await migrate(drizzle(literal),{migrationsFolder:folder});
 expect(await membership(superuser)).toEqual(closed);
 let entered=false;
 const facade=new Proxy(superuser,{get(target,property,receiver){
  if(property!=='begin')return Reflect.get(target,property,receiver);
  return (run:(tx:postgres.TransactionSql)=>Promise<unknown>)=>superuser.begin(async tx=>{
   expect(entered,'8690 is applied in one transaction').toBe(false);entered=true;
   await tx.unsafe(prerequisite);
   expect(await membership(tx)).toEqual({member:true,usage:true,set:false});
   await tx`set local role ai_hr_owner`;
   expect((await tx<{actor:string}[]>`select current_user::text as actor`)[0].actor).toBe('ai_hr_owner');
   await run(tx);
   await tx`reset role`;
   await tx.unsafe(cleanup);
   expect(await membership(tx)).toEqual(closed);
  });
 }});
 write(journal.entries.slice(0,at+1));await migrate(drizzle(facade),{migrationsFolder:folder});
 expect(entered,'8690 ran through the DBA prerequisite').toBe(true);
 expect(await membership(superuser)).toEqual(closed);
 write(journal.entries);await migrate(drizzle(literal),{migrationsFolder:folder});
}

/** Without the prerequisite the migration refuses with its own message, as an installation whose DBA step was skipped. */
export async function expectUploadReaderRefusal(superuser:postgres.Sql){
 const sql=readFileSync(join('db/migrations',UPLOAD_READER_MIGRATION+'.sql'),'utf8');
 let refusal:unknown;
 try{await superuser.begin(async tx=>{await tx`set local role ai_hr_owner`;await tx.unsafe(sql);});}catch(error){refusal=error;}
 expect(refusal).toMatchObject({code:'42501',message:expect.stringContaining('reward-upload-reader-prerequisite.sql')});
}

const UPLOAD_CHECKER='app.reward_upload_checker_recipients(uuid)';
type PurposeRow={key:string;body?:unknown}&Record<string,unknown>;
/** The purpose-owned definers after a journal that includes 8690: everything exactly as `before` except the upload
 * checker's body, which must have changed and must equal the superuser-migrated twin's (`reference`); owner, grants,
 * settings and security of that definer stay as they were. */
export function expectPurposeOwnedAfterUploadChecker(actual:readonly PurposeRow[],before:readonly PurposeRow[],reference:readonly PurposeRow[]){
 const old=before.find(row=>row.key===UPLOAD_CHECKER),twin=reference.find(row=>row.key===UPLOAD_CHECKER);
 expect(old,'the upload checker is a purpose-owned definer before 8690').toBeDefined();expect(twin,'and after it').toBeDefined();
 expect(twin!.body,'8690 changed the upload checker body').not.toEqual(old!.body);
 expect({...twin!,body:old!.body},'only the upload checker body changed').toEqual(old);
 expect([...actual]).toEqual(before.map(row=>row.key===UPLOAD_CHECKER?twin:row));
}
/** The same, for a copy without a superuser twin: only the upload checker body changed, and it changed. */
export function expectOnlyUploadCheckerBodyChanged(actual:readonly PurposeRow[],before:readonly PurposeRow[]){
 const now=actual.find(row=>row.key===UPLOAD_CHECKER),old=before.find(row=>row.key===UPLOAD_CHECKER);
 expect(now?.body,'8690 changed the upload checker body').not.toEqual(old?.body);
 expect(actual.map(row=>row.key===UPLOAD_CHECKER?{...row,body:old!.body}:row)).toEqual([...before]);
}
