import { notFound, redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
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

async function Settings({ v }: { v: Extract<Awaited<ReturnType<typeof getGradehSettings>>, { people: number }> }) {
  const { cycle, values, set, seen, points, ratio } = v;
  const t = await getTranslations('gradehSettings');
  const rows = Math.min(ratio.rules.length + 2, TB_RULES_MAX_ROWS);
  const touches = t('touches', { cycle: cycle.name, count: v.people });
  const scope = ratio.bg ? ratio.label : t('allBg');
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
    <Field label={t('switch')}>
      <select name="on" className={inputCls} defaultValue={on ? '1' : '0'}><option value="1">{t('on')}</option><option value="0">{t('off')}</option></select>
    </Field>
  );
  const when = (prefix: string, label: string, utc: string) => {
    const [date, time] = myt(utc);
    return (
      <>
        <Field label={t('date', { part: label })}><input type="date" name={`${prefix}_date`} defaultValue={date} className={inputCls} /></Field>
        <Field label={t('time', { part: label })}><input type="time" name={`${prefix}_time`} defaultValue={time} className={inputCls} /></Field>
      </>
    );
  };
  const remark = <Field label={t('remark')}><input name="remark" className={`${inputCls} w-80`} /></Field>;
  const card = (action: Parameters<typeof SettingCard>[0]['action'], title: string, children: React.ReactNode) => (
    <SettingCard action={action} title={title} confirm={touches} check={action === 'perf_cuts' || action === 'pot' || action === 'points'}
      seen={action === 'module' || action === 'cutoff' ? String(cycle.revision) : seen[action]}>
      {children}
    </SettingCard>
  );
  return (
    <div className="space-y-4">
      <div className="flex justify-end"><Link href="/performance/gradeh" className="text-sm underline-offset-4">{t('people')}</Link></div>
      {card('module', t('module'), onOff(cycle.moduleOn))}
      {card('cutoff', t('cutoff'), (
        <Field label={t('confirmedAfter')}><input type="date" name="cutoff" defaultValue={cycle.confirmCutoff} className={inputCls} /></Field>
      ))}
      {card('deemed_on', t('deemedOn'), onOff(values.gradeh_deemed_on === 1))}
      {card('deemed', t('deemed'), (
        <>
          <Field label={t('deadlineIs')}>
            <select name="mode" className={inputCls} defaultValue={values.gradeh_deemed_mode}>
              <option value="days">{t('modeDays')}</option>
              <option value="fixed">{t('modeFixed')}</option>
            </select>
          </Field>
          {num('days', t('days'), 'gradeh_deemed_days')}
          <Field label={t('fixedDate')}><input type="date" name="fixed_date" defaultValue={myt(values.gradeh_deemed_at)[0]} className={inputCls} /></Field>
          <Field label={t('fixedTime')}><input type="time" name="fixed_time" defaultValue={myt(values.gradeh_deemed_at)[1] || '23:59'} className={inputCls} /></Field>
        </>
      ))}
      {card('early', t('early'), <>{when('hod', t('hod'), values.hod_fallback_at)}{when('bu', t('buceo'), values.bu_fallback_at)}</>)}
      {card('perf_cuts', t('perfCuts'), <>{['BE', 'ME', 'AE', 'OU'].map((b, i) => num(`c_${b.toLowerCase()}`, t('from', { band: b }), 'gradeh_perf_cuts', i))}{remark}</>)}
      {card('perf_curve', t('perfCurve'), (
        <>
          <Field label={t('reference')}>
            <select name="crv" className={inputCls} defaultValue={values.gradeh_perf_curve_mode}>
              <option value="normal">{t('normal')}</option><option value="pat">{t('pat')}</option><option value="custom">{t('custom')}</option>
            </select>
          </Field>
          {['UA', 'BE', 'ME', 'AE', 'OU'].map((b, i) => num(`cv_${b.toLowerCase()}`, t('share', { band: b }), 'gradeh_perf_curve_custom', i))}
        </>
      ))}
      {card('pot', t('pot'), (
        <>
          {num('p_mid', t('from', { band: t('mid') }), 'gradeh_pot_cuts', 0)}{num('p_high', t('from', { band: t('high') }), 'gradeh_pot_cuts', 1)}
          {(['low', 'mid', 'high'] as const).map((b, i) => num(`pc_${b}`, t('share', { band: t(b) }), 'gradeh_pot_curve', i))}
          {remark}
        </>
      ))}
      {card('points', t('points'), (
        <>
          {(['dc', 'dn', 'vc', 'vn'] as const).map((k, i) => (
            <Field key={k} label={t(k)}>
              <input name={k} inputMode="decimal" className={`${inputCls} w-24`}
                defaultValue={stored('gradeh_points') ? points.today[i] : ''} placeholder={String(GRADEH_DEFAULTS.gradeh_points[i])} />
            </Field>
          ))}
          <Field label={t('starts')}>
            <select name="when" className={inputCls} defaultValue="">
              <option value="">{t('choose')}</option><option value="current">{t('current')}</option><option value="next">{t('next')}</option>
            </select>
          </Field>
          {remark}
          <p className="w-full text-sm text-muted-foreground">{t('highest', { max: String(points.max) })}</p>
        </>
      ))}
      <Card className="p-5">
        <form method="get" className="flex flex-wrap items-end justify-between gap-3">
          <Field label={t('ratioFor')}>
            <select key={`${ratio.bg}|${ratio.unit}`} name="scope" className={inputCls} defaultValue={ratio.unit ? `${ratio.bg}|${ratio.unit}` : ratio.bg}>
              <option value="">{t('allBg')} ({v.people})</option>
              {ratio.follow.map((g) => (
                <optgroup key={g.bg} label={g.label}>
                  <option value={g.bg}>{g.label} ({g.people})</option>
                  {g.units.map((u) => <option key={u.key} value={`${g.bg}|${u.key}`}>{g.label}, {u.label} ({u.people})</option>)}
                </optgroup>
              ))}
            </select>
          </Field>
          <Button type="submit" size="sm" variant="outline">{t('show')}</Button>
        </form>
      </Card>
      <SettingCard key={`${ratio.bg}|${ratio.unit}`} action="ratio" title={t('ratioTitle', { scope })} seen={ratio.seen}
        confirm={t('touchesScope', { cycle: cycle.name, scope, count: ratio.people })}>
        <input type="hidden" name="scope_bg" value={ratio.bg} />
        <input type="hidden" name="scope_unit" value={ratio.unit} />
        {ratio.bg && (
          <Field label={t('setting')}>
            <select name="tb_op" className={inputCls} defaultValue={ratio.own ? 'save' : 'use_parent'}>
              <option value="use_parent">{t(ratio.unit ? 'followGroup' : 'followAll')}</option><option value="save">{t('own')}</option>
            </select>
          </Field>
        )}
        <Field label={t('ratio')}>
          <select name="tb_ratio_on" className={inputCls} defaultValue={ratio.on ? '1' : '0'}><option value="1">{t('checkIt')}</option><option value="0">{t('noLimit')}</option></select>
        </Field>
        {TB_RATIO_STATUSES.map(([k, word]) => (
          <label key={k} className="flex items-center gap-2 text-sm"><input type="checkbox" name={`tb_tick_${k}`} value="1" defaultChecked={ratio.ticks[k]} />{word}</label>
        ))}
        {Array.from({ length: rows }, (_, i) => {
          const rule = ratio.rules[i];
          return (
            <div key={i} className="flex w-full flex-wrap gap-3">
              <Field label={t('peopleFrom')}><input name={`rule_from_${i}`} inputMode="numeric" className={`${inputCls} w-24`} defaultValue={rule?.[0] ?? ''} /></Field>
              <Field label={t('to')}><input name={`rule_to_${i}`} inputMode="numeric" className={`${inputCls} w-24`} defaultValue={rule?.[1] ?? ''} placeholder={t('andAbove')} /></Field>
              <Field label={t('allowance')}><input name={`rule_allow_${i}`} inputMode="numeric" className={`${inputCls} w-24`} defaultValue={rule?.[2] ?? ''} /></Field>
            </div>
          );
        })}
        {remark}
        {ratio.bg && !ratio.master && <p className="w-full text-sm text-muted-foreground">{t('ratioOff')}</p>}
      </SettingCard>
    </div>
  );
}
