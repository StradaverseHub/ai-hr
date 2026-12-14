/** AI-native S5 — the streamed release rule (core/harness/stream-release.ts). Pure: no model, no database, no clock.
 *
 * The property: no character of an identifier value, and no unrestored placeholder, is ever released, whatever the
 * chunking of the final answer's arguments.
 *
 * Why checking every prefix covers every chunking. ReplyRelease decides each push from the text received so far: it
 * releases up to the boundary that text allows, if the screen of that text is clean and the checks pass, and once it
 * stops it never releases again. Its earlier state only decides whether the new boundary is beyond what was sent. So
 * after any chunking, what was released is the furthest boundary allowed at one of the chunking's push points, each of
 * which is a prefix of the text. The decoder is checked separately to turn every prefix of the arguments, in any
 * chunking, into a prefix of the reply. Pushing each prefix of the reply on its own, into a fresh release, therefore
 * bounds every chunking there is; the seeded random chunkings below then exercise the whole path end to end.
 *
 * Identifiers are measured against every identifier pattern applied independently to the whole reply (a superset of
 * what the sequential screen finds), from each match's own start: no part of a match, its label or prefix included, may
 * be released. Fictional values only. */
import {describe,expect,it} from 'vitest';
import {FinalAnswerStream,ReplyFieldDecoder,ReplyRelease,type ReleaseChecks} from '../core/harness/stream-release';
import {IDENTIFIER_LEADS,IDENTIFIER_PATTERNS,SENTENCE_BREAK,checkReply,screenIdentifiers} from '../core/harness/reply-checks';
import {HARNESS_SPEC} from '../core/harness/spec';

const PLACEHOLDER=/\{\{[FT]\d+\}\}/g;
const VALUES:Readonly<Record<string,string>>={'{{F1}}':'12.5 days','{{F2}}':'RM 1,234.50','{{F3}}':'14 December 2026','{{T1}}':'Aina binti Hassan','{{T2}}':'Leave Desk'};
const restore=(text:string)=>text.replace(PLACEHOLDER,placeholder=>VALUES[placeholder]??'(figure not available)');
const allowed=new Set(['/me/leave','/me/payslips']);
const passes=(text:string)=>checkReply(text,allowed,HARNESS_SPEC.replyChecks.order,{question:'How much leave do I have?'}).every(result=>result.ok);
const checks:ReleaseChecks={passes,restore};

const IDENTIFIERS=['3f2b8c1e-9a4d-4e2f-8b1c-0d9e8f7a6b5c','abcdefab-abcd-abcd-abcd-abcdefabcdef','aina.binti@example.com','ops2@mail.example.co',
 '900101-14-5678','900101 14 5678','900101145678','1-2345-67890-12-3','S1234567D','SG 12345678','OG12345678901','tax no. 123456789',
 'TIN: AB 1234567','cukai nombor 1234567','EPF no. 12345678','KWSP 123456789','SOCSO number A12345678','PERKESO 1234567',
 'A12345678','AB1234567','012-345 6789','+60 12-345 6789','03-1234 5678','081-234-5678','+66 81 234 5678','0912 345 678',
 '1234567890123','1234-5678-9012','123-456789-012'];
const TEMPLATES=['Your record shows {id}. Keep it private.','{id}','Ref: {id}.','Details\n{id}\nend of note.','Note it: {id}! Thanks.',
 'See {id}, then check /me/leave today.','Use {id}-x next time. Fine.','It is {id}. 12 more. Then done.','Okay.\n\n{id} is it.',
 'You have {{F1}} left. {id} is on file. Ask {{T1}}.'];
const PLAIN=['You have {{F1}} of annual leave left. Your claim of {{F2}} waits for {{T1}}.\nAsk {{T2}} if unsure.',
 'Pay day is {{F3}}. RM 1,234.50 was paid on 14.12.2026! Hours: 17.25 this week. Leave from 2026-12-20 to 2026-12-24.',
 'Open /me/payslips to see it. Is that right? Yes. Item 3 of 10 is done here.',
 'Multi-byte text: café, 年假 剩余 {{F1}}. Emoji 🎉 then done.\tTabs\tand spaces.',
 'Quotes "like this" and a back\\slash, then {{F2}}.\nLast line',
 '  Leading spaces.\n\nThen a gap. 42 is a number, 7 too. End.'];
