/** Fixed public font prerequisite on a disposable runner; never a test/release PASS.
 * The exact Noto .deb bytes are pinned by sha256 in noto-debs.lock.json. The workflow restores them from a
 * digest-keyed actions/cache entry; only a cache miss fetches the pinned pool paths, from several independent
 * mirrors with bounded retries. Bytes that differ from the pin refuse before any privileged command, whatever
 * their source. Installation is dpkg on local files, so no package index or live archive fetch is involved
 * (gate 46421413954 lost a whole unit to an archive.ubuntu.com index refresh). */
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdirSync,realpathSync,writeFileSync,readFileSync,readdirSync,lstatSync,renameSync,rmSync,
 openSync,fstatSync,readSync,closeSync,constants} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const packageOrder=Object.freeze(['fonts-noto-mono','fonts-noto-core','fonts-noto-cjk']); // dependency order
const maxDebBytes=128*1024**2;
/** Validates the committed pin file; any other shape refuses before cache, network or package work. */
export function loadNotoPins(raw=readFileSync(new URL('./noto-debs.lock.json',import.meta.url),'utf8')){
 const lock=JSON.parse(raw);
 assert(lock&&lock.kind==='AIHR_PINNED_NOTO_DEBS_V1'&&Array.isArray(lock.packages),'Pinned Noto lock required');
 assert.deepEqual(lock.packages.map(pin=>pin?.package),[...packageOrder],'Exact pinned Noto package set required');
 return Object.freeze(lock.packages.map(pin=>{
  assert(typeof pin.version==='string'&&/^(\d+:)?[0-9A-Za-z.+~-]+$/.test(pin.version),'Exact pinned Noto version required');
  assert.equal(pin.architecture,'all','Architecture-independent Noto package required');
  assert(typeof pin.file==='string'&&/^[a-z0-9][a-z0-9.+-]*_[0-9A-Za-z.+~-]+_all\.deb$/.test(pin.file)
   &&pin.file.startsWith(pin.package+'_'),'Plain pinned Noto file name required');
  assert(typeof pin.pool==='string'&&/^pool\/main\/f\/[a-z0-9.+-]+\//.test(pin.pool)&&pin.pool.endsWith('/'+pin.file)
   &&!pin.pool.includes('..'),'Ubuntu pool path required');
  assert(Number.isSafeInteger(pin.size)&&pin.size>0&&pin.size<=maxDebBytes,'Bounded pinned Noto size required');
  assert(typeof pin.sha256==='string'&&/^[0-9a-f]{64}$/.test(pin.sha256),'Pinned Noto sha256 required');
  return Object.freeze({package:pin.package,version:pin.version,architecture:pin.architecture,file:pin.file,pool:pin.pool,size:pin.size,sha256:pin.sha256});
 }));
}

export class NotoBytesMismatch extends Error{}
/** Exact size and sha256 of a regular file read without following links; absent returns null. */
export function verifyPinnedFile(path,pin){
 let fd;
 try{fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW);}
 catch(error){if(error.code==='ENOENT')return null;throw new NotoBytesMismatch(`Pinned Noto file unreadable: ${pin.file} (${error.code})`);}
 try{
  const st=fstatSync(fd);
  if(!st.isFile())throw new NotoBytesMismatch(`Pinned Noto file is not a regular file: ${pin.file}`);
  if(st.size!==pin.size)throw new NotoBytesMismatch(`Pinned Noto size differs: ${pin.file} has ${st.size}, pin ${pin.size}`);
  const hash=createHash('sha256'),buffer=Buffer.alloc(1024**2);let total=0;
  for(let count;(count=readSync(fd,buffer,0,buffer.length,total))>0;total+=count)hash.update(buffer.subarray(0,count));
  const digest=hash.digest('hex');
  if(total!==pin.size||digest!==pin.sha256)throw new NotoBytesMismatch(`Pinned Noto sha256 differs: ${pin.file} has ${digest}, pin ${pin.sha256}`);
  return {file:pin.file,size:total,sha256:digest};
 }finally{closeSync(fd);}
}

