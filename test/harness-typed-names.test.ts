/** AI-native S6a (spec v32; ADR-0169 addendum of 14 December 2026) — names in the person's own words leave as text
 * placeholders, and come back for that person in the reply.
 *
 * Two layers, both on fictional names with independent expected text:
 *  - the step alone (core/harness/typed-names.ts): what each typed sentence becomes, in English and Malay, with the
 *    ambiguity rule in both directions, the declared gaps pinned as they behave today, and the accepted
 *    over-replacement of a company name and an unusual leave type;
 *  - a whole turn (core/harness/runner.ts) with a scripted model and fictional tools: the bytes sent to the model, the
 *    history and memory of a later turn, what a tool returns, what a tool is run with, the reply the person sees,
 *    the trace, and the failure path. No database, no provider. */
import {readFileSync} from 'node:fs';
import {afterEach,describe,expect,it,vi} from 'vitest';
import type {SessionContext} from '../db/client';
import {HARNESS_SPEC} from '../core/harness/spec';
import {HARNESS_TEST_ONLY,runTurn,type TurnOptions} from '../core/harness/runner';
import {InMemoryTaskMemoryStore,emptyMemory,memoryNote} from '../core/harness/memory';
import {DisclosureLedger} from '../core/harness/disclosure';
import {restoreFigures} from '../core/harness/restore';
import {storedTrace} from '../core/harness/trace-persistence';
import {TypedNameFailure,TypedNames,findTypedNames,mapStrings,typedNameKey} from '../core/harness/typed-names';
import type {ToolRun} from '../core/harness/tools';
import {gateTurn} from '../lib/product-context/request-gate';
import {ASSISTANT_COMPLEX_BASELINE,ASSISTANT_PARITY_ACTIONS,ASSISTANT_PRODUCTION_BASELINE} from './assistant-production-baseline-corpus';
import {FICTIONAL,fakeTools} from './harness-ratchet/fake-tools';
import {scriptedModel,type ScriptStep} from './harness-ratchet/scripted-model';

const employee:SessionContext={tenantId:'00000000-0000-4000-8000-0000000000aa',userId:'00000000-0000-4000-8000-0000000000bb',personId:'00000000-0000-4000-8000-0000000000cc',
 roles:['employee'],grants:[{role:'employee',companyId:null}]};
const hrAdmin:SessionContext={tenantId:employee.tenantId,userId:'00000000-0000-4000-8000-0000000000ad',roles:['hr_admin'],grants:[{role:'hr_admin',companyId:null}]};
const SCOPE={companyId:'00000000-0000-4000-8000-0000000000dd',locale:'en'};
const CONVERSATION='conversation-names';
const LABEL='Message from the signed-in person to the HR assistant:';
const SOURCE='@person-words';
const FAILURE_REPLY='I could not prepare that message safely just now, so nothing was sent. Please try again in a moment, or open the page in the product where this is shown.';
const UNSENT='[The person\'s message could not be prepared safely; it was not sent.]';
// The system text names today: pinned, so a month in it is never one of the fixtures' words.
const NOVEMBER=()=>new Date('2026-11-02T04:00:00Z');
afterEach(()=>{vi.restoreAllMocks();});

type Row=Readonly<{typed:string;sent:string;names:readonly string[]}>;
const row=(typed:string,sent:string,...names:string[]):Row=>({typed,sent,names});
const unchanged=(typed:string):Row=>({typed,sent:typed,names:[]});

/** What one typed text becomes, with its own ledger, and the names taken out of it in the order they were met. */
function leaves(text:string){
 const ledger=new DisclosureLedger('caller'),typed=new TypedNames((surface,part)=>ledger.typedName(surface,part));
 const prepared=typed.prepare({question:text,goal:null,note:null,history:[]});
 return{text:prepared.question,names:[...ledger.texts.values()].map(entry=>entry.value),counts:prepared.counts,ledger};
}
const escaped=(text:string)=>text.replace(/[.*+?^${}()|[\]\\\/]/g,'\\$&');
/** True when `name` stands in `bytes` as words of its own (so "Lim" is not found in "Limit"). */
const mentions=(bytes:string,name:string)=>new RegExp('(?<![\\p{L}\\p{N}])'+escaped(name)+'(?![\\p{L}\\p{N}])','u').test(bytes);