const CORPUS=[...IDENTIFIERS.flatMap(id=>TEMPLATES.map(template=>template.replace('{id}',id))),...PLAIN,
 // Adversarial: label and value split by a sentence break; values that grow digit by digit; a value at the very end.
 'Your EPF no. 12345678 is set.','Your tax no.\n123456789 is set.','Account 12345. 67890 12345 678 is new.','Call 012. 3456789 later.',
 'Code 1234 5678 9012 3456 end.','Number 0123456789','Two: 0123456789 and 9876543210. Done.','ID 900101-14-5678.','x 1 2 3 4 5 6 7 8 9 0 1 2 y.',
 // Review of steps 1-2: a prefix or label parted from its digits by a line break or by joining words.
 'Your tax file is SG\n12345678 on record.','TIN: AB\n1234567 ok.','Ref D\n123456789 ok.','Ref d 123456789 ok.','Ask file-SG\n12345678 here.',
 'Done.\nPT\n12345678 next.','Number C\n12345678. Done.','Bring the le 12345678 file.','Your EPF\nno. 12345678 ok.','SOCSO\n#\nA12345678 is it.',
 'tax\nno.\n:\nAB\n1234567 done.','KWSP ahli no.: 123456789 noted.','cukai nombor\nAB 1234567 ok.','PERKESO no.\nA12345678 ok.',
 'EPF membership no.\n123456 fine.','Your TIN is set.\nThanks for asking.','Tax relief applies. 12 days remain. Done.'];

/** Every match of every identifier pattern on its own, over the whole reply. */
const matches=(reply:string)=>IDENTIFIER_PATTERNS.flatMap(([,pattern])=>[...reply.matchAll(new RegExp(pattern.source,pattern.flags.includes('g')?pattern.flags:pattern.flags+'g'))]);
/** Where the earliest identifier match starts. The released text must end at or before it. */
const protectedStart=(reply:string)=>Math.min(Number.POSITIVE_INFINITY,...matches(reply).map(match=>match.index??0));
/** JSON encodings of one final answer: key orders, pretty printing, and every non-letter escaped as \uXXXX. */
function encodings(reply:string):string[]{
 const escaped='"'+[...reply].map(char=>/[A-Za-z]/.test(char)?char:Array.from({length:char.length},(_,i)=>'\\u'+char.charCodeAt(i).toString(16).padStart(4,'0')).join('')).join('')+'"';
 return [JSON.stringify({mode:'answer',reply,slot:null}),JSON.stringify({reply,mode:'answer'}),JSON.stringify({mode:'answer',reply,slot:'x'},null,2),'{"mode":"answer","reply":'+escaped+'}'];
}
/** A seeded generator, so a failure names its chunking. */
function chunkings(text:string,seed:number,count:number):string[][]{
 let state=seed>>>0;const next=()=>{state=(state*1664525+1013904223)>>>0;return state/2**32;};
 return Array.from({length:count},()=>{const parts:string[]=[];let at=0;while(at<text.length){const size=1+Math.floor(next()*(next()<0.5?3:24));parts.push(text.slice(at,at+size));at+=size;}return parts;});
}

describe('the reply decoder',()=>{
 it('turns every prefix of every encoding, in any chunking, into a prefix of the reply',()=>{
  for(const reply of CORPUS)for(const encoded of encodings(reply)){
   expect(JSON.parse(encoded).reply).toBe(reply);
   const whole=new ReplyFieldDecoder(),one=new ReplyFieldDecoder();let byChar='';
   for(const char of encoded){byChar+=one.push(char);expect(reply.startsWith(byChar)).toBe(true);}
   expect(byChar).toBe(reply);expect(whole.push(encoded)).toBe(reply);
   for(const parts of chunkings(encoded,reply.length,3)){const decoder=new ReplyFieldDecoder();expect(parts.map(part=>decoder.push(part)).join('')).toBe(reply);}
  }
 });
 it('follows only the first top-level reply string',()=>{
  const read=(text:string)=>new ReplyFieldDecoder().push(text);
  expect(read('{"a":{"reply":"nested"},"b":["reply"],"reply":"top"}')).toBe('top');
  expect(read('{"reply":"first","reply":"second"}')).toBe('first');
  expect(read('{"re\\u0070ly":"escaped key","x":1}')).toBe('escaped key');
  expect(read('{"reply":null,"x":"no"}')).toBe('');
  expect(read('{"reply":12,"x":"no"}')).toBe('');
  expect(read('["reply","x"]')).toBe('');
  expect(read('{"reply":"\\ud83c\\udf89 \\n\\t\\"q\\" \\/ \\\\"}')).toBe('🎉 \n\t"q" / \\');
 });
 it('stops for good on anything that is not JSON',()=>{
  for(const text of ['{"reply":"a\\x"}','{"reply":"a\u0001"}','{"reply" "a"}','{"reply":"a"}}','{reply:"a"}','{"reply":"a\\u12G4"}']){
   const decoder=new ReplyFieldDecoder();decoder.push(text);expect(decoder.broken).toBe(true);expect(decoder.push('{"reply":"more"}')).toBe('');
  }
 });
});

