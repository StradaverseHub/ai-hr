/** 9660 (access-primitive sweep Part 1.2) replaced app.is_admin_for, app.can_admin_payroll_for and app.has_role_for in
 * place. Migrations written before it pin the bodies they reviewed: 5054 (and 8470, by md5) pin app.can_admin_payroll_for
 * as 2304 wrote it. A test that replays their actual bytes installs that reviewed definition first, inside its rehearsal
 * transaction, and the current one afterwards, as ./reviewed-visibility does for 7240. The reviewed definition is read
 * from the migration that wrote it and pinned by md5 here; it is never derived from the current catalogue. */
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
function reviewed(file:string,head:string,bodyMd5:string){
 const sql=readFileSync(file,'utf8'),start=sql.indexOf(head);
 if(start<0||sql.indexOf(head,start+1)>=0)throw new Error(`expected exactly one ${head} in ${file}`);
 const open=sql.indexOf('AS $$',start),close=sql.indexOf('$$;',open+5);
 if(open<0||close<0)throw new Error(`unterminated ${head} in ${file}`);
 const body=sql.slice(open+5,close);
 if(createHash('md5').update(body).digest('hex')!==bodyMd5)throw new Error(`${head} in ${file} is not the reviewed body ${bodyMd5}`);
 return sql.slice(start,close+3)+'\n';
}
/** app.can_admin_payroll_for as 2304 wrote it: the body 5054's guard and 8470's md5 pin (fc01a730...), and 9660's
 * owner-only _legacy copy. */
export const REVIEWED_PAYROLL_AUTHORITY_PREDECESSOR=reviewed('db/migrations/2304_payroll_grant_direct_scan.sql',
 'CREATE OR REPLACE FUNCTION app.can_admin_payroll_for(p_company uuid)','fc01a7300d64de6a324c63d973b98fd5');
/** The body 9660 installs: one call of its PL/pgSQL worker (test/access-admin-scope-fast-path.test.ts pins the same). */
export const PAYROLL_AUTHORITY_9660_BODY=' SELECT app.admin_scope_can_admin_payroll_for(p_company) ';
