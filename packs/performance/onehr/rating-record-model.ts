import { sourceFigure, sourceRound } from './source-numeric';
import { z } from 'zod';
const value=z.number().finite().nullable();
const label=z.string().nullable();
export const ratingRecordSnapshotSchema=z.object({
 employeeId:z.string(),name:z.string(),businessGroup:label,company:z.string(),department:label,grade:label,title:label,
 mechanism:z.enum(['A','B']).nullable(),selfScore:value,selfBand:label,weightCovered:value,weightTotal:value,managerScore:value,managerBand:label,
 performance:label,performanceSource:label,leadershipScore:value,leadershipMax:value,submitted:z.number().int().min(0).nullable(),valid:z.boolean().nullable(),
 competencyStatus:label,competencySelf:value,competencyReviewed:value,competencyMax:value,potentialScore:value,potentialMax:value,potential360Pct:value,potentialCompetencyPct:value,potentialBasis:z.enum(['none','combined','360_only']).nullable(),computedPotential:label,potential:label,potentialSource:label,
 tiers:z.record(z.string(),z.object({performance:label,potential:label})),configuration:z.object({lowMaxPct:z.number(),midMaxPct:z.number(),weight360:z.number()}),
});
export type RatingRecordSnapshot=z.infer<typeof ratingRecordSnapshotSchema>;
export type RatingRecordAxis='performance'|'potential';
/** `defaults`: the bands a lock put in place with nobody's call behind them, as `<tier>.<axis>`. */
export type RatingRecord={reviewId:string;snapshot:RatingRecordSnapshot;lastEvent:string;recordedAt:Date|null;frozenAt:Date|null;manager?:{name:string;code:string|null}|null;defaults?:readonly string[]};
export const ratingRecordTiers=['hod','bu','bg','group','final'] as const;
/**
 * The record of somebody whose 360 this reader may not open yet: its scores and the bands made from it are blank.
 * A band a calibrator decided stays. A tier that locked without moving the person only carries the computed band on, so it is blank.
 */
export function withoutFeedback(s:RatingRecordSnapshot,moved:ReadonlySet<string>):RatingRecordSnapshot{
 const shown:RatingRecordSnapshot['tiers']={...s.tiers};let decided=false;
 for(const tier of ratingRecordTiers){decided=decided||moved.has(tier)&&s.tiers[tier]?.potential!=null;if(!decided&&shown[tier])shown[tier]={...shown[tier],potential:null};}
 return {...s,tiers:shown,leadershipScore:null,leadershipMax:null,potentialScore:null,potentialMax:null,potential360Pct:null,potentialCompetencyPct:null,potentialBasis:null,computedPotential:null,...(decided?{}:{potential:null,potentialSource:null})};
}
// Production's columns, in its order. Justifications never enter this contract.
export const ratingRecordHeaders=[
 'Business group','Business unit','Employee name','Employee ID','Job grade','Job title','Department','Line manager','Line manager employee ID',
 'PM mechanism','PM self score','PM self band','PM self weight covered %','PM manager-approved score','PM manager-approved band',
 'PM band after HOD','PM band after BU CEO','PM band after BG CEO','PM band after calibration group','PM super admin override','PM final band','PM final band decided by',
 '360 score','360 max','360 raters submitted','360 valid','Competency status','Competency self score','Competency reviewed score','Competency max',
 'Potential score (combined)','Potential score out of','Potential 360 share %','Potential competency share %','Potential basis','Potential band (computed)',
 'Potential band after HOD','Potential band after BU CEO','Potential band after BG CEO','Potential band after calibration group','Potential band after super admin','Potential final band','Potential final band decided by',
 'Recorded at (UTC)','Last event','Frozen at (UTC)',
] as const;
const sources:Record<string,string>={manager:'Line manager',hod:'HOD',bu:'BU CEO',bg:'BG CEO',group:'Calibration group',final:'Super admin override'};
const figure=sourceFigure;
/** A band the lock filled in because nobody had given one. */
export const defaultBand=(band:string)=>`${band} (default)`;
export function ratingRecordExportRow(record:RatingRecord):(string|number|null)[]{
 const s=record.snapshot,pmDigits=s.mechanism==='B'?1:2;
 const call=(tier:string,axis:RatingRecordAxis)=>{const band=s.tiers[tier]?.[axis]??null;return band&&record.defaults?.includes(`${tier}.${axis}`)?defaultBand(band):band;};
 const last=(axis:RatingRecordAxis)=>{const band=s[axis],source=axis==='performance'?s.performanceSource:s.potentialSource;return band&&record.defaults?.includes(`${source}.${axis}`)?defaultBand(band):band;};
 return [s.businessGroup,s.company,s.name,s.employeeId,s.grade,s.title,s.department,record.manager?.name??null,record.manager?.code??null,s.mechanism,figure(s.selfScore,pmDigits),s.selfBand,
 s.weightTotal&&s.weightCovered!=null?sourceRound(100*s.weightCovered/s.weightTotal):null,figure(s.managerScore,pmDigits),s.managerBand,
 call('hod','performance'),call('bu','performance'),call('bg','performance'),call('group','performance'),call('final','performance'),last('performance'),s.performanceSource?sources[s.performanceSource]??s.performanceSource:null,
 figure(s.leadershipScore),figure(s.leadershipMax),s.submitted,s.valid==null?null:s.valid?'Yes':'No',s.competencyStatus,figure(s.competencySelf),figure(s.competencyReviewed),figure(s.competencyMax),figure(s.potentialScore),figure(s.potentialMax??s.leadershipMax),figure(s.potential360Pct),figure(s.potentialCompetencyPct),s.potentialBasis,s.computedPotential,
 call('hod','potential'),call('bu','potential'),call('bg','potential'),call('group','potential'),call('final','potential'),last('potential'),s.potentialSource==='manager'?'Computed (360 + competency)':s.potentialSource?sources[s.potentialSource]??s.potentialSource:null,
 record.recordedAt?.toISOString()??null,record.lastEvent,record.frozenAt?.toISOString()??null];
}
/** Literal text stays literal in Excel, including names that resemble formulas. */
export function ratingRecordCell(v:string|number|null):string|number|null{return typeof v==='string'&&/^[=+\-@\t\r\n]/.test(v)?`'${v}`:v;}
