/**
 * Every import's spec is loaded here, one `import` line each, so the page, its actions and its downloads all see it:
 *   import './my-import-spec';   // the spec file calls registerImport({...}) at its top level
 */
import './confirmation-date-import';
import './gradeh-kpi-import';
import './gradeh-list-import';
import './offline-result-import';
import './panel-raters-import';
import './pbt-achievement-import';

export { importSpec, importSpecs } from './imports-model';
