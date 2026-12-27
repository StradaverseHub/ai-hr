// Mid-Year slice 12b-i: the plan part's fit fallback, ported from OneHR's app.py at cc994df2 (read-only; Python is the oracle).
//
// When the plan's AI insight is not cached yet, OneHR's team chat reads the server's own fit instead (no model call), in
// `_journey_team_stage_task` (app.py 86483-86493):
//   _v, _w, _stp = _idp_fit_floor(first, facts, mine)          (app.py 81705)
//   scores       = _idp_fit_scores(facts, mine)                 (app.py 81774)
//   plain        = _idp_fit_plain(first, facts, _v, _w)         (app.py 81788)
// all three only when `_idp_fit_source` found a source. The reading itself was already ported as `plainIdpFit`
// (idp-fit-model.ts); this file reuses it, never a second copy, and the slice's fixture proves it equals OneHR's three functions.
// `_idp_fit_source` (app.py 81590, DB-bound: the plan, the KPI and competency reads) stays the caller's hook: it hands
// `facts`, or null when there is no source. The hook's contract (app.py 81590-81660), which the caller's reads must keep:
//  - `with_drafts` folds in the approver's UNSAVED moderation drafts only for their own view (`mine`), never another approver's
//    (see `_pm_member_previews`);
//  - `kpi_u` is whose KPI view the reading takes when this approver moderates none of the lines (a line manager outside the chain,
//    2026-10-19): that approver's SAVED figures only, never drafts; the overrides are skipped when `kpi_u` is set or drafts are off;
//  - no source at all (null here) unless the plan is visible to the manager (shared, or closed after sharing): a draft plan is
//    private to its author.
import { plainIdpFit, type IdpFitFacts } from './idp-fit-model';
import { teamFirstName, type FitFallback } from './midyear-team-prompt';

/** The fit fallback 9a's plan part takes (`TeamStageFacts.fit`): null when `_idp_fit_source` has no source. `mine` is
 *  `bool(data.get("remark_mine"))`: the line manager who writes the plan remark reads "your moderation". */
export function teamFitFallback(rawName: string | null | undefined, facts: IdpFitFacts | null, mine: boolean): FitFallback | null {
  if (!facts) return null;
  const f = plainIdpFit(teamFirstName(rawName), facts, mine);
  return { verdict: f.verdict, why: f.verdict_why, discuss: f.discuss, scores: f.scores, plain: f.paragraph };
}
