'use client';
/** Boards 36a2e10b + a40dcebd — "Branch performance rating · {year}" below the branch factors (Matrices › Branch
 * factors). One row per YER Branch of the reward year: code and name (optionally linked to System Labels › Branch),
 * company, rating, headcount (people given that YER Branch in Data Centre), the resulting factor per segment, supplied
 * by and date, note. Maintainers add, edit and archive rows, copy the previous year's list and upload a file (preview
 * first); every save needs a reason and is written to Activity. PBPs and Matrices viewers see it read only.
 * Board 6035dd7a: headcount is counted from employee records (active employees of the row's company whose YER Branch,
 * from Data Centre or else the branch on their employee record, is the row), as at 31 December of the year or today
 * before then ("Provisional"); a Bonus-eligible column; a headcount opens the side panel of the people counted; an alert
 * counts the untagged people (See who, Tag them in Data Centre); a 0 row says it can be archived; and a check line
 * reconciles branch headcount + untagged with every active employee of the branch-factor companies. */
import {useMemo,useState} from 'react';
import {useRouter} from 'next/navigation';
import {useTranslations} from 'next-intl';
import {Button,inputCls} from '@/components/ui';
import {redrawPageKeepingFrame} from '@/lib/action-navigation';
import {BRANCH_RATING_TEMPLATE_HEADERS,REWARD_BRANCH_RATINGS,branchFactorText,type BranchRatingUploadPreview,type RewardBranchRating} from '@/packs/rewards/branch-ratings-model';
import type {RewardBranchRatingsView,RewardBranchRatingRow} from '@/packs/rewards/branch-ratings';
import {copyBranchRatingsAction,previewBranchRatingUploadAction,saveBranchRatingRowsAction,saveBranchRatingUploadAction} from './branch-rating-actions';
import {BranchHeadcountPanel,type HeadcountPanelTarget} from './branch-headcount-panel';

type Draft=Omit<RewardBranchRatingRow,'id'|'revision'>&{key:string;id:string|null;revision:number|null;archive:boolean};
const fromRow=(r:RewardBranchRatingRow):Draft=>({...r,key:r.id,archive:r.archived});
const same=(a:Draft,b:Draft)=>a.code===b.code&&a.name===b.name&&a.companyId===b.companyId&&a.systemLabelId===b.systemLabelId&&a.rating===b.rating&&(a.note??'')===(b.note??'')
 &&a.archive===b.archive&&a.suppliedByPersonId===b.suppliedByPersonId;
const day=(iso:string|null)=>iso?new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(`${iso.slice(0,10)}T00:00:00Z`)):'';

