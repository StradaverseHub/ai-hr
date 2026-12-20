/** Boards 36a2e10b (Branch performance rating table) and a40dcebd (YER Branch and bonus segment in Data Centre).
 *  Pure and client-safe: no database, session or pay value.
 *
 *  One owner per fact (migration 8290): the Branch performance rating table owns each YER Branch of a reward year and
 *  its rating; Data Centre owns each person's YER Branch and bonus segment. A branch-factor review reads both through
 *  app.reward_unit_merit ('branch'); withBranchTable applies them to the policy and the entries the engine prices,
 *  never to the stored review, its entries or its digest. A UA rating means nil: the UA column of every segment's
 *  factors is 0 for a review that uses the table. A review approved or posted before the change, or one whose year has
 *  no table rows, gets NULL facts and keeps its own values. */
import {performances,type RewardEntry,type RewardPolicy} from './model';
import {BRANCH_SEGMENTS} from './matrices-model';

export type RewardBranchRating=typeof performances[number];
export type RewardBranchSegment=typeof BRANCH_SEGMENTS[number];
export const REWARD_BRANCH_RATINGS=['OU','AE','ME','BE','UA'] as const satisfies readonly RewardBranchRating[];
/** A review's branch facts: the year's live ratings by YER Branch code and each person's [code, segment] ('' when
 *  missing, so the engine's PPCH-01 block applies). */
export type RewardBranchFacts={year:number;ratings:Record<string,RewardBranchRating>;names?:Record<string,string>;people:Record<string,[string,string]>}|null;

/** The policy and entries the engine prices for a branch-factor review that uses the table. */
export function withBranchTable<P extends Pick<RewardPolicy,'bonusStructure'|'branchFactors'|'branchRatings'>>(policy:P,entries:RewardEntry[],facts:RewardBranchFacts|undefined):{policy:P;entries:RewardEntry[]}{
 if(!facts||policy.bonusStructure!=='branch')return{policy,entries};
 const branchFactors=Object.fromEntries(Object.entries(policy.branchFactors).map(([segment,row])=>[segment,[0,...row.slice(1)]])) as P['branchFactors'];
 const ratings:Record<string,RewardBranchRating>={};
 for(const [code,rating] of Object.entries(facts.ratings??{}))if((performances as readonly string[]).includes(rating))ratings[code]=rating;
 return{policy:{...policy,branchFactors,branchRatings:ratings},entries:entries.map(entry=>{
  const person=facts.people?.[entry.source.employmentId];
  return{...entry,facts:{...entry.facts,branch:person?.[0]??'',segment:person?.[1]??''}};
 })};
}

/** "ME → 1.00 / 1.00 / 1.00" (Sales / Non-sales / Non-exec), "UA → nil", or null without a rating. */
export function branchFactorText(rating:RewardBranchRating|null|undefined,factors:Record<string,readonly number[]>):string|null{
 if(!rating)return null;
 if(rating==='UA')return'UA → nil';
 const index=performances.indexOf(rating);
 return`${rating} → ${BRANCH_SEGMENTS.map(segment=>{const value=factors[segment]?.[index];return typeof value==='number'?(value/10000).toFixed(2):'—';}).join(' / ')}`;
}

/** The segment as stored, from any case ('non sales', 'Non-Sales'), or null. */
export function canonicalSegment(raw:string):RewardBranchSegment|null{
 const key=raw.trim().toLowerCase().replace(/[\s_]+/g,'-');
 return BRANCH_SEGMENTS.find(segment=>segment.toLowerCase()===key)??null;
}

const header=(cell:string)=>cell.replace(/^﻿/,'').trim().toLowerCase().replace(/[\s_]+/g,' ');
function columns(head:string[],wanted:Record<string,readonly string[]>){
 const names=head.map(header);
 return Object.fromEntries(Object.entries(wanted).map(([key,aliases])=>[key,names.findIndex(name=>aliases.includes(name))])) as Record<string,number>;
}

// ── Rating table upload (36a2e10b) ─────────────────────────────────────────────────────────────────────────────
export const BRANCH_RATING_TEMPLATE_HEADERS=['YER Branch code','YER Branch name','Company','Rating','Note'] as const;
export const BRANCH_RATING_UPLOAD_MAX_ROWS=2000;
export type BranchRatingUploadReason='code'|'name'|'company'|'rating'|'note'|'duplicate';
export type BranchRatingUploadRow={line:number;id:string|null;revision:number|null;code:string;name:string;companyId:string;rating:RewardBranchRating|null;note:string|null;
 systemLabelId:string|null;suppliedByPersonId:string|null};
export type BranchRatingUploadPreview={add:BranchRatingUploadRow[];update:BranchRatingUploadRow[];unchanged:number;rejected:{line:number;code:string;reason:BranchRatingUploadReason}[];headers:boolean};
type ExistingBranch={id:string;revision:number;code:string;name:string;companyId:string;rating:RewardBranchRating|null;note:string|null;archived:boolean;systemLabelId:string|null;suppliedByPersonId:string|null};

/** Classify an uploaded rating table: rows to add (a new code), to update (a live code whose name, company, rating or
 *  note differs) and rejected rows with the reason. A blank rating is "Not rated". Nothing is saved here. */
