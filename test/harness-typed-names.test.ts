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
 * of a full history; and a tool's arguments checked after the name is back in them.
 * Its second reading, the same day, added: the send form never gives a number a digit it was not typed with, so the
 * identifier screen still sees where a number ends; the tools are given the person's words in the form the model saw;
 * the question word of "Will Siti be back?" is left as a word; and the joiners of Persian and Indic words are kept.
 * A follow-up added: an email address typed with a full-width or small at sign, or with the ideographic full stop in
 * its domain, is withheld like any other, and Chinese and Japanese sentences keep their own full stops. */
import {readFileSync} from 'node:fs';
import {afterEach,describe,expect,it,vi} from 'vitest';
import type {SessionContext} from '../db/client';
import {HARNESS_SPEC} from '../core/harness/spec';
import {HARNESS_TEST_ONLY,runTurn,type TurnOptions} from '../core/harness/runner';
import {InMemoryTaskMemoryStore,emptyMemory,memoryNote} from '../core/harness/memory';
import {DisclosureLedger} from '../core/harness/disclosure';
import {screenIdentifiers} from '../core/harness/reply-checks';
import {restoreFigures} from '../core/harness/restore';
import {storedTrace} from '../core/harness/trace-persistence';
import {TypedNameFailure,TypedNames,findTypedNames,mapStrings,sendForm,typedNameKey} from '../core/harness/typed-names';
import type {ToolProvider,ToolRun} from '../core/harness/tools';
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
const ZERO_WIDTH_SPACE=cp(0x200B),ZERO_WIDTH_NON_JOINER=cp(0x200C),ZERO_WIDTH_JOINER=cp(0x200D),SOFT_HYPHEN=cp(0xAD),NO_BREAK_SPACE=cp(0xA0),NARROW_NO_BREAK_SPACE=cp(0x202F),IDEOGRAPHIC_SPACE=cp(0x3000);
// Number forms that are not decimal digits: a footnote mark typed against a number is not one more digit of it.
const SUPERSCRIPT_ONE=cp(0xB9),SUPERSCRIPT_TWO=cp(0xB2),SUBSCRIPT_TWO=cp(0x2082),CIRCLED_ONE=cp(0x2460),ONE_HALF=cp(0xBD),ROMAN_FOUR=cp(0x2163),TRADE_MARK=cp(0x2122),BOLD_TWO=cp(0x1D7D0);
// Superscript letters: modifier letters, and the ordinal mark of "1.a", which is a letter of no case. "siti" and
// "aisyah" written in them.
const SUPERSCRIPT_A=cp(0x1D43),ORDINAL_A=cp(0xAA),SUPERSCRIPT_SITI=cp(0x2E2,0x2071,0x1D57,0x2071),SUPERSCRIPT_AISYAH=cp(0x1D43,0x2071,0x2E2,0x2B8,0x1D43,0x2B0);
// Words that a joiner shapes: Persian "mi-khaham" (I want) with its zero-width non-joiner, and a Hindi conjunct that
// the zero-width joiner keeps in its half form. Built from code points like the rest, marks included.
const PERSIAN_MI=cp(0x645,0x6CC),PERSIAN_WANT=PERSIAN_MI+ZERO_WIDTH_NON_JOINER+cp(0x62E,0x648,0x627,0x647,0x645),PERSIAN_LEAVE=cp(0x645,0x631,0x62E,0x635,0x6CC);
const HINDI_CONJUNCT=cp(0x930,0x915,0x94D)+ZERO_WIDTH_JOINER+cp(0x937,0x93E);
// A Persian given name that is written with the non-joiner between its two halves.
const PERSIAN_NAME=cp(0x639,0x644,0x6CC)+ZERO_WIDTH_NON_JOINER+cp(0x631,0x636,0x627);
/** The circled form of every ASCII letter in `text`: symbols to Unicode, not letters. */
const circled=(text:string)=>[...text].map(char=>/[A-Z]/.test(char)?cp(0x24B6+char.charCodeAt(0)-65):/[a-z]/.test(char)?cp(0x24D0+char.charCodeAt(0)-97):char).join('');
const COMBINING_ACUTE=cp(0x301),COMBINING_STROKE=cp(0x336),A_ACUTE=cp(0xE1),E_DIAERESIS=cp(0xEB),CYRILLIC_A=cp(0x430),SMALL_CAPITAL_A=cp(0x1D00),SARA_AM=cp(0xE33),ELLIPSIS=cp(0x2026),LETTER_APOSTROPHE=cp(0x2BC);
/** The full-width form of every ASCII letter, digit and sign in `text`, as an input method in full-width mode types it. */
const wide=(text:string)=>[...text].map(char=>/[!-~]/.test(char)?cp(char.charCodeAt(0)+0xFEE0):char).join('');
// The at sign and the full stop as an input method in a full-width, Chinese or Japanese mode types them, and two
// characters that the screen does not read as part of an address.
const FULL_WIDTH_AT=cp(0xFF20),SMALL_AT=cp(0xFE6B),FULL_WIDTH_STOP=cp(0xFF0E),SMALL_STOP=cp(0xFE52),IDEOGRAPHIC_STOP=cp(0x3002),HALF_WIDTH_IDEOGRAPHIC_STOP=cp(0xFF61);
const MIDDLE_DOT=cp(0xB7),FULL_WIDTH_PLUS=cp(0xFF0B);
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
 // The joiners are kept only between two letters of a script they shape; beside a Latin letter they are removed.
 ['a zero-width non-joiner inside a name',row('Ai'+ZERO_WIDTH_NON_JOINER+'syah is on medical leave','{{T1}} is on medical leave','Aisyah')],
 ['a zero-width non-joiner between a Persian letter and a name',row(PERSIAN_MI+ZERO_WIDTH_NON_JOINER+'Aisyah is on leave',PERSIAN_MI+'{{T1}} is on leave','Aisyah')],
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
 // Superscript letters are sent as typed, but a word of six letters or more is compared by its plain letters.
 ['a listed name of six letters in superscript letters',row('leave balance for '+SUPERSCRIPT_AISYAH+' please','leave balance for {{T1}} please',SUPERSCRIPT_AISYAH)],
]);
// The Unicode classes that stay declared gaps (ADR-0169 addendum, PR body), pinned as they behave today.
const UNICODE_GAPS=labelled([
 // Compared as written, like Vietnamese "làm" below: folding short accented words would replace everyday Vietnamese.
 ['a listed name of fewer than six letters, in lower case, with an accent',unchanged('cover for zo'+E_DIAERESIS+' tomorrow')],
 ['a look-alike Cyrillic letter inside a lower-case name',unchanged('cover for aisy'+CYRILLIC_A+'h tomorrow')],
 ['a look-alike Latin small capital inside a lower-case name',unchanged('cover for '+SMALL_CAPITAL_A+'isyah tomorrow')],
 // Circled letters are symbols, not letters, and only letters and decimal digits are written plain (see FOOTNOTED).
 ['a name in circled letters',unchanged('Is '+circled('Aisyah')+' on leave?')],
 // Superscript letters are not written plain either: a shorter word is compared as written, like "zoë" above.
 ['a listed name of fewer than six letters in superscript letters, outside a person frame',unchanged('leave balance for '+SUPERSCRIPT_SITI+' please')],
 // The soft hyphen is removed; what is left is one word on neither list with nothing to show a person.
 ['two names a soft hyphen had joined, with nothing else',row('Aisyah'+SOFT_HYPHEN+'Rahman','AisyahRahman')],
]);
// Everyday text the folding must not touch: the letters, marks and punctuation of other scripts are sent as typed, the
// joiners that shape a Persian or Indic word stay in it, number forms and symbols are not rewritten, and a code with a
// digit is no name.
const AS_TYPED=labelled(([
 ['Vietnamese, whose accented words are not the short listed names they resemble','Tôi làm việc tại văn phòng, tổng lương là bao nhiêu?'.normalize('NFC')],
 ['Thai with sara am','ขอท'+SARA_AM+'งานที่บ้าน'],
 ['Chinese with full-width punctuation','我想请假'+wide(',')+'可以吗'+wide('?')],
 ['codes with a digit in them','My EA2025 form and TP3 are ready, the Covid19 rules for B40 staff apply in Q3'],
 ['an ellipsis and curly quotes','I was told'+ELLIPSIS+' '+cp(0x201C)+'wait'+cp(0x201D)+', so I waited'],
 ['Persian with a zero-width non-joiner inside a word',PERSIAN_WANT+' '+PERSIAN_LEAVE],
 ['Hindi with a zero-width joiner inside a conjunct',HINDI_CONJUNCT],
 ['number forms and symbols that are not decimal digits or letters','An area of 20 m'+SUPERSCRIPT_TWO+', H'+SUBSCRIPT_TWO+'O, step '+CIRCLED_ONE+', '+ONE_HALF+' day, part '+ROMAN_FOUR+', the form'+TRADE_MARK],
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
  expect(UNICODE.length).toBeGreaterThanOrEqual(20);expect(UNICODE_GAPS).toHaveLength(6);expect(AS_TYPED).toHaveLength(8);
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
 it('writes plain only a capital or small letter or a decimal digit: a superscript, a circled digit, a fraction and a symbol stay as typed',()=>{
  // The second reading, finding 1: folding every character whose compatibility form is a digit turned a footnote mark
  // into one more digit of the number before it. A superscript letter is a footnote mark in the same way.
  for(const mark of [SUPERSCRIPT_ONE,SUPERSCRIPT_TWO,SUBSCRIPT_TWO,CIRCLED_ONE,ONE_HALF,ROMAN_FOUR,TRADE_MARK,circled('Aisyah'),SUPERSCRIPT_A,ORDINAL_A,SUPERSCRIPT_SITI])expect(sendForm('x'+mark+'y'),mark).toBe('x'+mark+'y');
  expect([SUPERSCRIPT_A,ORDINAL_A,SUPERSCRIPT_SITI,SUPERSCRIPT_AISYAH].map(mark=>mark.normalize('NFKC'))).toEqual(['a','a','siti','aisyah']);
  expect([SUPERSCRIPT_A,ORDINAL_A].some(mark=>/[\p{Lu}\p{Ll}\p{Lt}]/u.test(mark))).toBe(false);
  expect([SUPERSCRIPT_TWO,SUBSCRIPT_TWO,CIRCLED_ONE,ONE_HALF,ROMAN_FOUR].map(mark=>mark.normalize('NFKC'))).toEqual(['2','2','1','1'+cp(0x2044)+'2','IV']);
  // A decimal digit in another width or style is a digit, and a letter in another width or style is a letter.
  expect(sendForm(wide('2026')+' '+BOLD_TWO+' '+wide('Aisyah'))).toBe('2026 2 Aisyah');
  expect(/^\p{Nd}$/u.test(BOLD_TWO)).toBe(true);expect([SUPERSCRIPT_TWO,CIRCLED_ONE,ONE_HALF,ROMAN_FOUR].some(mark=>/\p{Nd}/u.test(mark))).toBe(false);
 });
 it('keeps the joiners that shape a Persian or Indic word, and removes them everywhere else',()=>{
  // The second reading, finding 4. Kept: between two letters of such a script, the mark on a letter counted with it.
  expect(sendForm(PERSIAN_WANT)).toBe(PERSIAN_WANT);expect(PERSIAN_WANT).toContain(ZERO_WIDTH_NON_JOINER);
  expect(sendForm(HINDI_CONJUNCT)).toBe(HINDI_CONJUNCT);expect(HINDI_CONJUNCT).toContain(ZERO_WIDTH_JOINER);
  // Removed: beside a Latin letter, between two Cyrillic or Greek letters (a name word is read in those scripts), at
  // the edge of a word, beside another invisible character, and between two emoji.
  expect(sendForm('Ai'+ZERO_WIDTH_NON_JOINER+'syah')).toBe('Aisyah');expect(sendForm('Ai'+ZERO_WIDTH_JOINER+'syah')).toBe('Aisyah');
  expect(sendForm(PERSIAN_MI+ZERO_WIDTH_NON_JOINER+'Aisyah')).toBe(PERSIAN_MI+'Aisyah');expect(sendForm('Aisyah'+ZERO_WIDTH_JOINER+PERSIAN_MI)).toBe('Aisyah'+PERSIAN_MI);
  expect(sendForm(CYRILLIC_A+ZERO_WIDTH_JOINER+CYRILLIC_A)).toBe(CYRILLIC_A+CYRILLIC_A);
  expect(sendForm(PERSIAN_MI+ZERO_WIDTH_NON_JOINER+' '+PERSIAN_LEAVE)).toBe(PERSIAN_MI+' '+PERSIAN_LEAVE);expect(sendForm(ZERO_WIDTH_JOINER+PERSIAN_MI+ZERO_WIDTH_NON_JOINER)).toBe(PERSIAN_MI);
  expect(sendForm(PERSIAN_MI+ZERO_WIDTH_NON_JOINER+ZERO_WIDTH_SPACE+PERSIAN_MI)).toBe(PERSIAN_MI+PERSIAN_MI);
  expect(sendForm(cp(0x1F469)+ZERO_WIDTH_JOINER+cp(0x1F4BB))).toBe(cp(0x1F469,0x1F4BB));
  // Such a word is still one word to this step, and one key to the ledger, with the joiner in it.
  expect(findTypedNames(PERSIAN_WANT+' '+PERSIAN_LEAVE)).toEqual({spans:[],propagate:[],capitals:[]});
  expect(typedNameKey(' '+PERSIAN_WANT+'  '+PERSIAN_LEAVE+' ')).toBe(PERSIAN_WANT+' '+PERSIAN_LEAVE);
  // A name written with one (found here from how it is used) is replaced whole and comes back whole.
  const asked=leaves('ask '+PERSIAN_NAME+' about it');
  expect(asked.text).toBe('ask {{T1}} about it');expect(asked.names).toEqual([PERSIAN_NAME]);expect(PERSIAN_NAME).toContain(ZERO_WIDTH_NON_JOINER);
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
 it('leaves the question word of "Will Siti be back?" as a word, though Will is somebody elsewhere in the turn',()=>{
  // The second reading, finding 3: carried as a name, the question word went too and the sentence lost its verb
  // ("{{T1}} {{T2}} be back?"). At the start of a sentence, before one name and a bare verb, it is the question word.
  const both=leaves('Is Will on leave? Will Siti be back?');
  expect(both.text).toBe('Is {{T1}} on leave? Will {{T2}} be back?');expect(both.names).toEqual(['Will','Siti']);expect(both.counts).toEqual({question:2,history:0,memory:0});
  expect(across('Will Siti be back?',['Is Will on leave?'])).toEqual({question:'Will {{T1}} be back?',history:['Is {{T2}} on leave?'],names:['Siti','Will']});
  expect(across('Is Will on leave?',['Will Siti Aminah binti Harun be back on Monday?'])).toEqual({question:'Is {{T1}} on leave?',history:['Will {{T2}} be back on Monday?'],names:['Will','Siti Aminah binti Harun']});
  expect(across('May Aisyah take my shift?',['Is May on leave today?'])).toEqual({question:'May {{T1}} take my shift?',history:['Is {{T2}} on leave today?'],names:['Aisyah','May']});
  // The same sentence with the name already a placeholder is read the same way, as the step's own final check reads it.
  expect(across('Is Will on leave?',['Will {{T9}} be back?'])).toEqual({question:'Is {{T1}} on leave?',history:['Will {{T9}} be back?'],names:['Will']});
  // The safer reading is kept where the sentence does not show a question word (accepted over-replacement): no bare
  // verb after the name, or the two words already known to the turn as one name.
  expect(across('Will Siti finish the roster today?',['Is Will on leave?'])).toEqual({question:'{{T1}} finish the roster today?',history:['Is {{T2}} on leave?'],names:['Will Siti','Will']});
  expect(across('Will Tan be back tomorrow?',['Will Tan is my manager'])).toEqual({question:'{{T1}} be back tomorrow?',history:['{{T1}} is my manager'],names:['Will Tan']});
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

// The second reading, finding 1: the identifier screen reads the send form, and its rule is that an identifier has no
// digit beside it. A footnote mark typed against one is not a digit, and the form must not make it one. The reviewer's
// four cases, with fictional numbers.
const FOOTNOTED:readonly Readonly<{label:string;typed:string;sent:string;kind:'ic'|'phone'|'passport'}>[]=[
 {label:'a superscript digit after an IC number',typed:'My IC 880101-14-5678'+SUPERSCRIPT_TWO+' ok',sent:'My IC [ic removed]'+SUPERSCRIPT_TWO+' ok',kind:'ic'},
 {label:'a superscript digit before an IC number',typed:SUPERSCRIPT_ONE+'880101-14-5678',sent:SUPERSCRIPT_ONE+'[ic removed]',kind:'ic'},
 {label:'a circled digit after an IC number',typed:'880101-14-5678'+CIRCLED_ONE,sent:'[ic removed]'+CIRCLED_ONE,kind:'ic'},
 {label:'a superscript digit after a phone number',typed:'012-345 6789'+SUPERSCRIPT_TWO,sent:'[phone removed]'+SUPERSCRIPT_TWO,kind:'phone'},
 // The same defect with a letter for the mark, found while fixing the four above: the screen takes a passport number
 // that has no letter after it and a phone number that has none before it, and a superscript letter is not one.
 {label:'a superscript letter after a passport number',typed:'Passport A1234567'+SUPERSCRIPT_A,sent:'Passport [passport removed]'+SUPERSCRIPT_A,kind:'passport'},
 {label:'a superscript letter before a phone number',typed:SUPERSCRIPT_A+'012-345 6789',sent:SUPERSCRIPT_A+'[phone removed]',kind:'phone'},
];
// The screen in a whole turn reads the words as typed and then their send form, because either form can hide an
// identifier from the other (core/harness/runner.ts). `asTyped` and `inSendForm` say which reading shows one. What the
// send form would bring against an identifier already taken goes with it, so no piece of a number or address is sent.
type EitherForm=Readonly<{label:string;typed:string;sent:string;kinds:readonly string[];absent:RegExp;asTyped:boolean;inSendForm:boolean}>;
const EITHER_FORM:readonly EitherForm[]=[
 // Shown only as typed: the send form closes a digit or letter up against the identifier.
 {label:'an invisible character between an IC number and a digit',typed:'My IC is 880101-14-5678'+ZERO_WIDTH_SPACE+'2 ok',sent:'My IC is [ic removed] ok',kinds:['ic'],absent:/880101|14-5678/,asTyped:true,inSendForm:false},
 {label:'a full-width digit typed against an IC number',typed:'My IC is 880101-14-5678'+wide('2')+' ok',sent:'My IC is [ic removed] ok',kinds:['ic'],absent:/880101|14-5678/,asTyped:true,inSendForm:false},
 {label:'a full-width letter typed before a phone number',typed:'My phone is '+wide('x')+'012-345 6789 ok',sent:'My phone is [phone removed] ok',kinds:['phone'],absent:/012-345|345 6789/,asTyped:true,inSendForm:false},
 {label:'an invisible character between a letter and a phone number',typed:'My phone is x'+ZERO_WIDTH_SPACE+'012-345 6789 ok',sent:'My phone is [phone removed] ok',kinds:['phone'],absent:/012-345|345 6789/,asTyped:true,inSendForm:false},
 {label:'a full-width letter typed after a passport number',typed:'My passport is A1234567'+wide('b')+' ok',sent:'My passport is [passport removed] ok',kinds:['passport'],absent:/A1234567/,asTyped:true,inSendForm:false},
 // Shown only in the send form: what that form was added to the screen for.
 {label:'an invisible character inside an IC number',typed:'My IC is 8801'+ZERO_WIDTH_SPACE+'01-14-5678 ok',sent:'My IC is [ic removed] ok',kinds:['ic'],absent:/880101|14-5678/,asTyped:false,inSendForm:true},
 {label:'an IC number typed in full-width digits',typed:'My IC is '+wide('880101-14-5678')+' ok',sent:'My IC is [ic removed] ok',kinds:['ic'],absent:/880101|14-5678/,asTyped:false,inSendForm:true},
 // One hidden in each form, in the same words.
 {label:'one identifier hidden as typed and another hidden in the send form',typed:'My IC is 880101-14-5678'+ZERO_WIDTH_SPACE+'2 and my phone is '+wide('012-345 6789'),
  sent:'My IC is [ic removed] and my phone is [phone removed]',kinds:['ic','phone'],absent:/880101|14-5678|012-345|345 6789/,asTyped:true,inSendForm:true},
 // An invisible character inside a number or address whose second half is an identifier by itself: the first
 // reading takes the half, and the other half goes with it instead of being sent as a piece.
 {label:'an invisible character inside an account number',typed:'My account is 1234567'+ZERO_WIDTH_SPACE+'8901234567 ok',sent:'My account is [bank_account removed] ok',kinds:['bank_account'],absent:/1234567|890123/,asTyped:true,inSendForm:true},
 {label:'an invisible character inside an email address',typed:'My email is aisyah.'+ZERO_WIDTH_SPACE+'rahman@example.com ok',sent:'My email is [email removed] ok',kinds:['email'],absent:/aisyah|rahman|example\.com/i,asTyped:true,inSendForm:true},
 // The same with a dot typed against the half that was taken: more stands against the mark in the send form than
 // as typed, so the whole run goes.
 {label:'an invisible character inside an email address, before its dot',typed:'My email is aisyah'+ZERO_WIDTH_SPACE+'.rahman@example.com ok',sent:'My email is [email removed] ok',kinds:['email'],absent:/aisyah|rahman|example\.com/i,asTyped:true,inSendForm:true},
 {label:'an invisible character inside the last part of an email address',typed:'My email is aisyah@example.co'+ZERO_WIDTH_SPACE+'m.my ok',sent:'My email is [email removed] ok',kinds:['email'],absent:/aisyah|example\.co|m\.my/i,asTyped:true,inSendForm:true},
];
// An email address typed in a full-width, Chinese or Japanese input mode: its at sign, or the full stop of its domain,
// is not the ASCII one. The screen read no address in such words, as typed or in the send form, and the address reached
// the model. The send form now writes the full-width and the small at sign plain, as it already wrote the full-width
// and the small full stop, and writes the ideographic full stop plain where the first full stop of a domain belongs.
const WITHHELD='My email is [email removed] ok';
const TYPED_ADDRESS:readonly Readonly<{label:string;typed:string;sent:string}>[]=[
 {label:'a full-width at sign',typed:'My email is aisyah.rahman'+FULL_WIDTH_AT+'example.com ok',sent:WITHHELD},
 {label:'a small at sign',typed:'My email is aisyah.rahman'+SMALL_AT+'example.com ok',sent:WITHHELD},
 {label:'a full-width at sign and full-width full stops',typed:'My email is aisyah'+FULL_WIDTH_STOP+'rahman'+FULL_WIDTH_AT+'example'+FULL_WIDTH_STOP+'com ok',sent:WITHHELD},
 {label:'every character of it in full-width',typed:'My email is '+wide('aisyah.rahman@example.com')+' ok',sent:WITHHELD},
 // These two were written plain before the at sign was: the full stop needed no change.
 {label:'a full-width full stop in its domain',typed:'My email is aisyah.rahman@example'+FULL_WIDTH_STOP+'com ok',sent:WITHHELD},
 {label:'a small full stop in its domain',typed:'My email is aisyah.rahman@example'+SMALL_STOP+'com ok',sent:WITHHELD},
 {label:'an ideographic full stop in its domain',typed:'My email is aisyah.rahman@example'+IDEOGRAPHIC_STOP+'com ok',sent:WITHHELD},
 {label:'a half-width ideographic full stop in its domain',typed:'My email is aisyah.rahman@example'+HALF_WIDTH_IDEOGRAPHIC_STOP+'com ok',sent:WITHHELD},
 {label:'a full-width at sign and an ideographic full stop before each part of its domain',typed:'My email is aisyah.rahman'+FULL_WIDTH_AT+'example'+IDEOGRAPHIC_STOP+'com'+IDEOGRAPHIC_STOP+'my ok',sent:WITHHELD},
 {label:'both, inside Chinese sentences that keep their own full stops',typed:'我的邮箱是aisyah.rahman'+FULL_WIDTH_AT+'example'+IDEOGRAPHIC_STOP+'com'+IDEOGRAPHIC_STOP+'谢谢'+IDEOGRAPHIC_STOP,
  sent:'我的邮箱是[email removed]'+IDEOGRAPHIC_STOP+'谢谢'+IDEOGRAPHIC_STOP},
];
// Ordinary Chinese and Japanese text: the ideographic full stop ends a sentence and is sent as typed, also straight
// before Latin letters and after an at sign that is no address.
const CJK_AS_TYPED:readonly Readonly<{label:string;typed:string}>[]=[
 {label:'Chinese sentences that end with the ideographic full stop',typed:'我想请假'+IDEOGRAPHIC_STOP+'明天可以吗'+IDEOGRAPHIC_STOP},
 {label:'Japanese sentences',typed:'有給休暇を申請したいです'+IDEOGRAPHIC_STOP+'よろしくお願いします'+IDEOGRAPHIC_STOP},
 {label:'a full stop straight before Latin letters, with no address',typed:'我明天OK'+IDEOGRAPHIC_STOP+'PDF可以吗'+IDEOGRAPHIC_STOP},
 {label:'an at sign that is no address, before a full stop and Latin letters',typed:'我在群里@team'+IDEOGRAPHIC_STOP+'OK吗'},
];
describe('the send form and the identifier screen',()=>{
 it.each(FOOTNOTED)('still screens an identifier with $label',({typed,sent,kind})=>{
  expect(sendForm(typed)).toBe(typed);
  expect(screenIdentifiers(sendForm(typed))).toEqual({text:sent,count:1,kinds:[kind]});
 });
 it('has the reviewer\'s four cases and two with a letter, and screens a number typed all in full-width digits, which it could not read before',()=>{
  expect(FOOTNOTED.map(entry=>entry.kind)).toEqual(['ic','ic','ic','phone','passport','phone']);
  const wideNumber='My IC is '+wide('880101-14-5678');
  expect(screenIdentifiers(wideNumber).count).toBe(0);
  expect(screenIdentifiers(sendForm(wideNumber))).toEqual({text:'My IC is [ic removed]',count:1,kinds:['ic']});
 });
 it('sends neither number in a whole turn, and keeps each footnote mark where it was typed',async()=>{
  const question='My IC is 880101-14-5678'+SUPERSCRIPT_TWO+' and my phone is 012-345 6789'+SUPERSCRIPT_TWO;
  const {model,result}=await turn(question);
  expect(model.requests).toHaveLength(1);
  expect(model.requests[0].messages.at(-1)).toEqual({role:'user',content:LABEL+'\nMy IC is [ic removed]'+SUPERSCRIPT_TWO+' and my phone is [phone removed]'+SUPERSCRIPT_TWO});
  expect(sentBytes(model)).not.toMatch(/880101|14-5678|345 6789/);
  expect(result.trace.screening).toMatchObject({question:2,history:0,memory:0,tools:0,kinds:['ic','phone'],names:{question:0,history:0,memory:0,tools:0,failed:false}});
  expect(result.personTurn[0]).toEqual({role:'user',content:question});
 });
 it.each(EITHER_FORM)('takes an identifier that one form hides: $label',async({typed,sent,kinds,absent,asTyped,inSendForm})=>{
  // Which reading shows it, by the screen alone: the words as typed, their send form, or both.
  expect([screenIdentifiers(typed).count>0,screenIdentifiers(sendForm(typed)).count>0],'what each form shows').toEqual([asTyped,inSendForm]);
  const {model,result}=await turn(typed);
  expect(model.requests).toHaveLength(1);
  expect(model.requests[0].messages.at(-1)).toEqual({role:'user',content:LABEL+'\n'+sent});
  expect(sentBytes(model)).not.toMatch(absent);
  expect(result.trace.screening).toMatchObject({question:kinds.length,history:0,memory:0,tools:0,kinds:[...kinds]});
  expect(result.personTurn[0]).toEqual({role:'user',content:typed});
 });
 it('has both ways an identifier was hidden from the screen, each closed, and screens plain words exactly as before',async()=>{
  // Hidden by the send form (shown only as typed): the regression of the second reading. Hidden as typed (shown only
  // in the send form): what the send form was added to the screen for. A row that both forms show in part is the
  // number or address an invisible character cuts in two.
  expect(EITHER_FORM.filter(entry=>entry.asTyped&&!entry.inSendForm).length).toBeGreaterThanOrEqual(5);
  expect(EITHER_FORM.filter(entry=>!entry.asTyped&&entry.inSendForm).length).toBeGreaterThanOrEqual(2);
  expect(EITHER_FORM.filter(entry=>entry.asTyped&&entry.inSendForm).length).toBeGreaterThanOrEqual(2);
  // Plain words: what is typed against an identifier in ordinary letters stays, as it always has.
  const plain='My IC is 880101-14-5678a and ID880101-14-5678, phone 012-345 6789.';
  const {model,result}=await turn(plain);
  expect(model.requests[0].messages.at(-1)).toEqual({role:'user',content:LABEL+'\nMy IC is [ic removed]a and ID[ic removed], phone [phone removed].'});
  expect(screenIdentifiers(plain).text).toBe('My IC is [ic removed]a and ID[ic removed], phone [phone removed].');
  expect(result.trace.screening).toMatchObject({question:3,kinds:['ic','phone']});
 });
 it('declared: a run of digits that neither form shows as an identifier is not taken',async()=>{
  // An invisible character inside the number and another before one more digit: as typed the number is in pieces, and
  // in the send form it is thirteen digits, which is no IC number by the screen's own rule. So it was before S6a.
  const typed='My IC is 8801'+ZERO_WIDTH_SPACE+'01-14-5678'+ZERO_WIDTH_SPACE+'2 ok';
  expect([screenIdentifiers(typed).count,screenIdentifiers(sendForm(typed)).count]).toEqual([0,0]);
  const {model,result}=await turn(typed);
  expect(model.requests[0].messages.at(-1)).toEqual({role:'user',content:LABEL+'\nMy IC is 880101-14-56782 ok'});
  expect(result.trace.screening).toMatchObject({question:0,kinds:[]});
 });
});

describe('the send form and an email address typed in a full-width, Chinese or Japanese input mode',()=>{
 it('writes the at sign plain, and the ideographic full stop where the first full stop of a domain belongs',()=>{
  expect(sendForm('a'+FULL_WIDTH_AT+'b')).toBe('a@b');expect(sendForm('a'+SMALL_AT+'b')).toBe('a@b');
  expect(sendForm('aisyah@example'+IDEOGRAPHIC_STOP+'com')).toBe('aisyah@example.com');
  expect(sendForm('aisyah@example'+HALF_WIDTH_IDEOGRAPHIC_STOP+'com'+IDEOGRAPHIC_STOP+'my')).toBe('aisyah@example.com.my');
  // Each at sign is read forward once: two addresses in a row are both written in one pass, and the form is stable.
  expect(sendForm('x@y'+IDEOGRAPHIC_STOP+'zz@w'+IDEOGRAPHIC_STOP+'vv')).toBe('x@y.zz@w.vv');
  for(const {typed} of [...TYPED_ADDRESS,...CJK_AS_TYPED]){const once=sendForm(typed);expect(sendForm(once),typed).toBe(once);}
  // No other full-width sign is rewritten: only what a name, a number or an address is written with.
  expect(sendForm(wide('#$%&*+=_'))).toBe(wide('#$%&*+=_'));
 });
 it.each(TYPED_ADDRESS)('withholds an email address typed with $label',async({typed,sent})=>{
  // As typed the screen reads no address in these words: the at sign or the full stop it looks for is not there.
  expect(screenIdentifiers(typed).count).toBe(0);
  expect(screenIdentifiers(sendForm(typed))).toEqual({text:sent,count:1,kinds:['email']});
  const {model,result}=await turn(typed);
  expect(model.requests).toHaveLength(1);
  expect(model.requests[0].messages.at(-1)).toEqual({role:'user',content:LABEL+'\n'+sent});
  expect(sentBytes(model)).not.toMatch(/aisyah|rahman/i);
  expect(result.trace.screening).toMatchObject({question:1,history:0,memory:0,tools:0,kinds:['email'],names:{question:0,history:0,memory:0,tools:0,failed:false}});
  expect(result.personTurn[0]).toEqual({role:'user',content:typed});
 });
 it.each(CJK_AS_TYPED)('sends as typed: $label',async({typed})=>{
  expect(sendForm(typed)).toBe(typed);
  const {model,result}=await turn(typed);
  expect(model.requests).toHaveLength(1);
  expect(model.requests[0].messages.at(-1)).toEqual({role:'user',content:LABEL+'\n'+typed});
  expect(result.trace.screening).toMatchObject({question:0,history:0,memory:0,tools:0,kinds:[],names:{question:0,history:0,memory:0,tools:0,failed:false}});
 });
 it('keeps the full stop that ends a sentence after an address',async()=>{
  // The domain already has its full stop, so the ideographic one after it is the sentence's, whatever follows it.
  const latinNext='请发到hr@example.com'+IDEOGRAPHIC_STOP+'Thanks';
  expect(sendForm(latinNext)).toBe(latinNext);
  expect(screenIdentifiers(sendForm(latinNext)).text).toBe('请发到[email removed]'+IDEOGRAPHIC_STOP+'Thanks');
  const typed='请发到hr@example.com'+IDEOGRAPHIC_STOP+'谢谢'+IDEOGRAPHIC_STOP;
  const {model,result}=await turn(typed);
  expect(model.requests).toHaveLength(1);
  expect(model.requests[0].messages.at(-1)).toEqual({role:'user',content:LABEL+'\n请发到[email removed]'+IDEOGRAPHIC_STOP+'谢谢'+IDEOGRAPHIC_STOP});
  expect(result.trace.screening).toMatchObject({question:1,history:0,memory:0,tools:0,kinds:['email']});
 });
 it('declared: what is still no address to the screen, and the over-removal that comes with the domain rule',()=>{
  const screened=(typed:string)=>screenIdentifiers(sendForm(typed)).text;
  // A mark that only looks like a full stop, for which Unicode gives no full stop: the address is sent.
  const dotted='Mail aisyah@example'+MIDDLE_DOT+'com ok';
  expect(sendForm(dotted)).toBe(dotted);expect(screened(dotted)).toBe(dotted);
  // A character in the part before the at sign that the screen does not read as part of an address: the screen
  // takes the address from there on, and what stands before that character is sent.
  expect(screened('Mail payroll'+IDEOGRAPHIC_STOP+'team@example.com ok')).toBe('Mail payroll'+IDEOGRAPHIC_STOP+'[email removed] ok');
  expect(screened('Mail payroll'+FULL_WIDTH_PLUS+'team@example.com ok')).toBe('Mail payroll'+FULL_WIDTH_PLUS+'[email removed] ok');
  // An ideographic full stop after a domain that already has a full stop is read as the end of a sentence, so a last
  // part of the domain typed after it is sent.
  expect(screened('Mail aisyah@example.com'+IDEOGRAPHIC_STOP+'my ok')).toBe('Mail [email removed]'+IDEOGRAPHIC_STOP+'my ok');
  // Accepted over-removal: the address was typed with the ideographic full stop, the sentence ends with one too, and
  // the next word follows with no space. It is read as one more part of the domain and goes with the address.
  const run='Mail hr@example'+IDEOGRAPHIC_STOP+'com'+IDEOGRAPHIC_STOP+'Thanks';
  expect(sendForm(run)).toBe('Mail hr@example.com.Thanks');expect(screened(run)).toBe('Mail [email removed]');
 });
 it('reads each at sign once, however long the text',()=>{
  // Many short addresses, and one label of 200,000 letters with no second label after its stop.
  const many=('a@b'+IDEOGRAPHIC_STOP).repeat(50_000),oneLabel='x@'+'a'.repeat(200_000)+IDEOGRAPHIC_STOP;
  const started=performance.now();
  const manyOut=sendForm(many),oneLabelOut=sendForm(oneLabel);
  const elapsed=performance.now()-started;
  expect(manyOut).toBe('a@b.'.repeat(49_999)+'a@b'+IDEOGRAPHIC_STOP);expect(oneLabelOut).toBe(oneLabel);
  expect(elapsed).toBeLessThan(HARNESS_SPEC.typedNames.maxMillis);
 });
});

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
 it('gives the tools the person\'s words in the form the model read, so a reason in those words is still the person\'s own',async()=>{
  // The second reading, finding 2: the tools were given the words as typed, but a name comes back into a tool's
  // arguments in the send form. With a zero-width space typed inside the name, the reason the model passed on was not
  // found in the person's own words (core/proposals/suggested.ts keeps a reason only when it is there) and was dropped.
  const question='Ai'+ZERO_WIDTH_SPACE+'syah binti Rahman will cover for me, please apply my leave',reason='Aisyah binti Rahman will cover for me';
  const fake=fakeTools(),words:(string|undefined)[]=[];
  const tools:ToolProvider=async(ctx,scope,actions)=>{words.push(scope.personWords);return fake.provider(ctx,scope,actions);};
  const {model,result}=await turn(question,[{calls:[{name:'suggest_action',args:{action:'leave.apply',details:{reason:'{{T1}} will cover for me'}}}]},{final:{reply:'{{T1}} is noted as your cover.'}}],{tools});
  expect(model.requests[0].messages.at(-1)).toEqual({role:'user',content:LABEL+'\n{{T1}} will cover for me, please apply my leave'});
  expect(fake.dispatched).toEqual([{tool:'suggest_action',input:{action:'leave.apply',details:{reason}}}]);
  // The words the tools were given hold that reason; the words as typed, with the hidden character, do not.
  expect(words).toEqual(['Aisyah binti Rahman will cover for me, please apply my leave']);
  expect(words[0]).toContain(reason);expect(question).not.toContain(reason);
  expect(result.personTurn[0]).toEqual({role:'user',content:question});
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
