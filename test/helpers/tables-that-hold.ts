/** Database tests only: the tables with this text anywhere in a row (`schema.table`). For a value that must not be stored: it does
 * not ask one column that somebody thought of, it looks everywhere. Ask it as well for a text that IS stored, so an empty answer
 * means something. */
import { owner } from '../harness';

export async function tablesThatHold(text: string): Promise<string[]> {
  const tables = await owner.client<{ name: string }[]>`
    select format('%I.%I', n.nspname, c.relname) as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where c.relkind = 'r' and n.nspname <> 'information_schema' and n.nspname not like 'pg\\_%' order by 1`;
  if (tables.length < 100) throw new Error(`only ${tables.length} tables were found`);
  const found: string[] = [];
  // Fifty at a time: one statement over every table would need a lock on all of them at once.
  for (let from = 0; from < tables.length; from += 50) {
    const asked = tables.slice(from, from + 50).map(({ name }) => `select '${name.replaceAll("'", "''")}' as name where exists (select 1 from ${name} t where strpos((t.*)::text, $1) > 0)`);
    found.push(...(await owner.client.unsafe<{ name: string }[]>(asked.join(' union all '), [text])).map((row) => row.name));
  }
  return found.sort();
}
