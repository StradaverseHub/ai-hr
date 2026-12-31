'use client';

import { useState, useTransition } from 'react';
import { useTranslations } from 'next-intl';
import { Badge, Button } from '@/components/ui';
import type { EmployeeSearchFieldLabels } from '@/components/employee-search-field';
import type { ApprovalPreviewApprover, ApprovalPreviewPerson, ApprovalTemplatePreview } from '@/core/leave';
import { isFixedLevelKind, superiorDepthOf, type ApprovalLevel } from '@/lib/leave-approval-kinds';
import type { LeaveCcSource } from '@/lib/leave-approval-cc';
import { isSequential, levelFromDraft, levelIssue, type LevelDraft, type LevelIssue, type LevelMode } from './level-draft';
import type { ApprovalPreviewLabels } from './labels';
import { EmployeePickBox, personLabel, type SearchPeople } from './people';

export type PreviewAction = (input: {
  employmentId: string;
  levels: unknown[];
  cc: unknown[];
}) => Promise<{ ok: true; preview: ApprovalTemplatePreview | null } | { ok: false; error: string }>;

/** fda51b37 — one level card as the Preview needs it: what is still wrong with it, and whether the server was asked about
 *  it (a card that names nobody is not a level yet, so only the card itself can be shown). */
export type PreviewLevelCheck = { mode: LevelMode; sequential: boolean; issue: LevelIssue['code'] | null; sent: boolean };
export const previewChecks = (drafts: readonly LevelDraft[], keepsOlder: boolean): PreviewLevelCheck[] =>
  drafts.map((draft) => ({ mode: draft.mode, sequential: isSequential(draft), issue: levelIssue(draft, keepsOlder)?.code ?? null, sent: levelFromDraft(draft) !== null }));

/**
 * d2736b4c — section 4, "Preview". Pick a real employee and see the levels and CC this DRAFT would give
 * them: the person each level goes to (or the role, when any holder of the role may decide), levels that
 * would be skipped and why, and who would be copied. Read-only; nothing is saved.
 */
export function TemplatePreviewPanel({
  levels,
  checks,
  cc,
  search,
  labels,
  searchLabels,
  action,
}: {
  levels: ApprovalLevel[];
  /** The form's level cards, one per card; omitted for a stored template, whose levels are always complete. */
  checks?: PreviewLevelCheck[];
  cc: LeaveCcSource[];
  search: SearchPeople;
  labels: ApprovalPreviewLabels;
  searchLabels: EmployeeSearchFieldLabels;
  action: PreviewAction;
}) {
  const [employmentId, setEmploymentId] = useState('');
  const [result, setResult] = useState<{ preview: ApprovalTemplatePreview | null; checks?: PreviewLevelCheck[]; key: string } | null>(null);
  const [error, setError] = useState('');
  const [pending, start] = useTransition();
  const draftKey = JSON.stringify({ employmentId, levels, checks, cc });
  const stale = result !== null && result.key !== draftKey;

  const run = () => {
    if (!employmentId) return;
    const key = draftKey;
    start(async () => {
      setError('');
      try {
        const r = await action({ employmentId, levels, cc });
        if (r.ok) setResult({ preview: r.preview, checks, key });
        else { setResult(null); setError(r.error); }
      } catch {
        setResult(null);
        setError(labels.failed);
      }
    });
  };

  const preview = result?.preview ?? null;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-full max-w-md space-y-1">
          <span className="text-xs text-muted-foreground">{labels.employee}</span>
          <EmployeePickBox search={search} labels={searchLabels} className="w-full" onChange={(person) => setEmploymentId(person?.id ?? '')} />
        </div>
        <Button type="button" variant="outline" disabled={!employmentId || pending || (levels.length === 0 && !checks?.length)} aria-busy={pending} onClick={run}>
          {labels.run}
        </Button>
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {!result && !error && <p className="text-sm text-muted-foreground">{labels.idle}</p>}
      {result && !preview && <p className="text-sm text-muted-foreground">{labels.failed}</p>}
      {preview && (
        <div aria-live="polite" className={'space-y-4 ' + (stale ? 'opacity-60' : '')}>
          {stale && <p role="note" className="text-xs text-muted-foreground">{labels.idle}</p>}
          <ApprovalPreviewResult preview={preview} checks={result?.checks} labels={labels} />
        </div>
      )}
    </div>
  );
}

/**
 * The levels and CC one employee would get: the Preview section's result, also shown by leave type tab 5's
 * "Test an employee" (d2736b4c part 2), so the two can never describe a chain differently.
 *
 * fda51b37 — each level says its mode, whether its sources run in order, and what each source reaches for this
 * employee, in order. A level that needs attention carries the words as well as the colour.
 */
