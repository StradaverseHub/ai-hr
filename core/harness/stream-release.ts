/** AI-native S5 — releasing a streamed final answer to the person without ever showing what the checks would refuse.
 *
 * Only the `reply` field of the final-answer tool call is followed (ReplyFieldDecoder reads it from the call's argument
 * fragments). Model content and every other argument are never released. ReplyRelease sends decoded reply text only
 * when all of these hold:
 *  1. whole sentences only, split as the overclaim check splits (reply-checks.ts SENTENCE_BREAK); the open sentence and
 *     its last token wait;
 *  2. a token that contains a digit is sent only once a later complete token without a digit has arrived. Every
 *     identifier pattern continues past its first digit only through digits, a single space or hyphen, or letters of
 *     the same token, so that later token ends every match the digit could belong to, lookahead included;
 *  3. screenIdentifiers runs over all the text received so far before every release, not only over the new part. One
 *     hit stops the attempt: nothing more from it is sent;
 *  4. the reply checks pass on everything to be sent (the caller's `passes`, the runner's own judge context);
 *  5. placeholders are restored piece by piece with the caller's `restore` (the runner's restoreFigures and permitted
 *     set). A placeholder contains a digit and no space, so rules 1 and 2 hold it until it is complete.
 * Label words before a value ("EPF no.") may be sent; a value never is. At the end of the call, finish() compares the
 * sent text with the checked reply: any difference (a failed check, a duplicate `reply` key, a cut-off answer) asks the
 * caller to retract. test/harness-stream-release.test.ts proves rules 2 and 3 over every chunking of a corpus.
 * Pure: no clock, no I/O, no model. */
import {SENTENCE_BREAK,screenIdentifiers} from './reply-checks';
import type {ModelStreamEvent} from './model-client';

/** A reply attempt longer than this is not released while it streams; finish() still handles it. */
const MAX_STREAMED_CHARS=65_536;

type Expect='value'|'key_or_end'|'key'|'colon'|'comma_or_end'|'value_or_end'|'done';
const ESCAPES:Readonly<Record<string,string>>={'"':'"','\\':'\\','/':'/',b:'\b',f:'\f',n:'\n',r:'\r',t:'\t'};

/** Reads the top-level `reply` string of a JSON object as its text arrives, in any fragments. Returns only the decoded
 * characters of the first top-level `reply` string; anything malformed stops it for good. The whole arguments are still
 * parsed by JSON.parse at the end of the call: this decoder never decides what the reply is. */
export class ReplyFieldDecoder{
 private stack:('object'|'array')[]=[];
 private expect:Expect='value';
 private inString=false;private stringIsKey=false;private escape=false;private unicode:string|null=null;
 private key='';private keyOverflow=false;private replyNext=false;private capturing=false;private captured=false;
 private inLiteral=false;private stopped=false;
 /** True once the text can no longer be read as one JSON object. */
 get broken():boolean{return this.stopped;}
 push(fragment:string):string{
  let out='';
  for(const char of fragment){
   if(this.stopped)break;
   out+=this.step(char);
  }
  return out;
 }
 private fail():string{this.stopped=true;this.capturing=false;return '';}
 private valueDone():void{this.expect=this.stack.length?'comma_or_end':'done';}
 private emit(text:string):string{
  if(this.stringIsKey){if(this.stack.length===1&&!this.keyOverflow){this.key+=text;if(this.key.length>16)this.keyOverflow=true;}return '';}
  return this.capturing?text:'';
 }
 private step(char:string):string{
  if(this.inString){
   if(this.unicode!==null){
    if(!/^[0-9a-fA-F]$/.test(char))return this.fail();
    this.unicode+=char;if(this.unicode.length<4)return '';
    const decoded=String.fromCharCode(parseInt(this.unicode,16));this.unicode=null;return this.emit(decoded);
   }
   if(this.escape){
    this.escape=false;
    if(char==='u'){this.unicode='';return '';}
    const decoded=ESCAPES[char];return decoded===undefined?this.fail():this.emit(decoded);
   }
   if(char==='\\'){this.escape=true;return '';}
   if(char==='"'){
    this.inString=false;
    if(this.stringIsKey){this.stringIsKey=false;this.expect='colon';return '';}
    if(this.capturing){this.capturing=false;this.captured=true;}
    this.valueDone();return '';
   }
   if(char.charCodeAt(0)<0x20)return this.fail();
   return this.emit(char);
  }
  if(this.inLiteral){
   if(/^[0-9A-Za-z.+-]$/.test(char))return '';
   this.inLiteral=false;this.valueDone();
  }
  if(char===' '||char==='\t'||char==='\n'||char==='\r')return '';
  const top=this.stack[this.stack.length-1];
  switch(char){
   case '{':case '[':
    if(this.expect!=='value'&&this.expect!=='value_or_end')return this.fail();
    this.replyNext=false;this.stack.push(char==='{'?'object':'array');this.expect=char==='{'?'key_or_end':'value_or_end';return '';
   case '}':
    if(top!=='object'||(this.expect!=='key_or_end'&&this.expect!=='comma_or_end'))return this.fail();
    this.stack.pop();this.valueDone();return '';
   case ']':
    if(top!=='array'||(this.expect!=='value_or_end'&&this.expect!=='comma_or_end'))return this.fail();
    this.stack.pop();this.valueDone();return '';
   case ',':
    if(this.expect!=='comma_or_end')return this.fail();
    this.expect=top==='object'?'key':'value';return '';
   case ':':
    if(this.expect!=='colon')return this.fail();
    this.replyNext=this.stack.length===1&&!this.keyOverflow&&this.key==='reply'&&!this.captured;
    this.expect='value';return '';
   case '"':
    if(this.expect==='key'||this.expect==='key_or_end'){
     this.inString=true;this.stringIsKey=true;this.key='';this.keyOverflow=false;return '';
    }
    if(this.expect!=='value'&&this.expect!=='value_or_end')return this.fail();
    this.inString=true;this.capturing=this.replyNext;this.replyNext=false;return '';
   default:
    if((this.expect!=='value'&&this.expect!=='value_or_end')||!/^[-0-9tfn]$/.test(char))return this.fail();
    this.replyNext=false;this.inLiteral=true;return '';
  }
 }
}

