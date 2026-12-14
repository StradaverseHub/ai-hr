'use client';

import { useState } from 'react';
import { Button } from '@/components/ui';
import {
  EmployeeSearchField,
  type EmployeeSearchFieldLabels,
  type EmployeeSearchOption,
} from '@/components/employee-search-field';
import { LEAVE_CC_MAX_SOURCES, type LeaveCcSource } from '@/lib/leave-approval-cc';
import type { ApprovalCcLabels } from './labels';

/**
 * d2736b4c — section 3, "CC". Who is copied by email when a level approves or rejects, or the request is
 * cancelled or withdrawn. Two kinds of source: the applicant's Direct Superior (resolved per request) and
 * named employees. CC never grants an approval or access to the request; the server freezes the resolved
 * people on each request at submission.
 */
export function TemplateCcEditor({
  value,
  onChange,
  employees,
  labels,
  searchLabels,
}: {
  value: LeaveCcSource[];
  onChange: (next: LeaveCcSource[]) => void;
  employees: EmployeeSearchOption[];
  labels: ApprovalCcLabels;
  searchLabels: EmployeeSearchFieldLabels;
}) {
  // Remounts the picker after each add so it clears.
  const [pickerKey, setPickerKey] = useState(0);
  const hasSuperior = value.some((s) => s.kind === 'direct_manager');
  const named = value.filter((s): s is Extract<LeaveCcSource, { kind: 'specific_employee' }> => s.kind === 'specific_employee');
  const nameOf = (id: string) => employees.find((e) => e.value === id);
  const atLimit = value.length >= LEAVE_CC_MAX_SOURCES;
  const chosen = new Set(named.map((s) => s.employmentId));

  return (
    <div className="space-y-4">
      <label className="flex min-h-11 items-center gap-3 text-sm">
        <input
          type="checkbox"
          className="size-4 rounded border-border"
          checked={hasSuperior}
          disabled={!hasSuperior && atLimit}
          onChange={(e) =>
            onChange(e.target.checked ? [{ kind: 'direct_manager' }, ...value] : value.filter((s) => s.kind !== 'direct_manager'))
          }
        />
        <span>
          <span className="font-medium">{labels.directSuperior}</span>
          <span className="block text-xs text-muted-foreground">{labels.directSuperiorOption}</span>
        </span>
      </label>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">{labels.employees}</legend>
        {named.length === 0 ? (
          <p className="text-sm text-muted-foreground">{labels.none}</p>
        ) : (
          <ul className="space-y-2" aria-label={labels.employees}>
            {named.map((s) => {
              const option = nameOf(s.employmentId);
              return (
                <li key={s.employmentId} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2 text-sm">
                  <span>
                    <span className="font-medium">{option?.name ?? s.employmentId}</span>
                    {option?.employeeCode && <span className="ml-2 text-xs text-muted-foreground">{option.employeeCode}</span>}
                    {option?.secondary && <span className="block text-xs text-muted-foreground">{option.secondary}</span>}
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    aria-label={`${labels.remove}: ${option?.name ?? s.employmentId}`}
                    onClick={() => onChange(value.filter((x) => !(x.kind === 'specific_employee' && x.employmentId === s.employmentId)))}
                  >
                    {labels.remove}
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
        {atLimit ? (
          <p role="note" className="text-sm text-muted-foreground">{labels.limit}</p>
        ) : (
          <div className="max-w-md space-y-1">
            <span className="text-xs text-muted-foreground">{labels.addEmployee}</span>
            <EmployeeSearchField
              key={pickerKey}
              employees={employees.filter((e) => !chosen.has(e.value))}
              labels={searchLabels}
              onValueChange={(id) => {
                if (!id || chosen.has(id)) return;
                onChange([...value, { kind: 'specific_employee', employmentId: id }]);
                setPickerKey((k) => k + 1);
              }}
            />
          </div>
        )}
      </fieldset>
    </div>
  );
}
