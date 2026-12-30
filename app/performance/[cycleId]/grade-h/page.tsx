import { notFound, redirect } from 'next/navigation';
import Link from '@/components/intent-link';
import { Button, Card, ErrorBanner, inputCls } from '@/components/ui';
import { requireOnehrAdminAccess } from '@/lib/authz';
import { publicErrorMessage } from '@/lib/public-error';
import { GRADEH_DEFAULTS, type GradehSettingName } from '@/packs/performance/onehr/gradeh-model';
import { getGradehSettings } from '@/packs/performance/onehr/gradeh-settings-service';
import { TB_RATIO_STATUSES, TB_RULES_MAX_ROWS } from '@/packs/performance/onehr/yearend-tbox-limits-model';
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
export default async function GradehSettingsPage({ params, searchParams }: {
  params: Promise<{ cycleId: string }>; searchParams: Promise<{ scope?: string | string[] }>;
}) {
  const s = await requireOnehrAdminAccess(), { cycleId } = await params, { scope } = await searchParams;
  let v: Awaited<ReturnType<typeof getGradehSettings>> | null = null, refused = '';
  try {
    v = await getGradehSettings(s, typeof scope === 'string' ? scope : '');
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
  const { cycle, values, set, seen, points, ratio } = v;
  const rows = Math.min(ratio.rules.length + 2, TB_RULES_MAX_ROWS);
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
      <Card className="p-5">
        <form method="get" className="flex flex-wrap items-end justify-between gap-3">
          <Field label="Talent Box ratio for">
            <select key={`${ratio.bg}|${ratio.unit}`} name="scope" className={inputCls} defaultValue={ratio.unit ? `${ratio.bg}|${ratio.unit}` : ratio.bg}>
              <option value="">All BG ({v.people})</option>
              {ratio.follow.map((g) => (
                <optgroup key={g.bg} label={g.label}>
                  <option value={g.bg}>{g.label} ({g.people})</option>
                  {g.units.map((u) => <option key={u.key} value={`${g.bg}|${u.key}`}>{g.label}, {u.label} ({u.people})</option>)}
                </optgroup>
              ))}
            </select>
          </Field>
          <Button type="submit" size="sm" variant="outline">Show</Button>
        </form>
      </Card>
      <SettingCard key={`${ratio.bg}|${ratio.unit}`} action="ratio" title={`Talent Box ratio, ${ratio.label}`} seen={ratio.seen}
        confirm={`${cycle.name}, ${ratio.label}: ${ratio.people} ${ratio.people === 1 ? 'person' : 'people'} on the Grade H list.`}>
        <input type="hidden" name="scope_bg" value={ratio.bg} />
        <input type="hidden" name="scope_unit" value={ratio.unit} />
        {ratio.bg && (
          <Field label="Setting">
            <select name="tb_op" className={inputCls} defaultValue={ratio.own ? 'save' : 'use_parent'}>
              <option value="use_parent">Follow {ratio.parent}</option><option value="save">Its own, as below</option>
            </select>
          </Field>
        )}
        <Field label="Ratio">
          <select name="tb_ratio_on" className={inputCls} defaultValue={ratio.on ? '1' : '0'}><option value="1">Check it</option><option value="0">No limit</option></select>
        </Field>
        {TB_RATIO_STATUSES.map(([k, word]) => (
          <label key={k} className="flex items-center gap-2 text-sm"><input type="checkbox" name={`tb_tick_${k}`} value="1" defaultChecked={ratio.ticks[k]} />{word}</label>
        ))}
        {Array.from({ length: rows }, (_, i) => {
          const rule = ratio.rules[i];
          return (
            <div key={i} className="flex w-full flex-wrap gap-3">
              <Field label="People from"><input name={`rule_from_${i}`} inputMode="numeric" className={`${inputCls} w-24`} defaultValue={rule?.[0] ?? ''} /></Field>
              <Field label="To"><input name={`rule_to_${i}`} inputMode="numeric" className={`${inputCls} w-24`} defaultValue={rule?.[1] ?? ''} placeholder="and above" /></Field>
              <Field label="Allowance"><input name={`rule_allow_${i}`} inputMode="numeric" className={`${inputCls} w-24`} defaultValue={rule?.[2] ?? ''} /></Field>
            </div>
          );
        })}
        {remark}
        {ratio.bg && !ratio.master && <p className="w-full text-sm text-muted-foreground">The ratio is switched off for All BG, so nothing is checked here.</p>}
      </SettingCard>
    </div>
  );
}
