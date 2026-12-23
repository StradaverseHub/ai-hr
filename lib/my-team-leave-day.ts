/** My Team's leave of one person on one date, and today's leave flags, from the leave owner's projection
 * (core/leave.ts myTeamLeaveProjection). Pure.
 *
 * b19e17cd Stage 2: a projected date may carry its own half (the edge date of a full-day request with a half day on its
 * first date, 'PM', or its last, 'AM'); that date is that half, so the team's "half-day leave" count includes it and
 * "on leave" does not. Every other date is the request's own session. */
import type {MyTeamLeaveDay} from './my-team-types';

export type MyTeamProjectedLeave={requestId:string;employmentId:string;leaveTypeId:string;code:string|null;name:string;color:string|null;
 session:MyTeamLeaveDay['session'];fromTime:string|null;toTime:string|null;
 dates:readonly {date:string;days:number;status:'approved'|'pending';session?:'AM'|'PM'}[]};

export function myTeamLeaveOn(leaves:readonly MyTeamProjectedLeave[],employmentId:string,date:string):MyTeamLeaveDay[]{
 return leaves.filter(l=>l.employmentId===employmentId).flatMap(l=>l.dates.filter(d=>d.date===date).map(d=>({
  requestId:l.requestId,leaveTypeId:l.leaveTypeId,code:l.code??'',name:l.name,color:l.color,status:d.status,
  session:d.session??l.session,days:d.days,fromTime:l.fromTime,toTime:l.toTime})));
}

export function myTeamTodayLeaveFlags(today:readonly MyTeamLeaveDay[]):{onLeave:boolean;halfDayLeave:boolean}{
 return {onLeave:today.some(l=>l.status==='approved'&&l.session==='full_day'),
  halfDayLeave:today.some(l=>l.status==='approved'&&(l.session==='AM'||l.session==='PM'))};
}
