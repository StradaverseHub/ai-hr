import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireOnehrAdminAccess } from '@/lib/authz';
import { getBuKpis, type BuKpiCarrier, type BuKpiPage, type BuKpiRow, type BuKpiSetup } from '@/packs/performance/onehr/bu-kpi-service';
import { Button, Card, PageHeader, inputCls } from '@/components/ui';
import { getBuKpiWriteOptions } from '@/packs/performance/onehr/bu-kpi-write-service';
import { KpiForms, type WriteAt } from './kpi-forms';
import { PerformanceAdminShell } from '../../onehr/admin-shell';

type Query = { note?: string; error?: string; group?: string; company?: string; kpi?: string; q?: string; field?: string };
type Unit = NonNullable<BuKpiPage['unit']>;
type Scoring = BuKpiCarrier['scoring'];
const FIELDS = [['all', 'All fields'], ['name', 'Name'], ['id', 'Employee ID'], ['department', 'Department'], ['unit', 'Unit']] as const;
const FIRST = 6;

const day = (iso: string) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kuala_Lumpur', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(iso));
const at = (iso: string) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kuala_Lumpur', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
const pct = (bp: number) => `${bp / 100}%`;
const figure = (value: number | null | undefined) => value ?? 'not set';
const range = (min?: number | null, max?: number | null) => min != null && max != null ? `JG ${min} to ${max}` : min != null ? `JG ${min} and above` : max != null ? `JG ${max} and below` : 'JG not set';

function scaleText(scoring: Scoring | null, unit: string) {
  if (!scoring) return 'Target not set';
  const suffix = unit === '%' ? '%' : unit ? ` ${unit}` : '';
  if (scoring.mechanism === 'A') return `Rates ${figure(scoring.rates[0])} to ${figure(scoring.rates[4])}${suffix}`;
  if (scoring.variant === 'excellence') {
    return `Threshold ${figure(scoring.threshold)} · Target ${figure(scoring.target)}${suffix} · ${scoring.excellence != null && scoring.multiple == null ? `Excellence ${scoring.excellence}` : `Multiplier ${figure(scoring.multiple)}`}`;
  }
  return `Target ${figure(scoring.target)}${suffix}`;
}

function carriedWords(setup: BuKpiSetup, unit: string, keep: number, total: number) {
  const config = setup.carriersConfig;
  if (setup.carriers === 'holders') return keep ? `of the ${total} who carry it` : 'who carry it';
  if (setup.carriers === 'departments') return `carry it · departments: ${config.departments?.join(', ') || 'none picked'}`;
  if (setup.carriers === 'grade') return `carry it · ${range(config.min, config.max)}`;
  if (setup.carriers === 'pick') return 'carry it · picked people';
  return `carry it · everyone in ${unit} taking part`;
}

function weightTile(setup: BuKpiSetup, carriers: BuKpiCarrier[]): { head: string; big: string; tail?: string } {
  if (setup.weightMode === 'own') {
    const held = carriers.map((c) => c.weightBp);
    const low = Math.min(...held), high = Math.max(...held);
    return { head: 'Each keeps their own', big: !held.length ? 'Not set' : low === high ? pct(low) : `${low / 100} to ${pct(high)}`, tail: 'today' };
  }
  if (setup.weightMode === 'grade') {
    return { head: 'By grade', big: setup.weightBands.map((b) => `${range(b.min, b.max)} ${pct(b.weightBp)}`).join(' · ') || 'Not set' };
  }
  return { head: 'One weight for all', big: setup.weightBp === null ? 'Not set' : pct(setup.weightBp) };
}

/** Saved KPIs named "Root: qualifier" sit under their root; the root gets a heading row while it is not saved itself. */
function railEntries(saved: BuKpiRow[]) {
  const roots = new Map<string, { name: string; own: BuKpiRow | null; variants: BuKpiRow[] }>();
  for (const row of saved) {
    const cut = row.name.indexOf(': '), name = cut > 0 ? row.name.slice(0, cut) : row.name, key = name.trim().toLowerCase();
    const group = roots.get(key) ?? { name, own: null, variants: [] };
    if (cut > 0) group.variants.push(row); else group.own = row;
    roots.set(key, group);
  }
  return [...roots.values()];
}

const stateNote = (startsAt: string | null) => !startsAt
  ? { open: true, text: "Open until the Department Review starts. Its start date isn't set yet." }
  : Date.parse(startsAt) > Date.now()
    ? { open: true, text: `Open until the Department Review starts on ${day(startsAt)}.` }
    : { open: false, text: `The Department Review started on ${day(startsAt)}, so BU KPIs read only.` };

