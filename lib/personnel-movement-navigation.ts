/** Board f3d30999 — 'delete-correction': the review and reason before an Information corrected line is deleted. */
export type MovementPageMode='history'|'new'|'correct-hire'|'edit'|'view'|'delete-correction';
export type MovementPageContext={showCorrected?:string;from?:string};
export function movementHistoryHref(employmentId:string,context:MovementPageContext={}){
 const query=new URLSearchParams({tab:'careerMovement'});
 if(context.showCorrected==='1')query.set('showCorrected','1');
 if(context.from==='org')query.set('from','org');
 return `/admin/personnel/${encodeURIComponent(employmentId)}?${query}#section-assignment-history`;
}
export function movementPageHref(employmentId:string,mode:MovementPageMode,eventId?:string,context:MovementPageContext={}){
 const path=`/admin/personnel/${encodeURIComponent(employmentId)}/movement/${mode}${mode==='edit'||mode==='view'||mode==='delete-correction'?`/${encodeURIComponent(eventId??'')}`:''}`;
 const query=new URLSearchParams();
 if(context.showCorrected==='1')query.set('showCorrected','1');
 if(context.from==='org')query.set('from','org');
 return path+(query.size?`?${query}`:'');
}
/** Board 14ea8ebd — where a "Changed through Movement" line sends this viewer. The New Movement page answers "page not
 *  found" to HR who may only view, so they get the history, which needs view access only. A resigned employee who may be
 *  corrected or rehired still opens the new event, as before. */
export type MovementPointer={kind:'record'|'history';href:string};
export function movementPointer(employmentId:string,access:{canCorrectMovement:boolean;canRehire:boolean}):MovementPointer{
 return access.canCorrectMovement||access.canRehire
  ?{kind:'record',href:movementPageHref(employmentId,'new')}
  :{kind:'history',href:movementHistoryHref(employmentId)};
}
/** Board 87938611 — Employment History with an Information corrected event's Edit opened (`editCorrection`): a
 *  refusal that names the correction links straight to its Edit. `hash` keeps the line in view when it has one. */
export function correctionEditHref(employmentId:string,eventId:string,context:MovementPageContext={},hash?:string){
 const base=movementPageHref(employmentId,'history',undefined,context);
 return `${base}${base.includes('?')?'&':'?'}editCorrection=${encodeURIComponent(eventId)}${hash?`#${hash}`:''}`;
}
