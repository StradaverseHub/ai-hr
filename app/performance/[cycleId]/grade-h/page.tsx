import { notFound, redirect } from 'next/navigation';
import Link from '@/components/intent-link';
import { ErrorBanner, inputCls } from '@/components/ui';
import { requireOnehrAdminAccess } from '@/lib/authz';
import { publicErrorMessage } from '@/lib/public-error';
import { GRADEH_DEFAULTS, type GradehSettingName } from '@/packs/performance/onehr/gradeh-model';
import { getGradehSettings } from '@/packs/performance/onehr/gradeh-settings-service';
import { PerformanceAdminShell } from '../../onehr/admin-shell';
import { SettingCard } from './setting-card';

/** A stored UTC time as the MYT date and time its two fields take. */
function myt(utc: string): [string, string] {
  if (!utc) return ['', ''];
  const at = new Date(Date.parse(`${utc.replace(' ', 'T')}Z`) + 8 * 3_600_000).toISOString();
  return [at.slice(0, 10), at.slice(11, 16)];
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="space-y-1 text-sm"><span className="block font-medium">{label}</span>{children}</label>;
}

/** Grade H settings: the running year-end cycle's switch, cut-off, dates, bands and points. Super admin only. */
export default async function GradehSettingsPage({ params }: { params: Promise<{ cycleId: string }> }) {
  const s = await requireOnehrAdminAccess(), { cycleId } = await params;
  let v: Awaited<ReturnType<typeof getGradehSettings>> | null = null, refused = '';
  try {
    v = await getGradehSettings(s);
  } catch (error) {
    if (error instanceof Error && error.message === 'Not found.') notFound();
    refused = publicErrorMessage(error);
  }
  if (v?.cycle && v.cycle.id !== cycleId) redirect(`/performance/${v.cycle.id}/grade-h`);
  return (
    <PerformanceAdminShell cycleId={cycleId} cycleName={v?.cycle?.name} section="cycle" tab="gradeh">
      <ErrorBanner message={refused || (v && !v.cycle ? v.notOffered : undefined)} />
      {v?.cycle && <Settings v={v} />}
    </PerformanceAdminShell>
  );
}

