import { getTranslations } from 'next-intl/server';
import { scopedSession } from '@/lib/scope';
import { isAssessmentLimitsOwner } from '@/packs/performance/service';
import { Button, Field, inputCls } from '@/components/ui';
import { onehrCycleAction } from '../onehr-actions';

/** The super admin changes these two while the cycle is open; everything else in the policy stays fixed. */
export async function PanelLimitsForm({cycleId,revision,panelTarget,raterCap,returnTo}:{cycleId:string;revision:number;panelTarget:number|null;raterCap:number|null;returnTo?:string}) {
  const {s}=await scopedSession();
  if(!await isAssessmentLimitsOwner(s))return null;
  const t=await getTranslations('onehr');
  return <form action={onehrCycleAction} className="space-y-3">
    <input type="hidden" name="cycleId" value={cycleId}/><input type="hidden" name="revision" value={revision}/>{returnTo&&<input type="hidden" name="returnTo" value={returnTo}/>}<input type="hidden" name="action" value="limits"/>
    <h3 className="text-sm font-medium">{t('panelLimits')}</h3>
    <p className="text-sm text-muted-foreground">{t('panelLimitsHelp')}</p>
    <div className="flex flex-wrap items-end gap-3">
      <Field label={t('panelTarget')}><input type="number" min={1} name="panelTarget" defaultValue={panelTarget??''} placeholder={t('noMaximum')} className={inputCls}/></Field>
      <Field label={t('raterCap')}><input type="number" min={1} name="raterCap" defaultValue={raterCap??''} placeholder={t('noMaximum')} className={inputCls}/></Field>
      <Button type="submit">{t('savePanelLimits')}</Button>
    </div>
  </form>;
}