// One name per placeholder in each row, so a row's name count is also the number of replacements in the trace.
const ENGLISH:readonly Row[]=[
 row('Aisyah is on medical leave, who covers her?','{{T1}} is on medical leave, who covers her?','Aisyah'),
 row('Is Tan Mei Ling on leave next week?','Is {{T1}} on leave next week?','Tan Mei Ling'),
 row('Ask Kavitha a/p Subramaniam to approve my claim','Ask {{T1}} to approve my claim','Kavitha a/p Subramaniam'),
 row('when is zulkifli back from leave','when is {{T1}} back from leave','zulkifli'),
 row('Remind Dr Lim about my appraisal','Remind Dr {{T1}} about my appraisal','Lim'),
 row('Please tell Thineswaran that I will be late tomorrow','Please tell {{T1}} that I will be late tomorrow','Thineswaran'),
 row('Thineswaran is covering my shift on Friday','{{T1}} is covering my shift on Friday','Thineswaran'),
 row('Thineswaran, please approve my leave for next Tuesday','{{T1}}, please approve my leave for next Tuesday','Thineswaran'),
 row('What is Priya\'s leave balance?','What is {{T1}}\'s leave balance?','Priya'),
 row('Can Faizal and Kavitha swap shifts next Monday?','Can {{T1}} and {{T2}} swap shifts next Monday?','Faizal','Kavitha'),
 row('I am covering for Siti Aminah binti Harun next week','I am covering for {{T1}} next week','Siti Aminah binti Harun'),
 row('Is Mr Ong Kah Seng in the office today?','Is Mr {{T1}} in the office today?','Ong Kah Seng'),
 row('Did S. Rajan approve my claim?','Did {{T1}} approve my claim?','S. Rajan'),
 row('IS AISYAH ON LEAVE TODAY','IS {{T1}} ON LEAVE TODAY','AISYAH'),
 row('IS THINESWARAN ON LEAVE TODAY','IS {{T1}} ON LEAVE TODAY','THINESWARAN'),
 row('Please cc Kak Yati and Zul on the roster','Please cc Kak {{T1}} and {{T2}} on the roster','Yati','Zul'),
 // The caller's own name is a name like any other: the step does not know who is asking.
 row('Hi, I am Aisyah and I need my payslip','Hi, I am {{T1}} and I need my payslip','Aisyah'),
 // Nobody of this name exists anywhere: it is replaced exactly like a colleague's.
 row('Is Zorblatt Quixley on leave?','Is {{T1}} on leave?','Zorblatt Quixley'),
 // A nickname on neither list, found from how it is used.
 row('Epul said my claim was rejected, is that right?','{{T1}} said my claim was rejected, is that right?','Epul'),
 row('ask epul whether my roster changed','ask {{T1}} whether my roster changed','epul'),
 row('epul\'s shift clashes with mine tomorrow','{{T1}}\'s shift clashes with mine tomorrow','epul'),
 row('is epul on leave today?','is {{T1}} on leave today?','epul'),
];
const MALAY:readonly Row[]=[
 row('Adakah Siti binti Harun cuti esok?','Adakah {{T1}} cuti esok?','Siti binti Harun'),
 row('Bolehkah saya tahu baki cuti Muthu a/l Raman?','Bolehkah saya tahu baki cuti {{T1}}?','Muthu a/l Raman'),
 row('Tolong semak tuntutan Puan Rohani.','Tolong semak tuntutan Puan {{T1}}.','Rohani'),
 row('Encik Farid sudah luluskan cuti saya?','Encik {{T1}} sudah luluskan cuti saya?','Farid'),
 row('Siapa ganti Nurul Izzati minggu depan?','Siapa ganti {{T1}} minggu depan?','Nurul Izzati'),
 row('ahmad bin ismail dah clock in ke belum?','{{T1}} dah clock in ke belum?','ahmad bin ismail'),
 row('Kak Yati kata Zul cuti sakit hari ini','Kak {{T1}} kata {{T2}} cuti sakit hari ini','Yati','Zul'),
 row('Mei cuti sakit hari ini, siapa ganti dia?','{{T1}} cuti sakit hari ini, siapa ganti dia?','Mei'),
 row('Saya ganti Thineswaran a/l Subramaniam minggu ini','Saya ganti {{T1}} minggu ini','Thineswaran a/l Subramaniam'),
 row('Tolong beritahu Cik Suhaila saya lewat sikit','Tolong beritahu Cik {{T1}} saya lewat sikit','Suhaila'),
];
// The ambiguity rule, both directions: a word that is a name and an ordinary word or month.
const AMBIGUOUS:readonly Row[]=[
 unchanged('Can I take leave in May?'),
 row('May is on medical leave, who covers her?','{{T1}} is on medical leave, who covers her?','May'),
 row('Is May on leave today?','Is {{T1}} on leave today?','May'),
 unchanged('My leave starts on 15 May and ends on 3rd June.'),
 unchanged('How many public holidays are there in May 2027?'),
 unchanged('Is the office open on May Day?'),
 row('May Tan is on leave','{{T1}} is on leave','May Tan'),
 row('May Aisyah take leave on Friday?','May {{T1}} take leave on Friday?','Aisyah'),
 row('Sunny is covering for me','{{T1}} is covering for me','Sunny'),
 unchanged('It was sunny so I walked to the office'),
 unchanged('Will I get a bonus this year?'),
 row('Will Aisyah get a bonus this year?','Will {{T1}} get a bonus this year?','Aisyah'),
 unchanged('Mark my attendance for today'),
 row('Mark is my supervisor','{{T1}} is my supervisor','Mark'),
 row('Rose\'s claim is still pending','{{T1}}\'s claim is still pending','Rose'),
 unchanged('The price rose again'),
 row('Puan Rose approved it yesterday','Puan {{T1}} approved it yesterday','Rose'),
 unchanged('I will apply leave for Hari Raya'),
 row('Please ask Hari to call me','Please ask {{T1}} to call me','Hari'),
 unchanged('Who approved the Long Service Award?'),
 unchanged('Grace period for claims is 30 days'),
 unchanged('Bolehkah saya ambil cuti pada bulan Mei?'),
 unchanged('Saya nak mohon cuti tahunan pada 15 Mei'),
];
// Everyday HR sentences that name nobody: nothing changes.
const NOBODY:readonly Row[]=[
 unchanged('How much annual leave do I have left?'),
 unchanged('Can you show my EPF and SOCSO contributions for October?'),
 // "A/L" is annual leave here, not the name marker; "anak" is a child.
 unchanged('I want to apply A/L tomorrow and E/L on Friday'),
 unchanged('cuti sebab anak saya masuk wad'),
 unchanged('What is the company policy on Hospitalisation Leave and Maternity Leave?'),
 unchanged('Selamat pagi, saya nak tanya pasal Cuti Tahunan dan Cuti Sakit'),
 unchanged('Is the KL office closed on Monday?'),
 unchanged('Good morning, may I know when is payday?'),
 unchanged('I miss lunchtime briefings since I moved to night shift'),
 unchanged('My manager approved it but HR has not processed my claim'),
 unchanged('Kenapa gaji bulan ini kurang daripada bulan lepas?'),
 unchanged('Unfortunately, I cannot attend the training next week'),
 // The harness's own marks are never read as words.
 unchanged('The harness markers [email removed], {{F1}}, {{T7}}, ref-3 and [withheld] are left as they are'),
];
// Declared gaps (ADR-0169 addendum, PR body): pinned as they behave TODAY, so each stays visible. A row here is a
// name that still leaves; closing a gap means changing its row.
const GAPS:readonly Row[]=[
 // A lower-case name on neither list, outside a person frame.
 unchanged('leave balance for thineswaran please'),
 // A name that is also an ordinary word, in lower case: "low" stays, the rest goes.
 row('low wei jie is on leave today','low {{T1}} is on leave today','wei jie'),
 unchanged('puan rose approved my claim'),
 // A name word that is an ordinary word and is not on the name list at all: it stays, in any letter case.
 row('Tan Kok How is on leave today','{{T1}} How is on leave today','Tan Kok'),
 // A month-named person with no "ask" or "on leave" cue.
 unchanged('Is June covering the front desk?'),
 // A name not written in Latin letters.
 unchanged('Adakah 陈美玲 cuti esok?'),
 // A short name all in capitals on neither list is read as an abbreviation.
 unchanged('ZAIM is on leave this week'),
 // The first word of a sentence, on neither list, with nothing after it that shows a person.
 unchanged('Thineswaran here, checking my leave balance'),
];
// Accepted over-replacement: a capitalised word on neither list that is not a person.
const OVER:readonly Row[]=[
 row('Does Rekaan Teguh Sdn Bhd give a bonus in December?','Does {{T1}} Sdn Bhd give a bonus in December?','Rekaan Teguh'),
 row('How many days of Sabbatical Leave do I have?','How many days of {{T1}} Leave do I have?','Sabbatical'),
];
const LEAKAGE:readonly Row[]=[...ENGLISH,...MALAY];