export type ReleaseChecks=Readonly<{
 /** True when every reply check passes on this text, unrestored, in the runner's judge context. */
 passes:(text:string)=>boolean;
 /** The text with its placeholders restored for the person (the runner's restoreFigures and permitted set). */
 restore:(text:string)=>string;
}>;
/** What finish() asks of the caller: retract what was shown (when true), then show `text` (restored, possibly empty). */
export type ReleaseEnd=Readonly<{retract:boolean;text:string}>;
export type ReleaseStop='identifier'|'check'|'length';

const DIGIT=/[0-9]/;

/** One reply attempt. Push decoded reply text as it arrives; each push returns the restored text that may be shown now. */
export class ReplyRelease{
 private text='';private sent=0;private stop:ReleaseStop|null=null;
 constructor(private readonly checks:ReleaseChecks){}
 /** Why releasing stopped early in this attempt, for the trace; null while it may still release. */
 get stopped():ReleaseStop|null{return this.stop;}
 /** True once any text of this attempt was shown. */
 get shown():boolean{return this.sent>0;}
 /** The unrestored text shown so far. */
 get released():string{return this.text.slice(0,this.sent);}
 push(fragment:string):string{
  if(!fragment||this.stop)return '';
  this.text+=fragment;
  if(this.text.length>MAX_STREAMED_CHARS){this.stop='length';return '';}
  const boundary=this.boundary();
  if(boundary<=this.sent)return '';
  // Rule 3: everything received so far, not only what would be sent.
  if(screenIdentifiers(this.text).count>0){this.stop='identifier';return '';}
  const candidate=this.text.slice(0,boundary);
  if(!this.checks.passes(candidate)){this.stop='check';return '';}
  const piece=this.text.slice(this.sent,boundary);this.sent=boundary;
  return this.checks.restore(piece);
 }
 /** Ends the attempt. `accepted` is the reply the runner's checks accepted (unrestored), or null when the attempt
  * ended any other way. Text already shown that is not exactly the start of the accepted reply is retracted. */
 finish(accepted:string|null):ReleaseEnd{
  const shown=this.sent>0;
  if(accepted===null||screenIdentifiers(accepted).count>0)return Object.freeze({retract:shown,text:''});
  if(accepted.startsWith(this.released))return Object.freeze({retract:false,text:accepted.length>this.sent?this.checks.restore(accepted.slice(this.sent)):''});
  return Object.freeze({retract:shown,text:this.checks.restore(accepted)});
 }
 /** The furthest sentence end (rule 1) that rule 2 allows, or the text already sent. Linear in the text received.
  * Rule 2: a token with a digit is closed when a later complete token (one followed by whitespace) has no digit. If the
  * last digit token before a sentence end is closed, so is every earlier one; so the limit is the start of the first
  * digit token after the last complete digit-free token, and a sentence end (which is the start of the next token)
  * may be used only up to it. */
 private boundary():number{
  const tokens=[...this.text.matchAll(/\S+/g)];
  let closer=-1;
  for(let i=tokens.length-1;i>=0;i--){
   const token=tokens[i];
   if((token.index??0)+token[0].length<this.text.length&&!DIGIT.test(token[0])){closer=i;break;}
  }
  let limit=this.text.length;
  for(let i=closer+1;i<tokens.length;i++)if(DIGIT.test(tokens[i][0])){limit=tokens[i].index??0;break;}
  const visible=this.text.search(/\S/);
  let best=this.sent;
  for(const match of this.text.matchAll(new RegExp(SENTENCE_BREAK.source,'g'))){
   const end=(match.index??0)+match[0].length;
   if(end>limit)break;
   if(end>best&&visible>=0&&visible<end)best=end;
  }
  return best;
 }
}

/** One model call's final answer, followed from its stream: the first tool call named `finalTool` is decoded and released.
 * Every other call, and model content, is ignored. */
export class FinalAnswerStream{
 private index:number|null=null;private readonly decoder=new ReplyFieldDecoder();private readonly release:ReplyRelease;
 constructor(private readonly finalTool:string,checks:ReleaseChecks){this.release=new ReplyRelease(checks);}
 get shown():boolean{return this.release.shown;}
 get stopped():ReleaseStop|null{return this.release.stopped;}
 /** Restored text that may be shown now, or ''. */
 event(event:ModelStreamEvent):string{
  if(event.kind!=='tool_arguments')return '';
  if(this.index===null&&event.name===this.finalTool)this.index=event.index;
  if(event.index!==this.index)return '';
  return this.release.push(this.decoder.push(event.fragment));
 }
 finish(accepted:string|null):ReleaseEnd{return this.release.finish(accepted);}
}
