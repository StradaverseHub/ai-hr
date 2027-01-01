import {readFileSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import {sql,type SQL} from 'drizzle-orm';

/** What the database and the services can hand out from the 360 tables, compared with the reviewed list. */
export type Inventory={
  tables:string[];
  functions:Record<string,{gives:'content'|'bands'|'facts';to:string;what:string}>;
  policies:Record<string,{to:string;what:string}>;
  columns:Record<string,string[]>;
  readers:Record<string,string>;
};
export const inventory360=():Inventory=>JSON.parse(readFileSync(join(process.cwd(),'test/onehr-360-inventory.json'),'utf8')) as Inventory;

type Db={execute:(q:SQL)=>Promise<unknown>};
const rows=async<T>(db:Db,q:SQL)=>await db.execute(q) as T[];
const words=(text:string)=>new Set(text.replace(/\/\*[\s\S]*?\*\//g,' ').replace(/--[^\n]*/g,' ').match(/\w+/g)??[]);
const compare=(kind:string,found:Iterable<string>,listed:Iterable<string>)=>{
  const f=new Set(found),l=new Set(listed);
  return [...[...f].filter(x=>!l.has(x)).map(x=>`${kind} ${x}: not in the inventory`),...[...l].filter(x=>!f.has(x)).map(x=>`${kind} ${x}: listed but gone`)].sort();
};

/** Every difference between the migrated catalog and the list; empty when they agree. */
export async function catalogDifferences(db:Db,list:Inventory):Promise<string[]>{
  const functions=(await rows<{name:string;src:string}>(db,sql`SELECT p.proname name,pg_get_functiondef(p.oid) src FROM pg_proc p
    WHERE p.pronamespace IN ('app'::regnamespace,'public'::regnamespace) AND p.prokind IN ('f','p')
      AND NOT EXISTS(SELECT 1 FROM pg_depend d WHERE d.classid='pg_proc'::regclass AND d.objid=p.oid AND d.deptype='e')`)).map(f=>({name:f.name,words:words(f.src)}));
  // A function that calls one of these can hand out the same thing, so the set grows until it stops growing.
  const touching=new Set<string>(list.tables);
  const callers=()=>functions.filter(f=>!touching.has(f.name)&&[...f.words].some(w=>w!==f.name&&touching.has(w)));
  for(let next=callers();next.length;next=callers())for(const f of next)touching.add(f.name);
  const policies=await rows<{t:string;p:string;e:string}>(db,sql`SELECT tablename t,policyname p,coalesce(qual,'')||' '||coalesce(with_check,'') e FROM pg_policies WHERE schemaname IN ('app','public')`);
  const relations=await rows<{t:string;def:string}>(db,sql`SELECT relname t,pg_get_viewdef(oid) def FROM pg_class WHERE relkind IN ('v','m') AND relnamespace IN ('app'::regnamespace,'public'::regnamespace)`);
  const columns=await rows<{t:string;c:string}>(db,sql`SELECT c.relname t,a.attname c FROM pg_class c JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped
    WHERE c.relnamespace='public'::regnamespace AND c.relname IN (${sql.join(list.tables.map(t=>sql`${t}`),sql`,`)}) AND has_column_privilege('ai_hr_app',c.oid,a.attnum,'SELECT')`);
  const names=(text:string)=>[...words(text)].some(w=>touching.has(w));
  return [
    ...compare('function',functions.filter(f=>touching.has(f.name)).map(f=>f.name),Object.keys(list.functions)),
    ...compare('policy',policies.filter(p=>list.tables.includes(p.t)||names(p.e)).map(p=>`${p.t}.${p.p}`),Object.keys(list.policies)),
    ...compare('view',relations.filter(v=>names(v.def)).map(v=>v.t),[]),
    ...compare('column',columns.map(x=>`${x.t}.${x.c}`),Object.entries(list.columns).flatMap(([t,cs])=>cs.map(c=>`${t}.${c}`))),
  ];
}

const sources=(dir:string):string[]=>readdirSync(join(process.cwd(),dir),{withFileTypes:true}).flatMap(e=>e.name==='node_modules'?[]:e.isDirectory()?sources(`${dir}/${e.name}`):/\.(ts|tsx|mjs)$/.test(e.name)?[`${dir}/${e.name}`]:[]);
const ORM=['onehrPanel','onehrResult','peerFeedback','peerFeedbackRequest'];

/** Files outside the database that name a 360 table, or a function that gives 360 content or bands. */
export function readerDifferences(list:Inventory,extra:Record<string,string>={}):string[]{
  const wanted=new Set([...list.tables.filter(t=>t!=='performance_assessment_draft'&&t!=='onehr_result_history'),...ORM,
    ...Object.entries(list.functions).filter(([,f])=>f.gives!=='facts').map(([n])=>n)]);
  const files=[...['app','core','lib','packs'].flatMap(sources).map(f=>[f,readFileSync(join(process.cwd(),f),'utf8')] as const),...Object.entries(extra)];
  return compare('reader',files.filter(([,text])=>[...words(text)].some(w=>wanted.has(w))).map(([f])=>f),Object.keys(list.readers));
}
