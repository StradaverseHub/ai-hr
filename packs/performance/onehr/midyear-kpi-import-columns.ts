// The KPI targets file's columns, dependency-free so a client template download can import them (Mid-Year slice 9).
/** app.py 48754 `KPI_TARGETS_IMPORT_COLUMNS` at cc994df2: 18 columns, the Focus column third. Read by the Mid-Year import model.
 *  The template that pages offer today (`import-model.ts` `kpiTargetImportHeaders`) keeps its own 17, without Focus. */
export const KPI_TARGETS_IMPORT_COLUMNS = ['Employee ID', 'KPI', 'Focus', 'Strategic Thrust / Category', 'KPI Description', 'Unit of Measure',
  'Weightage', 'Method', 'Rate 1', 'Rate 2', 'Rate 3', 'Rate 4', 'Rate 5', 'Threshold', 'Target', 'Multiple', 'Excellence', 'Matrix manager ID'] as const;
