/**
 * Import of each business unit's company profit achievement (%) for the active cycle. Writes only
 * onehr_ye_pbt_achievement (12760; the write grant is 14500). Units match by exact name, a figure comes only from the
 * file, and a blank is never read as zero. A unit the BG CEO has locked, or that has a Talent Box round, is read only.
 */
import { sql } from 'drizzle-orm';
import { ImportRefusal, registerImport, type PlannedWrite, type RowError } from './imports-model';

const TABLE = 'onehr_ye_pbt_achievement';
const PLAIN_NUMBER = /^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/;

interface Unit { group: string; unit: string }
interface Figure extends Unit { pct: number }
interface Data { cycleId: number; cycle: string; units: Unit[]; old: Map<string, number>; figures: Figure[] }

const key = (group: string, unit: string): string => JSON.stringify([group, unit]);
const shown = (pct: number | undefined): string => (pct === undefined ? '-' : `${pct}%`);
const many = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

registerImport<Data>({
  kind: 'profit_achievement',
  title: 'Company profit achievement',
  columns: [
    { key: 'company', label: 'Business unit', required: true },
    { key: 'group', label: 'Business group', required: true },
    { key: 'pct', label: 'Achievement %', required: true },
  ],
  look: [],
  checks: [
    'The business group and unit are spelled exactly as they are on people’s records.',
    'Each unit appears once.',
    'Each figure is a plain number of 0 or more, e.g. 84 or 132.5.',
    'No unit is locked by its BG CEO or already in a Talent Box round.',
  ],

  async load({ tx, session }, rows) {
    const tenant = session.tenantId;
    const [cycle] = await tx.execute<{ id: number; name: string }>(sql`SELECT id, name FROM public.onehr_ye_cycle
      WHERE tenant_id = ${tenant}::uuid AND is_active = 1 ORDER BY id LIMIT 1`);
    if (!cycle) throw new ImportRefusal('There is no active cycle.');
    const units = [...await tx.execute<{ group: string; unit: string }>(sql`SELECT DISTINCT business_group AS "group", company AS unit
      FROM public.onehr_ye_person WHERE tenant_id = ${tenant}::uuid AND COALESCE(left_at, '') = '' AND is_demo = 0
      AND COALESCE(company, '') <> '' AND COALESCE(business_group, '') <> '' ORDER BY 1, 2`)];
    const held = [...await tx.execute<{ group: string; unit: string | null }>(sql`
      SELECT business_group AS "group", company AS unit FROM public.onehr_ye_bu_lock
        WHERE tenant_id = ${tenant}::uuid AND period_id = ${cycle.id}
      UNION SELECT business_group, company FROM public.onehr_ye_tb_round
        WHERE tenant_id = ${tenant}::uuid AND period_id = ${cycle.id}
      UNION SELECT scope_key, NULL FROM public.onehr_ye_calib_session
        WHERE tenant_id = ${tenant}::uuid AND cycle_id = ${cycle.id} AND tier = 'bgceo' AND locked_at IS NOT NULL`)];
    const heldUnits = new Set(held.filter((h) => h.unit !== null).map((h) => key(h.group, h.unit!)));
    const heldGroups = new Set(held.filter((h) => h.unit === null).map((h) => h.group));
    const known = new Set(units.map((u) => key(u.group, u.unit)));
    const old = new Map([...await tx.execute<{ group: string; unit: string; pct: number }>(sql`
      SELECT business_group AS "group", company AS unit, achievement_pct AS pct FROM public.onehr_ye_pbt_achievement
      WHERE tenant_id = ${tenant}::uuid AND cycle_id = ${cycle.id}`)].map((r) => [key(r.group, r.unit), Number(r.pct)]));

    const errors: RowError[] = [];
    const figures: Figure[] = [];
    const seen = new Set<string>();
    for (const { row, cells } of rows) {
      const group = cells.group ?? '';
      const unit = cells.company ?? '';
      const raw = (cells.pct ?? '').replace(/,/g, '');
      const fail = (why: string) => errors.push({ row, eid: unit, why });
      const at = key(group, unit);
      if (!known.has(at)) { fail('Unknown business group and unit: spell both exactly as on people’s records.'); continue; }
      if (seen.has(at)) { fail('This unit is in the file twice.'); continue; }
      seen.add(at);
      if (!raw) { fail('The figure is blank: give a number, or leave the row out.'); continue; }
      const pct = Number(raw);
      if (!PLAIN_NUMBER.test(raw)) { fail('The figure must be a number, e.g. 84 or 132.5 (no % sign).'); continue; }
      if (!Number.isFinite(pct) || pct < 0) { fail('The figure must be a positive number.'); continue; }
      // A locked unit may be listed with the figure it already has: that changes nothing.
      const was = old.get(at);
      if ((heldGroups.has(group) || heldUnits.has(at)) && (was === undefined || Math.abs(was - pct) > 1e-9)) {
        fail('The BG CEO has locked this on the Talent Box: change it at Round 2, Actual.');
        continue;
      }
      figures.push({ group, unit, pct });
    }
    return { errors, rows: rows.length, valid: figures.length, look: {}, data: { cycleId: cycle.id, cycle: cycle.name, units, old, figures } };
  },

  async classify(_run, { data }) {
    const changes = data.figures.filter((f) => {
      const was = data.old.get(key(f.group, f.unit));
      return was === undefined || Math.abs(was - f.pct) > 1e-9;
    });
    const given = new Set(data.figures.map((f) => key(f.group, f.unit)));
    const without = data.units.filter((u) => !given.has(key(u.group, u.unit)) && !data.old.has(key(u.group, u.unit)));
    const writes: PlannedWrite[] = changes.map((f) => {
      const was = data.old.get(key(f.group, f.unit));
      const id = { cycle_id: data.cycleId, business_group: f.group, company: f.unit };
      return {
        target: TABLE, id: JSON.stringify([data.cycleId, f.group, f.unit]),
        before: was === undefined ? null : { ...id, achievement_pct: was },
        after: { ...id, achievement_pct: f.pct },
      };
    });
    return {
      tiles: [
        { n: changes.length, label: 'Units changing' },
        { n: data.figures.length - changes.length, label: 'Unchanged' },
        { n: without.length, label: 'Units with no figure' },
      ],
      sections: [
        {
          title: `Changes, ${data.cycle}`, head: ['Business group', 'Business unit', 'Old', 'New'],
          rows: changes.map((f) => [f.group, f.unit, shown(data.old.get(key(f.group, f.unit))), shown(f.pct)]),
        },
        { title: 'Units still with no figure', head: ['Business group', 'Business unit'], rows: without.map((u) => [u.group, u.unit]) },
      ],
      decide: [],
      writes,
    };
  },

  final({ tiles, sections, writes }) {
    const changes = sections[0]!;
    return {
      lede: writes.length ? 'These figures will be saved. Units not listed keep what they have.' : 'The file changes nothing.',
      tiles, head: changes.head, rows: changes.rows,
      confirm: `Apply ${many(writes.length, 'profit achievement figure')}?`,
    };
  },

  async apply({ tx, session }, { writes }) {
    for (const w of writes) {
      const v = w.after as { cycle_id: number; business_group: string; company: string; achievement_pct: number };
      await tx.execute(sql`INSERT INTO public.onehr_ye_pbt_achievement
        (tenant_id, cycle_id, business_group, company, achievement_pct)
        VALUES (${session.tenantId}::uuid, ${v.cycle_id}, ${v.business_group}, ${v.company}, ${v.achievement_pct})
        ON CONFLICT (tenant_id, cycle_id, business_group, company) DO UPDATE SET achievement_pct = EXCLUDED.achievement_pct`);
    }
    return { summary: `${many(writes.length, 'profit achievement figure')} saved.`, lines: [] };
  },

  downloads({ sections }, _decisions, what) {
    const changes = sections[0]!;
    return { name: `profit-achievement-${what}`, header: changes.head, rows: changes.rows };
  },
});
