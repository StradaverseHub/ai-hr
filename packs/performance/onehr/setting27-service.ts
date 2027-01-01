/**
 * The line manager's one writer in the one-way KPI setting round: Save keeps a draft, Check KPIs marks it,
 * Done makes the KPIs final.
 * CSF KPIs are not part of KPI setting yet; they would join the lines here.
 */
import { z } from 'zod';
import type { SessionContext, Tx } from '../../../db/client';
import { withPerformanceTenant } from '../../../core/module-gate';
import { reviewChairBarred } from './chair-state';
import { PM_CHAIR_UNMOD_WHY } from './midyear-moderation-model';
import { keepLinkedKpis, kpiSettingInputSchema, type KPI } from './model';
import { audit, loadReview, touchReview, writable } from './review-access';
import { availableKpiLibraryTx } from './service';
import { settingNumberSource } from './setting-default-model';
import { kpiFingerprint, kpisChecked, kpisSetProblems, ONE_WAY_FINAL, SETTING_REMARK_WORDS, settingDone, wordCount } from './setting27-model';

/** `_s27_lm_gate`: nobody sets KPIs here for the Executive Chairman's direct reports while his Moderate switch is off. */
async function chairSetsNone(tx: Tx, reviewId: string) {
  if ((await reviewChairBarred(tx, reviewId)).length) throw Error(PM_CHAIR_UNMOD_WHY);
}

export async function setKpisForPerson(ctx: SessionContext, reviewId: string, expected: number, raw: unknown) {
  const inputs = z.array(kpiSettingInputSchema).max(100).parse(raw);
  if (new Set(inputs.map(k => k.id)).size !== inputs.length) throw Error('Duplicate KPI.');
  if (new Set(inputs.map(k => k.title)).size !== inputs.length) throw Error('A KPI title can appear only once on a scorecard.');
  await withPerformanceTenant(ctx, async tx => {
    const r = await loadReview(tx, reviewId, true);
    if (!r.cycle.policy.kpiOneWay) throw Error('This cycle does not use one-way KPI setting.');
    await writable(tx, r, 'pm_setting_approve', expected, 'manager');
    if (!r.cycle.policy.modules.pm) throw Error('Performance assessment is disabled.');
    await chairSetsNone(tx, reviewId);
    if (settingDone(r.kpis)) throw Error(ONE_WAY_FINAL);
    const reviewer = r.native.reviewerEmploymentId;
    if (!reviewer) throw Error('HR must assign a line manager before KPIs can be set.');
    const listed = r.cycle.policy.bBands.find(b => b.companyId === r.row.companyId);
    const catalogue = await availableKpiLibraryTx(tx, r);
    // Company-owned lines are carried over untouched; the manager never edits or removes them.
    // Editing a line drops nothing it must keep: the Check KPIs mark stays and stops matching if anything changed.
    const owned = r.kpis.filter(k => k.hrOwned);
    const set: KPI[] = inputs.filter(k => !owned.some(o => o.id === k.id)).map(k => {
      const previous = r.kpis.find(old => old.id === k.id);
      const choice = catalogue.find(l => l.id === k.libraryId);
      if (k.libraryId && !choice && previous?.libraryId !== k.libraryId) throw Error('A selected library KPI is no longer available for this role.');
      const mechanism = listed ? 'B' : 'A';
      if ([k.scoring, k.mid].some(x => x && (x.mechanism !== mechanism || (x.mechanism === 'B' && x.variant !== listed?.variant)))) throw Error('The scoring method must follow the company setting.');
      const moderatorEmploymentId = previous?.moderatorEmploymentId ?? reviewer;
      return {
        id: k.id, libraryId: k.libraryId, title: k.title, category: k.category, description: k.description, weightBp: k.weightBp,
        unit: k.unit, scoring: k.scoring, mid: k.mid, checked: previous?.checked, numberSource: settingNumberSource(k.scoring, choice, previous),
        buKpiId: previous?.buKpiId, buPrev: previous?.buPrev,
        moderatorSource: previous?.moderatorSource ?? 'line', moderatorEmploymentId,
        approvalChain: [{ employmentId: moderatorEmploymentId, actual: null, remark: '', at: null }],
        setting: 'draft', settingApprovals: [], settingRemark: '',
        actual: null, note: '', approvedActual: null, moderationRemark: '', locked: false,
      };
    });
    const kpis = keepLinkedKpis(r.kpis, [...owned, ...set]);
    await touchReview(tx, reviewId, { kpis });
    await audit(tx, ctx, reviewId, 'kpi-setting-saved', { lines: kpis.length });
  });
}

/** The shape ACCESS.md gives leader actions: null when allowed, else why not. The leader switch `lm.kpi_set` joins here once that rule lands. */
function settingRefusal(r: Awaited<ReturnType<typeof loadReview>>) {
  if (!r.cycle.policy.kpiOneWay) return 'This cycle does not use one-way KPI setting.';
  if (!r.cycle.policy.modules.pm) return 'Performance assessment is disabled.';
  if (settingDone(r.kpis)) return ONE_WAY_FINAL;
  return null;
}

async function openForSetting(tx: Parameters<Parameters<typeof withPerformanceTenant>[1]>[0], reviewId: string, expected: number) {
  const r = await loadReview(tx, reviewId, true);
  const refusal = settingRefusal(r);
  if (refusal) throw Error(refusal);
  await writable(tx, r, 'pm_setting_approve', expected, 'manager');
  await chairSetsNone(tx, reviewId);
  const problems = kpisSetProblems(r.kpis);
  if (problems.length) throw Error(problems.join(' '));
  return r;
}

/** "Next" on the Check KPIs pop-out: the saved lines passed the rules as they are now. */
export async function checkKpisForPerson(ctx: SessionContext, reviewId: string, expected: number) {
  await withPerformanceTenant(ctx, async tx => {
    const r = await openForSetting(tx, reviewId, expected);
    const checked = kpiFingerprint(r.kpis);
    await touchReview(tx, reviewId, { kpis: r.kpis.map(k => ({ ...k, checked })) });
    await audit(tx, ctx, reviewId, 'kpi-setting-checked', { lines: r.kpis.length });
  });
}

/** Done: the checked lines become final and the line manager's remark is kept with them. */
export async function finishKpisForPerson(ctx: SessionContext, reviewId: string, expected: number, raw: string) {
  const remark = z.string().trim().max(10_000).parse(raw);
  if (!remark) throw Error("Write your remark for the person's year first.");
  if (wordCount(remark) > SETTING_REMARK_WORDS) throw Error(`The remark is over ${SETTING_REMARK_WORDS} words.`);
  await withPerformanceTenant(ctx, async tx => {
    const r = await openForSetting(tx, reviewId, expected);
    if (!kpisChecked(r.kpis)) throw Error('Press Check KPIs, then Next, first.');
    const kpis = r.kpis.map(k => ({ ...k, setting: 'approved' as const }));
    // The fingerprint does not cover `setting`, so the mark stays true of the final lines.
    await touchReview(tx, reviewId, { kpis, settingRemark: remark, settingDoneAt: new Date() });
    await audit(tx, ctx, reviewId, 'scorecard-approved', { lines: kpis.length });
  });
}