export function BranchRatingTable({year,view,factors}:{year:number;view:RewardBranchRatingsView;factors:Record<string,readonly number[]>}){
 const t=useTranslations('rewardBranchRatings'),router=useRouter();
 const initial=useMemo(()=>view.rows.map(fromRow),[view.rows]);
 const [rows,setRows]=useState<Draft[]>(initial);
 const [editing,setEditing]=useState<Set<string>>(new Set());
 const [reason,setReason]=useState('');
 const [panel,setPanel]=useState<null|'copy'|'upload'>(null);
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[status,setStatus]=useState('');
 const [upload,setUpload]=useState<{name:string;csv:string;preview:BranchRatingUploadPreview}|null>(null);
 const [people,setPeople]=useState<HeadcountPanelTarget|null>(null);
 const count=view.count;
 const manage=view.canManage;
 const before=new Map(initial.map(r=>[r.key,r]));
 const changed=rows.filter(r=>!r.id||!same(r,before.get(r.key)!));
 const dirty=changed.length>0;
 const pbp=new Set(view.pbps.map(p=>p.personId));
 const set=(key:string,patch:Partial<Draft>)=>setRows(list=>list.map(r=>r.key===key?{...r,...patch}:r));
 const reset=()=>{setRows(initial);setEditing(new Set());setReason('');setError('');};
 async function call<T>(fn:()=>Promise<{ok:true;value:T}|{ok:false;error:string}>,done:(value:T)=>string){
  setBusy(true);setError('');setStatus('');
  try{const r=await fn();if(r.ok){setStatus(done(r.value));setPanel(null);setUpload(null);setReason('');setEditing(new Set());redrawPageKeepingFrame(router);}else setError(r.error);}
  catch{setError(t('errors.failed'));}finally{setBusy(false);}
 }
 const save=()=>call(()=>saveBranchRatingRowsAction(year,changed.map(r=>({id:r.id,revision:r.revision,code:r.code.trim(),name:r.name.trim(),companyId:r.companyId,
  systemLabelId:r.systemLabelId,rating:r.rating,suppliedByPersonId:r.suppliedByPersonId,note:r.note?.trim()||null,archive:r.archive})),reason),
  v=>v.queued?t('savedQueued',{count:v.changed}):t('saved',{count:v.changed}));
 const add=()=>{const key=`new-${Date.now()}`;const company=view.companies.find(c=>c.branchFactor)??view.companies[0];
  setRows(list=>[...list,{key,id:null,revision:null,code:'',name:'',companyId:company?.id??'',company:company?.name??'',systemLabelId:null,systemLabel:null,rating:null,
   suppliedByPersonId:null,suppliedByName:null,suppliedOn:null,note:null,archived:false,archive:false,headcount:0,bonusEligible:null}]);setEditing(s=>new Set(s).add(key));};
 const live=rows.filter(r=>!r.archived),archived=rows.filter(r=>r.archived);
 const pill=(tone:'bad'|'warn',text:string)=><span className={`rounded-full px-3 py-1 text-xs font-semibold ${tone==='bad'?'bg-red-50 text-red-700 dark:bg-red-500/10 dark:text-red-300':'bg-amber-50 text-amber-800 dark:bg-amber-500/10 dark:text-amber-200'}`}>{text}</span>;
 const readFile=async(file:File)=>{
  setError('');setUpload(null);
  if(file.size>2_000_000||!/\.(csv|xlsx)$/i.test(file.name)){setError(t('errors.file'));return;}
  setBusy(true);
  try{
   const csv=/\.xlsx$/i.test(file.name)?(await(await import('@/lib/spreadsheet')).workbookToCsvTexts(await file.arrayBuffer(),[],false,[],false,false,{maxRows:2001,maxCells:20010,literalCells:true})).first:await file.text();
   const r=await previewBranchRatingUploadAction(year,csv);
   if(r.ok)setUpload({name:file.name,csv,preview:r.value});else setError(r.error);
  }catch{setError(t('errors.file'));}finally{setBusy(false);}
 };
 const row=(r:Draft)=>{
  const open=manage&&editing.has(r.key),factor=branchFactorText(r.rating,factors);
  return<tr key={r.key} className={r.archive&&!r.archived?'opacity-60':''} data-branch-row={r.code||'new'}>
   <th scope="row" className="px-3 py-2 text-left font-normal">{open?<div className="grid gap-1">
     <input aria-label={t('code')} placeholder={t('code')} value={r.code} maxLength={40} onChange={e=>set(r.key,{code:e.target.value})} className={`${inputCls} w-28`}/>
     <input aria-label={t('name')} placeholder={t('name')} value={r.name} maxLength={100} onChange={e=>set(r.key,{name:e.target.value})} className={`${inputCls} w-44`}/>
     <select aria-label={t('systemLabel')} value={r.systemLabelId??''} onChange={e=>{const l=view.labels.find(x=>x.id===e.target.value);set(r.key,{systemLabelId:l?.id??null,systemLabel:l?.value??null,...(l&&!r.code?{code:l.value.slice(0,40)}:{}),...(l&&!r.name?{name:l.label.slice(0,100)}:{})});}} className={`${inputCls} w-44`}>
      <option value="">{t('noSystemLabel')}</option>{view.labels.map(l=><option key={l.id} value={l.id}>{l.value} · {l.label}</option>)}</select></div>
    :<><b>{r.code}</b> · {r.name}{r.systemLabelId&&<span className="ml-2 rounded-full border border-border px-2 py-0.5 text-[11px] text-muted-foreground">{t('systemLabels')}</span>}
     {count&&r.id&&!r.archived&&r.headcount===0&&<span className="block text-xs text-muted-foreground" data-archive-hint>{t('emptyHint')}</span>}</>}</th>
   <td className="px-3 py-2">{open?<select aria-label={t('company')} value={r.companyId} onChange={e=>set(r.key,{companyId:e.target.value,company:view.companies.find(c=>c.id===e.target.value)?.name??''})} className={`${inputCls} w-48`}>
     {view.companies.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select>:r.company}</td>
   <td className="px-3 py-2">{manage&&!r.archived?<select aria-label={t('ratingFor',{branch:r.code||t('newBranch')})} value={r.rating??''} onChange={e=>set(r.key,{rating:(e.target.value||null) as RewardBranchRating|null})}
     className={`rounded-md border bg-background px-2 py-1 ${r.rating?'border-border':'border-red-500 text-red-700'}`}><option value="">{t('notRated')}</option>{REWARD_BRANCH_RATINGS.map(p=><option key={p} value={p}>{p}</option>)}</select>
    :r.rating?<span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary">{r.rating}</span>:<span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-700">{t('notRated')}</span>}</td>
   <td className="px-3 py-2 text-right tabular-nums" data-headcount>{r.id&&!r.archived&&r.headcount>0
    ?<button type="button" className="font-semibold text-primary underline underline-offset-2" aria-label={t('headcountFor',{branch:r.code,count:r.headcount})}
      onClick={()=>setPeople({kind:'branch',branchId:r.id,label:`${r.code} · ${r.name}`,company:r.company,count:r.headcount})}>{r.headcount}</button>:r.headcount}</td>
   <td className="px-3 py-2 text-right tabular-nums" data-bonus-eligible>{r.archived||r.bonusEligible===null||r.bonusEligible===undefined?'—':r.bonusEligible}</td>
   <td className="px-3 py-2 tabular-nums">{factor?factor.replace('nil',t('nil')):'—'}</td>
   <td className="px-3 py-2 text-xs text-muted-foreground">{manage&&!r.archived&&r.rating?<select aria-label={t('suppliedByFor',{branch:r.code||t('newBranch')})} value={r.suppliedByPersonId??''} onChange={e=>set(r.key,{suppliedByPersonId:e.target.value||null})} className="rounded-md border border-border bg-background px-2 py-1">
     <option value="">{r.suppliedByName&&!pbp.has(r.suppliedByPersonId??'')?r.suppliedByName:t('suppliedByMe')}</option>{view.pbps.map(p=><option key={p.personId} value={p.personId}>{t('pbpName',{name:p.name})}</option>)}</select>
    :r.suppliedByName?`${pbp.has(r.suppliedByPersonId??'')?t('pbpName',{name:r.suppliedByName}):r.suppliedByName}${r.suppliedOn?` · ${day(r.suppliedOn)}`:''}`:'—'}
    {manage&&!r.archived&&r.suppliedOn&&r.rating&&<span className="block">{day(r.suppliedOn)}</span>}</td>
   <td className="px-3 py-2">{manage&&!r.archived?<input aria-label={t('noteFor',{branch:r.code||t('newBranch')})} value={r.note??''} maxLength={500} onChange={e=>set(r.key,{note:e.target.value||null})} className={`${inputCls} w-40`}/>:<span className="text-muted-foreground">{r.note}</span>}</td>
   {manage&&<td className="whitespace-nowrap px-3 py-2 text-right">
    {r.archived?<button type="button" className="font-semibold text-primary" onClick={()=>set(r.key,{archive:!r.archive})}>{r.archive?t('restore'):t('undo')}</button>
     :<>{!open&&r.id&&<button type="button" className="mr-3 font-semibold text-primary" onClick={()=>setEditing(s=>new Set(s).add(r.key))}>{t('edit')}</button>}
      {r.id?<button type="button" className="font-semibold text-primary" onClick={()=>set(r.key,{archive:!r.archive})}>{r.archive?t('undo'):t('archive')}</button>
       :<button type="button" className="font-semibold text-primary" onClick={()=>setRows(list=>list.filter(x=>x.key!==r.key))}>{t('remove')}</button>}</>}
   </td>}
  </tr>;
 };
 const cols=[t('branch'),t('company'),t('rating'),t('headcount'),t('bonusEligible'),t('factor'),t('suppliedBy'),t('note'),...(manage?['']:[])];
 const sum=count?count.tagged+count.untagged:0,matches=!!count&&sum===count.total;
 return<section className="space-y-3 rounded-xl border border-border bg-card p-4 sm:p-5" data-branch-rating-table>
  <div className="flex flex-wrap items-start justify-between gap-3">
   <div className="space-y-1"><h2 className="text-base font-semibold">{t('title',{year})}</h2>
    {count&&<span className={`inline-block rounded-full px-3 py-1 text-xs font-semibold ${count.provisional?'bg-amber-50 text-amber-800 dark:bg-amber-500/10 dark:text-amber-200':'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300'}`} data-count-chip>
     {count.provisional?t('count.provisional',{date:day(count.refDate),final:day(count.finalOn)}):t('count.final',{date:day(count.refDate)})}</span>}
    <p className="text-sm text-muted-foreground">{t('description')}</p>{count&&<p className="text-sm text-muted-foreground">{t('count.how')}</p>}</div>
   {manage&&<div className="flex flex-wrap gap-2">
    <Button type="button" variant="outline" disabled={busy||!(view.previous.branches||view.previous.reviewBranches)} onClick={()=>setPanel(panel==='copy'?null:'copy')}>{t('copy',{year:view.previous.year})}</Button>
    <Button type="button" variant="outline" disabled={busy} onClick={()=>setPanel(panel==='upload'?null:'upload')}>{t('upload')}</Button>
    <Button type="button" disabled={busy} onClick={add}>{t('add')}</Button></div>}
  </div>
  {count&&count.untagged>0&&<div role="note" className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-100" data-branch-untagged>
   <p>{t('untagged.title',{count:count.untagged})} · <button type="button" className="font-semibold text-primary" onClick={()=>setPeople({kind:'untagged',branchId:null,label:'',company:null,count:count.untagged})}>{t('untagged.seeWho')}</button>
    {' · '}<a href="/admin/rewards/data-centre?tab=up&ym=1#dc-yer" className="font-semibold text-primary">{t('untagged.tag')}</a></p>
   <p className="mt-1 text-xs">{t('untagged.help')}</p></div>}
  <div className="flex flex-wrap gap-2" data-branch-checks>
   {view.checks.unrated>0&&pill('bad',t('checks.unrated',{count:view.checks.unrated}))}
   {view.checks.missing>0&&pill('bad',t('checks.missing',{count:view.checks.missing}))}
   {view.checks.empty>0&&pill('warn',t('checks.empty',{count:view.checks.empty}))}
   {!view.checks.unrated&&!view.checks.missing&&!view.checks.empty&&view.rows.length>0&&<span className="text-sm text-emerald-700 dark:text-emerald-400">{t('checks.ok')}</span>}
  </div>
  {panel==='copy'&&<div className="flex flex-wrap items-end gap-2 rounded-lg border border-primary/40 bg-primary/5 p-3" data-branch-copy>
   <p className="w-full text-sm">{t('copyHelp',{year:view.previous.year,count:view.previous.branches||view.previous.reviewBranches})}</p>
   <label className="grid min-w-72 flex-1 gap-1 text-sm">{t('reason')}<input value={reason} onChange={e=>setReason(e.target.value)} minLength={10} maxLength={4000} className={inputCls}/></label>
   <Button type="button" disabled={busy||reason.trim().length<10} onClick={()=>call(()=>copyBranchRatingsAction(year,reason),v=>t('copied',{count:v.added}))}>{t('copyConfirm')}</Button>
   <Button type="button" variant="ghost" onClick={()=>setPanel(null)}>{t('cancel')}</Button></div>}
  {panel==='upload'&&<div className="space-y-3 rounded-lg border border-dashed border-border p-3" data-branch-upload>
   <p className="text-sm text-muted-foreground">{t('uploadHelp',{columns:BRANCH_RATING_TEMPLATE_HEADERS.join(', ')})}</p>
   <div className="flex flex-wrap items-center gap-3"><input type="file" accept=".csv,.xlsx" aria-label={t('file')} disabled={busy} onChange={e=>{const f=e.target.files?.[0];if(f)void readFile(f);}} className="text-sm"/>
    <a href={`/admin/rewards/matrices/branch-template?year=${year}&format=xlsx`} className="text-sm font-semibold text-primary">{t('template')}</a>
    <a href={`/admin/rewards/matrices/branch-template?year=${year}&format=csv`} className="text-sm font-semibold text-primary">CSV</a></div>
   {upload&&<div className="space-y-2" data-branch-upload-preview>
    <h3 className="text-sm font-semibold">{t('previewTitle',{file:upload.name})}</h3>
    <div className="flex flex-wrap gap-2 text-xs font-semibold"><span className="rounded-full bg-emerald-50 px-3 py-1 text-emerald-700">{t('toAdd',{count:upload.preview.add.length})}</span>
     <span className="rounded-full bg-sky-50 px-3 py-1 text-sky-700">{t('toUpdate',{count:upload.preview.update.length})}</span>
     {upload.preview.unchanged>0&&<span className="rounded-full bg-muted px-3 py-1 text-muted-foreground">{t('unchanged',{count:upload.preview.unchanged})}</span>}
     <span className="rounded-full bg-red-50 px-3 py-1 text-red-700">{t('rejected',{count:upload.preview.rejected.length})}</span></div>
    {upload.preview.rejected.length>0&&<table className="w-full text-sm"><thead><tr className="text-left text-xs text-muted-foreground"><th scope="col" className="py-1">{t('row')}</th><th scope="col" className="py-1">{t('code')}</th><th scope="col" className="py-1">{t('why')}</th></tr></thead>
     <tbody className="divide-y divide-border">{upload.preview.rejected.slice(0,200).map(r=><tr key={r.line}><td className="py-1 tabular-nums">{r.line}</td><td className="py-1">{r.code}</td><td className="py-1">{t(`reasons.${r.reason}`)}</td></tr>)}</tbody></table>}
    <div className="flex flex-wrap items-end gap-2"><label className="grid min-w-72 flex-1 gap-1 text-sm">{t('reason')}<input value={reason} onChange={e=>setReason(e.target.value)} minLength={10} maxLength={4000} className={inputCls}/></label>
     <Button type="button" disabled={busy||reason.trim().length<10||!(upload.preview.add.length+upload.preview.update.length)} onClick={()=>call(()=>saveBranchRatingUploadAction(year,upload.csv,reason),v=>v.queued?t('savedQueued',{count:v.changed}):t('saved',{count:v.changed}))}>
      {t('saveRows',{count:upload.preview.add.length+upload.preview.update.length})}</Button>
     <Button type="button" variant="ghost" onClick={()=>{setUpload(null);setPanel(null);}}>{t('cancel')}</Button></div>
   </div>}
  </div>}
  {busy&&<p role="status" className="text-sm">{t('working')}</p>}
  {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
  {status&&<p role="status" className="text-sm text-emerald-700 dark:text-emerald-400">{status}</p>}
  <div className="overflow-x-auto rounded-lg border border-border"><table className="w-full min-w-[980px] text-sm">
   <thead><tr className="border-b border-border text-left text-xs uppercase tracking-[0.08em] text-muted-foreground">{cols.map((c,i)=><th key={i} scope="col" className={`px-3 py-2.5 ${i===3||i===4?'text-right':''}`}>{c}</th>)}</tr></thead>
   <tbody className="divide-y divide-border">{live.map(row)}</tbody></table></div>
  {!live.length&&<p className="text-sm text-muted-foreground">{t('empty',{year})}</p>}
  {archived.length>0&&<details className="text-sm"><summary className="cursor-pointer font-semibold">{t('archived',{count:archived.length})}</summary>
   <div className="mt-2 overflow-x-auto rounded-lg border border-border"><table className="w-full min-w-[980px] text-sm"><tbody className="divide-y divide-border">{archived.map(row)}</tbody></table></div></details>}
  {manage&&dirty&&<div className="flex flex-wrap items-end gap-2 rounded-lg border border-primary/40 bg-primary/5 p-3" data-branch-save>
   <p className="w-full text-sm">{t('pending',{count:changed.length})}</p>
   <label className="grid min-w-72 flex-1 gap-1 text-sm">{t('reason')}<input value={reason} onChange={e=>setReason(e.target.value)} minLength={10} maxLength={4000} className={inputCls}/></label>
   <Button type="button" disabled={busy||reason.trim().length<10||changed.some(r=>!r.code.trim()||!r.name.trim()||!r.companyId)} onClick={save}>{t('save')}</Button>
   <Button type="button" variant="ghost" disabled={busy} onClick={reset}>{t('discard')}</Button></div>}
  {count&&<div className={`rounded-lg border px-4 py-3 text-sm ${matches?'border-border bg-muted/40':'border-red-300 bg-red-50 text-red-900 dark:border-red-500/40 dark:bg-red-500/10 dark:text-red-200'}`} data-branch-reconciliation data-matches={matches?'true':'false'}>
   <p>{matches?t('check.matches',{tagged:count.tagged,untagged:count.untagged,total:count.total}):t('check.differs',{tagged:count.tagged,untagged:count.untagged,sum,total:count.total})}
    {' '}<span className={`ml-1 rounded-full px-2 py-0.5 text-xs font-semibold ${matches?'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300':'bg-red-100 text-red-700'}`}>{matches?t('check.ok'):t('check.bad')}</span></p>
   {!matches&&count.crossCompany>0&&<p className="mt-1">{t('check.cross',{count:count.crossCompany})} · <button type="button" className="font-semibold text-primary" onClick={()=>setPeople({kind:'cross',branchId:null,label:'',company:null,count:count.crossCompany})}>{t('untagged.seeWho')}</button></p>}
   <p className="mt-1 text-xs text-muted-foreground">{t('check.help')}</p></div>}
  <p className="text-sm text-muted-foreground">{t('footer')}</p>
  {people&&<BranchHeadcountPanel key={`${people.kind}:${people.branchId??''}`} year={year} target={people} onClose={()=>setPeople(null)}/>}
 </section>;
}
