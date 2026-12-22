/** Board 94b2edd0 — the minutes today's version-1 Schedule Group overtime rules give, written down BEFORE any calculation
 * change. Every number is a literal worked out by separate arithmetic (portion per date, lateness off the earliest minutes,
 * rounding last and per date), never by calling the product. A company that is not switched must keep these exactly; a
 * switched company whose Overtime Pattern holds the same rules must reach the same numbers.
 *
 * The day: shift 09:00–18:00 (540–1080). "early" clocks 08:13 to 02:17 the next day (47 before, 360 to midnight, 137 after
 * midnight). "late" clocks 09:23 to 02:17 (23 minutes late). A cell is the source date's minutes / the next date's minutes
 * when Split Overtime at Midnight is on, one figure when it is off, and "-" where no overtime was selected for that date. */
import type {AttendanceGroupPolicy} from '../../lib/attendance-group-policy';
import type {AttendancePolicyInterval} from '../../lib/attendance-policy-intervals';

type Rounding=AttendanceGroupPolicy['overtime']['rounding'];
export const PINNED_ROUNDING:readonly Rounding[]=[{mode:'none',step:null},{mode:'up',step:15},{mode:'down',step:15},{mode:'up',step:30},
 {mode:'down',step:30},{mode:'up',step:45},{mode:'down',step:45},{mode:'nearest',step:10},{mode:'nearest',step:60}];
export const PINNED_DAYS={
 early:{worked:[{from:493,to:1577}],late:[]},
 late:{worked:[{from:563,to:1577}],late:[{from:540,to:563}]},
} as const satisfies Record<string,{worked:readonly AttendancePolicyInterval[];late:readonly AttendancePolicyInterval[]}>;
/** B = Before Shift, A = After Shift, S = Split at Midnight, L = Offset by Lateness; "." is off. One cell per PINNED_ROUNDING entry. */
export const PINNED_GRID:Record<keyof typeof PINNED_DAYS,readonly (readonly [string,string])[]>={
 early:[
  ['....','- - - - - - - - -'],
  ['...L','- - - - - - - - -'],
  ['..S.','-/- -/- -/- -/- -/- -/- -/- -/- -/-'],
  ['..SL','-/- -/- -/- -/- -/- -/- -/- -/- -/-'],
  ['.A..','497 510 495 510 480 540 495 500 480'],
  ['.A.L','497 510 495 510 480 540 495 500 480'],
  ['.AS.','360/137 360/150 360/135 360/150 360/120 360/180 360/135 360/140 360/120'],
  ['.ASL','360/137 360/150 360/135 360/150 360/120 360/180 360/135 360/140 360/120'],
  ['B...','47 60 45 60 30 90 45 50 60'],
  ['B..L','47 60 45 60 30 90 45 50 60'],
  ['B.S.','47/- 60/- 45/- 60/- 30/- 90/- 45/- 50/- 60/-'],
  ['B.SL','47/- 60/- 45/- 60/- 30/- 90/- 45/- 50/- 60/-'],
  ['BA..','544 555 540 570 540 585 540 540 540'],
  ['BA.L','544 555 540 570 540 585 540 540 540'],
  ['BAS.','407/137 420/150 405/135 420/150 390/120 450/180 405/135 410/140 420/120'],
  ['BASL','407/137 420/150 405/135 420/150 390/120 450/180 405/135 410/140 420/120'],
 ],
 late:[
  ['....','- - - - - - - - -'],
  ['...L','- - - - - - - - -'],
  ['..S.','-/- -/- -/- -/- -/- -/- -/- -/- -/-'],
  ['..SL','-/- -/- -/- -/- -/- -/- -/- -/- -/-'],
  ['.A..','497 510 495 510 480 540 495 500 480'],
  ['.A.L','474 480 465 480 450 495 450 470 480'],
  ['.AS.','360/137 360/150 360/135 360/150 360/120 360/180 360/135 360/140 360/120'],
  ['.ASL','337/137 345/150 330/135 360/150 330/120 360/180 315/135 340/140 360/120'],
  ['B...','- - - - - - - - -'],
  ['B..L','- - - - - - - - -'],
  ['B.S.','-/- -/- -/- -/- -/- -/- -/- -/- -/-'],
  ['B.SL','-/- -/- -/- -/- -/- -/- -/- -/- -/-'],
  ['BA..','497 510 495 510 480 540 495 500 480'],
  ['BA.L','474 480 465 480 450 495 450 470 480'],
  ['BAS.','360/137 360/150 360/135 360/150 360/120 360/180 360/135 360/140 360/120'],
  ['BASL','337/137 345/150 330/135 360/150 330/120 360/180 315/135 340/140 360/120'],
 ],
};
export type PinnedCase={day:keyof typeof PINNED_DAYS;flags:string;rounding:Rounding;expected:string;
 rules:{beforeShift:boolean;afterShift:boolean;splitAtMidnight:boolean;offsetLateness:boolean;rounding:Rounding}};
export function pinnedCases():PinnedCase[]{
 return (Object.keys(PINNED_GRID) as (keyof typeof PINNED_DAYS)[]).flatMap(day=>PINNED_GRID[day].flatMap(([flags,cells])=>{
  const row=cells.split(' ');
  if(row.length!==PINNED_ROUNDING.length||flags.length!==4)throw Error('The pinned grid row is incomplete: '+flags);
  return PINNED_ROUNDING.map((rounding,index)=>({day,flags,rounding,expected:row[index],rules:{beforeShift:flags[0]==='B',afterShift:flags[1]==='A',
   splitAtMidnight:flags[2]==='S',offsetLateness:flags[3]==='L',rounding}}));
 }));
}