export function classifyBranchRatingUpload(rows:string[][],lines:number[],existing:readonly ExistingBranch[],companies:readonly {id:string;name:string}[]):BranchRatingUploadPreview{
 const empty:BranchRatingUploadPreview={add:[],update:[],unchanged:0,rejected:[],headers:false};
 if(!rows.length)return empty;
 const col=columns(rows[0],{code:['yer branch code','code','branch code'],name:['yer branch name','name','branch name'],company:['company'],rating:['rating','branch rating'],note:['note']});
 if(col.code<0||col.name<0||col.company<0||col.rating<0)return empty;
 const live=new Map(existing.filter(row=>!row.archived).map(row=>[row.code.toLowerCase(),row]));
 const byName=new Map<string,string[]>();for(const c of companies)byName.set(c.name.trim().toLowerCase(),[...(byName.get(c.name.trim().toLowerCase())??[]),c.id]);
 const ids=new Set(companies.map(c=>c.id));
 const seen=new Set<string>(),out:BranchRatingUploadPreview={...empty,headers:true};
 rows.slice(1).forEach((cells,i)=>{
  const line=lines[i+1]??i+2,cell=(k:number)=>k>=0?(cells[k]??'').trim():'';
  const code=cell(col.code),name=cell(col.name),companyText=cell(col.company),ratingText=cell(col.rating).toUpperCase(),note=cell(col.note)||null;
  if(!code&&!name&&!companyText&&!ratingText&&!note)return;
  const reject=(reason:BranchRatingUploadReason)=>{out.rejected.push({line,code,reason});};
  if(!code||code.length>40)return reject('code');
  if(seen.has(code.toLowerCase()))return reject('duplicate');
  seen.add(code.toLowerCase());
  if(!name||name.length>100)return reject('name');
  const matched=ids.has(companyText)?[companyText]:byName.get(companyText.toLowerCase())??[];
  if(matched.length!==1)return reject('company');
  if(ratingText&&!(REWARD_BRANCH_RATINGS as readonly string[]).includes(ratingText))return reject('rating');
  if(note&&note.length>500)return reject('note');
  const rating=(ratingText||null) as RewardBranchRating|null,current=live.get(code.toLowerCase());
  const row:BranchRatingUploadRow={line,id:current?.id??null,revision:current?.revision??null,code:current?.code??code,name,companyId:matched[0],rating,note,
   systemLabelId:current?.systemLabelId??null,suppliedByPersonId:current?.rating===rating?current?.suppliedByPersonId??null:null};
  if(!current)out.add.push(row);
  else if(current.name!==name||current.companyId!==row.companyId||current.rating!==rating||(current.note??null)!==note)out.update.push(row);
  else out.unchanged++;
 });
 return out;
}

// ── YER Branch upload (a40dcebd) ───────────────────────────────────────────────────────────────────────────────
export const YER_BRANCH_TEMPLATE_HEADERS=['Employee ID','Name','Company','HR branch','YER Branch','Bonus segment'] as const;
export const YER_BRANCH_UPLOAD_MAX_ROWS=20000;
export type YerUploadReason='notFound'|'notBranchCompany'|'branch'|'segment'|'duplicate';
export type YerUploadFacts={people:Record<string,{employmentId:string;companyId:string;branchId:string|null;segment:string|null;revision:number|null}>;known:string[];branches:Record<string,string>};
export type YerUploadRow={line:number;employeeCode:string;employmentId:string;branchId:string;segment:RewardBranchSegment};
export type YerUploadPreview={add:YerUploadRow[];update:YerUploadRow[];unchanged:number;rejected:{line:number;employeeCode:string;reason:YerUploadReason;value?:string}[];headers:boolean};

/** The employee IDs of an uploaded YER Branch file (for the one facts read). */
export function yerUploadCodes(rows:string[][]):string[]{
 if(!rows.length)return[];
 const col=columns(rows[0],{code:['employee id','employee code','id']});
 return col.code<0?[]:[...new Set(rows.slice(1).map(cells=>(cells[col.code]??'').trim()).filter(Boolean))];
}
/** Classify an uploaded YER Branch file against the year's facts: add (no value yet), update (a different value),
 *  unchanged, or rejected with the plan's reasons. Every accepted row has a branch and a segment. */
export function classifyYerUpload(rows:string[][],lines:number[],facts:YerUploadFacts):YerUploadPreview{
 const empty:YerUploadPreview={add:[],update:[],unchanged:0,rejected:[],headers:false};
 if(!rows.length)return empty;
 const col=columns(rows[0],{code:['employee id','employee code','id'],branch:['yer branch','yer branch code'],segment:['bonus segment','segment']});
 if(col.code<0||col.branch<0||col.segment<0)return empty;
 const known=new Set(facts.known),seen=new Set<string>(),out:YerUploadPreview={...empty,headers:true};
 rows.slice(1).forEach((cells,i)=>{
  const line=lines[i+1]??i+2,cell=(k:number)=>(cells[k]??'').trim();
  const employeeCode=cell(col.code),branchText=cell(col.branch),segmentText=cell(col.segment);
  if(!employeeCode&&!branchText&&!segmentText)return;
  const reject=(reason:YerUploadReason,value?:string)=>{out.rejected.push({line,employeeCode,reason,...(value!==undefined?{value}:{})});};
  if(seen.has(employeeCode))return reject('duplicate');
  seen.add(employeeCode);
  const person=facts.people[employeeCode];
  if(!person)return reject(known.has(employeeCode)?'notBranchCompany':'notFound');
  // "KLG · Klang" from the template's display keeps working: the code is the part before " · ".
  const code=branchText.split(' · ')[0].trim(),branchId=code?facts.branches[code.toLowerCase()]:undefined;
  if(!branchId)return reject('branch',code);
  const segment=canonicalSegment(segmentText);
  if(!segment)return reject('segment',segmentText);
  const row:YerUploadRow={line,employeeCode,employmentId:person.employmentId,branchId,segment};
  if(person.revision===null)out.add.push(row);
  else if(person.branchId!==branchId||person.segment!==segment)out.update.push(row);
  else out.unchanged++;
 });
 return out;
}
