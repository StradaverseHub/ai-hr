import type {Sql} from 'postgres';

/** The other sessions in this database that still make VACUUM keep a row deleted by transaction `xid` (xid8 text).
 * VACUUM removes a dead row only when no session's snapshot or open transaction is as old as the delete. Autovacuum's
 * ANALYZE of any table holds such a snapshot while it runs, so a cleanup right after a large delete can meet one. */
export async function vacuumHorizonHolders(client:Sql,xid:string):Promise<string[]>{
 return(await client<{holder:string}[]>`select format('pid %s (%s, %s, %s) xmin %s xid %s since %s: %s',pid,backend_type,coalesce(nullif(application_name,''),'no name'),
   coalesce(state,'no state'),coalesce(backend_xmin::text,'none'),coalesce(backend_xid::text,'none'),xact_start,left(query,160)) as holder
  from pg_stat_activity where datname=current_database() and pid<>pg_backend_pid()
   and greatest(age(backend_xmin),age(backend_xid))>=age(${xid}::text::xid8::xid) order by pid`).map(r=>r.holder);
}

/** Waits until nothing holds the row back, at most `limitMs`. Returns who still does: empty when the wait succeeded. */
export async function waitForVacuumHorizon(client:Sql,xid:string,limitMs:number):Promise<string[]>{
 const deadline=Date.now()+limitMs;
 for(;;){
  const holders=await vacuumHorizonHolders(client,xid);
  if(!holders.length||Date.now()>=deadline)return holders;
  await new Promise(resolve=>setTimeout(resolve,100));
 }
}

/** Waits until a snapshot opened now would see every transaction up to `xid` as finished, at most `limitMs`. Transaction
 * numbers are shared by every database of the server, so a snapshot is as old as the oldest one still open in ANY of them,
 * a neighbouring test file's included; vacuumHorizonHolders sees this database only. Once true it stays true. */
export async function waitForSnapshotPast(client:Sql,xid:string,limitMs:number):Promise<boolean>{
 const deadline=Date.now()+limitMs;
 for(;;){
  const[{past}]=await client<{past:boolean}[]>`select pg_snapshot_xmin(pg_current_snapshot())>${xid}::text::xid8 as past`;
  if(past||Date.now()>=deadline)return past;
  await new Promise(resolve=>setTimeout(resolve,100));
 }
}
