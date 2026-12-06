/** Boards 5932fc04 + 8144aa3b — Data Centre › IR / ER cases (docs/adr/2026-11-30-reward-desk-data-centre-matrices.md,
 * amended 5 December 2026). Pure and client-safe: the case shape the list returns, the upload template and the
 * parsing of its rows. The case list (public.reward_er_case, migration 8410) is the one owner; only Group Rewards,
 * HR Admin and the Group ER contact read or change it. */
import {z} from 'zod';
import type {BulkJobProgress} from '../../lib/bulk-job';

export type RewardErCaseStatus='active'|'closed';
export type RewardErCaseSource='manual'|'data_check'|'core'|'upload';
export type RewardErCaseRow={id:string;revision:number;employmentId:string;employeeCode:string;name:string;companyId:string;company:string;businessUnit:string|null;
 caseRef:string;recordedOn:string;rewardYear:number;promotion:boolean;bonus:boolean;increment:boolean;status:RewardErCaseStatus;source:RewardErCaseSource;
 note:string|null;closedReason:string|null;closedAt:string|null;createdByName:string|null;createdAt:string;
 /** Added or changed in the last 7 days: the list's "New" badge (no per-user visit marker exists). */
 isNew:boolean};
export type RewardErCaseList={year:number;years:number[];summary:{active:number;cases:number;closed:number;recent:number};caseDue:string|null;
 companies:{id:string;name:string}[];businessUnits:{id:string;name:string}[];total:number;rows:RewardErCaseRow[];page:number;pageSize:number;
 /** The viewer's latest upload job (bulk-job kernel), for its progress line; absent or null when there is none. */
 upload?:BulkJobProgress|null};
/** The finished upload job's result (packs/rewards/er-case-upload-job.ts). */
export type RewardErCaseUploadResult={added:number;updated:number;rejected:number;failed:number};
export function isRewardErCaseUploadResult(value:unknown):value is RewardErCaseUploadResult{
 return!!value&&typeof value==='object'&&['added','updated','rejected'].every(k=>typeof (value as Record<string,unknown>)[k]==='number');
}
export const REWARD_ER_CASE_PAGE_SIZE=50;
export const REWARD_ER_CASE_UPLOAD_MAX_ROWS=2000;
export const REWARD_ER_CASE_UPLOAD_MAX_BYTES=2_000_000;

/** The template's columns, in order. */
export const REWARD_ER_CASE_TEMPLATE_HEADERS=['Employee ID','Case reference','Date recorded (YYYY-MM-DD)','Reward year','No promotion (Y/N)','No bonus (Y/N)','No increment (Y/N)','Status (Active/Closed)','Note'] as const;
export const rewardErCaseTemplateCsv=()=>`﻿${REWARD_ER_CASE_TEMPLATE_HEADERS.join(',')}\r\nE0001,IR-2026-001,2026-10-15,2026,Y,Y,Y,Active,\r\n`;

/** One parsed upload row (the database resolves the employee and decides add / update / unchanged / rejected). */
export type RewardErCaseUploadRow={line:number;employeeCode:string;caseRef:string;recordedOn:string|null;rewardYear:string;promotion:boolean|null;bonus:boolean|null;
 increment:boolean|null;status:RewardErCaseStatus|null;note:string|null};
export type RewardErCaseUploadReason='employee'|'ambiguous'|'year'|'reference'|'date'|'effects'|'status'|'note'|'duplicate'|'closeUnknown'|'reopen'|'header'|'empty'|'tooMany';
export type RewardErCaseUploadOutcome='add'|'update'|'unchanged'|'rejected';
export type RewardErCaseUploadChecked=RewardErCaseUploadRow&{name:string|null;outcome:RewardErCaseUploadOutcome;reason:RewardErCaseUploadReason|null};

const yesNo=(v:string):boolean|null=>{const s=v.trim().toLowerCase();return['y','yes','true','1'].includes(s)?true:['n','no','false','0'].includes(s)?false:null;};
const day=(v:string):string|null=>{const s=v.trim();if(/^\d{4}-\d{2}-\d{2}$/.test(s)&&!Number.isNaN(Date.parse(`${s}T00:00:00Z`))&&new Date(`${s}T00:00:00Z`).toISOString().slice(0,10)===s)return s;
 const m=/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);if(m){const iso=`${m[3]}-${m[2].padStart(2,'0')}-${m[1].padStart(2,'0')}`;return day(iso);}return null;};
const status=(v:string):RewardErCaseStatus|null=>{const s=v.trim().toLowerCase();return s===''||s==='active'?'active':s==='closed'?'closed':null;};

/** Rows from the file's cells (first row the header). Problems with the file itself are returned instead of rows. */
export function rewardErCaseUploadFromCells(cells:readonly (readonly string[])[],lines?:readonly number[]):{rows:RewardErCaseUploadRow[];problem:RewardErCaseUploadReason|null}{
 const [header,...body]=cells;
 if(!header||header.length<REWARD_ER_CASE_TEMPLATE_HEADERS.length-1||!/employee/i.test(header[0]??'')||!/case/i.test(header[1]??''))return{rows:[],problem:'header'};
 const filled=body.map((row,i)=>({row,line:lines?.[i+1]??i+2})).filter(({row})=>row.some(c=>String(c??'').trim()!==''));
 if(!filled.length)return{rows:[],problem:'empty'};
 if(filled.length>REWARD_ER_CASE_UPLOAD_MAX_ROWS)return{rows:[],problem:'tooMany'};
 return{problem:null,rows:filled.map(({row,line})=>{const c=(i:number)=>String(row[i]??'').trim();
  return{line,employeeCode:c(0).slice(0,60),caseRef:c(1).slice(0,120),recordedOn:day(c(2)),rewardYear:c(3).slice(0,8),promotion:yesNo(c(4)),bonus:yesNo(c(5)),increment:yesNo(c(6)),
   status:status(c(7)),note:c(8)?c(8).slice(0,2100):null};})};
}

export const rewardErCaseSaveSchema=z.object({id:z.uuid().nullable(),revision:z.number().int().nonnegative(),employmentId:z.uuid().nullable(),rewardYear:z.number().int().min(2000).max(2200),
 caseRef:z.string().trim().min(1).max(80),recordedOn:z.iso.date(),promotion:z.boolean(),bonus:z.boolean(),increment:z.boolean(),note:z.string().trim().max(2000),
 reason:z.string().trim().max(2000)}).strict()
 .refine(v=>v.promotion||v.bonus||v.increment,'effects').refine(v=>v.id!==null||v.employmentId!==null,'employee').refine(v=>v.id===null||v.reason.length>=10,'reason');
export const rewardErCaseCloseSchema=z.object({id:z.uuid(),revision:z.number().int().min(1),reason:z.string().trim().min(10).max(2000)}).strict();

/** What Team Review shows the business for an active case: the words only, never the reference or the note. */
export const REWARD_IR_ER_NOT_ELIGIBLE='Not eligible – IR / ER case';
export const REWARD_IR_ER_NOMINATION_REMOVED='Nomination removed – IR / ER case';
