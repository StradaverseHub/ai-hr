import { ActionButton } from '@/components/ui/action-button';
import Link from '@/components/intent-link';
import { getFormatter, getTranslations } from 'next-intl/server';
import { requireAdmin } from '@/lib/authz';
import { isGroupAdmin } from '@/lib/authz-model';
import { MAX_THRESHOLD_BP } from '@/core/loops/swing-proposals';
import { payrollLoopSettingsPage, type PayrollLoopSettingsPage as SettingsView } from '@/core/loops/payroll-cycle-views';
import { CHECK_INTERVALS, defaultPayrollLoopSetting, type PayrollLoopSetting } from '@/core/loops/payroll-loop-settings';
import { learningSettingsView, type LearningSettings } from '@/core/payroll-learning/mode';
import { LEARNING_STATUSES, learnedThisCycle } from '@/core/payroll-learning/status';
import { Fold } from '@/components/ai-centre/fold';
import { Card, ErrorBanner, PageHeader, SectionHeader, btnGhost, btnPrimary, inputCls, pageWideCls } from '@/components/ui';
import { cn } from '@/lib/utils';
import { OperationsTabs } from '../../../operations-tabs';
import { teamHref } from '../../../teams/team-choice';
import type { Words } from '../../../teams/team-parts';
import { decideRuleProposalAction, decideThresholdProposalAction, revokeAcknowledgementAction, setPayrollLearningModeAction, setPayrollLoopSettingAction } from '../actions';

/** AI v2 P2-2a — the payroll checks' settings, opened from Teams › Payroll team.
 *
 * One line says what applies to every company, and only the companies that differ from it are listed (owner, 27 December
 * 2026: a full form for each of 59 companies was 59 screens). Choosing a company, or all of them, opens one form with one
 * Save: how often the Pre-salary loop checks (owner decision 4), the net-pay limit (owner decision 5) and the cut-off
 * reminders. Then what waits for a decision: the limit and standing-rule proposals payroll HR's own decisions support, which
 * nothing applies without an administrator, and which are decided only here (owner decision 29). Then, folded away: what is
 * not flagged (excluded pay patterns and standing acknowledgements), learning from payroll history (migration 2012: a group
 * administrator switches evidence lines on, any payroll administrator switches them off, classify is never set here) and
 * every change. A proposal changes the net-pay flag only, never the payroll anomaly detectors. */
const ERRORS = ['invalid', 'refused', 'changed', 'already', 'failed', 'groupAdministrator', 'ownEvidence', 'learningGroup'] as const;
const SAVED = ['setting', 'approved', 'rejected', 'revoked', 'ruleApproved', 'ruleRejected', 'learning'] as const;
const DECISIONS = ['approved', 'rejected'] as const;
const EVERY = 'all';
const TARGET = 'pointer-coarse:min-h-11';
const ROW = 'flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3 text-sm';
/** What applies until a company's administrator changes it. */
const STANDARD = defaultPayrollLoopSetting('');
type Company = SettingsView['companies'][number];
const differs = ({ setting }: Company) => setting.interval !== STANDARD.interval || setting.thresholdBp !== STANDARD.thresholdBp || setting.remindersEnabled !== STANDARD.remindersEnabled;

