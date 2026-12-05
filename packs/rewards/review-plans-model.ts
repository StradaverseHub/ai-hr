/** Review Plans contracts. Client-safe configuration metadata; never individual pay. */
import {z} from 'zod';
import type {RewardCompanyClassification} from './company-picker';
import type {RewardPlanLibraryChoice} from './setup-query-owner';
export const rewardPlanTypes=['standard','uploaded','no_awards'] as const;
export type RewardReviewPlanType=typeof rewardPlanTypes[number];
export const rewardYearSettingsSchema=z.object({effectiveFrom:z.iso.date(),joinedBefore:z.iso.date(),confirmedBy:z.iso.date(),activeAsOf:z.iso.date(),blockedFrom:z.iso.date(),blockedTo:z.iso.date(),snapshotDate:z.iso.date()}).strict().refine(v=>v.blockedFrom<=v.blockedTo,'Invalid exclusion window');
export type RewardYearSettings=z.infer<typeof rewardYearSettingsSchema>;
export const rewardYearInputSchema=z.object({year:z.number().int().min(2000).max(2200),settings:rewardYearSettingsSchema}).strict();
export type RewardYearInput=z.infer<typeof rewardYearInputSchema>;
export type RewardPlanSuggestion={versionId:string|null;source:'previous-year'|'business-unit'|'group-default'|'multiple-matches'|'none';reviewed:boolean};
export type RewardReviewPlanRow={companyId:string;company:string;businessUnitId:string|null;businessUnit:string|null;revision:number;planVersionId:string|null;planType:RewardReviewPlanType;reason:string;salaryVersionId:string|null;bonusVersionId:string|null;salarySuggestion:RewardPlanSuggestion;bonusSuggestion:RewardPlanSuggestion;headcount:number;patEntered:boolean;/** 9f987772: 'own-pay', 'no-group-rewards' and 'uploaded-group-rewards' replace 'ready' for a creator without a seat who may not create it. */status:'draft'|'ready'|'own-pay'|'no-group-rewards'|'uploaded-group-rewards'|'reviews-created';canEdit:boolean;reviewUnitId:string|null;branchAcknowledged:boolean};
/** 347ff415: why a company in the viewer's scope is not in the grid. Static reasons (archived, currency, grouping, test,
 * and the Rewards classification test_demo / alias) are fixed on the company; structure reasons come from the company's
 * dated Business Unit at the grid's day (app.reward_review_plan_members) and are fixed on the Organization page
 * (bdaae643: the Business Unit is set there; the Group structure page is removed). */
export const rewardLeftOutStructureReasons=['structure_not_published','no_business_unit','parent_unavailable','structure_cycle','structure'] as const;
export type RewardLeftOutReason='archived'|'currency'|'grouping'|'test'|'test_demo'|'alias'|typeof rewardLeftOutStructureReasons[number];
/** Where a structure reason is fixed (bdaae643: the Organization page with Unmapped only switched on); the label key is
 * under rewardsReviewPlans.leftOutFix. Static reasons have none. */
export const REWARD_GROUP_STRUCTURE_HREF='/admin/organization?unmapped=1';
export function rewardLeftOutFix(reason:string):'publish'|'setUp'|'check'|null{return reason==='structure_not_published'?'publish':reason==='no_business_unit'?'setUp':reason==='parent_unavailable'||reason==='structure_cycle'||reason==='structure'?'check':null;}
export type RewardReviewPlanFilters={businessUnitId?:string;planType?:RewardReviewPlanType;missingSalary?:boolean;missingBonus?:boolean;unreviewed?:boolean};
export type RewardReviewPlansQuery={year:number;filters?:RewardReviewPlanFilters;page?:number};
export type RewardReviewPlans={years:number[];classificationCompanies:{id:string;name:string}[];classifications:RewardCompanyClassification[];canClassify:boolean;businessUnits:{id:string;name:string}[];excludedCompanies:{id:string;name:string;reason:RewardLeftOutReason}[];yearSettings:RewardYearSettings|null;suggestedYearSettings:RewardYearSettings;rows:RewardReviewPlanRow[];coverage:{total:number;ready:number;missingSalary:number;missingBonus:number;missingPat:number;unreviewed:number;reviewsCreated:number};libraries:RewardPlanLibraryChoice[];canCreateYear:boolean;canEdit:boolean;canCreateReviews:boolean;page:number;hasMore:boolean};
export const rewardPlanGridEditSchema=z.object({companyId:z.uuid(),expectedRevision:z.number().int().nonnegative(),planType:z.enum(rewardPlanTypes),reason:z.string().trim().max(4000).default(''),salaryVersionId:z.uuid().nullable(),bonusVersionId:z.uuid().nullable(),salaryReviewed:z.boolean(),bonusReviewed:z.boolean(),branchAcknowledged:z.boolean().default(false)}).strict().refine(v=>v.planType!=='no_awards'||v.reason.length>=10,'Give an exclusion reason of at least 10 characters');
export type RewardPlanGridEdit=z.infer<typeof rewardPlanGridEditSchema>;
export const rewardPlanGridInputSchema=z.object({year:z.number().int().min(2000).max(2200),edits:z.array(rewardPlanGridEditSchema).min(1).max(500)}).strict().refine(v=>new Set(v.edits.map(e=>e.companyId)).size===v.edits.length,'A company may be edited only once');
export type RewardPlanGridInput=z.infer<typeof rewardPlanGridInputSchema>;
/** Calendar-year shift clamps leap day rather than silently rolling into March. */
export function shiftRewardYearDate(date:string,years:number){const [y,m,d]=date.split('-').map(Number),target=y+years,last=new Date(Date.UTC(target,m,0)).getUTCDate();return`${target}-${String(m).padStart(2,'0')}-${String(Math.min(d,last)).padStart(2,'0')}`;}
export function shiftRewardYearSettings(settings:RewardYearSettings,years:number):RewardYearSettings{return rewardYearSettingsSchema.parse(Object.fromEntries(Object.entries(settings).map(([key,date])=>[key,shiftRewardYearDate(date,years)])));}
export function rewardPlanReady(row:Pick<RewardReviewPlanRow,'planType'|'salaryVersionId'|'bonusVersionId'|'salarySuggestion'|'bonusSuggestion'|'patEntered'|'businessUnitId'>){return row.planType!=='no_awards'&&!!row.businessUnitId&&!!row.salaryVersionId&&!!row.bonusVersionId&&row.salarySuggestion.reviewed&&row.bonusSuggestion.reviewed&&row.patEntered;}