/** Owned real directory holding nothing but pinned file names (restored cache content included). */
export function prepareDebDirectory(dir,pins){
 try{const st=lstatSync(dir);assert(st.isDirectory()&&!st.isSymbolicLink(),'Pinned Noto directory must be a real directory');}
 catch(error){if(error.code!=='ENOENT')throw error;mkdirSync(dir,{recursive:true,mode:0o700});}
 assert.equal(realpathSync(dir),dir,'Pinned Noto directory symlink refused');
 const allowed=new Set(pins.map(pin=>pin.file)),foreign=readdirSync(dir).filter(name=>!allowed.has(name));
 if(foreign.length)throw new NotoBytesMismatch(`Unpinned content in Noto directory: ${foreign.slice(0,8).join(', ')}`);
}

// Pinned bytes make the mirror choice an availability question only, never a trust question.
export const NOTO_MIRRORS=Object.freeze(['https://archive.ubuntu.com/ubuntu/','http://azure.archive.ubuntu.com/ubuntu/',
 'https://mirrors.edge.kernel.org/ubuntu/']);
const attemptSeconds=120,fetchBudgetMs=600000;
export const curlArgs=(url,output)=>['--fail','--silent','--show-error','--location','--proto','=https,http','--proto-redir','=https,http',
 '--max-redirs','3','--connect-timeout','15','--max-time',String(attemptSeconds),'--retry','1','--retry-all-errors','--retry-delay','3',
 '--output',output,url];
const execute=(file,args,timeout)=>{
 const start=Date.now(),r=spawnSync(file,args,{encoding:'utf8',timeout,killSignal:'SIGKILL',maxBuffer:1024**2});
 return {status:r.status,errorCode:r.error?.code??null,signal:r.signal??null,stdout:r.stdout??'',stderr:r.stderr??'',elapsedMs:Date.now()-start};
};
const clean=r=>Number.isInteger(r?.status)&&r.status===0&&!r.errorCode&&!r.signal;
const row=(phase,file,args,r)=>({phase,file,args,status:r?.status??null,errorCode:r?.errorCode??null,signal:r?.signal??null,
 elapsedMs:r?.elapsedMs??0,stdout:String(r?.stdout??'').slice(-8192),stderr:String(r?.stderr??'').slice(-8192)});

/** Cache first, then bounded mirror fetches; every byte is verified before it can reach dpkg. */
export function acquirePinnedNoto({dir,pins=loadNotoPins(),mirrors=NOTO_MIRRORS,run=execute,now=Date.now,onStep=()=>{}}){
 prepareDebDirectory(dir,pins);
 const started=now(),files=[];
 for(const pin of pins){
  const path=join(dir,pin.file),cached=verifyPinnedFile(path,pin);
  if(cached){files.push({...cached,source:'cache'});onStep({phase:'verified-cached',file:pin.file});continue;}
  const partial=path+'.partial',attempts=[];let fetched=null;
  for(const mirror of mirrors){
   if(now()-started>=fetchBudgetMs)break;
   rmSync(partial,{force:true});
   const url=new URL(pin.pool,mirror).href,args=curlArgs(url,partial);
   const r=run('curl',args,(2*attemptSeconds+15)*1000),step=row('fetch',`curl`,args,r);
   attempts.push(step);onStep(step);
   if(!clean(r)){rmSync(partial,{force:true});continue;}
   try{fetched=verifyPinnedFile(partial,pin);}catch(error){rmSync(partial,{force:true});error.notoAttempts=attempts;throw error;}
   if(!fetched){continue;}
   renameSync(partial,path);
   assert.deepEqual(verifyPinnedFile(path,pin),fetched,'Pinned Noto bytes changed while moving into place');
   files.push({...fetched,source:url,attempts:attempts.length});break;
  }
  if(!fetched){const error=new Error(`Pinned Noto bytes unavailable from every mirror: ${pin.file}`);error.notoAttempts=attempts;throw error;}
 }
 return files;
}

