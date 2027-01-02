/** Coverage topology is deterministic; scheduler concurrency never changes batch membership. */
import {createHash} from 'node:crypto';
import {balanceDatabaseFiles,DB_SCHEDULING} from './db-scheduling.mjs';
import {PDF_TOOL_CONSUMERS} from './pdf-tool-scope.mjs';
import {V15_POSTGRES_PROFILE} from './postgres-evidence.mjs';
export const CI_EXECUTION={workers:2,postgres:V15_POSTGRES_PROFILE,scheduling:DB_SCHEDULING};
export const DB_BATCH_FILES=24;
export const NODB_BATCH_FILES=256;
/** Browser files per Vitest process. WebKit keeps the memory of every file it has drawn until its process ends: with 91 files in one
 * process the 16 GB runner had under 1 GB left near the end (measured in 52621777550) and was lost twice (exit 137, gates
 * 52613918687 and 52617693199). A new process starts with 11 GB free. Every file still runs, on each engine. */
export const BROWSER_BATCH_FILES=32;
/** Database files that run alone in their own unit. Every file stays mandatory.
 * - The two browser files start their own web server and browser: two full gates on 17-18 Nov 2026 lost the runner of
 *   the 24-file unit holding them (44011466586, 44065545160).
 * - bank-import-job (its 100,001-employee import) and planning-cost-prepared-reads drive the unit's PostgreSQL to its
 *   2 GiB cap: the container was OOM-killed beside a second worker with each of them (gates 46039739810 and 45850704112),
 *   failing unrelated files on the dead server. Alone they keep the same cap, so the gate still proves they fit it.
 * - audit-filter-anchors-cost is a buffer measurement (EXPLAIN ANALYZE BUFFERS, legacy vs precomputed on one fixture): with
 *   neighbouring files loading the same PostgreSQL its shared-buffer counts drift between the paired reads, so it failed
 *   in busy units on unchanged main (focused 47476814866, 47478352538, 47478355550; twelve paired attempts in
 *   47480427871) and passed alone (47471060363). Its quiet unit keeps every assertion and budget unchanged.
 * - payroll-read-policy-timing compares old and new rule text by execution time. Beside one set of 23 neighbours it ran
 *   9-22% over its limit in three of four full gates (47519061229, 47532842108, 47536169592) and passed alone on the same
 *   SHA (focused 47521529533). Alone it keeps every ratio unchanged.
 * - onehr-release-two-step and recruitment-agencies each keep up to ten pooled connections of about 100 MB until the file
 *   ends: 1,054 MB and 780 MB of anonymous memory, measured alone (focused 51520414436, 51520419382). Side by side they
 *   passed the 2 GiB cap and PostgreSQL was OOM-killed (gate 51511851175); the same unit passed on a rerun of the same SHA
 *   (focused 51517222936), so it depends on overlap. Alone they keep the same cap.
 * - route-read-budget renders every page for every persona and drives PostgreSQL to the 2 GiB cap. Beside a second worker the
 *   server was OOM-killed (gate 52248445987) and 29 unrelated tests failed with it; gate 52234030463 reached the cap too.
 *   Alone it peaks at 1,851 MiB and never meets the cap (focused 52254522999), so nothing fits beside it. Same cap, same
 *   budgets.
 * - domain-event-admin-scope-10390-timing holds access-rule reads to fixed times. In a busy unit on a slow runner the retired
 *   rule text took 4.1-4.7 s against 4 s in three measurements (gate 52248445987); alone the same SHA took 1.3-1.9 s
 *   (focused 52251508426, 52251508535). Alone it keeps every limit unchanged.
 * - analytics-native-scale builds and reads 50,000 employees within 300 s. Its time follows the runner's processor: alone on one
 *   SHA it took 104 s and 206 s (focused 52363072083, 52363077607). In a busy unit it took 229-305 s and met the
 *   limit (gates 52334428408, 52348945794, 52355940077). Alone it keeps the same limit and every assertion.
 * - access-admin-scope-restricted-cost compares two identical rule bodies by execution time and allows 3%. In a busy unit it
 *   measured 4.5% (gate 52302572726); alone the same SHA passed (focused 52308811623). Alone it keeps the same ratio. */
export const ISOLATED_DB_FILES=Object.freeze(['test/operational-visual-browser.test.ts','test/system-label-exchange-browser.test.ts','test/bank-import-job.test.ts','test/planning-cost-prepared-reads.test.ts','test/audit-filter-anchors-cost.test.ts','test/payroll-read-policy-timing.test.ts','test/onehr-release-two-step.test.ts','test/recruitment-agencies.test.ts','test/route-read-budget.test.ts','test/domain-event-admin-scope-10390-timing.test.ts','test/analytics-native-scale.test.ts','test/access-admin-scope-restricted-cost.test.ts']);
export const BROWSER_ENGINES=['chromium','firefox','webkit'];
/** Jobs per engine. With 109 files WebKit met the 30 minutes a job has (gate 53296064007; 27.5 in 53271011389) and Chromium took 25.6.
 * Firefox runs two processes in one job instead (run-unit.mjs), and its capacity recovery is bound to that one unit. Every engine still
 * runs every file, and the limit of a job stays the same. */
