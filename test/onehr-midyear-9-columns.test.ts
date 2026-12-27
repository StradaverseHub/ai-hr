// Mid-Year slice 9: the KPI targets import reads OneHR's 18 columns (app.py 48754). The template that pages offer today keeps its 17.
import { describe, expect, it } from 'vitest';
import { kpiTargetImportHeaders } from '@/packs/performance/onehr/import-model';
import { KPI_TARGETS_IMPORT_COLUMNS as fromModel } from '@/packs/performance/onehr/midyear-kpi-import-model';
import { KPI_TARGETS_IMPORT_COLUMNS } from '@/packs/performance/onehr/midyear-kpi-import-columns';

describe('KPI targets columns', () => {
  it('is one list for the import', () => {
    expect(fromModel).toBe(KPI_TARGETS_IMPORT_COLUMNS);
  });
  it('carries Focus third and the matrix manager last (18 columns)', () => {
    expect(KPI_TARGETS_IMPORT_COLUMNS).toHaveLength(18);
    expect(KPI_TARGETS_IMPORT_COLUMNS[2]).toBe('Focus');
    expect(KPI_TARGETS_IMPORT_COLUMNS.indexOf('Matrix manager ID')).toBe(17);
  });
  it('differs from the template pages offer today by Focus alone', () => {
    expect(KPI_TARGETS_IMPORT_COLUMNS.filter((c) => c !== 'Focus')).toEqual(kpiTargetImportHeaders);
  });
});
