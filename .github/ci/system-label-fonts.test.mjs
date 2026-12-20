/** Pure prerequisite selection and actual workflow wiring; no application or package installation. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {systemLabelFontsRequired} from './system-label-fonts.mjs';
import {readFileSync,realpathSync,rmSync,mkdtempSync,writeFileSync,existsSync,symlinkSync,readdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {bootstrapFixedNoto,acquirePinnedNoto,installPinnedNoto,loadNotoPins,verifyPinnedFile,NotoBytesMismatch,NOTO_MIRRORS,assertFixedNotoRunner} from './fixed-noto-bootstrap.mjs';

const consumer='test/system-label-exchange-browser.test.ts',other='test/plain.test.ts';
const expected={candidate:'a'.repeat(40),controller:'c'.repeat(40)};
function fixture(){return {sha:expected.candidate,controller:expected.controller,suite:[consumer,other],units:[
 {id:'db-selected',kind:'db',files:[consumer]},
 {id:'nodb-other',kind:'nodb',files:[other]},
]};}
test('only the exact complete unit containing System Labels needs the fonts',()=>{
 const plan=fixture();assert.equal(systemLabelFontsRequired(plan,'db-selected',expected),true);
 assert.equal(systemLabelFontsRequired(plan,'nodb-other',expected),false);
 assert.equal(systemLabelFontsRequired({...plan,units:[{id:'nodb-selected',kind:'nodb',files:[other,consumer]}]},'nodb-selected',expected),true);
});
test('a related name, unit id or different file never selects fonts',()=>{
 for(const file of ['test/system-label-exchange-browser-extra.test.ts','test/system-label-exchange-browser.test.tsx','test/other.test.ts']){
  const plan={...fixture(),suite:[file],units:[{id:'db-system-label-exchange-browser',kind:'db',files:[file]}]};
  assert.equal(systemLabelFontsRequired(plan,'db-system-label-exchange-browser',expected),false);
 }
});
test('stale, absent or malformed candidate/controller identity refuses before selection',()=>{
 for(const change of [{sha:'b'.repeat(40)},{controller:'d'.repeat(40)},{sha:undefined},{controller:undefined}])
  assert.throws(()=>systemLabelFontsRequired({...fixture(),...change},'db-selected',expected));
 for(const change of [{candidate:''},{controller:''},{candidate:'main'},{controller:'c'.repeat(39)}])
  assert.throws(()=>systemLabelFontsRequired(fixture(),'db-selected',{...expected,...change}));
});
test('unknown, duplicate, browser or malformed units cannot produce a font decision',()=>{
 assert.throws(()=>systemLabelFontsRequired(fixture(),'unknown',expected));
 assert.throws(()=>systemLabelFontsRequired(fixture(),'',expected));
 for(const unit of [{id:'db-selected',kind:'browser',files:[consumer]},{id:'db-selected',kind:'db',files:[]},
  {id:'db-selected',kind:'db',files:[consumer,consumer]},{id:'db-selected',kind:'db',files:['test/foreign.test.ts']},
  {id:'db-selected',kind:'db',files:null},{id:'db-selected',kind:'db',files:[null]}])
  assert.throws(()=>systemLabelFontsRequired({...fixture(),units:[unit]},'db-selected',expected));
 const plan=fixture();plan.units.push({...plan.units[0]});assert.throws(()=>systemLabelFontsRequired(plan,'db-selected',expected));
 for(const plan of [null,{...fixture(),suite:null},{...fixture(),units:null}])
  assert.throws(()=>systemLabelFontsRequired(plan,'db-selected',expected));
});

const workflow=name=>readFileSync(new URL(`../workflows/${name}`,import.meta.url),'utf8');
const bootstrap='node ../automation/.github/ci/fixed-noto-bootstrap.mjs';
const cacheKey="key: aihr-noto-debs-v1-${{ hashFiles('automation/.github/ci/noto-debs.lock.json') }}";
const cachePath='path: ${{ runner.temp }}/aihr-noto-debs';
function assertPinnedCacheWiring(restore,save){
 assert(restore.includes('id: noto-debs'));assert(restore.includes('uses: actions/cache/restore@0057852bfaa89a56745cba8c7296529d2fc39830'));
 assert(save.includes('uses: actions/cache/save@0057852bfaa89a56745cba8c7296529d2fc39830'));
 for(const step of [restore,save]){assert(step.includes(cachePath));assert(step.includes(cacheKey));assert(step.includes('enableCrossOsArchive: false'));}
 // Only a verified miss saves; the save is optional availability, never a prerequisite for the tests.
 assert(save.includes("steps.noto-debs.outputs.cache-hit != 'true'"));assert(save.includes('continue-on-error: true'));assert(!/always\(\)/.test(save));
}
test('focused fonts preserve the four existing consumers and add only the exact System Labels path',()=>{
 const text=workflow('alpha-focused-checks.yml');
 const restoreAt=text.indexOf('      - name: Restore pinned multilingual font packages');
 const start=text.indexOf('      - name: Provision multilingual fonts for AI review screenshots',restoreAt);
 const saveAt=text.indexOf('      - name: Save verified pinned multilingual font packages',start);
 const end=text.indexOf('      - name: Classify and execute only selected files',saveAt);
 assert(restoreAt>0&&start>restoreAt&&saveAt>start&&end>saveAt);
 const restore=text.slice(restoreAt,start),step=text.slice(start,saveAt),save=text.slice(saveAt,end);
 const paths=[...restore.matchAll(/contains\(inputs\.selected_tests, '([^']+)'\)/g)].map(match=>match[1]);
 assert.deepEqual(paths,['test/ai-management-naming.dom.test.tsx','test/ai-probe-history-page.dom.test.tsx',
  'test/feedback-kanban.dom.test.tsx','test/security-center-sidebar.dom.test.tsx',consumer]);
 assert(step.includes("if: ${{ steps.noto-debs.outcome == 'success' }}"));assert(save.includes("steps.noto-debs.outcome == 'success'"));
 assert(step.includes(bootstrap+' "$RUNNER_TEMP/aihr-focused/noto-font-setup.json"'));
 for(const part of [restore,step,save])assert(!part.includes('apt-get'));assert(!/continue-on-error|always\(\)/.test(restore+step));
 assertPinnedCacheWiring(restore,save);
 assert.equal((text.match(/fixed-noto-bootstrap\.mjs/g)??[]).length,1);
});
test('full fonts use the trusted current unit output before headroom admission and actual execution',()=>{
 const text=workflow('alpha-staging.yml'),start=text.indexOf('      - name: Select System Labels fonts for this complete unit');
 const restoreAt=text.indexOf('      - name: Restore pinned System Labels font packages',start);
 const fonts=text.indexOf('      - name: Provision System Labels multilingual fonts before tests',restoreAt);
 const saveAt=text.indexOf('      - name: Save verified pinned System Labels font packages',fonts);
 const headroom=text.indexOf('      - name: Preserve suite headroom after PDF tooling',saveAt);
 const run=text.indexOf('      - run: node ../automation/.github/ci/run-unit.mjs',headroom);
 assert(start>0&&restoreAt>start&&fonts>restoreAt&&saveAt>fonts&&headroom>saveAt&&run>headroom);
 const selector=text.slice(start,restoreAt),restore=text.slice(restoreAt,fonts),install=text.slice(fonts,saveAt),save=text.slice(saveAt,headroom);
 assert(selector.includes('id: system-label-fonts'));
 assert(selector.includes('run: node ../automation/.github/ci/system-label-fonts.mjs "$UNIT"'));
 assert(selector.includes("env: {UNIT: '${{ matrix.unit }}'}"));
 for(const step of [restore,install,save])assert(step.includes("steps.system-label-fonts.outputs.required == 'true'"));
 assert(install.includes(bootstrap+' "$RUNNER_TEMP/aihr-ci/noto-font-setup.json"'));
 for(const part of [restore,install,save])assert(!part.includes('apt-get'));assert(!/continue-on-error|always\(\)/.test(restore+install));
 assertPinnedCacheWiring(restore,save);
 // Same-repository PR runs may consume the cache but never publish an entry for later candidates.
 assert(save.includes("github.event_name != 'pull_request'"));
 assert.equal((text.match(/fixed-noto-bootstrap\.mjs/g)??[]).length,1);
});
test('both actual resolver control lists execute these prerequisite controls',()=>{
 for(const name of ['alpha-focused-checks.yml','alpha-staging.yml']){
  const text=workflow(name),start=text.indexOf('\n  resolve:');
  const next=text.indexOf(name==='alpha-focused-checks.yml'?'\n  selected-tests:':'\n  typecheck:',start);
  assert(start>0&&next>start);assert(text.slice(start,next).includes('.github/ci/system-label-fonts.test.mjs'));assert(text.slice(start,next).includes('.github/ci/ubuntu-browser-mirror.test.mjs'));
 }
});

test('the committed lock pins the three exact Ubuntu noble packages the APT bootstrap installed',()=>{
 const pins=loadNotoPins();
 assert.deepEqual(pins.map(pin=>[pin.package,pin.version,pin.size,pin.sha256]),[
  ['fonts-noto-mono','20201225-2',434770,'ce277a6e2fbbe7562206171e20e0493ac42c9c405758505cb42aaa01c982036c'],
  ['fonts-noto-core','20201225-2',13291094,'4fee136cb12fc197703a340e010478f780a41044339fcefbd78ed9aa96c8b617'],
  ['fonts-noto-cjk','1:20230817+repack1-3',61229778,'7d64b985f6fe128c99eae5610d5c047338e572bdcfb2bb09736be01b824a7f6c']]);
 assert(pins.every(pin=>pin.pool.startsWith('pool/main/f/')&&pin.pool.endsWith('/'+pin.file)));
 assert(Object.isFrozen(pins)&&pins.every(Object.isFrozen));
});
test('a malformed, reordered, extra or traversal lock refuses before any cache, network or package work',()=>{
 const lock=JSON.parse(readFileSync(new URL('./noto-debs.lock.json',import.meta.url),'utf8'));
 const variant=edit=>{const copy=structuredClone(lock);edit(copy);return JSON.stringify(copy);};
 for(const edit of [l=>{l.kind='other';},l=>{l.packages.reverse();},l=>{l.packages.push({...l.packages[0]});},l=>{l.packages.pop();},
  l=>{l.packages[1].sha256='A'.repeat(64);},l=>{l.packages[1].sha256='a'.repeat(63);},l=>{l.packages[1].size=0;},l=>{l.packages[1].size=2**40;},
  l=>{l.packages[1].pool='pool/main/f/../../etc/'+l.packages[1].file;},l=>{l.packages[1].pool='dists/x/'+l.packages[1].file;},
  l=>{l.packages[1].file='../fonts-noto-core_1_all.deb';},l=>{l.packages[1].file='fonts-noto-mono_20201225-2_all.deb';},
  l=>{l.packages[1].architecture='amd64';},l=>{l.packages[1].version='1 2';}])
  assert.throws(()=>loadNotoPins(variant(edit)));
});

// Small real files stand in for the three packages; the code paths are the production ones.
const bytes={'fonts-noto-mono':Buffer.from('mono bytes'),'fonts-noto-core':Buffer.from('core bytes!'),'fonts-noto-cjk':Buffer.from('cjk bytes, longer')};
const digest=value=>createHash('sha256').update(value).digest('hex');
const fakePins=()=>loadNotoPins(JSON.stringify({kind:'AIHR_PINNED_NOTO_DEBS_V1',packages:Object.entries(bytes).map(([name,value])=>({
 package:name,version:name==='fonts-noto-cjk'?'1:20230817+repack1-3':'20201225-2',architecture:'all',file:`${name}_1_all.deb`,
 pool:`pool/main/f/${name}/${name}_1_all.deb`,size:value.length,sha256:digest(value)}))}));
const ok=(extra={})=>({status:0,signal:null,errorCode:null,stdout:'',stderr:'',elapsedMs:1,...extra});
const identity=pins=>pins.map(pin=>`${pin.package}\t${pin.version}\tall\tinstalled`).join('\n')+'\n';
function harness({serve=()=>null,install={},mirrors=NOTO_MIRRORS}={}){
 const dir=join(realpathSync(mkdtempSync(join(tmpdir(),'noto-'))),'debs'),pins=fakePins(),calls=[];
 const run=(file,args,timeout)=>{
  calls.push({file,args,timeout});
  if(file==='curl'){
   const url=args.at(-1),output=args[args.indexOf('--output')+1],pin=pins.find(p=>url.endsWith('/'+p.pool));
   const served=serve(url,pin);if(served===null)return ok({status:6,stderr:'Could not resolve host'});
   writeFileSync(output,served);return ok();
  }
  const phase=file==='dpkg-query'?'identity':file==='dpkg'?'verify':args.includes('--install')?'install':'configure';
  return install[phase]?.(pins,args)??ok({stdout:phase==='identity'?identity(pins):''});
 };
 return {dir,pins,calls,run,mirrors};
}
const seed=(h,overrides={})=>{
 acquirePinnedNoto({dir:h.dir,pins:h.pins,run:(f,a)=>{const out=a[a.indexOf('--output')+1];writeFileSync(out,bytes[h.pins.find(p=>a.at(-1).endsWith(p.pool)).package]);return ok();}});
 for(const [file,value] of Object.entries(overrides))writeFileSync(join(h.dir,file),value);
};
const privileged=calls=>calls.filter(call=>call.file==='sudo');

test('a restored cache with exact bytes installs locally with no network fetch and no APT',()=>{
 const h=harness();seed(h);
 const proof=bootstrapFixedNoto({dir:h.dir,pins:h.pins,run:h.run});
 assert.equal(proof.cacheHit,true);assert(proof.files.every(file=>file.source==='cache'));
 assert.equal(h.calls.filter(call=>call.file==='curl').length,0);
 assert(!h.calls.some(call=>call.args.includes('apt-get')||call.file==='apt-get'));
 const [install,configure]=privileged(h.calls);
 assert.deepEqual(install.args.slice(-5),['dpkg','--install',...h.pins.map(pin=>join(h.dir,pin.file))]);
 assert(install.args.includes('120s')&&install.args.includes('--kill-after=5s'));
 assert.deepEqual(configure.args.slice(-3),['dpkg','--configure','--pending']);
 assert.deepEqual(proof.steps.map(step=>step.phase),['install','configure-pending','installed-identity','installed-files']);
 assert.equal(proof.releaseAuthorized,false);assert.equal(proof.policy,'pinned-sha256-local-dpkg');
});
test('a cache miss falls through an unavailable mirror to the next and keeps only verified bytes',()=>{
 const h=harness({serve:(url,pin)=>url.startsWith(NOTO_MIRRORS[0])?null:bytes[pin.package]});
 const proof=bootstrapFixedNoto({dir:h.dir,pins:h.pins,run:h.run});
 assert.equal(proof.cacheHit,false);
 assert.deepEqual(proof.files.map(file=>file.source),h.pins.map(pin=>new URL(pin.pool,NOTO_MIRRORS[1]).href));
 assert.equal(h.calls.filter(call=>call.file==='curl').length,6);
 assert.deepEqual(readdirSync(h.dir).sort(),h.pins.map(pin=>pin.file).sort());
 for(const pin of h.pins)assert(verifyPinnedFile(join(h.dir,pin.file),pin));
 const curl=h.calls.find(call=>call.file==='curl').args;
 for(const flag of ['--fail','--retry','--max-time','--connect-timeout','--proto'])assert(curl.includes(flag));
});
test('NEGATIVE CONTROL: a mirror serving different bytes refuses before any privileged command or other mirror',()=>{
 for(const wrong of [Buffer.from('core bytes?'),Buffer.from('core bytes'),Buffer.from('core bytes!!')]){
  const h=harness({serve:(url,pin)=>pin.package==='fonts-noto-core'?wrong:bytes[pin.package]});let failure;
  try{bootstrapFixedNoto({dir:h.dir,pins:h.pins,run:h.run});}catch(error){failure=error;}
  assert(failure instanceof NotoBytesMismatch,String(failure));assert.match(String(failure),/fonts-noto-core/);
  assert.equal(privileged(h.calls).length,0);
  assert.equal(h.calls.filter(call=>call.file==='curl'&&call.args.at(-1).includes('fonts-noto-core')).length,1);
  assert(!existsSync(join(h.dir,h.pins[1].file))&&!existsSync(join(h.dir,h.pins[1].file+'.partial')));
 }
});
test('NEGATIVE CONTROL: tampered or truncated restored cache bytes refuse before fetch or install',()=>{
 for(const value of [Buffer.from('cjk bytes, LONGER'),Buffer.from('cjk bytes'),Buffer.alloc(0)]){
  const h=harness({serve:(url,pin)=>bytes[pin.package]});seed(h,{[`fonts-noto-cjk_1_all.deb`]:value});let failure;
  try{bootstrapFixedNoto({dir:h.dir,pins:h.pins,run:h.run});}catch(error){failure=error;}
  assert(failure instanceof NotoBytesMismatch);assert.equal(h.calls.length,0);
 }
});
test('unpinned restored content, a linked package file or a linked directory refuses',()=>{
 const extra=harness();seed(extra,{'evil.deb':Buffer.from('x')});
 assert.throws(()=>bootstrapFixedNoto({dir:extra.dir,pins:extra.pins,run:extra.run}),NotoBytesMismatch);assert.equal(extra.calls.length,0);
 const linked=harness();seed(linked);const target=join(linked.dir,'..','elsewhere.deb');writeFileSync(target,bytes['fonts-noto-mono']);
 rmSync(join(linked.dir,linked.pins[0].file));symlinkSync(target,join(linked.dir,linked.pins[0].file));
 assert.throws(()=>bootstrapFixedNoto({dir:linked.dir,pins:linked.pins,run:linked.run}),NotoBytesMismatch);assert.equal(linked.calls.length,0);
 const real=harness();seed(real);const alias=real.dir+'-alias';symlinkSync(real.dir,alias);
 assert.throws(()=>bootstrapFixedNoto({dir:alias,pins:real.pins,run:real.run}));assert.equal(real.calls.length,0);
});
test('every mirror unavailable, or the fetch budget spent, refuses with the attempts and no install',()=>{
 const h=harness();let failure;try{bootstrapFixedNoto({dir:h.dir,pins:h.pins,run:h.run});}catch(error){failure=error;}
 assert(failure&&!(failure instanceof NotoBytesMismatch));assert.match(String(failure),/unavailable from every mirror/);
 assert.equal(failure.notoAttempts.length,NOTO_MIRRORS.length);assert.equal(privileged(h.calls).length,0);
 const slow=harness({serve:()=>null});let clock=0;
 assert.throws(()=>bootstrapFixedNoto({dir:slow.dir,pins:slow.pins,run:(...a)=>{clock+=400000;return slow.run(...a);},now:()=>clock}),/unavailable/);
 assert.equal(slow.calls.length,2);
});
test('install, configure, identity or file-integrity failure refuses without later steps',()=>{
 const cases={install:()=>ok({status:2,stderr:'dpkg: error'}),configure:()=>ok({signal:'SIGKILL',status:null}),
  identity:pins=>ok({stdout:identity(pins).replace('20201225-2\tall','20201225-3\tall')}),verify:()=>ok({stdout:'??5?????? /usr/share/fonts/x.ttf'})};
 const order=['install','configure-pending','installed-identity','installed-files'];
 for(const [phase,result] of Object.entries(cases)){
  const h=harness({install:{[phase]:result}});seed(h);let failure;
  try{installPinnedNoto({dir:h.dir,pins:h.pins,run:h.run});}catch(error){failure=error;}
  assert(failure,phase);assert.equal(failure.fontSetupSteps.length,order.indexOf(phase==='configure'?'configure-pending':phase==='identity'?'installed-identity':phase==='verify'?'installed-files':'install')+1);
 }
 const missing=harness();seed(missing);rmSync(join(missing.dir,missing.pins[2].file));
 assert.throws(()=>installPinnedNoto({dir:missing.dir,pins:missing.pins,run:missing.run}),/absent/);assert.equal(missing.calls.length,0);
});
test('only the same disposable source-bound repository runner can execute font mutation',()=>{
 const env={GITHUB_ACTIONS:'true',CI:'true',RUNNER_ENVIRONMENT:'github-hosted',GITHUB_REPOSITORY:'StradaverseHub/ai-hr',
  GITHUB_REPOSITORY_ID:'1333414856',AIHR_CI_HEAD:'a'.repeat(40),AIHR_CI_CONTROL_HEAD:'b'.repeat(40)};
 assert.doesNotThrow(()=>assertFixedNotoRunner(env,'linux'));
 for(const change of [{GITHUB_ACTIONS:'false'},{CI:'false'},{RUNNER_ENVIRONMENT:'self-hosted'},{GITHUB_REPOSITORY:'foreign/repo'},
  {GITHUB_REPOSITORY_ID:'1'},{AIHR_CI_HEAD:'main'},{AIHR_CI_CONTROL_HEAD:undefined}])assert.throws(()=>assertFixedNotoRunner({...env,...change},'linux'));
 assert.throws(()=>assertFixedNotoRunner(env,'darwin'));
});
test('the CLI checks the runner first, uses the cached directory, and scrubs it after a byte mismatch',()=>{
 const helper=readFileSync(new URL('./fixed-noto-bootstrap.mjs',import.meta.url),'utf8'),cli=helper.slice(helper.indexOf('if(process.argv[1]'));
 assert(cli.indexOf('assertFixedNotoRunner')<cli.indexOf('bootstrapFixedNoto'));
 assert(cli.includes("dir=join(temp,'aihr-noto-debs')"));
 assert(cli.includes('if(error instanceof NotoBytesMismatch)rmSync(dir,{recursive:true,force:true})'));
 assert(!helper.includes('apt-get'));assert(helper.includes('constants.O_NOFOLLOW'));
});
