/** Every function that runs with its owner's rights and names a OneHR or performance table finds the tenant's rows there,
 * for each command it uses. It reads the rules themselves, so it gives the same answer whoever owns the test database.
 * A new function or table that fails here needs a rule for the owner (20052 to 20055 show the form), or a line in
 * NARROW saying why the owner works on only part of the table. */
import { describe, expect, it } from 'vitest';
import type postgres from 'postgres';
import { owner } from './harness';

type Sql = postgres.Sql | postgres.TransactionSql;
type Command = 'select' | 'insert' | 'update' | 'delete';
const CODES: Record<Command, string> = { select: 'r', insert: 'a', update: 'w', delete: 'd' };

/** Tables whose owner works on part of the rows on purpose, and the commands that holds for. */
const NARROW: Record<string, { commands: Command[]; why: string }> = {
  performance_assessment_ai_use: { commands: ['select'], why: 'the daily limit counts the caller\'s own uses, which is all the rule lets through' },
  performance_assessment_draft: { commands: ['insert', 'select', 'update'], why: 'a draft is private to its writer; the owner works only on the kinds its functions carry over or check' },
  performance_assessment_unit_exclusion_pin: { commands: ['insert'], why: 'the one function that writes here asks for the cycle administrator first, as the rule does' },
};

type Table = { name: string; rules: number; whole: string };
/** The forced tables, and the commands for which the owner has a rule asking only for the current tenant. */
const forcedTables = (sql: Sql) => sql<Table[]>`
  WITH forced AS (
    SELECT c.oid, c.relname::text AS name, c.relowner FROM pg_class c
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p') AND c.relrowsecurity AND c.relforcerowsecurity
      AND c.relname ~ '^(performance|onehr)_'
  ), rule AS (
    SELECT p.polrelid, p.polcmd::text AS cmd, pg_get_expr(p.polqual, p.polrelid) AS q, pg_get_expr(p.polwithcheck, p.polrelid) AS w
    FROM pg_policy p JOIN forced t ON t.oid = p.polrelid
    WHERE p.polpermissive AND (0 = ANY (p.polroles) OR t.relowner = ANY (p.polroles))
  ), part AS (
    SELECT r.polrelid, r.cmd, x.expr FROM rule r CROSS JOIN LATERAL (VALUES
      (CASE WHEN r.cmd = 'a' THEN r.w ELSE r.q END), (CASE WHEN r.cmd IN ('w', '*') THEN coalesce(r.w, r.q) END)) x(expr)
    WHERE x.expr IS NOT NULL
  ), judged AS (
    SELECT p.polrelid, p.cmd, regexp_replace(replace(replace(replace(regexp_replace(p.expr, '\\s+|::name|::regclass|::oid', '', 'g'),
        '(CURRENT_USER<>''ai_hr_app'')', 'true'),
        '(CURRENT_USER=pg_get_userbyid((SELECTc.relownerFROMpg_classcWHERE(c.oid=(''' || t.name || ''')))))', 'true'),
        'app.current_tenant_id()', 'tenant'), '[()]', '', 'g')
        ~ '^(trueAND)*(tenant_id=tenant|tenant_id=SELECTtenantAScurrent_tenant_id|true)(AND(trueOR.*|true))*$' AS ok
    FROM part p JOIN forced t ON t.oid = p.polrelid
  )
  SELECT t.name, (SELECT count(*)::int FROM pg_policy p WHERE p.polrelid = t.oid) AS rules,
    coalesce((SELECT string_agg(j.cmd, '') FROM judged j WHERE j.polrelid = t.oid AND j.ok), '') AS whole
  FROM forced t ORDER BY 1`;

const functionsOf = (sql: Sql) => sql<{ fn: string; body: string }[]>`
  SELECT n.nspname || '.' || p.proname AS fn, coalesce(pg_get_function_sqlbody(p.oid), p.prosrc) AS body
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE p.prosecdef AND n.nspname NOT IN ('pg_catalog', 'information_schema') ORDER BY 1`;

/** The part of a statement a row lock at `at` reaches: its own query level, without the conditions and values in brackets. */
function locked(statement: string, at: number): string {
  let start = 0, depth = 0;
  for (let i = at; i > 0; i--) {
    if (statement[i] === ')') depth++;
    else if (statement[i] === '(' && depth-- === 0) { start = i + 1; break; }
  }
  const level = statement.slice(start, at);
  let out = '', hidden = 0;
  const open: boolean[] = [];
  for (let i = 0; i < level.length; i++) {
    if (level[i] === '(') { const hide = !/(?:\bfrom|\bjoin|\blateral|,)\s*$/i.test(level.slice(0, i)); open.push(hide); if (hide) hidden++; }
    if (!hidden) out += level[i];
    if (level[i] === ')' && open.pop()) hidden--;
  }
  return out;
}

