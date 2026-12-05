import Link from 'next/link';
import {notFound} from 'next/navigation';
import {getTranslations} from 'next-intl/server';
import {requireModule} from '@/lib/authz';
import {scopedSession} from '@/lib/scope';
import {PageHeader} from '@/components/ui';
import {rewardBranchRatingTable} from '@/packs/rewards/service';
import {performances} from '@/packs/rewards/model';

/** Board 5cbc73b6 — v42 `branchPop()` "Branch rating table" for one branch-factor review: each branch with its eligible
 * staff, its performance rating and each segment's factor and staff count, and v42's note. Team Review's "View Branch
 * Rating Table" (board 6cf6ad1c) opens it with ?unit=.
 * Boards 36a2e10b + a40dcebd: read only. The ratings are kept in Matrices › Branch factors (one table per reward year)
 * and each person's YER Branch and segment in Data Centre; this view shows the review's company rows, with a link back. */
export default async function BranchRatingsPage({searchParams}:{searchParams:Promise<{unit?:string}>}){
 await requireModule('rewards');const {s}=await scopedSession(),sp=await searchParams,t=await getTranslations('rewardMatrices');
 if(!sp.unit)notFound();
 const table=await rewardBranchRatingTable(s,sp.unit).catch(()=>null);
 if(!table||!table.branch)notFound();
 const factor=(seg:string,rating:string|null)=>!rating?'—':table.fromTable&&rating==='UA'?t('ratings.nil'):((table.factors[seg]?.[(performances as readonly string[]).indexOf(rating)]??0)/10000).toFixed(2);
 return<div className="space-y-4">
  <PageHeader title={t('ratings.title')} description={table.fromTable?t('ratings.fromTable',{year:table.year}):t('ratings.legacy')} back={{href:`/rewards/${table.unitId}`,label:t('ratings.back')}}/>
  <div className="overflow-x-auto rounded-lg border border-border bg-card" data-branch-rating-view><table className="w-full min-w-[720px] text-sm">
   <thead><tr className="border-b border-border text-left text-xs uppercase tracking-[0.08em] text-muted-foreground">
    <th scope="col" className="px-3 py-2.5">{t('ratings.branch')}</th><th scope="col" className="px-3 py-2.5 text-right">{t('ratings.eligible')}</th><th scope="col" className="px-3 py-2.5">{t('ratings.rating')}</th>
    {table.segments.map(seg=><th key={seg} scope="col" className="px-3 py-2.5 text-right">{t('ratings.factorStaff',{segment:seg})}</th>)}</tr></thead>
   <tbody className="divide-y divide-border">{table.rows.map(row=><tr key={row.name}>
    <th scope="row" className="px-3 py-2.5 text-left"><span className="font-bold">{row.name}</span>{row.title&&row.title!==row.name&&<span className="text-muted-foreground"> · {row.title}</span>}</th><td className="px-3 py-2.5 text-right">{row.eligible}</td>
    <td className="px-3 py-2.5">{row.rating?<span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary">{row.rating}</span>:<span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-700">{t('ratings.notRated')}</span>}</td>
    {table.segments.map(seg=><td key={seg} className="px-3 py-2.5 text-right"><span className="font-mono">{factor(seg,row.rating)}</span> <span className="text-[11px] text-muted-foreground">· {row.bySegment[seg]}</span></td>)}</tr>)}</tbody>
  </table></div>
  {!table.rows.length&&<p className="text-sm text-muted-foreground">{t('ratings.empty')}</p>}
  <p className="text-xs text-muted-foreground">{t('ratings.note')}</p>
  <Link href={`/admin/rewards/matrices?${new URLSearchParams({year:String(table.year),tab:'branch'})}`} className="text-sm font-semibold text-primary">{t('ratings.matrices')} ›</Link>
 </div>;
}