describe('the typed-name step alone',()=>{
 it('reads text and nothing else: its only import is the harness spec, and it takes no session',()=>{
  const source=readFileSync('core/harness/typed-names.ts','utf8');
  expect([...source.matchAll(/(?:from\s*|import\s*\(\s*)['"]([^'"]+)['"]/g)].map(match=>match[1])).toEqual(['./spec']);
  expect(findTypedNames.length).toBe(1);expect(TypedNames.length).toBe(1);
  expect(HARNESS_SPEC.typedNames).toMatchObject({rule:1,source:SOURCE,maxChars:200_000});
 });
 it.each(ENGLISH)('English: $typed',({typed,sent,names})=>{const out=leaves(typed);expect(out.text).toBe(sent);expect(out.names).toEqual(names);});
 it.each(MALAY)('Malay: $typed',({typed,sent,names})=>{const out=leaves(typed);expect(out.text).toBe(sent);expect(out.names).toEqual(names);});
 it.each(AMBIGUOUS)('a word that is also a name: $typed',({typed,sent,names})=>{const out=leaves(typed);expect(out.text).toBe(sent);expect(out.names).toEqual(names);});
 it.each(NOBODY)('names nobody: $typed',({typed,sent,names})=>{const out=leaves(typed);expect(out.text).toBe(sent);expect(out.names).toEqual(names);});
 it.each(GAPS)('declared gap, today\'s behaviour: $typed',({typed,sent,names})=>{const out=leaves(typed);expect(out.text).toBe(sent);expect(out.names).toEqual(names);});
 it.each(OVER)('accepted over-replacement: $typed',({typed,sent,names})=>{const out=leaves(typed);expect(out.text).toBe(sent);expect(out.names).toEqual(names);});
 it('has a table of realistic sentences in both languages, each naming someone',()=>{
  expect(ENGLISH.length).toBeGreaterThanOrEqual(20);expect(MALAY.length).toBeGreaterThanOrEqual(10);
  for(const entry of LEAKAGE){expect(entry.names.length,entry.typed).toBeGreaterThan(0);for(const name of entry.names)expect(entry.sent,entry.typed).not.toContain(name);}
 });
 it('leaves a corpus of realistic questions as typed, apart from the one fictional person some of them name',()=>{
  // The production-fidelity baseline was written for another purpose, so it measures over-replacement independently.
  const questions=[...ASSISTANT_PRODUCTION_BASELINE,...ASSISTANT_COMPLEX_BASELINE,...ASSISTANT_PARITY_ACTIONS].flatMap(conversation=>conversation.turns.map(turn=>turn.question));
  expect(questions.length).toBeGreaterThanOrEqual(70);
  expect(questions.filter(question=>question.includes('Siti Fictional')).length).toBeGreaterThanOrEqual(7);
  for(const question of questions){const out=leaves(question),named=question.includes('Siti Fictional');
   expect(out.text,question).toBe(question.split('Siti Fictional').join('{{T1}}'));
   expect(out.names,question).toEqual(named?['Siti Fictional']:[]);}
 });
 it('gives one name one placeholder, whatever its letter case or spacing, and finds it again where nothing else would',()=>{
  expect(typedNameKey('  SITI   Binti\tHarun ')).toBe('siti binti harun');
  const repeated=leaves('Aisyah asked me to cover. Is aisyah back on Monday? AISYAH said yes.');
  expect(repeated.text).toBe('{{T1}} asked me to cover. Is {{T1}} back on Monday? {{T1}} said yes.');expect(repeated.names).toEqual(['Aisyah']);
  expect(repeated.counts).toEqual({question:3,history:0,memory:0});
  // The second sentence alone is a declared gap (GAPS); here the first sentence found the name, so it is replaced too.
  const carried=leaves('Thineswaran is on leave. leave balance for thineswaran please');
  expect(carried.text).toBe('{{T1}} is on leave. leave balance for {{T1}} please');expect(carried.names).toEqual(['Thineswaran']);
  // A word of a longer name is found on its own later, as a name of its own.
  const part=leaves('Zorblatt Quixley is my buddy. thanks quixley');
  expect(part.text).toBe('{{T1}} is my buddy. thanks {{T2}}');expect(part.names).toEqual(['Zorblatt Quixley','quixley']);
 });
 it('replaces the same name across the question, the goal, the memory note and the history in one pass',()=>{
  const ledger=new DisclosureLedger('caller'),typed=new TypedNames((surface,part)=>ledger.typedName(surface,part));
  const prepared=typed.prepare({question:'is she back?',goal:'Ask Aisyah binti Rahman to cover my shift',note:'Choices the person made: {"cover":"aisyah binti rahman"}',
   history:['Aisyah binti Rahman is covering my shift','Noted.','who is rahman reporting to']});
  expect(prepared).toEqual({question:'is she back?',goal:'Ask {{T1}} to cover my shift',note:'Choices the person made: {"cover":"{{T1}}"}',
   history:['{{T1}} is covering my shift','Noted.','who is {{T2}} reporting to'],counts:{question:0,memory:2,history:2}});
  expect([...ledger.texts.entries()]).toEqual([['{{T1}}',{value:'Aisyah binti Rahman',tool:SOURCE,path:'memory',callerKey:'caller'}],['{{T2}}',{value:'rahman',tool:SOURCE,path:'history',callerKey:'caller'}]]);
 });
 it('leaves the harness\'s own wording alone: the memory note and every history marker',()=>{
  const note=memoryNote({...emptyMemory(employee,CONVERSATION,NOVEMBER()),selections:{leave_type:'Annual Leave'},pendingQuestion:'leave_type'});
  expect(note).toBe('Task memory (advisory; records must still be read again): Choices the person made: {"leave_type":"Annual Leave"} You last asked the person to choose: leave_type.');
  const fixed=[String(note),HARNESS_SPEC.history.text,HARNESS_SPEC.history.figure.replace('{band}','under 100'),HARNESS_SPEC.history.routedQuestion,HARNESS_SPEC.history.refusedQuestion,
   HARNESS_SPEC.history.overrideQuestion,HARNESS_SPEC.typedNames.unsentQuestion,HARNESS_SPEC.replyChecks.unavailableFigure];
  expect(fixed).toHaveLength(8);
  for(const text of fixed){const out=leaves(text);expect(out.text,text).toBe(text);expect(out.names,text).toEqual([]);}
 });
 it('keeps a typed name\'s placeholder in the ledger: a tool value of that name gets it too, and only the caller gets it back',()=>{
  const ledger=new DisclosureLedger('caller');
  expect(ledger.typedName('Aisyah binti Rahman','question')).toBe('{{T1}}');expect(ledger.typedName('AISYAH  BINTI RAHMAN','history')).toBe('{{T1}}');
  // The semantic-model disclosure withholds a colleague's name through text(): the same person, the same placeholder.
  expect(ledger.text('aisyah binti rahman','who_is_away','people[0].personName')).toBe('{{T1}}');
  expect(ledger.text('Medical Leave','who_is_away','people[0].absences[0].leaveType')).toBe('{{T2}}');
  expect([...ledger.texts.values()].map(entry=>[entry.value,entry.tool])).toEqual([['Aisyah binti Rahman',SOURCE],['Medical Leave','who_is_away']]);
  // Tool arguments: only a typed name goes back to words. A tool's own placeholder and an unknown one stay.
  expect(ledger.typedText('cover for {{T1}}, type {{T2}}, also {{T9}} and {{F1}}')).toBe('cover for Aisyah binti Rahman, type {{T2}}, also {{T9}} and {{F1}}');
  expect(mapStrings({a:['{{T1}}',3,null],b:{c:'x {{T1}}'}},text=>ledger.typedText(text))).toEqual({a:['Aisyah binti Rahman',3,null],b:{c:'x Aisyah binti Rahman'}});
  expect(restoreFigures('{{T1}} is away.',ledger,'caller',new Set([SOURCE]))).toEqual({reply:'Aisyah binti Rahman is away.',restored:1,refused:[]});
  expect(restoreFigures('{{T1}} is away.',ledger,'someone-else',new Set([SOURCE]))).toEqual({reply:'(figure not available) is away.',restored:0,refused:[{placeholder:'{{T1}}',reason:'other_caller'}]});
 });
 it('refuses text over the spec\'s bound instead of reading part of it',()=>{
  const typed=new TypedNames(()=>'{{T1}}'),over='a '.repeat(100_001);
  expect(over.length).toBe(200_002);
  expect(()=>typed.prepare({question:over,goal:null,note:null,history:[]})).toThrow(TypedNameFailure);
  expect(()=>typed.prepare({question:'Aisyah',goal:'a '.repeat(50_000),note:null,history:['a '.repeat(50_000)]})).toThrow(TypedNameFailure);
  expect(typed.prepare({question:'a '.repeat(100_000),goal:null,note:null,history:[]}).counts).toEqual({question:0,history:0,memory:0});
 });
});

type Outputs=Partial<Record<string,(input:Record<string,unknown>)=>ToolRun>>;
async function turn(question:string,script:readonly ScriptStep[]=[{final:{reply:'Ok.'}}],extra:Partial<TurnOptions>&{outputs?:Outputs;poisonLeaveType?:string}={}){
 const {outputs,poisonLeaveType,...options}=extra;
 const {provider,dispatched}=fakeTools({outputs,poisonLeaveType}),model=scriptedModel(script),memory=options.memory??new InMemoryTaskMemoryStore();
 const result=await runTurn({enabled:HARNESS_TEST_ONLY,ctx:employee,conversationId:CONVERSATION,question,scope:SCOPE,model,memory,tools:provider,clock:NOVEMBER,...options});
 return{result,model,dispatched,memory};
}
const sentBytes=(model:ReturnType<typeof scriptedModel>)=>JSON.stringify(model.requests.map(request=>request.messages));
const toolMessages=(model:ReturnType<typeof scriptedModel>,request:number)=>model.requests[request].messages.filter(message=>message.role==='tool').map(message=>String(message.content));
const away=(personName:string,inScope:boolean):ToolRun=>({ok:true,...(inScope?{namesInScope:new Set([FICTIONAL.otherEmployment])}:{}),content:{ok:true,from:'2026-11-02',to:'2026-11-08',
 people:[{personName,employeeCode:'FX-0007',employmentIds:[FICTIONAL.otherEmployment],absences:[{leaveType:'Annual Leave',status:'approved',startDate:'2026-11-05',endDate:'2026-11-06',days:2}]}]}});

describe('a turn: what is sent to the model',()=>{
 it.each(LEAKAGE)('sends no name: $typed',async({typed,sent,names})=>{
  const {model,result}=await turn(typed);
  expect(model.requests).toHaveLength(1);
  expect(model.requests[0].messages.at(-1)).toEqual({role:'user',content:LABEL+'\n'+sent});
  const bytes=sentBytes(model);for(const name of names)expect(mentions(bytes,name),name).toBe(false);
  // The model is told what a placeholder is only on a turn that has one.
  expect(String(model.requests[0].messages[0].content)).toContain(HARNESS_SPEC.typedNames.note);
  expect(result.trace.screening.names).toEqual({question:names.length,history:0,memory:0,tools:0,failed:false});
  expect(result.personTurn[0]).toEqual({role:'user',content:typed});
 });
 it('sends everyday words unchanged, with no note about placeholders',async()=>{
  for(const {typed} of [...NOBODY,unchanged('Can I take leave in May?')]){
   const {model,result}=await turn(typed);
   expect(model.requests[0].messages.at(-1),typed).toEqual({role:'user',content:LABEL+'\n'+typed});
   expect(String(model.requests[0].messages[0].content),typed).not.toContain(HARNESS_SPEC.typedNames.note);
   expect(result.trace.screening.names,typed).toEqual({question:0,history:0,memory:0,tools:0,failed:false});
  }
 });
 it('restores the name for the person who typed it, and keeps it out of the model-side reply',async()=>{
  const question='Aisyah is on medical leave, who covers her?';
  const {result,model}=await turn(question,[{final:{reply:'I cannot see who covers {{T1}}.'}}]);
  expect(model.requests[0].messages.at(-1)).toEqual({role:'user',content:LABEL+'\n{{T1}} is on medical leave, who covers her?'});
  expect(result.reply).toBe('I cannot see who covers Aisyah.');
  expect(result.personTurn).toEqual([{role:'user',content:question},{role:'assistant',content:'I cannot see who covers Aisyah.'}]);
  expect(result.modelTurn[1]).toEqual({role:'assistant',content:'I cannot see who covers [withheld].',side:'model'});
  expect(result.trace.restoration).toEqual({restored:1,refused:[]});
  // The trace and the stored outcome record carry counts, never the name.
  expect(storedTrace(result.trace)).toMatchObject({screening:{question:0,history:0,memory:0,tools:0,kinds:[],names:{question:1,history:0,memory:0,tools:0,failed:false}}});
  expect(JSON.stringify([result.trace,storedTrace(result.trace)])).not.toContain('Aisyah');
 });
 it('replaces the same words whoever asks, and whether or not such a person exists',async()=>{
  const seen:string[]=[];
  const asked=[['Is Aisyah Rahman on leave next week?','I cannot show whether Aisyah Rahman is on leave.'],['Is Zorblatt Quixley on leave next week?','I cannot show whether Zorblatt Quixley is on leave.']] as const;
  for(const ctx of [employee,hrAdmin])for(const [question,shown] of asked){
   const {model,result}=await turn(question,[{final:{reply:'I cannot show whether {{T1}} is on leave.'}}],{ctx});
   expect(model.requests,question).toHaveLength(1);seen.push(String(model.requests[0].messages.at(-1)!.content));
   expect(sentBytes(model),question).not.toMatch(/aisyah|rahman|zorblatt|quixley/i);
   expect(result.reply,question).toBe(shown);
   expect(result.trace.screening.names,question).toEqual({question:1,history:0,memory:0,tools:0,failed:false});
  }
  // Four turns, two callers, a likely name and a made-up one: the model received the same words each time.
  expect(seen).toEqual(Array(4).fill(LABEL+'\nIs {{T1}} on leave next week?'));
 });
 it('leaves the pre-read gate as it was: it reads the words as typed, before the names are replaced',async()=>{
  expect(HARNESS_SPEC.gateRevision).toBe(4);
  expect(gateTurn('Aisyah is on medical leave, who covers her?')).toEqual({privateReads:true,actions:true});
  expect(gateTurn('What is Priya\'s leave balance?')).toEqual({privateReads:false,actions:true,reason:'other_person'});
  const {result,model}=await turn('What is Priya\'s leave balance?',[{final:{reply:'I cannot show {{T1}}\'s records.'}}]);
  expect(result.trace.gate).toEqual({privateReads:false,actions:true,reason:'other_person'});
  expect(model.requests[0].messages.at(-1)).toEqual({role:'user',content:LABEL+'\nWhat is {{T1}}\'s leave balance?'});
  expect(result.trace.offered).not.toContain('who_is_away');expect(result.reply).toBe('I cannot show Priya\'s records.');
 });
});

describe('a turn: history and memory',()=>{
 it('stores the words as typed and replaces the name again each time they are sent, with one placeholder for goal and history',async()=>{
  const memory=new InMemoryTaskMemoryStore(),question='Aisyah binti Rahman is covering my shift, how much leave do I have?';
  const first=await turn(question,[{final:{reply:'You have some days, and {{T1}} is covering.'}}],{memory});
  expect(first.model.requests[0].messages.at(-1)).toEqual({role:'user',content:LABEL+'\n{{T1}} is covering my shift, how much leave do I have?'});
  expect(first.result.reply).toBe('You have some days, and Aisyah binti Rahman is covering.');
  // A placeholder means nothing outside the turn that issued it, so what is kept for later turns is the words.
  expect(first.result.modelTurn).toEqual([{role:'user',content:question,side:'model'},{role:'assistant',content:'You have some days, and [withheld] is covering.',side:'model'}]);
  expect((await memory.load(employee.tenantId,employee.userId!,CONVERSATION))?.goal).toBe(question);
  const second=await turn('and is she back on Monday?',[{final:{reply:'I cannot see when {{T1}} is back.'}}],{memory,history:first.result.modelTurn});
  const messages=second.model.requests[0].messages;
  expect(messages).toHaveLength(4);
  expect(messages[1]).toEqual({role:'user',content:'{{T1}} is covering my shift, how much leave do I have?'});
  expect(messages[2]).toEqual({role:'assistant',content:'You have some days, and [withheld] is covering.'});
  expect(String(messages[3].content)).toMatch(/<<untrusted-data tool="conversation_goal" nonce="[^"]+">>\n\{"goal":"\{\{T1\}\} is covering my shift, how much leave do I have\?"\}\n<<end-untrusted-data[^\n]*\n\nMessage from the signed-in person to the HR assistant:\nand is she back on Monday\?$/);
  expect(String(messages[0].content)).toContain(HARNESS_SPEC.typedNames.note);
  for(const sentModel of [first.model,second.model])expect(sentBytes(sentModel)).not.toMatch(/aisyah|rahman/i);
  expect(second.result.reply).toBe('I cannot see when Aisyah binti Rahman is back.');
  expect(second.result.trace.screening.names).toEqual({question:0,history:1,memory:1,tools:0,failed:false});
 });
 it('replaces a name in the task memory: the goal fence and the note of choices',async()=>{
  const memory=new InMemoryTaskMemoryStore();
  await memory.save({...emptyMemory(employee,CONVERSATION,NOVEMBER()),goal:'Ask Aisyah binti Rahman to cover my shift',selections:{cover:'Aisyah binti Rahman'},turns:1});
  const {model,result}=await turn('who did I pick?',[{final:{reply:'You picked {{T1}}.'}}],{memory});
  expect(String(model.requests[0].messages[0].content)).toContain('Choices the person made: {"cover":"{{T1}}"}');
  expect(String(model.requests[0].messages.at(-1)!.content)).toContain('{"goal":"Ask {{T1}} to cover my shift"}');
  expect(sentBytes(model)).not.toMatch(/aisyah|rahman/i);
  expect(result.reply).toBe('You picked Aisyah binti Rahman.');
  expect(result.trace.screening.names).toEqual({question:0,history:0,memory:2,tools:0,failed:false});
 });
});

describe('a turn: tools',()=>{
 const question='I am covering for Aisyah binti Rahman, when is she back?';
 const script:readonly ScriptStep[]=[{calls:[{name:'who_is_away',args:{from:'2026-11-02',to:'2026-11-08'}}]},{final:{reply:'{{T1}} is away this week.'}}];
 it('gives a colleague the tool may not name the placeholder their typed name already has',async()=>{
  const {result,model,dispatched}=await turn(question,script,{outputs:{who_is_away:()=>away('Aisyah binti Rahman',false)}});
  expect(model.requests[0].messages.at(-1)).toEqual({role:'user',content:LABEL+'\nI am covering for {{T1}}, when is she back?'});
  expect(dispatched).toEqual([{tool:'who_is_away',input:{from:'2026-11-02',to:'2026-11-08'}}]);
  const returned=toolMessages(model,1);expect(returned).toHaveLength(1);expect(returned[0]).toContain('"personName":"{{T1}}"');
  expect(sentBytes(model)).not.toMatch(/aisyah|rahman/i);
  expect(result.reply).toBe('Aisyah binti Rahman is away this week.');
  // The semantic-model disclosure withheld it into the same placeholder, so this step had nothing left to replace.
  expect(result.trace.screening.names).toEqual({question:1,history:0,memory:0,tools:0,failed:false});
 });
 it('does the same when the tool may name that colleague to this caller',async()=>{
  const {result,model}=await turn(question,script,{outputs:{who_is_away:()=>away('Aisyah binti Rahman',true)}});
  const returned=toolMessages(model,1);expect(returned).toHaveLength(1);expect(returned[0]).toContain('"personName":"{{T1}}"');
  expect(sentBytes(model)).not.toMatch(/aisyah|rahman/i);
  expect(result.reply).toBe('Aisyah binti Rahman is away this week.');
  expect(result.trace.screening.names).toEqual({question:1,history:0,memory:0,tools:1,failed:false});
 });
 it('runs a tool with the name the person typed, never with a placeholder',async()=>{
  const {model,dispatched,result}=await turn('Aisyah binti Rahman will cover for me, please apply my leave',[
   {calls:[{name:'product_guidance',args:{query:'cover arrangements with {{T1}}'}}]},
   {calls:[{name:'suggest_action',args:{action:'leave.apply',details:{reason:'{{T1}} covers me',other:'{{T9}} and {{F1}} stay'}}}]},
   {final:{reply:'{{T1}} is noted as your cover.'}}]);
  expect(model.requests[0].messages.at(-1)).toEqual({role:'user',content:LABEL+'\n{{T1}} will cover for me, please apply my leave'});
  expect(dispatched).toEqual([{tool:'product_guidance',input:{query:'cover arrangements with Aisyah binti Rahman'}},
   {tool:'suggest_action',input:{action:'leave.apply',details:{reason:'Aisyah binti Rahman covers me',other:'{{T9}} and {{F1}} stay'}}}]);
  expect(sentBytes(model)).not.toMatch(/aisyah|rahman/i);
  expect(result.trace.calls.map(call=>[call.tool,call.status])).toEqual([['product_guidance','ok'],['suggest_action','ok']]);
  expect(result.reply).toBe('Aisyah binti Rahman is noted as your cover.');
 });
 it('over-replaces a company name, and the tool that returns it shows the same placeholder (accepted)',async()=>{
  const payslips=():ToolRun=>({ok:true,content:{ok:true,rows:[{payPeriod:'2026-09',company:'Rekaan Teguh Sdn Bhd',runType:'regular',gross:5234.5,deductions:812.25,net:4422.25}],truncated:false,totalRows:1}});
  const {result,model}=await turn('Does Rekaan Teguh Sdn Bhd pay me a bonus in December?',[{calls:[{name:'my_payslip_summary',args:{limit:1}}]},
   {final:{reply:'Your payslip from {{T1}} Sdn Bhd shows no bonus line.'}}],{outputs:{my_payslip_summary:payslips}});
  expect(model.requests[0].messages.at(-1)).toEqual({role:'user',content:LABEL+'\nDoes {{T1}} Sdn Bhd pay me a bonus in December?'});
  const returned=toolMessages(model,1);expect(returned).toHaveLength(1);expect(returned[0]).toContain('"company":"{{T1}} Sdn Bhd"');
  expect(sentBytes(model)).not.toMatch(/rekaan|teguh/i);
  expect(result.reply).toBe('Your payslip from Rekaan Teguh Sdn Bhd shows no bonus line.');
  expect(result.trace.screening.names).toEqual({question:1,history:0,memory:0,tools:1,failed:false});
 });
 it('over-replaces an unusual leave type, and the balance that returns it shows the same placeholder (accepted)',async()=>{
  const {result,model}=await turn('How many days of Sabbatical Leave do I have?',[{calls:[{name:'my_leave_balances'}]},{final:{reply:'Your {{T1}} Leave balance is shown above.'}}],
   {poisonLeaveType:'Sabbatical Leave'});
  expect(model.requests[0].messages.at(-1)).toEqual({role:'user',content:LABEL+'\nHow many days of {{T1}} Leave do I have?'});
  const returned=toolMessages(model,1);expect(returned).toHaveLength(1);expect(returned[0]).toContain('"leaveType":"{{T1}} Leave"');
  expect(sentBytes(model)).not.toMatch(/sabbatical/i);
  expect(result.reply).toBe('Your Sabbatical Leave balance is shown above.');
  expect(result.reads).toEqual(['my_leave_balances']);
  expect(result.trace.screening.names).toEqual({question:1,history:0,memory:0,tools:1,failed:false});
 });
 it('withholds a tool result it cannot vouch for, like a source that failed',async()=>{
  vi.spyOn(TypedNames.prototype,'inOutput').mockImplementation(()=>{throw new TypedNameFailure();});
  const {result,model}=await turn('How much leave do I have?',[{calls:[{name:'my_leave_balances'}]},{final:{reply:'I could not read your balance just now.'}}]);
  const returned=toolMessages(model,1);expect(returned).toHaveLength(1);
  expect(returned[0]).toContain('This source is unavailable for this request.');expect(returned[0]).not.toContain(FICTIONAL.company);
  expect(result.reads).toEqual([]);expect(result.trace.calls.map(call=>[call.tool,call.status])).toEqual([['my_leave_balances','error']]);
  expect(result.reply).toBe('I could not read your balance just now.');
 });
});

describe('a turn: failure',()=>{
 it('makes no model call when the step cannot vouch for its output, says so plainly, and keeps the words out of later turns',async()=>{
  vi.spyOn(TypedNames.prototype,'prepare').mockImplementation(()=>{throw new TypedNameFailure();});
  const memory=new InMemoryTaskMemoryStore(),question='Aisyah is on medical leave, who covers her?';
  const failed=await turn(question,[{final:{reply:'This must never be asked for.'}}],{memory});
  expect(failed.model.requests).toEqual([]);expect(failed.dispatched).toEqual([]);
  expect(failed.result.reply).toBe(FAILURE_REPLY);
  expect(failed.result.personTurn).toEqual([{role:'user',content:question},{role:'assistant',content:FAILURE_REPLY}]);
  expect(failed.result.modelTurn).toEqual([{role:'user',content:UNSENT,side:'model'},{role:'assistant',content:FAILURE_REPLY,side:'model'}]);
  expect(failed.result.trace.outcome).toMatchObject({fallback:true,mode:null});expect(failed.result.trace.calls).toEqual([]);
  expect(failed.result.trace.screening.names).toEqual({question:0,history:0,memory:0,tools:0,failed:true});
  expect(failed.result.trace.gate).toEqual({privateReads:true,actions:true,reason:null});
  // The unsent words never become the conversation goal.
  expect((await memory.load(employee.tenantId,employee.userId!,CONVERSATION))?.goal).toBeNull();
  vi.restoreAllMocks();
  const next=await turn('and now?',[{final:{reply:'Ok.'}}],{memory,history:failed.result.modelTurn});
  expect(next.model.requests[0].messages.slice(1)).toEqual([{role:'user',content:UNSENT},{role:'assistant',content:FAILURE_REPLY},{role:'user',content:LABEL+'\nand now?'}]);
  expect(sentBytes(next.model)).not.toContain('Aisyah');
 });
 it('fails closed for real when the words are over the bound',async()=>{
  const question='Can I take leave in May? '.repeat(8001);
  expect(question.length).toBe(200_025);
  const {result,model}=await turn(question,[{final:{reply:'This must never be asked for.'}}]);
  expect(model.requests).toEqual([]);expect(result.reply).toBe(FAILURE_REPLY);
  expect(result.trace.screening.names).toEqual({question:0,history:0,memory:0,tools:0,failed:true});
 },30_000);
});
