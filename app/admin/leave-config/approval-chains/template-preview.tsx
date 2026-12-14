'use client';

import { useState, useTransition } from 'react';
import { Badge, Button } from '@/components/ui';
import {
  EmployeeSearchField,
  type EmployeeSearchFieldLabels,
  type EmployeeSearchOption,
} from '@/components/employee-search-field';
import type { ApprovalTemplatePreview } from '@/core/leave';
import type { ApprovalLevel, LeaveLevelKind } from '@/lib/leave-approval-kinds';
import type { LeaveCcSource } from '@/lib/leave-approval-cc';
import type { ApprovalPreviewLabels } from './labels';

export type PreviewAction = (input: {
  employmentId: string;
  levels: unknown[];
  cc: unknown[];
}) => Promise<{ ok: true; preview: ApprovalTemplatePreview | null } | { ok: false; error: string }>;

/**
 * d2736b4c — section 4, "Preview". Pick a real employee and see the levels and CC this DRAFT would give
 * them: the person each level goes to (or the role, when any holder of the role may decide), levels that
 * would be skipped and why, and who would be copied. Read-only; nothing is saved.
 */
export function TemplatePreviewPanel({
  levels,
  cc,
  employees,
  labels,
  searchLabels,
  action,
}: {
  levels: ApprovalLevel[];
  cc: LeaveCcSource[];
  employees: EmployeeSearchOption[];
  labels: ApprovalPreviewLabels;
  searchLabels: EmployeeSearchFieldLabels;
  action: PreviewAction;
}) {
  const [employmentId, setEmploymentId] = useState('');
  const [result, setResult] = useState<{ preview: ApprovalTemplatePreview | null; key: string } | null>(null);
  const [error, setError] = useState('');
  const [pending, start] = useTransition();
  const draftKey = JSON.stringify({ employmentId, levels, cc });
  const stale = result !== null && result.key !== draftKey;

  const run = () => {
    if (!employmentId) return;
    const key = draftKey;
    start(async () => {
      setError('');
      try {
        const r = await action({ employmentId, levels, cc });
        if (r.ok) setResult({ preview: r.preview, key });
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
          <EmployeeSearchField employees={employees} labels={searchLabels} onValueChange={setEmploymentId} />
        </div>
        <Button type="button" variant="outline" disabled={!employmentId || pending || levels.length === 0} aria-busy={pending} onClick={run}>
          {labels.run}
        </Button>
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {!result && !error && <p className="text-sm text-muted-foreground">{labels.idle}</p>}
      {result && !preview && <p className="text-sm text-muted-foreground">{labels.failed}</p>}
      {preview && (
        <div aria-live="polite" className={'space-y-4 ' + (stale ? 'opacity-60' : '')}>
          {stale && <p role="note" className="text-xs text-muted-foreground">{labels.idle}</p>}
          <ApprovalPreviewResult preview={preview} labels={labels} />
        </div>
      )}
    </div>
  );
}

/** The levels and CC one employee would get: the Preview section's result, also shown by leave type tab 5's
 *  "Test an employee" (d2736b4c part 2), so the two can never describe a chain differently. */
export function ApprovalPreviewResult({ preview, labels }: { preview: ApprovalTemplatePreview; labels: ApprovalPreviewLabels }) {
  const kindLabel = (k: string) => labels.kindLabels[k as LeaveLevelKind] ?? k;
  return (
    <>
      <ol className="space-y-2">
        {preview.levels.map((level, i) => (
          <li key={i} className="rounded-lg border border-border p-3 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{labels.levelTemplate.replace('{n}', String(i + 1))}</span>
              {!level.kept && <Badge variant="warning">{labels.skipped}</Badge>}
            </div>
            {level.kept ? (
              <ul className="mt-1 space-y-0.5">
                {level.approvers.map((a, j) => (
                  <li key={j}>
                    {j > 0 && <span className="mr-1 text-xs text-muted-foreground">{labels.orLabel}</span>}
                    {a.person ? (
                      <>
                        {labels.goesToTemplate.replace('{name}', a.person.name)}
                        <span className="ml-1 text-xs text-muted-foreground">({kindLabel(a.kind)})</span>
                        {a.person.ended && <span className="ml-2 text-xs text-destructive">{labels.left}</span>}
                      </>
                    ) : (
                      <>
                        {kindLabel(a.kind)} <span className="text-xs text-muted-foreground">{labels.role}</span>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-1 text-muted-foreground">
                {level.droppedBecause ? labels.skippedReasons[level.droppedBecause] : labels.unknown}
              </p>
            )}
          </li>
        ))}
      </ol>
      {!preview.multiStep && preview.levels.length === 1 && (
        <p className="text-xs text-muted-foreground">{labels.oneLevel}</p>
      )}
      <div className="space-y-1 text-sm">
        <p className="font-medium">{labels.cc}</p>
        {preview.cc.length === 0 ? (
          <p className="text-muted-foreground">{labels.noCc}</p>
        ) : (
          <ul className="list-inside list-disc">
            {preview.cc.map((c) => (
              <li key={c.person.employmentId}>
                {c.person.name}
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
