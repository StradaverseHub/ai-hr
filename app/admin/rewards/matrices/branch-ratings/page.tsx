import Link from 'next/link';
import {notFound} from 'next/navigation';
import {getTranslations} from 'next-intl/server';
import {requireModule} from '@/lib/authz';
import {scopedSession} from '@/lib/scope';
import {ActionNavigateForm} from '@/components/action-navigate-form';
import {Button,PageHeader,inputCls} from '@/components/ui';
import {rewardBranchRatingTable} from '@/packs/rewards/service';
import {saveBranchRatingsAction} from './actions';

/** Board 5cbc73b6 — v42 `branchPop()` "Branch rating table" for one branch-factor review: each branch with its eligible
 * staff, its performance rating (set here by Group Rewards) and each segment's factor and staff count, and v42's note.
 * Team Review's "View Branch Rating Table" (board 6cf6ad1c) and readiness M05 open it with ?unit=. */
export default async function BranchRatingsPage({searchParams}:{searchParams:Promise<{unit?:string}>}){
 await requireModule('rewards');const {s}=await scopedSession(),sp=await searchParams,t=await getTranslations('rewardMatrices');
 if(!sp.unit)notFound();
 const table=await rewardBranchRatingTable(s,sp.unit).catch(()=>null);
 if(!table||!table.branch)notFound();
 const factor=(seg:string,rating:string|null)=>rating?((table.factors[seg]?.[['UA','BE','ME','AE','OU'].indexOf(rating)]??0)/10000).toFixed(2):'—';
 return<div className="space-y-4">
  <PageHeader title={t('ratings.title')} description={table.canEdit?t('ratings.editable'):t('ratings.readOnly')} back={{href:`/rewards/${table.unitId}`,label:t('ratings.back')}}/>
  <ActionNavigateForm action={saveBranchRatingsAction} className="space-y-3">
   <input type="hidden" name="unitId" value={table.unitId}/><input type="hidden" name="revision" value={table.revision}/>
   <div className="overflow-x-auto rounded-lg border border-border bg-card"><table className="w-full min-w-[720px] text-sm">
    <thead><tr className="border-b border-border text-left text-xs uppercase tracking-[0.08em] text-muted-foreground">
     <th scope="col" className="px-3 py-2.5">{t('ratings.branch')}</th><th scope="col" className="px-3 py-2.5 text-right">{t('ratings.eligible')}</th><th scope="col" className="px-3 py-2.5">{t('ratings.rating')}</th>
     {table.segments.map(seg=><th key={seg} scope="col" className="px-3 py-2.5 text-right">{t('ratings.factorStaff',{segment:seg})}</th>)}</tr></thead>
    <tbody className="divide-y divide-border">{table.rows.map(row=><tr key={row.name}>
     <th scope="row" className="px-3 py-2.5 text-left font-bold">{row.name}</th><td className="px-3 py-2.5 text-right">{row.eligible}</td>
     <td className="px-3 py-2.5">{table.canEdit?<select name={`branch.${row.name}`} defaultValue={row.rating??''} aria-label={t('ratings.ratingFor',{branch:row.name})}
       className={`rounded-md border bg-background px-2 py-1 ${row.rating?'border-border':'border-red-500 text-red-700'}`}><option value="">{t('ratings.notRated')}</option>{['UA','BE','ME','AE','OU'].map(p=><option key={p}>{p}</option>)}</select>
      :row.rating?<span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary">{row.rating}</span>:<span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-700">{t('ratings.notRated')}</span>}</td>
     {table.segments.map(seg=><td key={seg} className="px-3 py-2.5 text-right"><span className="font-mono">{factor(seg,row.rating)}</span> <span className="text-[11px] text-muted-foreground">· {row.bySegment[seg]}</span></td>)}</tr>)}</tbody>
   </table></div>
   <p className="text-xs text-muted-foreground">{t('ratings.note')}</p>
   {table.canEdit&&<div className="flex flex-wrap items-end gap-2"><label className="grid min-w-72 flex-1 gap-1 text-sm">{t('reason')}<input name="reason" required minLength={10} maxLength={2000} className={inputCls}/></label><Button type="submit">{t('save')}</Button></div>}
  </ActionNavigateForm>
  <Link href="/admin/rewards/matrices" className="text-sm font-semibold text-primary">{t('ratings.matrices')} ›</Link>
 </div>;
}
