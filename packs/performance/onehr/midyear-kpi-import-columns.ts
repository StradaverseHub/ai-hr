// The KPI targets file's columns, dependency-free so the client template download can import it (Mid-Year slice 9).
/** app.py 48754 `KPI_TARGETS_IMPORT_COLUMNS` at cc994df2: 18 columns, the Focus column third. The one list: the slice 8
 *  import model and the template download (`import-model.ts` `kpiTargetImportHeaders`, retired as its own 17-column list
 *  on Max's call, 8 Dec 2026, Chris's 7 Dec rule "everything follows our setting in OneHR") both read it. */
export const KPI_TARGETS_IMPORT_COLUMNS = ['Employee ID', 'KPI', 'Focus', 'Strategic Thrust / Category', 'KPI Description', 'Unit of Measure',
  'Weightage', 'Method', 'Rate 1', 'Rate 2', 'Rate 3', 'Rate 4', 'Rate 5', 'Threshold', 'Target', 'Multiple', 'Excellence', 'Matrix manager ID'] as const;