const sudoCommand=(seconds,...rest)=>['-n','timeout','--signal=TERM','--kill-after=5s',`${seconds}s`,'env','DEBIAN_FRONTEND=noninteractive',...rest];
/** Local-file dpkg install of already verified bytes, then exact installed identity and file integrity. */
export function installPinnedNoto({dir,pins=loadNotoPins(),run=execute,onStep=()=>{}}){
 const steps=[],invoke=(phase,file,args,timeout,check)=>{
  const r=run(file,args,timeout),step=row(phase,file,args,r);steps.push(step);onStep(step);
  assert(clean(r),`Pinned Noto ${phase} failed`);if(check)check(r);return r;
 };
 try{
  // Re-verify immediately before the privileged command: nothing unverified reaches dpkg.
  const paths=pins.map(pin=>{const path=join(dir,pin.file);assert(verifyPinnedFile(path,pin),`Pinned Noto file absent: ${pin.file}`);return path;});
  invoke('install','sudo',sudoCommand(120,'dpkg','--install',...paths),128000);
  invoke('configure-pending','sudo',sudoCommand(120,'dpkg','--configure','--pending'),128000);
  invoke('installed-identity','dpkg-query',['-W','-f','${Package}\\t${Version}\\t${Architecture}\\t${db:Status-Status}\\n',...packageOrder],15000,r=>{
   const rows=new Map(r.stdout.trim().split('\n').map(line=>{const [name,...rest]=line.split('\t');return [name,rest.join('\t')];}));
   for(const pin of pins)assert.equal(rows.get(pin.package),`${pin.version}\t${pin.architecture}\tinstalled`,`Installed ${pin.package} differs from the pin`);
  });
  invoke('installed-files','dpkg',['--verify',...packageOrder],60000,r=>assert.equal(r.stdout.trim(),'','Installed Noto files differ from their package'));
  return steps;
 }catch(error){error.fontSetupSteps=steps;throw error;}
}

export function bootstrapFixedNoto({dir,pins=loadNotoPins(),mirrors,run=execute,now,onStep=()=>{}}){
 const start=Date.now(),acquired=[];
 try{
  acquired.push(...acquirePinnedNoto({dir,pins,mirrors,run,now,onStep}));
  const steps=installPinnedNoto({dir,pins,run,onStep});
  return {kind:'FIXED_NOTO_BOOTSTRAP_NOT_TEST_OR_RELEASE_PASS',policy:'pinned-sha256-local-dpkg',packages:pins.map(pin=>pin.package),
   files:acquired,cacheHit:acquired.every(file=>file.source==='cache'),steps,elapsedMs:Date.now()-start,releaseAuthorized:false};
 }catch(error){error.notoAcquired=acquired;throw error;}
}

export function assertFixedNotoRunner(e,platform){
 assert(platform==='linux'&&e.GITHUB_ACTIONS==='true'&&e.CI==='true'&&e.RUNNER_ENVIRONMENT==='github-hosted'
  &&e.GITHUB_REPOSITORY==='StradaverseHub/ai-hr'&&e.GITHUB_REPOSITORY_ID==='1333414856','Disposable repository runner only');
 assert(/^[a-f0-9]{40}$/.test(e.AIHR_CI_HEAD??'')&&/^[a-f0-9]{40}$/.test(e.AIHR_CI_CONTROL_HEAD??''),'Exact font prerequisite source/controller required');
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 assertFixedNotoRunner(process.env,process.platform);
 assert(process.argv.length===3,'One fixed font evidence output required');
 const temp=realpathSync(process.env.RUNNER_TEMP),output=resolve(process.argv[2]);
 assert([join(temp,'aihr-focused/noto-font-setup.json'),join(temp,'aihr-ci/noto-font-setup.json')].includes(output),'Fixed owned font evidence path required');
 mkdirSync(dirname(output),{recursive:true});assert(realpathSync(dirname(output))===dirname(output),'Font evidence symlink refused');
 // The workflow's actions/cache path is this exact directory.
 const binding={candidate:process.env.AIHR_CI_HEAD,controller:process.env.AIHR_CI_CONTROL_HEAD},dir=join(temp,'aihr-noto-debs');
 try{
  const result=bootstrapFixedNoto({dir,onStep:step=>console.log('NOTO_BOOTSTRAP_PHASE '+JSON.stringify(step))});
  writeFileSync(output,JSON.stringify({...result,...binding},null,2)+'\n',{flag:'wx',mode:0o600});
 }catch(error){
  writeFileSync(output,JSON.stringify({kind:'FAILED_FIXED_NOTO_BOOTSTRAP_NOT_TEST_PASS',...binding,
   bytesMismatch:error instanceof NotoBytesMismatch,error:String(error),acquired:error.notoAcquired??[],attempts:error.notoAttempts??[],
   steps:error.fontSetupSteps??[],releaseAuthorized:false},null,2)+'\n',{flag:'wx',mode:0o600});
  // Never leave unverified bytes where a later cache save could pick them up.
  if(error instanceof NotoBytesMismatch)rmSync(dir,{recursive:true,force:true});
  throw error;
 }
}