export const BROWSER_PARTS=Object.freeze({chromium:2,firefox:1,webkit:2});
/** Every second file goes to the other half: files about one page have neighbouring names and take long together, so halves of the
 * sorted list would differ by minutes (32 neighbours took 891 s of WebKit's 1,506 s). One job takes both halves, one after the other. */
function browserParts(files,parts){
 const halves=[0,1].map(half=>files.filter((_,i)=>i%2===half));
 return (parts===2?halves:[halves.flat()]).filter(part=>part.length);
}
/** The job of a unit in alpha-staging.yml. */
export const unitJob=u=>u.kind==='browser'?`browser (${u.id.slice('browser-'.length)})`:`test (${u.id})`;
export const hash=value=>createHash('sha256').update(typeof value==='string'?value:JSON.stringify(value)).digest('hex');
function inventory(files,pattern){
 if(!Array.isArray(files)||files.length===0||files.some(f=>typeof f!=='string'||!pattern.test(f)||f.split('/').some(p=>!p||p==='.'||p==='..'))||new Set(files).size!==files.length)throw Error('Invalid complete test inventory');
 return files.slice().sort();
}
export function buildUnits(suite,groups,browserFiles){
 const complete=inventory(suite,/^test\/[A-Za-z0-9_./-]+(?:\.test\.ts|\.dom\.test\.tsx)$/);
 if(!groups||!Array.isArray(groups.db)||!Array.isArray(groups.nodb)||JSON.stringify([...groups.db,...groups.nodb].sort())!==JSON.stringify(complete))throw Error('Classifier does not partition complete suite exactly');
 const browser=inventory(browserFiles,/^test\/[A-Za-z0-9_./-]+\.browser\.test\.tsx$/);
 const units=[];
 for(const kind of ['nodb','db']){
  const files=groups[kind].slice().sort(),size=kind==='db'?DB_BATCH_FILES:NODB_BATCH_FILES;
  if(kind==='db'&&files.some(f=>PDF_TOOL_CONSUMERS.includes(f)))throw Error('Audited PDF tool consumers must retain their no-DB classification');
  const ordinary=kind==='nodb'?files.filter(f=>!PDF_TOOL_CONSUMERS.includes(f)):files,pdf=kind==='nodb'?files.filter(f=>PDF_TOOL_CONSUMERS.includes(f)):[];
  const isolated=kind==='db'?files.filter(f=>ISOLATED_DB_FILES.includes(f)):[];
  const batches=kind==='db'?balanceDatabaseFiles(files.filter(f=>!isolated.includes(f)),size):Array.from({length:Math.ceil(ordinary.length/size)},(_,i)=>ordinary.slice(i*size,(i+1)*size));
  for(const f of isolated)batches.push([f]);
  if(pdf.length)batches.push(pdf);
  for(const batch of batches)units.push({id:`${kind}-${hash(batch).slice(0,16)}`,kind,files:batch,pdfTools:batch.some(f=>PDF_TOOL_CONSUMERS.includes(f))});
 }
 for(const engine of BROWSER_ENGINES)browserParts(browser,BROWSER_PARTS[engine]).forEach((files,i)=>units.push({id:BROWSER_PARTS[engine]===1?`browser-${engine}`:`browser-${engine}-${i+1}`,kind:'browser',engine,files,pdfTools:false}));
 if(new Set(units.map(u=>u.id)).size!==units.length||units.length>256)throw Error('Invalid or excessive batch identity inventory');
 return units;
}
/** Call with the locally reconstructed plan, never a downloaded artifact as authority. */
export function requiredEvidence(expectedPlan){
 if(!expectedPlan||!Array.isArray(expectedPlan.units))throw Error('Missing independently reconstructed manifest');
 const groups={db:[],nodb:[]};
 for(const u of expectedPlan.units){if(u.kind==='db'||u.kind==='nodb')groups[u.kind].push(...u.files);else if(u.kind!=='browser')throw Error('Unknown manifest unit kind');}
 const browser=expectedPlan.units.filter(u=>u.kind==='browser'&&u.engine===BROWSER_ENGINES[0]).flatMap(u=>u.files);
 if(JSON.stringify(buildUnits(expectedPlan.suite,groups,browser))!==JSON.stringify(expectedPlan.units))throw Error('Incomplete or altered manifest topology');
 const units=expectedPlan.units.map(u=>u.id);
 return {units,jobs:['resolve','plan','controller-tests','migrations','typecheck','build',...expectedPlan.units.map(unitJob),'verify','deployment-hold'],artifacts:['gate-plan','gate-evidence','production-build-v1',...units.map(id=>`unit-${id}`)]};
}
