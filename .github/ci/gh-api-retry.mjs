/** Bounded retry for transient GitHub API failures in release verification/revalidation.
 *
 * Incident 18 Dec 2026: a deploy's post-transfer revalidation hit GitHub's secondary rate limit once and the operator
 * exited between `pending` + source transfer and the detached launch. A transient API failure now waits (honouring
 * Retry-After / X-RateLimit-Reset) within a fixed total budget and then fails exactly as before. Only the transport
 * is retried: every response is parsed and validated by the unchanged callers, and a non-transient answer (404,
 * permission, malformed JSON) fails at once. */
import {execFileSync} from 'node:child_process';
export const GH_RETRY_BUDGET_MS=10*60*1000;
const MAX_SINGLE_WAIT_MS=5*60*1000;
const BASE_BACKOFF_MS=5000;
/** Synchronous bounded sleep: callers (paged inventories) are synchronous. */
export function sleepSync(ms){Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,Math.max(0,ms));}
/** `gh api -i` output: status line, headers, blank line, body. */
export function parseGhInclude(text){
 if(typeof text!=='string'||!/^HTTP\/[0-9.]+ [0-9]{3}/.test(text))return null;
 const crlf=text.indexOf('\r\n\r\n'),lf=text.indexOf('\n\n');
 const cut=crlf>=0&&(lf<0||crlf<lf)?{at:crlf,len:4}:lf>=0?{at:lf,len:2}:{at:text.length,len:0};
 const [statusLine,...lines]=text.slice(0,cut.at).split(/\r?\n/);
 const headers={};
 for(const line of lines){const i=line.indexOf(':');if(i>0)headers[line.slice(0,i).trim().toLowerCase()]=line.slice(i+1).trim();}
 return {status:Number(statusLine.split(' ')[1]),headers,body:text.slice(cut.at+cut.len)};
}
const NETWORK=/(?:ETIMEDOUT|ECONNRESET|ECONNREFUSED|EAI_AGAIN|ENOTFOUND|connection reset|error connecting to|no such host|TLS handshake timeout|i\/o timeout|unexpected EOF|timeout awaiting response headers|context deadline exceeded)/i;
/** Classify one failed `gh api -i` invocation; return {transient,waitMs?,reason}. */
export function classifyGhFailure(error,{now=Date.now()}={}){
 const stdout=typeof error?.stdout==='string'?error.stdout:Buffer.isBuffer(error?.stdout)?error.stdout.toString('utf8'):'';
 const stderr=typeof error?.stderr==='string'?error.stderr:Buffer.isBuffer(error?.stderr)?error.stderr.toString('utf8'):'';
 const response=parseGhInclude(stdout);
 const text=(response?.body??'')+'\n'+stderr+'\n'+String(error?.message??'');
 if(!response){
  // No HTTP answer: local timeout or network failure only. A missing/broken gh binary is not transient.
  if(error?.code==='ETIMEDOUT'||error?.signal==='SIGTERM'||NETWORK.test(stderr))return {transient:true,reason:'network or timeout'};
  return {transient:false,reason:'no HTTP response'};
 }
 const h=response.headers,status=response.status;
 const retryAfter=/^[0-9]{1,6}$/.test(h['retry-after']??'')?Number(h['retry-after'])*1000:null;
 const reset=/^[0-9]{9,11}$/.test(h['x-ratelimit-reset']??'')?Number(h['x-ratelimit-reset'])*1000-now+1000:null;
 const primary=h['x-ratelimit-remaining']==='0';
 const secondary=/secondary rate limit|abuse detection/i.test(text);
 const limited=status===429||((status===403||status===429)&&(primary||secondary||/rate limit/i.test(text)));
 if(limited){
  // GitHub: honour retry-after; else wait until the primary reset; else at least one minute for a secondary limit.
  const waitMs=retryAfter??(primary&&reset!==null?Math.max(1000,reset):secondary?60000:null);
  return {transient:true,waitMs,reason:'rate limit (HTTP '+status+')'};
 }
 if([500,502,503,504].includes(status))return {transient:true,waitMs:retryAfter,reason:'server error (HTTP '+status+')'};
 return {transient:false,reason:'HTTP '+status};
}
/** Absolute wall-clock deadline (ms) for retry waiting, shared by every call in this process. The operator sets it
 * from the installation grant's expiresAt so pre-launch revalidations can never wait the grant out. */
let retryDeadline=null;
export function setGhRetryDeadline(epochMs){
 if(epochMs!==null&&!Number.isFinite(epochMs))throw Error('Finite GitHub retry deadline required');
 retryDeadline=epochMs;
}
export function ghRetryDeadline(){return retryDeadline;}
/** One GitHub REST GET with bounded transient retry. Returns the parsed JSON body exactly as `gh api` would. */
export function ghApiJson(path,{exec=execFileSync,sleep=sleepSync,now=Date.now,budgetMs=GH_RETRY_BUDGET_MS,log=message=>console.warn(message),maxBuffer=128*1024*1024,timeout=60000,deadline=retryDeadline}={}){
 let waited=0;
 for(let attempt=1;;attempt++){
  let out;
  try{out=exec('gh',['api','-i',path],{encoding:'utf8',maxBuffer,timeout});}
  catch(error){
   const verdict=classifyGhFailure(error,{now:now()});
   if(!verdict.transient)throw error;
   const backoff=Math.min(120000,BASE_BACKOFF_MS*2**(attempt-1));
   const waitMs=Math.min(MAX_SINGLE_WAIT_MS,Math.max(backoff,verdict.waitMs??0));
   if(waited+waitMs>budgetMs||(deadline!==null&&now()+waitMs>deadline)){
    const final=new Error((deadline!==null&&now()+waitMs>deadline?'Retry wait would pass the installation grant deadline; ':'')+'GitHub API '+verdict.reason+' persisted for '+attempt+' attempt(s) and '+Math.round(waited/1000)+' s within the bounded retry budget: '+String(error?.message??error).split('\n')[0]);
    final.cause=error;throw final;
   }
   log('GitHub API '+verdict.reason+' on '+path.split('?')[0]+'; retry '+attempt+' after '+Math.round(waitMs/1000)+' s');
   sleep(waitMs);waited+=waitMs;continue;
  }
  const response=parseGhInclude(out);
  if(!response||response.status<200||response.status>=300)throw Error('Unexpected GitHub API response shape');
  return JSON.parse(response.body);
 }
}
