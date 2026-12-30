/**
 * The house rule for finding a person by name or Employee ID, as a condition of a statement. It belongs to no module: Leave
 * pickers and Attendance > Approve On Behalf (board 1d8bcf8e) search by the same rule. The rule in TypeScript, for lists that are
 * already on the screen, is lib/employee-search.ts.
 */
import { sql, type SQL } from 'drizzle-orm';
import { foldEmployeeCode } from '../lib/employee-search';

/** The house search rule in SQL (lib/employee-search.ts `matchesEmployeeSearch`): part of the name, part of the Employee
 *  ID, or part of the ID with its separators left out, so "emp0008" finds "EMP-0008". `name` and `code` are columns. */
export function employeeSearchSql(search: string | undefined, name: SQL, code: SQL): SQL {
  const needle = (search ?? '').trim();
  if (!needle) return sql`true`;
  const pattern = '%' + needle.replace(/[\\%_]/g, '\\$&') + '%';
  const folded = foldEmployeeCode(needle);
  return sql`(${name} ilike ${pattern} or ${code} ilike ${pattern}
    or (${folded} <> '' and position(${folded} in ${foldedCode(code)}) > 0))`;
}
/** An Employee ID without its separators and letter case, as lib/employee-search.ts foldEmployeeCode writes it. */
export const foldedCode = (code: SQL) => sql`regexp_replace(lower(coalesce(${code}, '')), '[[:space:]._-]', '', 'g')`;
