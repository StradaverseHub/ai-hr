import {notFound} from 'next/navigation';
import {getFormatter,getTranslations} from 'next-intl/server';
import {scopedAdmin} from '@/lib/scope';
import {readIndividualImportSummary} from '@/packs/payroll/service';
import {PageHeader,pageWideCls} from '@/components/ui';
import {IndividualImportRows} from './result-rows';
import {IndividualImportRevert} from './revert-control';
import {formatImportActor,formatImportBatch} from '@/lib/import-reference';
import {individualImportPageSize,individualImportRowFilter} from '@/lib/individual-import-job';
/** 0ec0ee00 — counts from the attempt's summary; its rows are read one page at a time. */
export default async function IndividualImportDetailsPage({params,searchParams}:{params:Promise<{attemptId:string}>;searchParams?:Promise<{page?:string;size?:string;filter?:string}>}){
 const {s,scopeIds}=await scopedAdmin(),t=await getTranslations('payroll.individualImport'),old=await getTranslations('payroll.txnImport'),labels=await getTranslations('importLog'),f=await getFormatter();
 const {attemptId}=await params,query=await searchParams,page=Math.max(0,Number(query?.page??0)||0),item=await readIndividualImportSummary(s,attemptId,scopeIds).catch(()=>notFound());
 const batch=formatImportBatch(labels,item.jobId??item.id);
 const remaining=item.written-item.revertedCount;
 return <div className={pageWideCls}><PageHeader title={t('details')} description={item.sourceName} back={{href:'/payroll/transactions/individual/imports',label:t('log')}}/><section className="space-y-3 rounded-xl border border-border p-5"><p className="font-medium">{batch}</p><p>{t(item.state)} · {t(item.method)}</p><p>{t('time')}: {f.dateTime(new Date(item.createdAt),{dateStyle:'medium',timeStyle:'short'})}</p><p>{t('user')}: {formatImportActor(labels,item.createdByActor)}</p><p>{t('resultCounts',{written:item.written,failed:item.failed,invalid:item.invalid})}</p>{item.revertedCount>0&&item.state!=='reverted'&&<p>{t('revertPartial',{reverted:item.revertedCount,written:item.written})}</p>}{item.revertedAt&&<p>{t('revertedAt')}: {f.dateTime(new Date(item.revertedAt),{dateStyle:'medium',timeStyle:'short'})} · {formatImportActor(labels,item.revertedByActor)}</p>}</section>
 {item.fileError&&<p role="alert" className="mt-4 text-destructive">{t.has(item.fileError)?t(item.fileError as never):old.has(`fileError.${item.fileError}`)?old(`fileError.${item.fileError}` as never):t('failed')}</p>}
 {item.hasErrors&&<a className="mt-4 inline-block text-primary underline" href={`/payroll/transactions/individual/imports/${item.id}/errors`}>{t('downloadErrors')}</a>}
 <IndividualImportRows attemptId={item.id} page={page} size={individualImportPageSize(query?.size)} filter={individualImportRowFilter(query?.filter)} basePath={`/payroll/transactions/individual/imports/${item.id}`}/>
 <section className="my-6 space-y-3 rounded-xl border border-border p-5"><h2 className="font-semibold">{t('audit')}</h2>{item.events.map((event,index)=><p key={index} className="text-sm">{f.dateTime(new Date(event.at),{dateStyle:'medium',timeStyle:'short'})} · {formatImportActor(labels,event.actor)} · {t.has(`event.${event.type}`)?t(`event.${event.type}` as never):event.type}{event.reason&&<> — {t.has(event.reason)?t(event.reason as never):t('revertFailed')}</>}</p>)}</section>
 {(item.state==='completed'||item.state==='stopped')&&remaining>0&&<IndividualImportRevert id={item.id} batch={batch} file={item.sourceName} count={remaining}/>}
 </div>;
}