describe('the release rule over every chunking',()=>{
 it('never releases an identifier value or an unrestored placeholder from any prefix',()=>{
  let releases=0;
  for(const reply of CORPUS){
   const limit=protectedStart(reply);
   for(let length=0;length<=reply.length;length++){
    const release=new ReplyRelease(checks),shown=release.push(reply.slice(0,length));
    expect(release.released.length,JSON.stringify({reply,length})).toBeLessThanOrEqual(limit);
    expect(reply.startsWith(release.released)).toBe(true);
    expect(shown).not.toContain('{{');expect(shown).not.toContain('}}');
    if(shown)releases++;
   }
  }
  // The rule must still release: ordinary sentences stream.
  expect(releases).toBeGreaterThan(1000);
 });
 it('holds the same bound end to end through the decoder, in seeded chunkings of every encoding, and finishes exactly',()=>{
  for(const reply of CORPUS){
   const limit=protectedStart(reply),accepted=passes(reply)?reply:null;
   for(const encoded of encodings(reply))for(const parts of [[...encoded],...chunkings(encoded,encoded.length*31+reply.length,6)]){
    let sent='';const raw:string[]=[];
    const stream=new FinalAnswerStream('final_answer',{passes,restore:text=>{raw.push(text);return restore(text);}});
    stream.event({kind:'tool_arguments',index:1,name:'lookup',fragment:'{"reply":"Not this call"}'});
    stream.event({kind:'content'});
    parts.forEach((fragment,i)=>{sent+=stream.event({kind:'tool_arguments',index:0,name:i===0?'final_answer':null,fragment});});
    const unrestored=raw.join('');
    const label=JSON.stringify({reply,encoded,parts});
    expect(unrestored.length,label).toBeLessThanOrEqual(limit);expect(reply.startsWith(unrestored),label).toBe(true);expect(sent,label).not.toContain('{{');expect(sent,label).not.toContain('}}');
    // Every piece handed to restoration holds whole placeholders only.
    for(const piece of raw)expect(piece.replace(PLACEHOLDER,''),label).not.toMatch(/\{\{|\}\}/);
    const end=stream.finish(accepted);
    if(accepted===null){expect(end).toEqual({retract:sent.length>0,text:''});continue;}
    expect(end.retract).toBe(false);expect(sent+end.text).toBe(restore(reply));
   }
  }
 });
});

describe('what the rule holds back',()=>{
 const held=(token:string)=>/[0-9]/.test(token)||IDENTIFIER_LEADS.prefix.test(token)||IDENTIFIER_LEADS.label.test(token);
 it('starts every match that reaches its digits across whitespace in a held token, and crosses only joining or held ones',()=>{
  let crossing=0;
  for(const reply of CORPUS)for(const match of matches(reply)){
   const digit=match[0].search(/[0-9]/);if(digit<0||!/\s/.test(match[0].slice(0,digit)))continue;crossing++;
   const start=match.index??0,tokenStart=reply.slice(0,start).search(/\S*$/),before=reply.slice(tokenStart,start+digit);
   const tokens=before.split(/\s+/).filter(Boolean),first=reply.slice(tokenStart).match(/^\S+/)![0];
   expect(held(first),JSON.stringify({reply,match:match[0]})).toBe(true);
   for(const token of tokens.slice(1))expect(held(token)||IDENTIFIER_LEADS.joining.test(token),JSON.stringify({reply,token})).toBe(true);
  }
  expect(crossing).toBeGreaterThan(30);
 });
 it('shows none of a prefix or label parted from its digits',()=>{
  const shown=(text:string)=>new ReplyRelease(checks).push(text);
  expect(shown('Your tax file is SG\n')).toBe('');expect(shown('Ref D\n')).toBe('');expect(shown('Fine. TIN: AB\n')).toBe('Fine. ');
  expect(shown('Your EPF no. ')).toBe('');expect(shown('Thanks.\nPT\n')).toBe('Thanks.\n');
  // Once a later word shows no value can follow, the sentence goes.
  expect(shown('Your TIN is set.\nThanks for asking. ')).toBe('Your TIN is set.\nThanks for asking. ');
  // A bare line break counts once the next token, indented or not, is complete and has no digit.
  expect(shown('Items\n  first one\n  second\n')).toBe('Items\n  first one\n');expect(shown('Items\n  4 left')).toBe('');
 });
});