/** What one body asks of one table. A row lock asks the UPDATE rule, and so does an insert that updates on conflict. */
function asks(body: string, table: string): Set<Command> {
  const found = new Set<Command>(['select']);
  const name = `(?:only\\s+)?(?:public\\.)?"?${table}"?(?![\\w])`;
  for (const statement of body.split(';')) {
    if (!statement.includes(table)) continue;
    if (new RegExp(`\\binsert\\s+into\\s+${name}`, 'i').test(statement)) {
      found.add('insert');
      if (/\bdo\s+update\b/i.test(statement)) found.add('update');
    }
    if (new RegExp(`\\bupdate\\s+${name}`, 'i').test(statement)) found.add('update');
    if (new RegExp(`\\bdelete\\s+from\\s+${name}`, 'i').test(statement)) found.add('delete');
    for (const lock of statement.matchAll(/\bfor\s+(?:no\s+key\s+update|update|key\s+share|share)\b(?:\s+of\s+([\w\s,]+?)(?=\s+(?:nowait|skip|loop)\b|\)|$))?/gi)) {
      const source = new RegExp(`(?:from|join|,)\\s*${name}(?:\\s+(?:as\\s+)?(\\w+))?`, 'gi');
      const aliases = [...locked(statement, lock.index).matchAll(source)].flatMap((m) => [table, (m[1] ?? table).toLowerCase()]);
      if (!aliases.length) continue;
      if (!lock[1] || lock[1].toLowerCase().split(/[\s,]+/).some((of) => aliases.includes(of))) found.add('update');
    }
  }
  return found;
}

/** Each command of an owner-run function with no rule letting the owner work on the whole tenant, as `table: command < function`. */
async function uncovered(sql: Sql): Promise<{ fn: string; table: string; command: Command }[]> {
  const tables = new Map((await forcedTables(sql)).map((t) => [t.name, t]));
  return (await functionsOf(sql)).flatMap(({ fn, body }) => {
    const text = body.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/--[^\n]*/g, ' ');
    return [...new Set(text.match(/\b(?:performance|onehr)_\w+/g) ?? [])].flatMap((word) => {
      const table = tables.get(word);
      if (!table) return [];
      return [...asks(text, word)].filter((c) => !table.whole.includes('*') && !table.whole.includes(CODES[c]))
        .map((command) => ({ fn, table: word, command }));
    });
  });
}
const line = (r: { fn: string; table: string; command: string }): string => `${r.table}: ${r.command} < ${r.fn}`;

/** Runs `change` and reads the rules again, then puts everything back. */
async function after<T>(change: string, read: (sql: Sql) => Promise<T>): Promise<T> {
  let value: { found: T } | undefined;
  await owner.client.begin(async (tx) => {
    await tx.unsafe(change);
    value = { found: await read(tx) };
    throw new Error('undo');
  }).catch((e: unknown) => { if (!(e instanceof Error && e.message === 'undo')) throw e; });
  return value!.found;
}

describe('rules for the owner of the OneHR tables', () => {
  it('exist on every table that asks its own owner for one', async () => {
    const bare = (tables: Table[]): string[] => tables.filter((t) => t.rules === 0).map((t) => t.name);
    expect(bare(await forcedTables(owner.client))).toEqual([]);
    expect(bare(await after(`CREATE TABLE public.performance_zz_rule_probe (tenant_id uuid NOT NULL);
      ALTER TABLE public.performance_zz_rule_probe ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.performance_zz_rule_probe FORCE ROW LEVEL SECURITY`, forcedTables))).toEqual(['performance_zz_rule_probe']);
  });

  it('cover every command of every owner-run function that names the table', async () => {
    const found = await uncovered(owner.client);
    const named = (r: { table: string; command: Command }): boolean => NARROW[r.table]?.commands.includes(r.command) ?? false;
    expect(found.filter((r) => !named(r)).map(line)).toEqual([]);
    expect([...new Set(found.map((r) => `${r.table} ${r.command}`))].sort(), 'an exception nothing needs')
      .toEqual(Object.entries(NARROW).flatMap(([table, n]) => n.commands.map((c) => `${table} ${c}`)).sort());
  });

  it('read a row lock as a change to the tables of its own query level', () => {
    const body = (lock: string): string => `SELECT 1 FROM public.performance_one r JOIN performance_two t ON t.id = r.id
      WHERE EXISTS (SELECT 1 FROM performance_three x WHERE x.id = r.id) ${lock}`;
    const taken = (lock: string): string[] => ['performance_one', 'performance_two', 'performance_three'].filter((t) => asks(body(lock), t).has('update'));
    expect(taken('')).toEqual([]);
    expect(taken('FOR UPDATE')).toEqual(['performance_one', 'performance_two']);
    expect(taken('FOR SHARE OF t')).toEqual(['performance_two']);
    expect([...asks('INSERT INTO performance_one(id) VALUES (1) ON CONFLICT (id) DO UPDATE SET id = 2', 'performance_one')]).toEqual(['select', 'insert', 'update']);
  });
});
