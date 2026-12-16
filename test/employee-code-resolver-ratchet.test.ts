/**
 * Board a1412a3d — ONE PERSON PER EMPLOYEE ID. Since migration 9690 an Employee ID may name several employment
 * periods of one person (Rehired, Keep existing Employee ID), so turning an Employee ID into an employment is a
 * choice of PERIOD, and every place that does it must ask the shared resolver (lib/employee-code-period.ts, server
 * half core/employee-code-subject.ts) rather than a map that keeps the first or last row it happens to read.
 *
 * This ratchet finds the places that look an employment up BY Employee ID in app/, components/, core/, lib/ and
 * packs/: a Drizzle filter on an employment's employeeCode column, SQL text filtering on employee_code, a Map named
 * "…ByCode" built in a file that reads Employee IDs, a function named "…ByCode…" there, and a find/filter that
 * compares a row's employeeCode. It is a heuristic and
 * says so: it cannot prove a site is correct, only that no NEW site appears without a reviewed entry. Every site is
 * listed per file in test/fixtures/employee-code-matchers.json with its count and a reason:
 *
 *   - "routed": the file resolves through the shared resolver (it must import it), and the sites counted are the
 *     candidate reads and the maps built from the resolver's answers;
 *   - otherwise the reason says why the site is not an Employee-ID-to-period choice (a pay component code, a
 *     movement type code), or why it is safe without the resolver (it refuses a key with two rows, or it compares
 *     exact codes inside one person), and names it as remaining work where it is.
 *
 * SHRINK-ONLY. A file with more sites than its entry, or a new file with sites, fails: route it through the
 * resolver (and record it as routed) or justify it. A file with fewer sites than its entry also fails, so the
 * entry is lowered in the same change and the list can only shrink.
 */
import {describe,expect,it} from 'vitest';
import {readdirSync,readFileSync,statSync} from 'node:fs';
import {join,relative} from 'node:path';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('..',import.meta.url));
const FIXTURE='test/fixtures/employee-code-matchers.json';
const ROOTS=['app','components','core','lib','packs'];
const RESOLVER=new Set(['lib/employee-code-period.ts','core/employee-code-subject.ts']);
type Entry={sites:number;routed:boolean;reason:string};