export default async function BuKpisPage({ params, searchParams }: { params: Promise<{ cycleId: string }>; searchParams: Promise<Query> }) {
  const session = await requireOnehrAdminAccess(), { cycleId } = await params, query = await searchParams;
  const data = await getBuKpis(session, cycleId, query);
  if (!data) notFound();
  const base = `/performance/${cycleId}/bu-kpis`;
  const unit = data.unit;
  const href = (kpi: string) => `${base}?${new URLSearchParams({ group: data.group?.id ?? '', company: unit?.id ?? '', kpi })}`;
  const note = stateNote(data.reviewStartsAt);
  const options = unit ? await getBuKpiWriteOptions(session, cycleId, unit.id) : null;
  // The super admin may also pick a library entry that is not BU-level yet; saving it marks it.
  const listed = unit ? [...unit.saved, ...unit.unsaved] : [];
  const extra = (options?.notBuLevel ?? []).filter((o) => !listed.some((r) => r.name.trim().toLowerCase() === o.name.trim().toLowerCase()))
    .map((o): BuKpiRow => ({ key: o.id, name: o.name, setup: null, libraryId: o.id, carriers: [] }));
  const selected = [...listed, ...extra].find((r) => r.key === query.kpi);
  const writeAt: WriteAt | null = unit && data.group && options?.mayWrite && note.open
    ? { cycleId, group: data.group.id, companyId: unit.id, unitName: unit.name, mechanism: unit.mechanism, excellence: unit.excellence, early: options.early }
    : null;

  return (
    <PerformanceAdminShell cycleId={cycleId} cycleName={data.cycleName} section="run" tab="run" page="importKpiTargets">
      <div className="mx-auto max-w-[1280px] space-y-4">
        <PageHeader
          title="BU KPI setup"
          description="Pick the business group, then the unit. Open one BU KPI at a time to see or set its target, who in the unit carries it, and its weight; each is saved on its own. Everyone who carries a BU KPI reads the same target, and its result is entered once for the unit on Fill BU result."
        />
        <p className="rounded-md border border-border bg-muted/40 p-3 text-sm">
          {note.open
            ? `${note.text} From then it reads only, and a line is changed on the person's Performance page.`
            : `${note.text} To change a line now, use the person's Performance page. Their results: Fill BU result.`}
        </p>
        {query.note && <p role="status" className="rounded-md border border-border p-3 text-sm">{query.note}</p>}
        {query.error && <p role="alert" className="rounded-md border border-destructive p-3 text-sm text-destructive">{query.error}</p>}
        <div className="flex flex-wrap items-end gap-3">
          <form method="get" action={base} className="flex items-end gap-2">
            <label className="text-xs text-muted-foreground">Business group
              <select name="group" defaultValue={data.group?.id ?? ''} className={inputCls}>
                <option value="">Pick a business group</option>
                {data.groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
              </select>
            </label>
            <Button type="submit" variant="secondary">Open</Button>
          </form>
          {data.group && (
            <form method="get" action={base} className="flex items-end gap-2">
              <input type="hidden" name="group" value={data.group.id} />
              <label className="text-xs text-muted-foreground">Unit
                <select name="company" defaultValue={unit?.id ?? ''} className={inputCls}>
                  <option value="">Pick a unit</option>
                  {data.units.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                </select>
              </label>
              <Button type="submit" variant="secondary">Open</Button>
            </form>
          )}
        </div>
        {!data.group && <p className="text-sm text-muted-foreground">Pick a business group.</p>}
        {data.group && !unit && <p className="text-sm text-muted-foreground">Pick a unit of {data.group.name}.</p>}
        {data.group && unit && (
          <>
            <p className="text-sm text-muted-foreground">
              <span className="font-medium text-foreground">{unit.name}</span> {unit.people} {unit.people === 1 ? 'person' : 'people'} taking part in {data.cycleName} · {data.group.name} scores on {unit.mechanism === 'A' ? 'the 5-point rating (Rate 1 to 5)' : `achievement against target${unit.excellence ? ', with excellence' : ''}`}, set by the super admin
            </p>
            {!unit.libraryHasBuLevel && <p className="text-sm text-muted-foreground">{data.group.name}&apos;s KPI library has no BU-level KPIs yet. A KPI is marked BU-level in the KPI library.</p>}
            <div className="grid gap-4 min-[1241px]:grid-cols-[320px_minmax(0,1fr)]">
              <Rail unit={unit} group={data.group.name} selected={selected?.key} href={href} extra={writeAt ? extra : []} />
              {selected
                ? <KpiCard row={selected} unit={unit} group={data.group.id} query={query} base={base} writeAt={writeAt} />
                : <Card className="p-4 text-sm text-muted-foreground">Pick a KPI on the left, or add one, to see or set its target, who carries it and its weight.</Card>}
            </div>
          </>
        )}
      </div>
    </PerformanceAdminShell>
  );
}

function Rail({ unit, group, selected, href, extra }: { unit: Unit; group: string; selected?: string; href: (kpi: string) => string; extra: BuKpiRow[] }) {
  const item = (row: BuKpiRow, indent = false) => {
    const keep = row.carriers.filter((c) => !c.onSetup).length;
    return (
      <li key={row.key}>
        <Link href={href(row.key)} aria-current={row.key === selected ? 'true' : undefined} className={`block p-3 ${indent ? 'pl-6' : ''} ${row.key === selected ? 'bg-muted' : ''}`}>
          <span className="flex items-start justify-between gap-2">
            <span className="text-sm font-medium">{row.name}</span>
            <span className="whitespace-nowrap rounded-full border border-border px-2 text-xs">{row.setup ? 'Saved' : 'Not saved yet'}</span>
          </span>
          {row.setup && <span className="mt-1 block text-xs text-muted-foreground">{scaleText(row.setup.scoring, row.setup.unit)} · {row.carriers.length} carry it{keep ? ` · ${keep} keep their own` : ''}</span>}
        </Link>
      </li>
    );
  };
  return (
    <Card className="self-start overflow-hidden">
      <nav aria-label="BU KPIs of this unit">
        <h2 className="border-b border-border p-3 text-sm font-semibold">Saved BU KPIs · {unit.saved.length}</h2>
        {unit.saved.length ? (
          <ul className="divide-y divide-border">
            {railEntries(unit.saved).flatMap((root) => [
              root.own ? item(root.own) : (
                <li key={`root-${root.name}`} className="p-3 text-sm font-medium text-muted-foreground">{root.name} <span className="text-xs">{root.variants.length} variant{root.variants.length === 1 ? '' : 's'}</span></li>
              ),
              ...root.variants.map((row) => item(row, true)),
            ])}
          </ul>
        ) : <p className="p-3 text-sm text-muted-foreground">None saved for {unit.name} yet.</p>}
        <h2 className="border-y border-border p-3 text-sm font-semibold">Add a BU KPI</h2>
        {unit.unsaved.length ? (
          <>
            <p className="px-3 pt-2 text-xs text-muted-foreground">{group}&apos;s BU-level KPIs not yet on {unit.name}.</p>
            <ul className="divide-y divide-border">{unit.unsaved.map((row) => item(row))}</ul>
          </>
        ) : <p className="p-3 text-sm text-muted-foreground">Every BU-level KPI of the library is on the list.</p>}
        {extra.length > 0 && (
          <details>
            <summary className="cursor-pointer border-t border-border p-3 text-sm text-primary">{extra.length} more in the library</summary>
            <ul className="divide-y divide-border">{extra.map((row) => item(row))}</ul>
          </details>
        )}
      </nav>
    </Card>
  );
}

function KpiCard({ row, unit, group, query, base, writeAt }: { row: BuKpiRow; unit: Unit; group: string; query: Query; base: string; writeAt: WriteAt | null }) {
  const { setup, carriers } = row;
  if (!setup) return <Card className="min-w-0 overflow-hidden"><div className="border-b border-border p-4"><p className="font-semibold">{row.name}</p><p className="text-sm text-muted-foreground">Not saved yet. Target, who carries it and weight are not set for {unit.name}.</p></div>{writeAt && <KpiForms row={row} at={writeAt} />}</Card>;
  const keep = carriers.filter((c) => !c.onSetup).length;
  const weight = weightTile(setup, carriers);
  const direction = setup.scoring?.method === 'less' ? 'lower is better' : setup.scoring?.method === 'more' ? 'higher is better' : 'direction not set';
  const cut = row.name.indexOf(': ');
  const field = FIELDS.some(([key]) => key === query.field) ? query.field! : 'all';
  const needle = (query.q ?? '').trim().toLowerCase();
  const shown = carriers.filter((c) => {
    const values = { name: c.name, id: c.code ?? '', department: c.department ?? '', unit: unit.name };
    return !needle || (field === 'all' ? Object.values(values) : [values[field as keyof typeof values]]).some((v) => v.toLowerCase().includes(needle));
  });
  const people = (rows: BuKpiCarrier[]) => (
    <table className="w-full table-fixed text-left text-sm">
      <colgroup>{['20%', '25%', '14%', '15%', '26%'].map((width, i) => <col key={i} style={{ width }} />)}</colgroup>
      <thead className="bg-muted/40"><tr>{['Name', 'ID · JG · Dept', 'Weight', 'Target', 'Carries it as'].map((head) => <th key={head} className="whitespace-nowrap p-3">{head}</th>)}</tr></thead>
      <tbody className="divide-y divide-border">
        {rows.map((person) => (
          <tr key={person.reviewId}>
            <td className="p-3 font-medium">{person.name}</td>
            <td className="p-3">{[person.code, person.grade && `JG ${person.grade}`].filter(Boolean).join(' · ')}<span className="block text-xs text-muted-foreground">{person.department}</span></td>
            <td className="p-3 tabular-nums">{pct(person.weightBp)}</td>
            <td className="truncate p-3 tabular-nums" title={scaleText(person.scoring, person.unit)}>{scaleText(person.scoring, person.unit)}</td>
            <td className="p-3"><span className="whitespace-nowrap rounded-full border border-border px-2 text-xs">{person.onSetup ? 'BU KPI' : 'Keeps their own'}</span></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
  return (
    <Card className="min-w-0 overflow-hidden">
      <div className="border-b border-border p-4">
        {cut > 0 && <p className="text-xs text-muted-foreground">Variant of {row.name.slice(0, cut)}</p>}
        <p className="font-semibold">{row.name} <span className="ml-2 rounded-full border border-border px-2 text-xs font-normal">Saved</span></p>
        <p className="text-xs text-muted-foreground">{unit.name} · {direction} · saved {at(setup.updatedAt)}{setup.updatedBy ? ` by ${setup.updatedBy}` : ''}</p>
      </div>
      {writeAt && <KpiForms key={row.key} row={row} at={writeAt} />}
      <div className="grid gap-3 p-4 sm:grid-cols-3">
        <div className="rounded-md border border-border p-3">
          <p className="text-xs text-muted-foreground">Target</p>
          <p className="font-semibold">{scaleText(setup.scoring, setup.unit)}</p>
          {setup.midScoring && <p className="text-xs text-muted-foreground">Mid-Year: {scaleText(setup.midScoring, setup.unit)}</p>}
        </div>
        <div className="rounded-md border border-border p-3">
          <p className="text-xs text-muted-foreground">Carried by</p>
          <p><span className="font-semibold">{carriers.length - keep}</span> {carriedWords(setup, unit.name, keep, carriers.length)}{keep ? ` · ${keep} keep their own line` : ''}</p>
        </div>
        <div className="rounded-md border border-border p-3">
          <p className="text-xs text-muted-foreground">Weight</p>
          <p className="text-xs">{weight.head}</p>
          <p><span className="font-semibold">{weight.big}</span> {weight.tail}</p>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 pb-2">
        <h2 className="text-sm font-semibold">Who carries it · {carriers.length}</h2>
        <form method="get" action={base} className="flex items-center gap-2">
          <input type="hidden" name="group" value={group} />
          <input type="hidden" name="company" value={unit.id} />
          <input type="hidden" name="kpi" value={row.key} />
          <select name="field" defaultValue={field} aria-label="Search in" className={inputCls}>
            {FIELDS.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
          <input name="q" defaultValue={query.q ?? ''} placeholder="Search by name, ID, department or unit" className={inputCls} />
          <Button type="submit" variant="secondary">Search</Button>
        </form>
      </div>
      <div className="overflow-x-auto">
        {people(shown.slice(0, FIRST))}
        {shown.length > FIRST && (
          <details className="group">
            <summary className="cursor-pointer p-3 text-sm text-primary"><span className="group-open:hidden">{shown.length - FIRST} more</span><span className="hidden group-open:inline">Show less</span></summary>
            {people(shown.slice(FIRST))}
          </details>
        )}
      </div>
      {needle && !shown.length ? <p className="p-4 text-sm text-muted-foreground">Nobody matches.</p> : null}
      <p className="border-t border-border p-4 text-xs text-muted-foreground">Its result is entered once for {unit.name}.</p>
    </Card>
  );
}
