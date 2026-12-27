/**
 * Board 8753bcbc — a historical record in Employment History: its badge, and the View panel that takes the place of the
 * Before and After comparison (the record changed nothing). The file's details are shown as they were written; the system
 * uses none of them. Pay is shown only to a reader with payroll access to the company (core/movement.ts decides).
 */
import type {MovementHistoricalRecord} from '../../../../core/movement';
import {historicalValueText} from '../../../../lib/movement-historical-record';
import {movementWideCaption} from '../../../../lib/movement-import-wide';
import type {PersonnelLabelResolver} from '../../../../lib/personnel-import-contract';

type Translator=(key:string)=>string;

export function HistoricalRecordBadge({t}:{t:Translator}){
  return <span data-testid="historical-record-badge" className="whitespace-nowrap rounded border border-border bg-muted px-1.5 py-0.5 align-middle text-[10px] uppercase tracking-wide text-muted-foreground">
    {t('movement.historicalRecord.badge')}
  </span>;
}

export function HistoricalRecordPanel({record,t,resolve,formatDate}:{record:MovementHistoricalRecord;t:Translator;resolve:PersonnelLabelResolver;formatDate:(value:string)=>string}){
  const details=[...record.given,...record.pay??[]].filter(item=>item.column!=='remarks');
  return <>
    <p data-testid="historical-record-note" className="border-t border-border bg-primary/5 px-4 py-3 text-sm text-foreground">{t('movement.historicalRecord.note')}</p>
    <section className="border-t border-border p-4 text-sm" aria-labelledby="historical-record-details" data-testid="historical-record-details">
      <h3 id="historical-record-details" className="font-medium">{t('movement.historicalRecord.detailsTitle')}</h3>
      <p className="mt-0.5 text-xs text-muted-foreground">{t('movement.historicalRecord.detailsHint')}</p>
      {details.length===0&&!record.payHidden?<p className="mt-3 text-muted-foreground">{t('movement.historicalRecord.noDetails')}</p>
        :<dl className="mt-3 grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
          {details.map(({column,value})=><div key={column} data-detail={column}>
            <dt className="text-xs text-muted-foreground">{movementWideCaption(column,resolve)}</dt>
            <dd className="break-words font-medium text-foreground">{historicalValueText(column,value,formatDate)}</dd>
          </div>)}
          {record.payHidden&&<div data-detail="pay-hidden">
            <dt className="text-xs text-muted-foreground">{t('movement.historicalRecord.payTitle')}</dt>
            <dd className="text-muted-foreground">{t('movement.historicalRecord.payHidden')}</dd>
          </div>}
        </dl>}
    </section>
  </>;
}