export function ApprovalPreviewResult({ preview, checks, labels }: {
  preview: ApprovalTemplatePreview; checks?: PreviewLevelCheck[]; labels: ApprovalPreviewLabels;
}) {
  // The server answers only for the cards that name somebody, in their order.
  let answered = 0;
  const rows = checks
    ? checks.map((check) => ({ check, level: check.sent ? preview.levels[answered++] ?? null : null }))
    : preview.levels.map((level) => ({ check: null, level }));
  return (
    <>
      <ol className="space-y-3">
        {rows.map(({ check, level }, i) => (
          <PreviewLevel key={i} title={labels.levelTemplate.replace('{n}', String(i + 1))} level={level} check={check} labels={labels} />
        ))}
      </ol>
      {!preview.multiStep && preview.levels.length === 1 && rows.length === 1 && preview.levels[0].kept && (
        <p className="text-xs text-muted-foreground">{labels.oneLevel}</p>
      )}
      <div className="space-y-1 rounded-lg border border-border p-3 text-sm">
        <p className="font-medium">{labels.cc}</p>
        {preview.cc.length === 0 ? (
          <p className="text-muted-foreground">{labels.noCc}</p>
        ) : (
          <ul className="list-inside list-disc">
            {preview.cc.map((c) => (
              <li key={c.person.employmentId}>
                {named(c.person)}
                {c.person.ended && <span className="ml-2 text-xs text-destructive">{labels.left}</span>}
              </li>
            ))}
          </ul>
        )}
        {preview.ccWithoutSuperior && <p className="text-xs text-muted-foreground">{labels.ccNoSuperior}</p>}
      </div>
    </>
  );
}

const named = (p: ApprovalPreviewPerson) => personLabel({ name: p.name, employeeCode: p.employeeCode ?? null });

function PreviewLevel({ title, level, check, labels }: {
  title: string; level: ApprovalTemplatePreview['levels'][number] | null; check: PreviewLevelCheck | null; labels: ApprovalPreviewLabels;
}) {
  const t = useTranslations('leaveApprovalTemplates.preview');
  const words = useTranslations('leaveApprovalTemplates.level');
  const mode = check?.mode ?? level?.mode ?? 'any_one';
  const sequential = check?.sequential ?? level?.sequential ?? false;
  /** Between two people of one source: one of them, all of them in turn, or all of them at once. */
  const joiner = level?.mode !== 'all_required' ? labels.orLabel : level.sequential ? t('then') : labels.andLabel;
  const approvers = level?.approvers ?? [];
  const warnings: string[] = [];
  if (check?.issue === 'no_source') warnings.push(words('issueNoSource'));
  if (check?.issue === 'incomplete') warnings.push(t('incomplete'));
  if (check?.issue === 'older_source') warnings.push(words('olderSourceReplace'));
  if (level && !level.kept) warnings.push(t('noApprover'));
  else if (approvers.some((a) => a.droppedBecause && superiorDepthOf(a.kind) !== null)) warnings.push(t('superiorMissing'));
  if (approvers.some((a) => a.person?.ended)) warnings.push(t('approverLeft'));
  const resolves = (a: ApprovalPreviewApprover) => {
    if (a.droppedBecause) return <span className="text-amber-800 dark:text-amber-300">{labels.skippedReasons[a.droppedBecause]}</span>;
    if (a.person) return <>{named(a.person)}{a.person.ended && <span className="ml-2 text-xs text-destructive">{labels.left}</span>}</>;
    if (isFixedLevelKind(a.kind)) return <span className="text-amber-800 dark:text-amber-300">{t('unavailable')}</span>;
    return <>{labels.kindLabels[a.kind]} <span className="text-xs text-muted-foreground">{labels.role}</span></>;
  };
  return (
    <li className="space-y-2 rounded-lg border border-border p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold">{title}</span>
        <Badge variant="info">{mode === 'all_required' ? words('modeAll') : words('modeAnyOne')}</Badge>
        <Badge variant="info">{sequential ? t('sequentialOn') : t('sequentialOff')}</Badge>
        {level && !level.kept && <Badge variant="warning">{labels.skipped}</Badge>}
        {warnings.length > 0 && <Badge variant="warning">{words('needsAttention')}</Badge>}
      </div>
      {warnings.length > 0 && (
        <ul role="note" className="space-y-1 rounded-lg border border-amber-300 bg-amber-50 p-3 text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-200">
          {warnings.map((text) => <li key={text}>{text}</li>)}
        </ul>
      )}
      {level && level.sources.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border text-xs text-muted-foreground">
                <th scope="col" className="w-16 py-1.5 pr-3 font-medium">{t('order')}</th>
                <th scope="col" className="py-1.5 pr-3 font-medium">{t('source')}</th>
                <th scope="col" className="py-1.5 font-medium">{t('resolvesTo')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {level.sources.map((source, i) => (
                <tr key={i} className="align-top">
                  <td className="py-1.5 pr-3">{i + 1}</td>
                  <td className="py-1.5 pr-3">{labels.kindLabels[source[0].kind]}</td>
                  <td className="py-1.5">
                    {source.map((a, j) => (
                      <span key={j}>
                        {j > 0 && <span className="text-muted-foreground"> {joiner} </span>}
                        {resolves(a)}
                      </span>
                    ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {level && level.steps > 0 && (level.sequential || level.mode === 'all_required') && (
        <p className="text-xs text-muted-foreground">{t(level.sequential ? 'steps' : 'stepsAtOnce', { count: level.steps })}</p>
      )}
    </li>
  );
}
