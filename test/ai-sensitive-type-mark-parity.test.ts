/** AI-native S6b (migration 9500) — the backfill's word list is today's list, and its SQL pattern decides every name
 * the way the JavaScript expression does (coordinator ruling 1, 14 December 2026: existing types keep today's
 * behaviour). No database: the migration text is read and its pattern rebuilt exactly as its DO block builds it.
 * The same fixtures run through PostgreSQL in test/ai-sensitive-type-mark-upgrade.test.ts. Fictional names only. */
import {readFileSync} from 'node:fs';
import {describe,expect,it} from 'vitest';
import {SENSITIVE_LABEL} from '../core/harness/disclosure';
import {FROZEN_SENSITIVE_LABEL,seededLeaveTypeAiSensitive,seededPayItemAiSensitive} from '../core/ai-sensitive-names';
import {LEGACY_SENSITIVE_LABEL,NAME_FIXTURES,legacyAiSensitive} from './helpers/ai-sensitive-legacy';

const sql=readFileSync('db/migrations/9500_ai_sensitive_type_mark.sql','utf8');
const constant=(name:string)=>{
 const match=new RegExp(`^ ${name} constant text:='([^']*)';$`,'m').exec(sql);
 expect(match,`9500 declares ${name}`).not.toBeNull();
 return match![1];
};
const words=constant('words'),word=constant('word'),other=constant('other'),upper=constant('upper'),lower=constant('lower');
/** The DO block's own construction: pattern:='(^|'||other||')(?:'||replace(words,'\w',word)||')($|'||other||')'. */
const pattern=new RegExp('(^|'+other+')(?:'+words.split('\\w').join(word)+')($|'+other+')');
/** translate(name,upper,lower): ASCII capitals only. */
const translate=(name:string)=>[...name].map(ch=>{const at=upper.indexOf(ch);return at<0?ch:lower[at];}).join('');
const sqlDecides=(name:string)=>pattern.test(translate(name));

describe('9500 sensitive-mark backfill: today\'s word list, decided the way the code decides it',()=>{
 it('copies SENSITIVE_LABEL\'s alternatives byte for byte, and the frozen test copy is the same expression',()=>{
  expect(new RegExp('\\b(?:'+words+')\\b','i').source).toBe(SENSITIVE_LABEL.source);
  expect(SENSITIVE_LABEL.flags).toBe('i');
  expect(LEGACY_SENSITIVE_LABEL.source).toBe(SENSITIVE_LABEL.source);
  expect(LEGACY_SENSITIVE_LABEL.flags).toBe(SENSITIVE_LABEL.flags);
  // The product's frozen copy, which marks the standard types it seeds (core/ai-sensitive-names.ts), is the same
  // expression: a new tenant's catalogue is marked exactly as 9500 marked an existing tenant's.
  expect(FROZEN_SENSITIVE_LABEL.source).toBe(LEGACY_SENSITIVE_LABEL.source);
  expect(FROZEN_SENSITIVE_LABEL.flags).toBe(LEGACY_SENSITIVE_LABEL.flags);
 });
 it('spells \\b and \\w as explicit ASCII classes and folds ASCII capitals only',()=>{
  expect(word).toBe('[abcdefghijklmnopqrstuvwxyz0123456789_]');
  expect(other).toBe('[^abcdefghijklmnopqrstuvwxyz0123456789_]');
  expect(upper).toBe('ABCDEFGHIJKLMNOPQRSTUVWXYZ');
  expect(lower).toBe('abcdefghijklmnopqrstuvwxyz');
  // Every alternative starts and ends with a word character, so a boundary next to it is exactly a non-word
  // neighbour or the end of the text: the consuming groups in the SQL pattern equal JavaScript's \b.
  for(const alternative of words.split('|')){
   expect(alternative,alternative).toMatch(/^[a-z]/);
   expect(alternative,alternative).toMatch(/(?:[a-z]\??|\\w\*|\)\?)$/);
  }
  // The migration never folds case with lower(), which would turn a non-ASCII letter into an ASCII one.
  const code=sql.replace(/--[^\n]*/g,'');
  expect(code).not.toMatch(/\blower\s*\(/i);
  expect(code).not.toMatch(/~\*/);
 });
 it.each(NAME_FIXTURES)('decides %j as %s, as the code does',(name,expected)=>{
  expect(SENSITIVE_LABEL.test(name),'today\'s expression').toBe(expected);
  expect(sqlDecides(name),'the 9500 pattern over translate()').toBe(expected);
  expect(seededPayItemAiSensitive(name),'the product\'s seeding rule').toBe(expected);
  expect(seededLeaveTypeAiSensitive(name,null),'the product\'s seeding rule').toBe(expected);
 });
 it('reads every name the application shows: localized leave names, the payslip label, string values only',()=>{
  expect(legacyAiSensitive('leave_type',{name:'Special Leave',i18n:{ms:{name:'Cuti Sakit'}}})).toBe(true);
  expect(legacyAiSensitive('leave_type',{name:'Special Leave',i18n:{ms:{name:'Cuti Khas'},zh:{name:'特别假'}}})).toBe(false);
  expect(legacyAiSensitive('leave_type',{name:'Special Leave',i18n:{ms:'Cuti Sakit'}})).toBe(false);
  expect(legacyAiSensitive('leave_type',{name:'Special Leave',i18n:{ms:{name:['Cuti Sakit']}}})).toBe(false);
  expect(legacyAiSensitive('leave_type',{name:'Special Leave',i18n:[{name:'Medical'}]})).toBe(false);
  expect(legacyAiSensitive('pay_component',{name:'Allowance A',label:'Medical'})).toBe(true);
  expect(legacyAiSensitive('pay_component',{name:'Allowance A',label:null})).toBe(false);
  expect(legacyAiSensitive('claim_item',{name:'Dental',label:'ignored'})).toBe(true);
  expect(legacyAiSensitive('claim_type',{name:'Travel',i18n:{ms:{name:'Perubatan'}}})).toBe(false);
  // The product's seeding rule reads the same places.
  for(const i18n of [{ms:{name:'Cuti Sakit'}},{ms:{name:'Cuti Khas'},zh:{name:'特别假'}},{ms:'Cuti Sakit'},{ms:{name:['Cuti Sakit']}},[{name:'Medical'}],null,'Sick'])
   expect(seededLeaveTypeAiSensitive('Special Leave',i18n),JSON.stringify(i18n)).toBe(legacyAiSensitive('leave_type',{name:'Special Leave',i18n}));
  for(const label of ['Medical','Transport',null,undefined])
   expect(seededPayItemAiSensitive('Allowance A',label),String(label)).toBe(legacyAiSensitive('pay_component',{name:'Allowance A',label}));
  // The SQL reads the same places: the leave type's i18n object, each value an object, its name a string.
  expect(sql).toMatch(/jsonb_typeof\(t\.i18n\)='object'/);
  expect(sql).toMatch(/jsonb_typeof\(e\.value\)='object' AND jsonb_typeof\(e\.value->'name'\)='string'/);
  expect(sql).toMatch(/translate\(coalesce\(t\.label,''\),upper,lower\) ~ pattern/);
 });
});
