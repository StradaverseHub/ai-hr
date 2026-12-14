/** AI-native S6a (spec v32; ADR-0169 addendum of 14 December 2026) — names in the person's own words leave as text
 * placeholders, and come back for that person in the reply.
 *
 * Two layers, both on fictional names with independent expected text:
 *  - the step alone (core/harness/typed-names.ts): what each typed sentence becomes, in English and Malay, with the
 *    ambiguity rule in both directions, the declared gaps pinned as they behave today, and the accepted
 *    over-replacement of a company name and an unusual leave type;
 *  - a whole turn (core/harness/runner.ts) with a scripted model and fictional tools: the bytes sent to the model, the
 *    history and memory of a later turn, what a tool returns, what a tool is run with, the reply the person sees,
 *    the trace, and the failure path. No database, no provider.
 * The independent review of 14 December 2026 added: a name that is also an ordinary word carried to the rest of the
 * turn; every way of hiding a name in Unicode, each either closed or pinned as a declared gap; the work at the size
 * of a full history; and a tool's arguments checked after the name is back in them. */
import {readFileSync} from 'node:fs';
import {afterEach,describe,expect,it,vi} from 'vitest';
import type {SessionContext} from '../db/client';
import {HARNESS_SPEC} from '../core/harness/spec';
import {HARNESS_TEST_ONLY,runTurn,type TurnOptions} from '../core/harness/runner';
import {InMemoryTaskMemoryStore,emptyMemory,memoryNote} from '../core/harness/memory';
import {DisclosureLedger} from '../core/harness/disclosure';
import {restoreFigures} from '../core/harness/restore';
import {storedTrace} from '../core/harness/trace-persistence';
import {TypedNameFailure,TypedNames,findTypedNames,mapStrings,sendForm,typedNameKey} from '../core/harness/typed-names';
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
/** A question with earlier turns, through one ledger: what each becomes, and the names in the order they were met. */
function across(question:string,history:readonly string[]){
 const ledger=new DisclosureLedger('caller'),typed=new TypedNames((surface,part)=>ledger.typedName(surface,part));
 const prepared=typed.prepare({question,goal:null,note:null,history});
 return{question:prepared.question,history:[...prepared.history],names:[...ledger.texts.values()].map(entry=>entry.value)};
}
// Characters that cannot be seen, or look like others, are built from their code points so none hides in this file.
const cp=(...points:number[])=>String.fromCodePoint(...points);
const ZERO_WIDTH_SPACE=cp(0x200B),ZERO_WIDTH_JOINER=cp(0x200D),SOFT_HYPHEN=cp(0xAD),NO_BREAK_SPACE=cp(0xA0),NARROW_NO_BREAK_SPACE=cp(0x202F),IDEOGRAPHIC_SPACE=cp(0x3000);
const COMBINING_ACUTE=cp(0x301),COMBINING_STROKE=cp(0x336),A_ACUTE=cp(0xE1),E_DIAERESIS=cp(0xEB),CYRILLIC_A=cp(0x430),SMALL_CAPITAL_A=cp(0x1D00),SARA_AM=cp(0xE33),ELLIPSIS=cp(0x2026),LETTER_APOSTROPHE=cp(0x2BC);
/** The full-width form of every ASCII letter, digit and sign in `text`, as an input method in full-width mode types it. */
const wide=(text:string)=>[...text].map(char=>/[!-~]/.test(char)?cp(char.charCodeAt(0)+0xFEE0):char).join('');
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
// Review finding 2: each way of hiding a name in Unicode, and what the step does with it now.
const THAI_ASK='ถาม',THAI_CAN='ได้ไหม';
/** Rows with a label for the test's title, since the typed text itself cannot be read there. */
const labelled=(rows:readonly (readonly [string,Row])[])=>rows.map(([label,entry])=>({label,...entry}));
const UNICODE=labelled([
 ['a zero-width space inside a name',row('Ai'+ZERO_WIDTH_SPACE+'syah is on medical leave','{{T1}} is on medical leave','Aisyah')],
 ['a zero-width space after the first letter',row('A'+ZERO_WIDTH_SPACE+'isyah is on medical leave','{{T1}} is on medical leave','Aisyah')],
 ['a zero-width joiner inside a lower-case name',row('cover for ai'+ZERO_WIDTH_JOINER+'syah tomorrow','cover for {{T1}} tomorrow','aisyah')],
 ['a soft hyphen inside a name',row('Thine'+SOFT_HYPHEN+'swaran is on leave','{{T1}} is on leave','Thineswaran')],
 ['a soft hyphen between two names, in a sentence',row('Is Aisyah'+SOFT_HYPHEN+'Rahman on leave?','Is {{T1}} on leave?','AisyahRahman')],
 ['a no-break space between the words of a name',row('Thineswaran'+NO_BREAK_SPACE+'Muthu is on leave','{{T1}} is on leave','Thineswaran Muthu')],
 ['a no-break space after a word that is also an ordinary word',row('Hari'+NO_BREAK_SPACE+'Krishnan is on leave','{{T1}} is on leave','Hari Krishnan')],
 ['other space characters around a marker',row('Is Siti'+NARROW_NO_BREAK_SPACE+'binti'+IDEOGRAPHIC_SPACE+'Harun on leave?','Is {{T1}} on leave?','Siti binti Harun')],
 ['a full-width name, then the same name plain',row('Is '+wide('Thineswaran')+' on leave? ask thineswaran','Is {{T1}} on leave? ask {{T1}}','Thineswaran')],
 ['a plain name, then the same name full-width',row('Is Thineswaran on leave? '+wide('thineswaran')+' said so','Is {{T1}} on leave? {{T1}} said so','Thineswaran')],
 ['a full-width listed name in lower case',row('cover for '+wide('aisyah')+' tomorrow','cover for {{T1}} tomorrow','aisyah')],
 ['a combining accent on a listed name of six letters',row('cover for a'+COMBINING_ACUTE+'isyah tomorrow','cover for {{T1}} tomorrow',A_ACUTE+'isyah')],
 ['a stray combining mark on a short listed name',row('Is Si'+COMBINING_STROKE+'ti on leave?','Is {{T1}} on leave?','Si'+COMBINING_STROKE+'ti')],
 ['a digit written against a listed name',row('Aisyah2 is on leave','{{T1}}2 is on leave','Aisyah')],
 ['a digit written against a name on neither list',row('Thineswaran2 is on leave','{{T1}}2 is on leave','Thineswaran')],
 ['a title at the end of a line, the name on the next',row('Please ask Encik\nThineswaran to sign','Please ask Encik\n{{T1}} to sign','Thineswaran')],
 // The word is on neither list, so rule 4 takes it as it takes any capitalised word it does not know.
 ['a look-alike Cyrillic letter inside a capitalised name',row('Is Aisy'+CYRILLIC_A+'h on leave?','Is {{T1}} on leave?','Aisy'+CYRILLIC_A+'h')],
 ['a name written against Chinese text with no space',row('请问Aisyah今天请假吗'+wide('?'),'请问{{T1}}今天请假吗'+wide('?'),'Aisyah')],
 ['a name written against Thai text with no space',row(THAI_ASK+'Aisyah'+THAI_CAN,THAI_ASK+'{{T1}}'+THAI_CAN,'Aisyah')],
 ['a letter apostrophe inside a name',row('Is O'+LETTER_APOSTROPHE+'Brien on leave?','Is {{T1}} on leave?','O\'Brien')],
 ['a combining accent already joined to its letter',row('cover for '+A_ACUTE+'isyah tomorrow','cover for {{T1}} tomorrow',A_ACUTE+'isyah')],
]);
// The Unicode classes that stay declared gaps (ADR-0169 addendum, PR body), pinned as they behave today.
const UNICODE_GAPS=labelled([
 // Compared as written, like Vietnamese "làm" below: folding short accented words would replace everyday Vietnamese.
 ['a listed name of fewer than six letters, in lower case, with an accent',unchanged('cover for zo'+E_DIAERESIS+' tomorrow')],
 ['a look-alike Cyrillic letter inside a lower-case name',unchanged('cover for aisy'+CYRILLIC_A+'h tomorrow')],
 ['a look-alike Latin small capital inside a lower-case name',unchanged('cover for '+SMALL_CAPITAL_A+'isyah tomorrow')],
 // The soft hyphen is removed; what is left is one word on neither list with nothing to show a person.
 ['two names a soft hyphen had joined, with nothing else',row('Aisyah'+SOFT_HYPHEN+'Rahman','AisyahRahman')],
]);
// Everyday text the folding must not touch: other scripts are sent as typed, and a code with a digit is no name.
const AS_TYPED=labelled(([
 ['Vietnamese, whose accented words are not the short listed names they resemble','Tôi làm việc tại văn phòng, tổng lương là bao nhiêu?'.normalize('NFC')],
 ['Thai with sara am','ขอท'+SARA_AM+'งานที่บ้าน'],
 ['Chinese with full-width punctuation','我想请假'+wide(',')+'可以吗'+wide('?')],
 ['codes with a digit in them','My EA2025 form and TP3 are ready, the Covid19 rules for B40 staff apply in Q3'],
 ['an ellipsis and curly quotes','I was told'+ELLIPSIS+' '+cp(0x201C)+'wait'+cp(0x201D)+', so I waited'],
] as const).map(([label,typed])=>[label,unchanged(typed)] as const));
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
 it.each(UNICODE)('a name hidden in Unicode: $label',({typed,sent,names})=>{const out=leaves(typed);expect(out.text).toBe(sent);expect(out.names).toEqual(names);});
 it.each(UNICODE_GAPS)('declared gap in Unicode, today\'s behaviour: $label',({typed,sent,names})=>{const out=leaves(typed);expect(out.text).toBe(sent);expect(out.names).toEqual(names);});
 it.each(AS_TYPED)('sent as typed: $label',({typed,sent,names})=>{const out=leaves(typed);expect(sent).toBe(typed);expect(out.text).toBe(typed);expect(out.names).toEqual(names);
  expect(sendForm(typed)).toBe(typed);});
 it('has a row for every class of hidden name the review listed, closed or declared',()=>{
  expect(UNICODE.length).toBeGreaterThanOrEqual(20);expect(UNICODE_GAPS).toHaveLength(4);expect(AS_TYPED).toHaveLength(5);
  // A closed row names somebody and sends none of the name; a declared row is pinned with what still leaves.
  for(const entry of UNICODE){expect(entry.names.length,entry.label).toBeGreaterThan(0);expect(entry.sent,entry.label).toContain('{{T1}}');
   for(const name of entry.names)expect(entry.sent,entry.label).not.toContain(name);}
  for(const entry of UNICODE_GAPS)expect(entry.names,entry.label).toEqual([]);
  // None of these tables holds a character that cannot be seen: each was built from its code point above.
  const source=readFileSync('test/harness-typed-names.test.ts','utf8');
  expect([...source].filter(char=>/[\p{Cf}\p{Zs}\p{Mn}]/u.test(char)&&char!==' '&&!/\p{Script=Thai}/u.test(char))).toEqual([]);
 });
 it('writes the words in one form before reading them: nothing invisible, one kind of space, Latin letters and digits folded',()=>{
  expect(sendForm('Ai'+ZERO_WIDTH_SPACE+'syah'+NO_BREAK_SPACE+'binti'+IDEOGRAPHIC_SPACE+wide('Rahman 2'))).toBe('Aisyah binti Rahman 2');
  expect(sendForm('a'+COMBINING_ACUTE+'isyah')).toBe(A_ACUTE+'isyah');expect(sendForm('O'+LETTER_APOSTROPHE+'Brien')).toBe('O\'Brien');
  expect(sendForm(wide('S/O')+' '+wide('a-b.c\'d'))).toBe('S/O a-b.c\'d');
  // Plain text is returned as it is, and the form is stable: the same text twice gives the same result.
  const plain='Aisyah binti Rahman is on leave, 15 May 2027.';expect(sendForm(plain)).toBe(plain);
  for(const {typed} of [...UNICODE,...UNICODE_GAPS,...AS_TYPED]){const once=sendForm(typed);expect(sendForm(once),typed).toBe(once);}
  // The ledger compares names in this form too, and keeps what is not a word, so "May 2026" is never the person May.
  expect(typedNameKey(wide('SITI')+NO_BREAK_SPACE+' Bin'+ZERO_WIDTH_SPACE+'ti\tHarun')).toBe('siti binti harun');
  expect(typedNameKey('Si'+COMBINING_STROKE+'ti')).toBe('siti');expect(typedNameKey(A_ACUTE+'isyah')).toBe('aisyah');
  expect([typedNameKey('May'),typedNameKey('May 2026'),typedNameKey('Aisyah.'),typedNameKey('zo'+E_DIAERESIS)]).toEqual(['may','may 2026','aisyah.','zo'+E_DIAERESIS]);
  const ledger=new DisclosureLedger('caller');
  expect(ledger.typedName('May','question')).toBe('{{T1}}');
  expect(ledger.text('May 2026','my_payslip_summary','rows[0].payPeriod')).toBe('{{T2}}');expect(ledger.text('MAY','who_is_away','people[0].personName')).toBe('{{T1}}');
 });
 it('carries a name that is also an ordinary word to the rest of the turn, wherever it is written with a capital',()=>{
  // Review finding 1, with the reviewer's cases: found once from how it is used, the word was sent as typed elsewhere.
  expect(across('Can Grace cover my shift on Friday?',['Grace approved my claim last week'])).toEqual({question:'Can {{T1}} cover my shift on Friday?',history:['{{T1}} approved my claim last week'],names:['Grace']});
  expect(across('Is Grace on leave?',['Grace approved my claim yesterday'])).toEqual({question:'Is {{T1}} on leave?',history:['{{T1}} approved my claim yesterday'],names:['Grace']});
  expect(across('Is Rose back today?',['Rose replied to my email'])).toEqual({question:'Is {{T1}} back today?',history:['{{T1}} replied to my email'],names:['Rose']});
  expect(across('Ask Sunny to check my roster',['Sunny confirmed the swap'])).toEqual({question:'Ask {{T1}} to check my roster',history:['{{T1}} confirmed the swap'],names:['Sunny']});
  expect(across('When is Mark back?',['Mark approved my OT'])).toEqual({question:'When is {{T1}} back?',history:['{{T1}} approved my OT'],names:['Mark']});
  expect(across('Is May on leave?',['May approved my claim'])).toEqual({question:'Is {{T1}} on leave?',history:['{{T1}} approved my claim'],names:['May']});
  // In one message: the second sentence alone names nobody by rule 5.
  const grace=leaves('Is Grace on leave? Grace approved it.');
  expect(grace.text).toBe('Is {{T1}} on leave? {{T1}} approved it.');expect(grace.names).toEqual(['Grace']);expect(grace.counts).toEqual({question:2,history:0,memory:0});
  const mark=leaves('Ask Mark to approve. Mark approved it already?');
  expect(mark.text).toBe('Ask {{T1}} to approve. {{T1}} approved it already?');expect(mark.names).toEqual(['Mark']);
  for(const alone of ['Grace approved it.','Mark approved it already?','Rose replied to my email','Hari ini saya cuti'])expect(leaves(alone).text,alone).toBe(alone);
  // The word alone and inside a longer name are two names, as for any name (the step never decides they are one person).
  expect(across('Has Hari approved it?',['Hari Krishnan is covering my shift'])).toEqual({question:'Has {{T1}} approved it?',history:['{{T2}} is covering my shift'],names:['Hari','Hari Krishnan']});
  expect(leaves('When is Hari back?')).toMatchObject({text:'When is {{T1}} back?',names:['Hari']});
  // All in capitals it is carried as rule 4 reads capitals: from five letters, or when it was found typed that way.
  expect(across('Can Grace cover my shift on Friday?',['GRACE approved it'])).toEqual({question:'Can {{T1}} cover my shift on Friday?',history:['{{T1}} approved it'],names:['Grace']});
  expect(across('IS MARK ON LEAVE TODAY',['MARK approved it','Mark approved it'])).toEqual({question:'IS {{T1}} ON LEAVE TODAY',history:['{{T1}} approved it','{{T1}} approved it'],names:['MARK']});
 });
 it('leaves such a word where it is plainly the ordinary word, and never carries it in lower case',()=>{
  const may=['My leave starts on 15 May and ends on 3rd June.','Can I take leave in May?','May I know when is payday?','Is the office open on May Day?','How many public holidays are there in May 2027?'];
  expect(across('Is May on leave today?',[...may,'May said she is back'])).toEqual({question:'Is {{T1}} on leave today?',history:[...may,'{{T1}} said she is back'],names:['May']});
  expect(across('Please ask Hari to call me',['I will apply leave for Hari Raya','selamat hari raya'])).toEqual({question:'Please ask {{T1}} to call me',history:['I will apply leave for Hari Raya','selamat hari raya'],names:['Hari']});
  expect(across('Can Grace cover my shift on Friday?',['what is the grace period for claims?','Grace Period for claims is 30 days'])).toEqual({question:'Can {{T1}} cover my shift on Friday?',
   history:['what is the grace period for claims?','Grace Period for claims is 30 days'],names:['Grace']});
  expect(across('IS MARK ON LEAVE TODAY',['Mark my attendance for today','mark my attendance'])).toEqual({question:'IS {{T1}} ON LEAVE TODAY',history:['Mark my attendance for today','mark my attendance'],names:['MARK']});
  // Accepted over-replacement: once it is somebody's name, the capitalised word goes wherever it is not plainly ordinary.
  expect(across('Please ask Hari to call me',['Hari ini saya cuti'])).toEqual({question:'Please ask {{T1}} to call me',history:['{{T1}} ini saya cuti'],names:['Hari']});
  expect(across('Is May on leave today?',['My leave is from May to June'])).toEqual({question:'Is {{T1}} on leave today?',history:['My leave is from {{T1}} to June'],names:['May']});
  // Declared gap: a short one found with a capital and typed again all in capitals is read as an abbreviation.
  expect(across('Ask Mark to approve.',['MARK approved it'])).toEqual({question:'Ask {{T1}} to approve.',history:['MARK approved it'],names:['Mark']});
 });
 it('reports what the rest of a turn would be searched for',()=>{
  expect(findTypedNames('Hari Krishnan asked Grace and Thineswaran')).toEqual({spans:[{start:0,end:13},{start:20,end:25},{start:30,end:41}],
   propagate:['hari krishnan','krishnan','thineswaran'],capitals:['hari','grace']});
  expect(findTypedNames('How much annual leave do I have left?')).toEqual({spans:[],propagate:[],capitals:[]});
 });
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
 it('reads a full history of different names once, far inside its time ceiling',()=>{
  // Review finding 3, at the reviewer's own measure: 60 kept rows of 2,000 characters holding 8,580 different
  // capitalised words, then a tool result of 200 rows. One pattern of every name took 8.3 seconds on this input.
  const letters='bcdfghjklmnpqrstvwxz';
  const word=(index:number)=>{let rest=index,out='';for(let place=0;place<4;place++){out+=letters[rest%20];rest=Math.floor(rest/20);}return out[0].toUpperCase()+out.slice(1)+'o';};
  const history=Array.from({length:60},(_,line)=>Array.from({length:143},(__,at)=>'ask '+word(line*143+at)+' and ').join('').slice(0,2_000));
  expect(history.join('').length).toBe(120_000);expect(new Set(history.join(' ').match(/[A-Z][a-z]{4}/g)).size).toBe(8_580);
  const filler='Some ordinary text about leave and payroll for the team '.repeat(4);
  const tool={rows:Array.from({length:200},(_,index)=>({note:filler+word(index*40),days:index}))};
  const ledger=new DisclosureLedger('caller'),typed=new TypedNames((surface,part)=>ledger.typedName(surface,part));
  const started=performance.now();
  const prepared=typed.prepare({question:'hi',goal:null,note:null,history}),output=typed.inOutput(tool);
  const elapsed=performance.now()-started;
  // Every one of them is replaced, each by its own placeholder, in the order it was typed.
  expect(prepared.counts).toEqual({question:0,history:8_580,memory:0});
  expect(prepared.history).toEqual(Array.from({length:60},(_,line)=>Array.from({length:143},(__,at)=>'ask {{T'+(line*143+at+1)+'}} and ').join('').slice(0,-2)));
  expect(ledger.texts.size).toBe(8_580);expect(ledger.texts.get('{{T8580}}')?.value).toBe(word(8_579));
  expect(JSON.stringify(prepared)).not.toMatch(/[A-Z][a-z]{4}/);
  expect(output).toEqual({count:200,value:{rows:Array.from({length:200},(_,index)=>({note:filler+'{{T'+(index*40+1)+'}}',days:index}))}});
  // Past the ceiling the step throws and the turn fails closed (next test); all of this took a small part of it.
  expect(elapsed).toBeLessThan(HARNESS_SPEC.typedNames.maxMillis);
 },30_000);
 it('fails closed when its work passes the spec\'s time ceiling, on the turn\'s words and on a tool result',()=>{
  const ceiling=HARNESS_SPEC.typedNames.maxMillis,words={question:'Aisyah is on leave',goal:null,note:null,history:[]},result={note:'Aisyah approved it'};
  expect(ceiling).toBe(2_000);
  // The clock: the first reading is the start of the work, every later one is `later`.
  const times:number[]=[0];vi.spyOn(Date,'now').mockImplementation(()=>times.length>1?times.shift() as number:times[0]);
  const clock=(start:number,later:number)=>{times.splice(0,times.length,start,later);};
  const typed=new TypedNames(()=>'{{T1}}');
  clock(1_000,1_000+ceiling);expect(typed.prepare(words).question).toBe('{{T1}} is on leave');
  clock(1_000,1_001+ceiling);expect(()=>typed.prepare(words)).toThrow(TypedNameFailure);
  clock(1_000,1_000+ceiling);expect(typed.inOutput(result)).toEqual({value:{note:'{{T1}} approved it'},count:1});
  clock(1_000,1_001+ceiling);expect(()=>typed.inOutput(result)).toThrow(TypedNameFailure);
  // A tool result with no text in it has nothing to read, so nothing to time.
  clock(1_000,1_001+ceiling);expect(typed.inOutput({days:3})).toEqual({value:{days:3},count:0});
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
 it('puts the words in the send form before the identifier screen and the name step read them',async()=>{
  // Review finding 2 in a whole turn: a zero-width space inside an IC number hid it from the identifier screen, and
  // full-width letters and a no-break space hid a name from this step. The model is sent neither.
  const question='My IC is 900101'+ZERO_WIDTH_SPACE+'-14-5678 and '+wide('Aisyah')+NO_BREAK_SPACE+'binti Rahman covers me';
  const {model,result}=await turn(question,[{final:{reply:'{{T1}} is noted as your cover.'}}]);
  expect(model.requests).toHaveLength(1);
  expect(model.requests[0].messages.at(-1)).toEqual({role:'user',content:LABEL+'\nMy IC is [ic removed] and {{T1}} covers me'});
  expect(sentBytes(model)).not.toMatch(/aisyah|rahman|900101/i);
  expect(result.trace.screening).toMatchObject({question:1,history:0,memory:0,tools:0,kinds:['ic'],names:{question:1,history:0,memory:0,tools:0,failed:false}});
  // The person gets the name back in the form it was sent in, and their own turn keeps the words exactly as typed.
  expect(result.reply).toBe('Aisyah binti Rahman is noted as your cover.');
  expect(result.personTurn).toEqual([{role:'user',content:question},{role:'assistant',content:'Aisyah binti Rahman is noted as your cover.'}]);
  // The same in a kept earlier turn: screened and replaced again when it is sent.
  const later=await turn('and tomorrow?',[{final:{reply:'Ok.'}}],{history:[{role:'user',content:question,side:'model'},{role:'assistant',content:'Noted.',side:'model'}]});
  expect(later.model.requests[0].messages.slice(1,3)).toEqual([{role:'user',content:'My IC is [ic removed] and {{T1}} covers me'},{role:'assistant',content:'Noted.'}]);
  expect(sentBytes(later.model)).not.toMatch(/aisyah|rahman|900101/i);
  expect(later.result.trace.screening).toMatchObject({question:0,history:1,kinds:['ic'],names:{question:0,history:1,memory:0,tools:0,failed:false}});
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
 it('checks a tool\'s arguments after the name is back in them, so an owner never receives text its schema did not see',async()=>{
  // Review finding 4: product_guidance takes a query of at most 200 characters. With the placeholder this one is 198
  // long and would have passed; with the 19-character name back in it, it is 211 and is refused before the owner runs.
  const padding='cover '.repeat(32).trim(),asPlaceholder='{{T1}} '+padding,asName='Aisyah binti Rahman '+padding;
  expect([asPlaceholder.length,asName.length]).toEqual([198,211]);
  const {model,dispatched,result}=await turn('Aisyah binti Rahman will cover for me, please apply my leave',[
   {calls:[{name:'product_guidance',args:{query:asPlaceholder}}]},{calls:[{name:'product_guidance',args:{query:'cover for {{T1}}'}}]},{final:{reply:'{{T1}} is noted as your cover.'}}]);
  expect(dispatched).toEqual([{tool:'product_guidance',input:{query:'cover for Aisyah binti Rahman'}}]);
  expect(result.trace.calls.map(call=>[call.tool,call.status])).toEqual([['product_guidance','invalid_input'],['product_guidance','ok']]);
  const refused=toolMessages(model,1);expect(refused).toHaveLength(1);expect(refused[0]).toContain('Invalid arguments: query: too long.');
  expect(sentBytes(model)).not.toMatch(/aisyah|rahman/i);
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