function Settings({ v }: { v: Extract<Awaited<ReturnType<typeof getGradehSettings>>, { people: number }> }) {
  const { cycle, values, set, seen, points } = v;
  const touches = `${cycle.name}: ${v.people} ${v.people === 1 ? 'person is' : 'people are'} on the Grade H list.`;
  const stored = (n: GradehSettingName) => set.includes(n);
  /** A number with no stored value is left blank, the default shown as a placeholder only. */
  const num = (name: string, label: string, setting: GradehSettingName, i?: number) => {
    const pick = (x: unknown) => String(i === undefined ? x : (x as readonly number[])[i]);
    return (
      <Field key={name} label={label}>
        <input name={name} inputMode="decimal" className={`${inputCls} w-24`}
          defaultValue={stored(setting) ? pick(values[setting]) : ''} placeholder={pick(GRADEH_DEFAULTS[setting])} />
      </Field>
    );
  };
  const onOff = (on: boolean) => (
    <Field label="Switch">
      <select name="on" className={inputCls} defaultValue={on ? '1' : '0'}><option value="1">On</option><option value="0">Off</option></select>
    </Field>
  );
  const when = (prefix: string, label: string, utc: string) => {
    const [date, time] = myt(utc);
    return (
      <>
        <Field label={`${label} date`}><input type="date" name={`${prefix}_date`} defaultValue={date} className={inputCls} /></Field>
        <Field label={`${label} time (MYT)`}><input type="time" name={`${prefix}_time`} defaultValue={time} className={inputCls} /></Field>
      </>
    );
  };
  const remark = <Field label="Remark"><input name="remark" className={`${inputCls} w-80`} /></Field>;
  const card = (action: Parameters<typeof SettingCard>[0]['action'], title: string, children: React.ReactNode) => (
    <SettingCard action={action} title={title} confirm={touches}
      seen={action === 'module' || action === 'cutoff' ? String(cycle.revision) : seen[action]}>
      {children}
    </SettingCard>
  );
  return (
    <div className="space-y-4">
      <div className="flex justify-end"><Link href="/performance/gradeh" className="text-sm underline-offset-4">Grade H people</Link></div>
      {card('module', 'Grade H Appraisal', onOff(cycle.moduleOn))}
      {card('cutoff', 'Confirmation cut-off', (
        <Field label="Confirmed after"><input type="date" name="cutoff" defaultValue={cycle.confirmCutoff} className={inputCls} /></Field>
      ))}
      {card('deemed_on', 'Deemed acknowledgement', onOff(values.gradeh_deemed_on === 1))}
      {card('deemed', 'Acknowledgement deadline', (
        <>
          <Field label="Deadline is">
            <select name="mode" className={inputCls} defaultValue={values.gradeh_deemed_mode}>
              <option value="days">Days after the line manager submits</option>
              <option value="fixed">A fixed date and time</option>
            </select>
          </Field>
          {num('days', 'Days', 'gradeh_deemed_days')}
          <Field label="Date"><input type="date" name="fixed_date" defaultValue={myt(values.gradeh_deemed_at)[0]} className={inputCls} /></Field>
          <Field label="Time (MYT)"><input type="time" name="fixed_time" defaultValue={myt(values.gradeh_deemed_at)[1] || '23:59'} className={inputCls} /></Field>
        </>
      ))}
      {card('early', 'Fallback dates', <>{when('hod', 'HOD', values.hod_fallback_at)}{when('bu', 'BU CEO', values.bu_fallback_at)}</>)}
      {card('perf_cuts', 'Performance bands', <>{['BE', 'ME', 'AE', 'OU'].map((b, i) => num(`c_${b.toLowerCase()}`, `${b} from`, 'gradeh_perf_cuts', i))}{remark}</>)}
      {card('perf_curve', 'Performance curve', (
        <>
          <Field label="Reference">
            <select name="crv" className={inputCls} defaultValue={values.gradeh_perf_curve_mode}>
              <option value="normal">Normal</option><option value="pat">Each unit&apos;s PAT Ref</option><option value="custom">Custom</option>
            </select>
          </Field>
          {['UA', 'BE', 'ME', 'AE', 'OU'].map((b, i) => num(`cv_${b.toLowerCase()}`, `${b} %`, 'gradeh_perf_curve_custom', i))}
        </>
      ))}
      {card('pot', 'Potential bands', (
        <>
          {num('p_mid', 'Mid from', 'gradeh_pot_cuts', 0)}{num('p_high', 'High from', 'gradeh_pot_cuts', 1)}
          {['Low', 'Mid', 'High'].map((b, i) => num(`pc_${b.toLowerCase()}`, `${b} %`, 'gradeh_pot_curve', i))}
          {remark}
        </>
      ))}
      {card('points', 'Points', (
        <>
          {['Yes at level', 'Yes at next level', 'Not yet at level', 'Not yet at next level'].map((label, i) => (
            <Field key={label} label={label}>
              <input name={['dc', 'dn', 'vc', 'vn'][i]} inputMode="decimal" className={`${inputCls} w-24`}
                defaultValue={stored('gradeh_points') ? points.today[i] : ''} placeholder={String(GRADEH_DEFAULTS.gradeh_points[i])} />
            </Field>
          ))}
          <Field label="Starts">
            <select name="when" className={inputCls} defaultValue="">
              <option value="">Choose</option><option value="current">This cycle</option><option value="next">From the next cycle</option>
            </select>
          </Field>
          {remark}
          <p className="w-full text-sm text-muted-foreground">Highest potential score: {points.max}.</p>
        </>
      ))}
    </div>
  );
}
