import * as XLSX from 'xlsx';
import { ratingRecordCell, ratingRecordExportRow, ratingRecordHeaders, type RatingRecord } from './rating-record-model';
/** `omit`: the group or unit column, left out for a reader who administers only one. */
export function buildRatingRecordWorkbook(input:{cycle:string;scope:string;records:RatingRecord[];generatedAt:Date;omit?:readonly string[]}):Buffer{
 const book=XLSX.utils.book_new(),keep=ratingRecordHeaders.map(h=>!input.omit?.includes(h)),only=<T,>(row:readonly T[])=>row.filter((_,i)=>keep[i]);
 XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([only<string>(ratingRecordHeaders),...input.records.map(r=>only(ratingRecordExportRow(r)).map(ratingRecordCell))]),'Ratings');
 const generated=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kuala_Lumpur',dateStyle:'short',timeStyle:'short',hour12:false}).format(input.generatedAt);
 const about=[['Item','Detail'],['Report','Ratings record'],['Cycle',input.cycle],['Scope',input.scope],['Generated (MYT)',generated],['People',input.records.length],
 ['What this is',"Each person's scores and bands as recorded at the last sign-off or calibration lock. 'Band after <tier>' is blank where that tier had not locked. A band marked (default) was filled in by the lock; nobody gave it."],
 ['Scores',"Performance: Mechanism A is 1-5, Mechanism B is an achievement %. Potential: the 360 and the approved competency, each weighted by the grade's admin split and added, out of 'Potential score out of'."],
 ['Visibility','A blank 360 or potential cell may be one that is not open to you yet. Calibration justifications and rater identities are excluded.']];
 XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet(about.map(row=>row.map(ratingRecordCell))),'About');
 return XLSX.write(book,{type:'buffer',bookType:'xlsx',compression:true}) as Buffer;
}
