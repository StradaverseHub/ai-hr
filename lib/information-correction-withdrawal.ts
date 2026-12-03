/**
 * Board f3d30999 — Delete (withdrawal) and Edit of an Information-Only Correction. Pure, dependency-free helpers shared
 * by the correction owner (core/information-correction.ts), the Employment History projection (core/movement.ts), the
 * record-source resolver (core/assignment-record-source.ts) and the history decoration (lib/personnel-history.ts).
 *
 * A withdrawal never updates or deletes the `employment.information.corrected` event. It appends
 * `employment.information.correction-withdrawn`, which names the withdrawn corrections (the deleted one and every
 * earlier version it edited) by sequence and id. Readers that decide which correction controls a field leave the
 * withdrawn ones out; the replacement chains their payloads carry are still followed, so dated records stay traceable.
 *
 * An Edit is an ordinary new correction that names the correction it edits (`editsSequence`). The edited correction
 * stays on record and keeps applying where the new one does not reach; Employment History shows the chain as one row
 * (the latest version) with the earlier versions under View.
 */
export const INFORMATION_CORRECTION_WITHDRAWN_EVENT='employment.information.correction-withdrawn';

type Event={id?:string;eventType:string;sequence?:number;payload:unknown};
const object=(value:unknown):Record<string,unknown>=>value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:{};

/** The sequences and event ids of every withdrawn correction, from the withdrawal events among `events`. */
export function withdrawnCorrections(events:readonly Event[]):{sequences:Set<number>;ids:Set<string>}{
 const sequences=new Set<number>(),ids=new Set<string>();
 for(const e of events){
  if(e.eventType!==INFORMATION_CORRECTION_WITHDRAWN_EVENT)continue;
  const p=object(e.payload);
  for(const s of Array.isArray(p.withdrawnSequences)?p.withdrawnSequences:[])if(typeof s==='number')sequences.add(s);
  for(const id of Array.isArray(p.withdrawnEventIds)?p.withdrawnEventIds:[])if(typeof id==='string')ids.add(id);
 }
 return {sequences,ids};
}

/** True when the correction event was withdrawn (by id or by sequence). */
export function isWithdrawnCorrection(event:Event,withdrawn:{sequences:Set<number>;ids:Set<string>}){
 return (!!event.id&&withdrawn.ids.has(event.id))||(typeof event.sequence==='number'&&withdrawn.sequences.has(event.sequence));
}

/** The sequence a correction edits, when it is an Edit. */
export function editsSequenceOf(payload:unknown):number|null{
 const s=object(payload).editsSequence;return typeof s==='number'&&Number.isInteger(s)?s:null;
}

/** Sequences of the corrections a live (not withdrawn) later correction edits: they are earlier versions of a chain. */
export function editedCorrectionSequences(corrections:readonly Event[],withdrawn:{sequences:Set<number>;ids:Set<string>}){
 const edited=new Set<number>();
 for(const c of corrections){if(isWithdrawnCorrection(c,withdrawn))continue;const s=editsSequenceOf(c.payload);if(s!==null)edited.add(s);}
 return edited;
}

/** The correction at `sequence` and every earlier version it edits (transitively), newest first. */
export function correctionChain<T extends {sequence:number;payload:unknown}>(corrections:readonly T[],sequence:number):T[]{
 const bySequence=new Map(corrections.map(c=>[c.sequence,c]));
 const chain:T[]=[];const seen=new Set<number>();
 for(let cur=bySequence.get(sequence);cur&&!seen.has(cur.sequence);){seen.add(cur.sequence);chain.push(cur);const next=editsSequenceOf(cur.payload);cur=next===null?undefined:bySequence.get(next);}
 return chain;
}

/** Why a correction cannot be edited or deleted from Employment History, or null when it can. Corrections made by
 * other owners (the Direct Superior amendment, Organisation Hire Correction) are changed on their own screens. */
export type CorrectionWithdrawalBlock='withdrawn'|'edited'|'otherOwner'|'groupJoinDate';
export function correctionWithdrawalBlock(event:{sequence:number;payload:unknown;id?:string},withdrawn:{sequences:Set<number>;ids:Set<string>},edited:ReadonlySet<number>):CorrectionWithdrawalBlock|null{
 if(isWithdrawnCorrection({...event,eventType:''},withdrawn))return 'withdrawn';
 if(edited.has(event.sequence))return 'edited';
 const p=object(event.payload);
 if(typeof p.source==='string'||(p.method!=='manual'&&p.method!=='excel')||typeof p.effectiveOn!=='string')return 'otherOwner';
 // A Group Join Date correction moved the start of every dated record (alignHistoryStartTx); it is corrected again,
 // not withdrawn.
 if((Array.isArray(p.fields)&&p.fields.includes('hiredOn'))||p.alignedStart!==undefined)return 'groupJoinDate';
 return null;
}

/** Board 63a82cd0 — why an Information corrected line offers no Edit or Delete, so the line can say so in plain words
 * and point to the right place. Permission is not here: the page adds it from the viewer's own access.
 *   - otherOwner: recorded through Correct hire details (`owner` 'hire') or the Direct Superior screen
 *     ('directSuperior'), or by an older process (no owner); changed there, not here;
 *   - groupJoinDate: a Group Join Date correction aligned every dated record; it is corrected again instead;
 *   - edited: an earlier version a later edit replaced (correction history only); the latest version is changed;
 *   - left: the employee has left;
 *   - fields: Edit only. It changed details the single-employee form does not carry (the Excel template's further
 *     details); Delete is still offered. */