export default async function PayrollLoopSettingsPage({ searchParams }: { searchParams: Promise<{ error?: string; saved?: string; company?: string }> }) {
  const s = await requireAdmin();
  const query = await searchParams;
  const [t, ts, ta, tc, tn, tt, f, view] = await Promise.all([getTranslations('aiCentre.payrollCycle'), getTranslations('aiCentre.payrollCycle.settings'), getTranslations('anomaly'),
    getTranslations('payrollAudit'), getTranslations('aiCentre.payrollLearning'), getTranslations('aiCentre.teams'), getFormatter(), payrollLoopSettingsPage(s)]);
  const error = ERRORS.find(code => code === query.error), saved = SAVED.find(code => code === query.saved);
  // Approving a proposal loosens the flag: a group administrator's (who decided none of its flags); anyone may reject.
  const canApprove = isGroupAdmin(s), companies = view.companies, ids = companies.map(company => company.companyId);
  // A learning read that fails leaves the section out; it never stops the page.
  const [learning, learned] = await Promise.all([learningSettingsView(s, ids).catch(() => new Map<string, LearningSettings>()),
    learnedThisCycle(s, { companyIds: ids }).catch(() => null)]);
  const chosen = companies.find(company => company.companyId === query.company) ?? (companies.length === 1 ? companies[0] : null);
  const every = !chosen && query.company === EVERY && companies.length > 1;

  const percent = (bp: number) => f.number(bp / 10_000, { style: 'percent', maximumFractionDigits: 2 });
  const when = (at: Date) => f.dateTime(at, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kuala_Lumpur' });
  const person = (name: string | null) => name ?? t('flags.unnamed');
  const checkName = (id: string) => id.startsWith('audit:') ? tc(`controls.${id.slice(6)}`)
    : id.startsWith('anomaly:') ? ta(`detector.${id.slice(8).replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())}`) : t('acknowledgements.netSwing');
  // A pay item is named as the catalogue names it now.
  const pattern = (value: string) => value.startsWith('cause:') ? t(`causes.${value.slice(6)}`)
    : view.patternNames[value] ? t('patternItem', { item: view.patternNames[value] }) : t('patternUnknown');
  const line = (setting: PayrollLoopSetting) => ts('line', { interval: t(`interval.${setting.interval}`), threshold: percent(setting.thresholdBp), reminders: setting.remindersEnabled ? 'on' : 'off' });

  const own = companies.filter(differs);
  const proposals = companies.flatMap(company => company.proposals.map(proposal => ({ company, proposal }))), rules = companies.flatMap(company => company.ruleProposals.map(rule => ({ company, rule })));
  const exclusions = companies.flatMap(company => company.setting.exclusions.map(value => ({ company, value }))), acknowledgements = companies.flatMap(company => company.acknowledgements.map(ack => ({ company, ack })));
  const history = companies.flatMap(company => [
    ...company.history.map(row => ({ key: `${company.companyId}:v${row.version}`, at: row.at, company, text: t('history.settingRow', { version: row.version, interval: t(`interval.${row.interval}`), threshold: percent(row.thresholdBp),
      exclusions: row.exclusions.length, source: t(`history.source.${row.source}`), name: person(row.by), when: when(row.at) }) })),
    ...company.decisions.filter(row => row.decision === 'rejected').map(row => ({ key: row.id, at: row.at, company, text: t('history.rejectedRow', { name: person(row.by), when: when(row.at) }) })),
  ]).sort((a, b) => b.at.getTime() - a.at.getTime());
  const learningOn = [...learning.values()].filter(item => item.mode !== 'off').length;
  const learnedOn = learned?.companies.filter(company => company.mode !== 'off') ?? [];
  const choices = canApprove ? DECISIONS : (['rejected'] as const);
  return (
    <div className={pageWideCls}>
      <OperationsTabs session={s} active="teams" />
      <PageHeader back={{ href: teamHref('payroll'), label: tt('payroll.name') }} title={ts('title')} description={ts('description')} />
      {error && <ErrorBanner message={t(`errors.${error}`)} />}
      {saved && <p role="status" className="rounded-lg border border-border bg-muted/50 p-3 text-sm">{t(`saved.${saved}`)}</p>}
      {companies.length === 0 ? <Card className="p-4 text-sm text-muted-foreground">{t('noCompanies')}</Card> : <>
        <Card className="overflow-hidden">
          <div data-settings-standard className="space-y-1 px-4 py-3">
            <h2 className="text-sm font-semibold">{ts('standard')}</h2>
            <p className="text-sm">{line(STANDARD)}</p>
          </div>
          {companies.length > 1 && (
            <ul data-settings-own className="m-0 list-none divide-y divide-border border-t border-border p-0">
              {own.length === 0 ? <li className="px-4 py-3 text-sm text-muted-foreground">{ts('noneDiffer')}</li> : own.map(company => (
                <li key={company.companyId} data-settings-company={company.companyId} className={ROW}>
                  <span className="min-w-0"><span className="font-medium">{company.companyName}</span><span className="block text-xs text-muted-foreground">{line(company.setting)}</span></span>
                  <Link href={`/control-tower/loops/payroll-cycle/settings?company=${company.companyId}#change`} aria-label={`${ts('change')} · ${company.companyName}`} className="inline-flex min-h-9 items-center font-medium text-primary hover:underline">{ts('change')}</Link>
                </li>
              ))}
            </ul>
          )}
          <div id="change" className="scroll-mt-4 space-y-4 border-t border-border bg-muted/30 px-4 py-4">
            {companies.length > 1 && (
              <form method="get" action="/control-tower/loops/payroll-cycle/settings#change" data-settings-picker className="flex flex-wrap items-center gap-2 text-sm">
                <label htmlFor="settings-company" className="font-medium">{ts('changeFor')}</label>
                <select id="settings-company" name="company" defaultValue={chosen?.companyId ?? EVERY} className={cn(inputCls, 'w-auto min-w-0 max-w-full', TARGET)}>
                  <option value={EVERY}>{t('allCompanies', { count: companies.length })}</option>
                  {companies.map(company => <option key={company.companyId} value={company.companyId}>{company.companyName}</option>)}
                </select>
                <button type="submit" className={cn(btnGhost, TARGET)}>{t('show')}</button>
              </form>
            )}
            {(chosen || every) && <SettingForm key={chosen?.companyId ?? EVERY} company={chosen?.companyId ?? EVERY} name={chosen?.companyName ?? t('allCompanies', { count: companies.length })}
              setting={chosen?.setting ?? STANDARD} t={t} ts={ts} />}
            {chosen && learning.get(chosen.companyId) && <LearningSwitch settings={learning.get(chosen.companyId)!} companyName={chosen.companyName} canSwitchOn={canApprove} by={person} when={when} tn={tn} />}
          </div>
        </Card>

        {proposals.length + rules.length > 0 && (
          <Card className="overflow-hidden" data-proposals>
            <SectionHeader title={ts('waiting')} count={proposals.length + rules.length} subtitle={canApprove ? ts('waitingHelp') : t('proposals.approveGroupOnly')} />
            <ul className="m-0 list-none divide-y divide-border border-t border-border p-0">
              {proposals.map(({ company, proposal }) => {
                const what = proposal.kind === 'threshold' ? t('proposals.threshold', { from: percent(proposal.fromThresholdBp), to: percent(proposal.toThresholdBp ?? proposal.fromThresholdBp) })
                  : t('proposals.exclusion', { pattern: pattern(proposal.pattern ?? '') });
                return (
                  <li key={proposal.key} data-proposal={proposal.kind} className={ROW}>
                    <span className="min-w-0"><span className="font-medium">{what}</span> · {company.companyName}
                      <span className="block text-xs text-muted-foreground">{t('proposals.evidence', { flags: proposal.evidence.flags, expected: proposal.evidence.expected, problems: proposal.evidence.problems,
                        share: percent(proposal.evidence.expectedShareBp), days: proposal.evidence.windowDays })}</span></span>
                    <span className="flex flex-wrap gap-2">{choices.map(decision => (
                      <form key={decision} action={decideThresholdProposalAction}>
                        <input type="hidden" name="company" value={company.companyId} /><input type="hidden" name="proposal" value={proposal.key} /><input type="hidden" name="decision" value={decision} />
                        <ActionButton type="submit" className={cn(decision === 'approved' ? btnPrimary : btnGhost, TARGET)} aria-label={`${t(`proposals.${decision}`)} · ${what} · ${company.companyName}`}>{t(`proposals.${decision}`)}</ActionButton>
                      </form>
                    ))}</span>
                  </li>
                );
              })}
              {rules.map(({ company, rule }) => {
                const what = t('acknowledgements.proposal', { check: checkName(rule.checkId), name: person(rule.personName) });
                return (
                  <li key={rule.key} data-rule-proposal={rule.checkId} className={ROW}>
                    <span className="min-w-0"><span className="font-medium">{what}</span> · {company.companyName}
                      <span className="block text-xs text-muted-foreground">{t('acknowledgements.proposalEvidence', { runs: rule.evidence.runs, expected: rule.evidence.expected, share: percent(rule.evidence.expectedShareBp) })}</span></span>
                    <span className="flex flex-wrap gap-2">{choices.map(decision => (
                      <form key={decision} action={decideRuleProposalAction}>
                        <input type="hidden" name="target" value={company.companyId} /><input type="hidden" name="proposal" value={rule.key} /><input type="hidden" name="decision" value={decision} />
                        <ActionButton type="submit" className={cn(decision === 'approved' ? btnPrimary : btnGhost, TARGET)} aria-label={`${t(`proposals.${decision}`)} · ${what}`}>{t(`proposals.${decision}`)}</ActionButton>
                      </form>
                    ))}</span>
                  </li>
                );
              })}
            </ul>
          </Card>
        )}

        <Fold data-not-flagged heading={ts('notFlagged')} note={String(exclusions.length + acknowledgements.length)}>
          <p className="px-4 py-3 text-xs text-muted-foreground">{ts('notFlaggedHelp')}</p>
          <ul className="m-0 list-none divide-y divide-border border-t border-border p-0">
            {exclusions.length + acknowledgements.length === 0 && <li className="px-4 py-3 text-sm text-muted-foreground">{t('acknowledgements.none')}</li>}
            {exclusions.map(({ company, value }) => (
              <li key={`${company.companyId}:${value}`} data-exclusion={value} className={ROW}>
                <span className="min-w-0"><span className="font-medium">{pattern(value)}</span> · {company.companyName}</span>
                <form action={setPayrollLoopSettingAction}>
                  <input type="hidden" name="company" value={company.companyId} /><input type="hidden" name="removeExclusion" value={value} />
                  <ActionButton type="submit" className={cn(btnGhost, TARGET)} aria-label={`${ts('remove')} · ${pattern(value)} · ${company.companyName}`}>{ts('remove')}</ActionButton>
                </form>
              </li>
            ))}
            {acknowledgements.map(({ company, ack }) => (
              <li key={ack.id} data-acknowledgement={ack.checkId} className={ROW}>
                <span className="min-w-0"><span className="font-medium">{checkName(ack.checkId)}</span>{' · '}
                  {ack.scope === 'person' ? person(ack.personName) : ack.scope === 'group' ? (ack.departmentName ?? t('acknowledgements.group')) : t('acknowledgements.company')} · {company.companyName}
                  <span className="block text-xs text-muted-foreground">{t(ack.blocks ? 'acknowledgements.blockLine' : 'acknowledgements.warningLine', { reason: ack.reason, name: person(ack.createdBy), when: when(ack.createdAt) })}
                    {ack.reviewOn ? ` · ${t('acknowledgements.reviewOn', { date: ack.reviewOn })}` : ''}</span></span>
                <form action={revokeAcknowledgementAction}>
                  <input type="hidden" name="acknowledgement" value={ack.id} />
                  <ActionButton type="submit" className={cn(btnGhost, TARGET)} aria-label={`${t('acknowledgements.revoke')} · ${checkName(ack.checkId)} · ${company.companyName}`}>{t('acknowledgements.revoke')}</ActionButton>
                </form>
              </li>
            ))}
          </ul>
        </Fold>

        {learning.size > 0 && (
          <Fold data-learned-cycle heading={tn('settings.title')} note={ts('learningOn', { count: learningOn, total: learning.size })}>
            <p className="px-4 py-3 text-xs text-muted-foreground">{tn('settings.help')}</p>
            {learnedOn.length > 0 && (
              <div className="overflow-x-auto border-t border-border">
                <table className="w-full min-w-[880px] text-left text-sm">
                  <caption className="sr-only">{tn('cycle.caption')}</caption>
                  <thead className="border-b border-border bg-muted/40"><tr>
                    {(['company', ...LEARNING_STATUSES, 'learnedOn'] as const).map(key => <th key={key} scope="col" className="px-4 py-3 font-medium">{tn(`cycle.columns.${key}`)}</th>)}
                  </tr></thead>
                  <tbody className="divide-y divide-border">
                    {learnedOn.map(company => (
                      <tr key={company.companyId} data-learned-company={company.companyId}>
                        <th scope="row" className="px-4 py-3 font-medium">{company.companyName}</th>
                        {LEARNING_STATUSES.map(status => <td key={status} data-learned-status={status} className="px-4 py-3 tabular-nums">{company.people[status]}</td>)}
                        <td className="px-4 py-3 text-muted-foreground">{company.learnedOn ? f.dateTime(new Date(`${company.learnedOn}T00:00:00Z`), { day: 'numeric', month: 'short', timeZone: 'UTC' }) : tn('cycle.never')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Fold>
        )}

        <Fold data-setting-history heading={t('history.settingsTitle')} note={history.length ? String(history.length) : null}>
          {history.length === 0 ? <p className="px-4 py-3 text-sm text-muted-foreground">{t('history.noChanges')}</p> : (
            <ul className="m-0 list-none divide-y divide-border p-0">
              {history.map(row => <li key={row.key} className="px-4 py-2 text-sm"><span className="font-medium">{row.company.companyName}</span> <span className="text-muted-foreground">· {row.text}</span></li>)}
            </ul>
          )}
        </Fold>
      </>}
    </div>
  );
}

/** One company's settings, or every company's, with one Save. */
function SettingForm({ company, name, setting, t, ts }: { company: string; name: string; setting: PayrollLoopSetting; t: Words; ts: Words }) {
  return (
    <form action={setPayrollLoopSettingAction} data-setting-form={company} className="grid items-start gap-4 md:grid-cols-3">
      <input type="hidden" name="company" value={company} />
      <label className="flex flex-col gap-1.5 text-sm"><span className="font-medium">{ts('interval')}</span>
        <select name="interval" defaultValue={setting.interval} className={cn(inputCls, TARGET)}>{CHECK_INTERVALS.map(value => <option key={value} value={value}>{t(`interval.${value}`)}</option>)}</select></label>
      <label className="flex flex-col gap-1.5 text-sm"><span className="font-medium">{ts('threshold')}</span>
        <input name="threshold" type="number" inputMode="decimal" min={1} max={MAX_THRESHOLD_BP / 100} step={0.5} required defaultValue={setting.thresholdBp / 100} className={cn(inputCls, TARGET)} /></label>
      <label className="flex flex-col gap-1.5 text-sm"><span className="font-medium">{ts('reminders')}</span>
        <select name="reminders" defaultValue={setting.remindersEnabled ? 'on' : 'off'} className={cn(inputCls, TARGET)}><option value="on">{ts('remindersOn')}</option><option value="off">{ts('remindersOff')}</option></select>
        <span className="text-xs text-muted-foreground">{ts('remindersHelp')}</span></label>
      <div className="flex flex-wrap items-center gap-3 md:col-span-3">
        <ActionButton type="submit" className={cn(btnPrimary, TARGET)} aria-label={`${ts('save')} · ${name}`}>{ts('save')}</ActionButton>
        {company === EVERY && <p data-settings-every-note className="text-xs text-muted-foreground">{ts('everyNote')}</p>}
      </div>
    </form>
  );
}

/** One company's learning from payroll history: the mode now and the switch the viewer may use. */
function LearningSwitch({ settings, companyName, canSwitchOn, by, when, tn }: { settings: LearningSettings; companyName: string; canSwitchOn: boolean;
  by: (name: string | null) => string; when: (at: Date) => string; tn: Words }) {
  const on = settings.mode !== 'off', last = settings.history[0];
  return (
    <div data-learning-settings={settings.mode} className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-border pt-3 text-sm">
      <span data-learning-current><span className="font-medium">{tn('settings.title')}</span> · {tn(`cycle.mode.${settings.mode}`)}</span>
      {(on || canSwitchOn) ? (
        <form action={setPayrollLearningModeAction}>
          <input type="hidden" name="company" value={settings.companyId} /><input type="hidden" name="mode" value={on ? 'off' : 'evidence'} />
          <ActionButton type="submit" className={cn(btnGhost, TARGET)} aria-label={`${tn(on ? 'settings.switchOff' : 'settings.switchOn')} · ${companyName}`}>{tn(on ? 'settings.switchOff' : 'settings.switchOn')}</ActionButton>
        </form>
      ) : <span data-learning-group-only className="text-xs text-muted-foreground">{tn('settings.groupOnly')}</span>}
      {last && <span data-learning-history className="w-full text-xs text-muted-foreground">{tn('settings.historyRow', { version: last.version, mode: tn(`cycle.mode.${last.mode}`), name: by(last.by), when: when(last.at) })}</span>}
    </div>
  );
}
