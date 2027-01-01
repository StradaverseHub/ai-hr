import Link from 'next/link';
import {getTranslations} from 'next-intl/server';
import {notFound} from 'next/navigation';
import {isAdmin,isOnehrOnlyPerformanceAdmin,requireOnehrAdminAccess} from '@/lib/authz';
import {getAssessmentAdminReportHistory,isOnehrAdminCycle,listReports,reportRegistry} from '@/packs/performance/service';
import {ExportDownloadLink} from '@/components/export-download-link';
import {Card,PageHeader} from '@/components/ui';
import {PerformanceAdminShell} from '../../onehr/admin-shell';

/** Every Performance download in one place, each row from the report registry; only what the reader may open. */
export default async function PerformanceDownloadsPage({params}:{params:Promise<{cycleId:string}>}){
 const s=await requireOnehrAdminAccess(),{cycleId}=await params;
 if(isOnehrOnlyPerformanceAdmin(s)&&!await isOnehrAdminCycle(s,cycleId))notFound();
 const [keys,t,sections]=await Promise.all([listReports(s,cycleId),getTranslations('performanceAdmin.downloads'),getTranslations('performanceAdmin.sections')]);
 // The assistant's report has no address of its own: one link for each one asked for.
 const built=keys.includes('built-by-agent')?await getAssessmentAdminReportHistory(s,cycleId):[];
 const rows=keys.flatMap(key=>{const row=reportRegistry[key];
  if(key!=='built-by-agent')return [{id:key,row,href:row.address(cycleId),note:''}];
  return built.map((b,i)=>({id:`${key}-${i}`,row,href:b.page,note:[b.params.kind,b.params.module,b.params.groupBy,b.params.businessGroup].filter(Boolean).join(' · ')}));
 });
 return <PerformanceAdminShell cycleId={cycleId} section="reports" tab="reports" page="downloads"><div className="space-y-6"><PageHeader title={t('title')} description={t('description')}/>
  {[...new Set(rows.map(r=>r.row.section))].map(section=><Card key={section} className="space-y-3 p-5"><h2 className="text-sm font-semibold">{sections(section)}</h2><ul className="divide-y divide-border">{rows.filter(r=>r.row.section===section).map(({id,row,href,note})=><li key={id} className="flex flex-wrap items-center justify-between gap-3 py-3"><div className="min-w-0"><p className="text-sm font-medium">{row.name}{note&&<span className="font-normal text-muted-foreground"> · {note}</span>}</p><p className="text-sm text-muted-foreground">{row.holds}</p><p className="text-xs text-muted-foreground">{t('file')}: {row.file}</p></div>{row.opens==='file'?<ExportDownloadLink href={href}>{t('download')}</ExportDownloadLink>:<Link href={href} className="text-sm text-primary">{t('open')}</Link>}</li>)}</ul></Card>)}
  {!rows.length&&<p className="text-sm text-muted-foreground">{t('none')}</p>}
  {isAdmin(s)&&<Link href="/reports" className="text-sm text-primary">{t('people')}</Link>}
 </div></PerformanceAdminShell>;
}