export type CorrectionUnavailableReason='otherOwner'|'groupJoinDate'|'edited'|'left'|'fields';
export type CorrectionActionsUnavailable={reason:CorrectionUnavailableReason;owner?:'hire'|'directSuperior'};
export function correctionActionsUnavailable(block:CorrectionWithdrawalBlock|null,payload:unknown,left:boolean,screenFields:readonly string[]):CorrectionActionsUnavailable|null{
 if(block==='withdrawn')return null; // marked Deleted, with who, when and why
 if(block==='edited')return {reason:'edited'};
 if(block==='otherOwner'){
  const source=object(payload).source;
  return {reason:'otherOwner',...(source==='original-hire'?{owner:'hire' as const}:source==='direct-superior'?{owner:'directSuperior' as const}:{})};
 }
 if(block==='groupJoinDate')return {reason:'groupJoinDate'};
 if(left)return {reason:'left'};
 const fields=object(payload).fields;
 if(Array.isArray(fields)&&fields.some(f=>typeof f==='string'&&!screenFields.includes(f)))return {reason:'fields'};
 return null;
}

/** Board 63a82cd0 — what a correction line says when it lacks Edit, Delete or both: which is missing and why, as
 * message keys (people.detail.movement.recordChange.why.<missing> and .unavailable.<reason>). The structural reason
 * comes first; the viewer's own access (Edit needs the maintain access of recording an event, Delete the movement
 * delete permission) is added where it is what keeps an action away. Null when every action is offered. */
export type CorrectionActionsNoteReason=Exclude<CorrectionUnavailableReason,'otherOwner'>|'otherOwner'|'otherOwnerHire'|'otherOwnerDirectSuperior'|'permissionEdit'|'permissionDelete';
export type CorrectionActionsNote={missing:'edit'|'delete'|'both';reasons:CorrectionActionsNoteReason[]};
export function correctionActionsNote(p:{unavailable:CorrectionActionsUnavailable|null;canCorrect:boolean;canDelete:boolean;editOffered:boolean;deleteOffered:boolean}):CorrectionActionsNote|null{
 const edit=p.canCorrect&&p.editOffered,del=p.canCorrect&&p.canDelete&&p.deleteOffered;
 if(edit&&del)return null;
 const missing=!edit&&!del?'both':!edit?'edit':'delete';
 const u=p.unavailable,reasons:CorrectionActionsNoteReason[]=[];
 // Without the maintain access neither action is offered; a structural reason that stops both still comes first.
 if(u&&!(u.reason==='fields'&&!p.canCorrect))reasons.push(u.reason==='otherOwner'&&u.owner?(u.owner==='hire'?'otherOwnerHire':'otherOwnerDirectSuperior'):u.reason);
 if(!u||u.reason==='fields'){
  if(!p.canCorrect)reasons.push('permissionEdit');
  else if(!p.canDelete)reasons.push('permissionDelete');
 }
 return reasons.length?{missing,reasons}:null;
}

/** Board f3d30999 — one line of the Delete review: the field, its value now and after the delete (display labels).
 * `kept`: a later change owns the field, so the delete leaves it as it is. */
export type InformationWithdrawalRow={field:string;now:string|null;after:string|null;kept:boolean};
/** Board f3d30999 — what deleting a correction does, from the server (read-only review and the saved event). */
export type InformationWithdrawalPreview={
 eventId:string;sequence:number;employmentId:string;employeeCode:string;name:string;
 /** The withdrawn correction's Effective Date, reason, saver and save time. */
 effectiveOn:string;reason:string;savedAt:string;actor:string|null;
 rows:InformationWithdrawalRow[];
 /** Earlier corrections that apply again once this one is deleted. */
 restoredCorrections:{sequence:number;effectiveOn:string;savedAt:string;fields:string[];actor:string|null}[];
 /** Closed payroll in the period the delete changes: it stays as issued (notice, as for a deleted movement). */
 closedPayrollPeriods:string[];
 /** The withdrawn correction and the earlier versions it edited, newest first. */
 chain:number[];
};

/** Board f3d30999 — projection-only type a withdrawn correction takes in Employment History's event list, so every
 * reader that matches `employment.information.corrected` (company and grade replay, row decoration, the rollback
 * guard) leaves it out, while the replacement chains it carries are still followed (isAssignmentReplacementEvent).
 * Never written to the ledger. */
export const WITHDRAWN_CORRECTION_VIEW_TYPE='employment.information.corrected:withdrawn';
export function markWithdrawnCorrections<T extends {id:string;eventType:string;sequence:number;payload:unknown}>(events:T[]):T[]{
 if(!events.some(e=>e.eventType===INFORMATION_CORRECTION_WITHDRAWN_EVENT))return events;
 const withdrawn=withdrawnCorrections(events);
 return events.map(e=>e.eventType==='employment.information.corrected'&&isWithdrawnCorrection(e,withdrawn)?{...e,eventType:WITHDRAWN_CORRECTION_VIEW_TYPE}:e);
}