/** The patterns, each a kind of "look an employment up by Employee ID" site. */
const SITES:{name:string;re:RegExp}[]=[
  {name:'filter',re:/\b(?:eq|inArray)\(\s*\w*[eE]mployment\.employeeCode\b/g},
  {name:'sql',re:/\b(?:\w+\.)?employee_code\s*(?:=\s*(?:any\b|\$\{)|in\s*\(\s*(?:\$\{|select\b))/gi},
  {name:'map',re:/\b(?:const|let)\s+\w*(?:[bB]yCode|[bB]yEmployeeCode)\s*(?::[^=]+)?=\s*new\s+Map\b/g},
  {name:'function',re:/\bfunction\s+\w*(?:[bB]yCode|[bB]yEmployeeCode)\w*\s*[(<]/g},
  {name:'compare',re:/\.(?:find|filter|findIndex|some)\(\s*\(?\s*(\w+)\s*\)?\s*=>[^;\n]{0,80}?(?:\b\1\.(?:employeeCode|employee_code)\b[^;\n]{0,40}?===|===[^;\n]{0,40}?\b\1\.(?:employeeCode|employee_code)\b)/g},
];
const READS_CODE=/\bemployeeCode\b|\bemployee_code\b/;
const ROUTED=/from\s+['"](?:@\/|\.{1,2}\/(?:\.\.\/)*)(?:lib\/|core\/)?employee-code-(?:period|subject)['"]/;

function walk(dir:string,out:string[]){
  for(const name of readdirSync(dir)){
    if(name==='node_modules'||name.startsWith('.'))continue;
    const path=join(dir,name);
    if(statSync(path).isDirectory())walk(path,out);
    else if(/\.(ts|tsx)$/.test(name)&&!/\.d\.ts$/.test(name))out.push(path);
  }
  return out;
}
function scan():Map<string,{sites:number;routed:boolean}>{
  const found=new Map<string,{sites:number;routed:boolean}>();
  for(const base of ROOTS)for(const path of walk(join(root,base),[])){
    const file=relative(root,path).split('\\').join('/');
    if(RESOLVER.has(file))continue;
    const text=readFileSync(path,'utf8');
    if(!READS_CODE.test(text))continue;
    const sites=SITES.reduce((n,{re})=>n+(text.match(re)?.length??0),0);
    if(sites)found.set(file,{sites,routed:ROUTED.test(text)});
  }
  return found;
}

describe('a1412a3d — every Employee ID lookup goes through the shared resolver or is justified',()=>{
  const fixture=JSON.parse(readFileSync(join(root,FIXTURE),'utf8')) as Record<string,Entry>;
  const found=scan();

  it('the scan is live: the routed matchers are found and the resolver itself is excluded',()=>{
    for(const file of ['core/import-sections.ts','core/leave-history-import.ts','core/leave-bf-import.ts','core/payroll-history-import.ts','core/movement-import.ts','core/information-correction-import.ts'])
      expect(found.get(file)?.routed,file).toBe(true);
    for(const file of RESOLVER)expect(found.has(file)).toBe(false);
    expect(found.size).toBeGreaterThan(10);
  });

  it('every file with Employee ID lookup sites has a reviewed entry with exactly that many sites',()=>{
    const problems:string[]=[];
    for(const [file,{sites,routed}] of found){
      const entry=fixture[file];
      if(!entry){problems.push(`${file}: ${sites} Employee ID lookup site(s) with no entry. Route it through lib/employee-code-period.ts / core/employee-code-subject.ts, or add a justified entry to ${FIXTURE}.`);continue;}
      if(sites>entry.sites)problems.push(`${file}: ${sites} site(s), more than the ${entry.sites} reviewed. Route the new one through the resolver, or justify it.`);
      if(sites<entry.sites)problems.push(`${file}: ${sites} site(s), fewer than the ${entry.sites} recorded. Lower the entry (the list only shrinks).`);
      if(entry.routed&&!routed)problems.push(`${file}: recorded as routed but no longer imports the resolver.`);
      if(!entry.routed&&routed)problems.push(`${file}: now imports the resolver; record it as routed and say what it resolves.`);
    }
    for(const file of Object.keys(fixture))if(!found.has(file))problems.push(`${file}: no Employee ID lookup site left. Remove the entry (the list only shrinks).`);
    expect(problems).toEqual([]);
  });

  it('every entry carries a reason',()=>{
    const bare=Object.entries(fixture).filter(([,entry])=>typeof entry.reason!=='string'||entry.reason.trim().length<20||entry.reason==='TODO').map(([file])=>file);
    expect(bare).toEqual([]);
  });

  it('the patterns find what they are meant to and ignore resolver-shaped code',()=>{
    const count=(text:string)=>SITES.reduce((n,{re})=>n+(text.match(re)?.length??0),0);
    expect(count('tx.select().from(employment).where(eq(employment.employeeCode, code))')).toBe(1);
    expect(count('where(inArray(onehrEmployment.employeeCode,[...codes]))')).toBe(1);
    expect(count("sql`and e.employee_code = any(${codes})`")).toBe(1);
    expect(count('const byCode = new Map<string, string>();')).toBe(1);
    expect(count('async function employmentsByCodeTx(tx:Tx){')).toBe(1);
    expect(count("const hit=rows.filter(e=>cardKey(e.employeeCode??'')===key);")).toBe(1);
    expect(count('const hit=rows.find(e=>key===e.employeeCode);')).toBe(1);
    expect(count('const hit=rows.find(t=>t.code===key);')).toBe(0);
    expect(count('const periods = new EmployeeCodeIndex(rows, keyOf, periodFactsOf);')).toBe(0);
    expect(count('select({ code: employment.employeeCode })')).toBe(0);
  });
});
