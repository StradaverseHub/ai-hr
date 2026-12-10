// Mid-Year slice 9: the KPI targets template reads OneHR's 18 columns, one list (Max's call 8 Dec 2026; Chris's 7 Dec rule).
// The list itself is checked against app.py 48754 by scripts/onehr-parity/tests/test_midyear_9_columns.py.
import { describe, expect, it } from 'vitest';
import { kpiTargetImportHeaders } from '@/packs/performance/onehr/import-model';
import { KPI_TARGETS_IMPORT_COLUMNS as fromModel } from '@/packs/performance/onehr/midyear-kpi-import-model';
import { KPI_TARGETS_IMPORT_COLUMNS } from '@/packs/performance/onehr/midyear-kpi-import-columns';

describe('KPI targets columns', () => {
  it('is one list for the template and the import', () => {
    expect(kpiTargetImportHeaders).toEqual([...KPI_TARGETS_IMPORT_COLUMNS]);
    expect(fromModel).toBe(KPI_TARGETS_IMPORT_COLUMNS);
  });
  it('carries Focus third and the matrix manager last (18 columns)', () => {
    expect(kpiTargetImportHeaders).toHaveLength(18);
    expect(kpiTargetImportHeaders[2]).toBe('Focus');
    expect(kpiTargetImportHeaders.indexOf('Matrix manager ID')).toBe(17);
  });
});
