import { spawn,execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { evidenceFileMaxBytes } from './evidence-file-model';
export const evidenceTextStatus=z.enum(['ok','no_text','unsupported','too_big','unreadable','unread','retry']);
/** 'flagged' is set only when a reading is returned (words written to an AI); it is never extracted or stored. */
export type EvidenceText={status:z.infer<typeof evidenceTextStatus>|'flagged';text:string;method:'local'|'vision'|null};
const outputSchema=z.object({status:evidenceTextStatus,text:z.string().max(13000)}).strict();
export const evidenceTextMax=6000,evidenceCaseMax=16000;
const failure=(status:EvidenceText['status']):EvidenceText=>({status,text:'',method:'local'});
export const evidenceExtension=(name:string)=>name.includes('.')?name.split('.').pop()!.toLowerCase():'';
/** Only a parser process sees untrusted documents: 12s wall, 10s CPU, bounded V8 heap and a 768MiB RSS watchdog. */
async function runExtractor(args:string[],bytes:Uint8Array,outputMax:number){
 return new Promise<{output:string;end:'ok'|'killed'|'error'}>(resolve=>{
  const child=spawn('/bin/sh',['-c','ulimit -t 10; exec "$@"','performance-evidence',process.execPath,'--max-old-space-size=512','--max-semi-space-size=16',join(process.cwd(),'packs/performance/onehr/evidence-extractor.cjs'),...args],{stdio:['pipe','pipe','pipe'],env:{PATH:process.env.PATH,NODE_ENV:process.env.NODE_ENV,LANG:'en_US.UTF-8',TZ:'UTC'}});
  let settled=false,output='',killed=false,checking=false;
  const finish=(end:'ok'|'killed'|'error')=>{if(settled)return;settled=true;clearTimeout(wall);clearInterval(memory);resolve({output,end});};
  const kill=()=>{killed=true;child.kill('SIGKILL');};
  const wall=setTimeout(kill,12000);
  const memory=setInterval(async()=>{
   if(checking||settled||!child.pid)return;checking=true;
   try{
    let kb:number;
    if(process.platform==='linux'){const status=await readFile(`/proc/${child.pid}/status`,'utf8');kb=Number(status.match(/^VmRSS:\s+(\d+)/m)?.[1]??0);}
    else if(process.platform==='darwin')kb=await new Promise<number>((done,reject)=>execFile('/bin/ps',['-o','rss=','-p',String(child.pid)],{timeout:500},(error,stdout)=>error?reject(error):done(Number(stdout.trim()))));
    else {kill();return;}
    if(kb>768*1024)kill();
   }catch{if(child.exitCode===null&&child.signalCode===null)kill();}finally{checking=false;}
  },100);
  child.stdout.setEncoding('utf8');child.stdout.on('data',(data:string)=>{output+=data;if(Buffer.byteLength(output)>outputMax)kill();});
  child.stderr.resume();child.on('error',()=>finish('error'));
  child.on('close',(code,signal)=>{
   finish(killed||signal||code!==0?'killed':'ok');
  });
  child.stdin.on('error',()=>{});child.stdin.end(bytes);
 });
}

export async function extractEvidenceText(fileName:string,bytes:Uint8Array):Promise<EvidenceText>{
 const ext=evidenceExtension(fileName);
 if(!['pdf','docx','xlsx','csv','txt'].includes(ext))return failure('unsupported');
 if(!bytes.length)return failure('no_text');if(bytes.length>evidenceFileMaxBytes)return failure('too_big');
 const {output,end}=await runExtractor([ext],bytes,32000);
 if(end!=='ok')return failure(end==='error'?'unreadable':'too_big');
 try{const result=outputSchema.parse(JSON.parse(output));return{status:result.status,text:result.status==='ok'?Array.from(result.text).slice(0,evidenceTextMax+80).join(''):'',method:'local'};}catch{return failure('unreadable');}
}

const openedSchema=z.object({open:z.enum(['ok','encrypted','unreadable']),total:z.number().int()}).strict();
const pagesSchema=z.object({pages:z.array(z.tuple([z.number().int(),z.string().max(14000)])).max(80)}).strict();
export type PdfPages={open:'ok'|'encrypted'|'unreadable';total:number;status:'ok'|'no_text'|'too_big'|'unreadable';pages:[number,string][]};
/** A PDF's text page by page, up to 5 MB, 80 pages and 160,000 characters, in the same bounded process. `open` is whether it opens, `status` its text. */
export async function extractPdfPages(bytes:Uint8Array):Promise<PdfPages>{
 const {output,end}=await runExtractor(['pdf','pages'],bytes,1_000_000),[first='',second='']=output.split('\n');
 try{
  const opened=openedSchema.parse(JSON.parse(first));
  if(opened.open!=='ok'||end!=='ok')return{...opened,status:end==='killed'?'too_big':'unreadable',pages:[]};
  const {pages}=pagesSchema.parse(JSON.parse(second));
  return{...opened,status:pages.some(([,text])=>text)?'ok':'no_text',pages};
 }catch{return{open:'unreadable',total:0,status:'unreadable',pages:[]};}
}