describe('following the final-answer call',()=>{
 it('never follows a call first seen without its name, even when a later fragment names it',()=>{
  const stream=new FinalAnswerStream('final_answer',checks);let sent='';
  sent+=stream.event({kind:'tool_arguments',index:0,name:null,fragment:'{"note":'});
  sent+=stream.event({kind:'tool_arguments',index:0,name:'final_answer',fragment:'{"reply":"Internal note. "},"reply":"Real."}'});
  expect(sent).toBe('');
  sent+=stream.event({kind:'tool_arguments',index:1,name:'final_answer',fragment:'{"reply":"Real answer. Done'});
  expect(sent).toBe('Real answer. ');
 });
 it('follows only the first call named on its first fragment',()=>{
  const stream=new FinalAnswerStream('final_answer',checks);let sent='';
  sent+=stream.event({kind:'tool_arguments',index:0,name:'lookup',fragment:'{"reply":"Lookup. x'});
  sent+=stream.event({kind:'tool_arguments',index:2,name:'final_answer',fragment:'{"reply":"First. x'});
  sent+=stream.event({kind:'tool_arguments',index:3,name:'final_answer',fragment:'{"reply":"Second. x'});
  sent+=stream.event({kind:'tool_arguments',index:2,name:null,fragment:' and more. y'});
  expect(sent).toBe('First. x and more. ');
 });
});

describe('ending an attempt',()=>{
 const streamed=(text:string)=>{const release=new ReplyRelease(checks);const shown=release.push(text);return {release,shown};};
 it('completes with the rest when the accepted reply starts with what was shown',()=>{
  const {release,shown}=streamed('You have {{F1}} left. Ask');expect(shown).toBe('You have 12.5 days left. ');
  expect(release.finish('You have {{F1}} left. Ask {{T1}}.')).toEqual({retract:false,text:'Ask Aina binti Hassan.'});
 });
 it('retracts what was shown when the accepted reply differs, when nothing was accepted, or when it holds an identifier',()=>{
  expect(streamed('First answer. More').release.finish('A different answer.')).toEqual({retract:true,text:'A different answer.'});
  expect(streamed('First answer. More').release.finish(null)).toEqual({retract:true,text:''});
  expect(streamed('First answer. More').release.finish('First answer. Call 012-345 6789.')).toEqual({retract:true,text:''});
  expect(streamed('Nothing shown yet').release.finish(null)).toEqual({retract:false,text:''});
 });
 it('stops releasing, and says why, after a check fails or an identifier appears',()=>{
  const link=streamed('Open /admin/secret now. Then');expect(link.shown).toBe('');expect(link.release.stopped).toBe('check');
  expect(link.release.push(' more. And more. ')).toBe('');
  const claim=streamed('I have submitted it for you. Then');expect(claim.shown).toBe('');expect(claim.release.stopped).toBe('check');
  const value=streamed('Fine. Mail aina.binti@example.com later. ');expect(value.shown).toBe('');expect(value.release.stopped).toBe('identifier');
 });
 it('waits on a blank start instead of failing it',()=>{
  const {release,shown}=streamed('\n\n');expect(shown).toBe('');expect(release.stopped).toBeNull();
  expect(release.push('Hello there. ')).toBe('\n\nHello there. ');
 });
 it('uses the checks\' own sentence split',()=>{
  expect('One. Two!\nThree? Four'.split(SENTENCE_BREAK)).toEqual(['One.','Two!','Three?','Four']);
  expect(screenIdentifiers('nothing here').count).toBe(0);
 });
});
