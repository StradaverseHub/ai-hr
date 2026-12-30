/**
 * The import engine's database side: one run per uploaded file (`onehr_import_run`, 17510). The tenant-wide super admin
 * alone, checked here and again by the table's row security. Apply is one transaction: it re-reads the data, works the
 * changes out again, stops if anything moved since the preview, writes, and keeps each changed row's before-image.
 */
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { withTenant, type SessionContext, type Tx } from '../../../db/client';
import { actorOf, appendEvent } from '../../../db/events';
import { ADMIN_REFUSAL } from './access';
import { loadAccess } from './access-store';
import {
  askedItems, cleanDecisions, cleanReasons, fingerprint, IMPORT_KEEP_SECONDS, ImportRefusal, importSpec, qualityOf,
  reasonIssue, reasonsAsked, stepFor, undecided,
  type Classified, type Decisions, type FinalView, type ImportResult, type ImportRow, type ImportSpec, type ImportStep,
  type Loaded, type Quality, type RowError, type SpecRun,
} from './imports-model';
import { storedTextRefusal } from './source-screen';

export const IMPORT_GONE = "That file's check has expired or isn't yours: choose the file again.";
const IMPORT_MOVED = 'Something in OneHR changed since you looked at the changes: look at them again. Nothing was applied.';
const refused = (words: string) => Boolean(storedTextRefusal(words, 'manager'));

type Run = {
  id: string; kind: string; filename: string; opts: Record<string, string>; fileRows: ImportRow[] | null; blankRows: number;
  qualityFp: string | null; changesFp: string | null; decisions: Decisions; reasons: Decisions; result: StoredResult | null;
};
export type StoredResult = ImportResult & { at: string; decided: number };

async function superOnly(tx: Tx, session: SessionContext): Promise<void> {
  if (!(await loadAccess(tx, session)).isSuper) throw new ImportRefusal(ADMIN_REFUSAL);
}
/** For the page's first step: refuses anyone but the super admin before anything is shown. */
export async function requireImportSuper(session: SessionContext): Promise<void> {
  await withTenant(session, (tx) => superOnly(tx, session));
}
function specOf(kind: string): ImportSpec {
  const spec = importSpec(kind);
  if (!spec) throw new ImportRefusal('There is no such import.');
  return spec;
}
const audit = (tx: Tx, session: SessionContext, id: string, name: string, payload: Record<string, unknown>) =>
  appendEvent(tx, { tenantId: session.tenantId, aggregateType: 'onehr', aggregateId: id, eventType: `onehr.${name}`, actor: actorOf(session), payload });

/** The uploader's own run of this kind, locked. Unapplied runs expire after a day; an applied one stays readable. */
async function loadRun(tx: Tx, session: SessionContext, kind: string, id: string): Promise<Run> {
  if (!z.uuid().safeParse(id).success) throw new ImportRefusal(IMPORT_GONE);
  const rows = await tx.execute<Run>(sql`
    SELECT id, kind, filename, opts, file_rows AS "fileRows", blank_rows AS "blankRows", quality_fp AS "qualityFp",
      changes_fp AS "changesFp", decisions, reasons, result
    FROM public.onehr_import_run
    WHERE id = ${id}::uuid AND kind = ${kind} AND uploaded_by = ${session.userId}::uuid
      AND (applied_at IS NOT NULL OR expires_at > now())
    FOR UPDATE`);
  const run = [...rows][0];
  if (!run) throw new ImportRefusal(IMPORT_GONE);
  return run;
}

export async function createRunTx(tx: Tx, session: SessionContext, p: {
  kind: string; filename: string; opts: Record<string, string>; rows: ImportRow[]; blankRows: number;
}): Promise<string> {
  await superOnly(tx, session);
  specOf(p.kind);
  // An upload nobody finished holds no rows once it has expired.
  await tx.execute(sql`UPDATE public.onehr_import_run SET file_rows = NULL WHERE applied_at IS NULL AND expires_at <= now() AND file_rows IS NOT NULL`);
  const made = await tx.execute<{ id: string }>(sql`
    INSERT INTO public.onehr_import_run (tenant_id, kind, uploaded_by, expires_at, filename, opts, file_rows, blank_rows)
    VALUES (${session.tenantId}::uuid, ${p.kind}, ${session.userId}::uuid, now() + make_interval(secs => ${IMPORT_KEEP_SECONDS}),
      ${p.filename.slice(0, 200)}, ${JSON.stringify(p.opts)}::jsonb, ${JSON.stringify(p.rows)}::jsonb, ${p.blankRows})
    RETURNING id`);
  const id = [...made][0]!.id;
  await audit(tx, session, id, 'import_uploaded', { kind: p.kind, rows: p.rows.length });
  return id;
}

/** Everything worked out again from the kept rows and the data as it stands now. */
async function work(tx: Tx, session: SessionContext, spec: ImportSpec, run: Run, decisions: Decisions) {
  if (!run.fileRows) throw new ImportRefusal(IMPORT_GONE);
  const specRun: SpecRun = { tx, session, opts: run.opts };
  const loaded: Loaded = await spec.load(specRun, run.fileRows);
  const quality = qualityOf(spec, loaded);
  let classified: Classified | null = null;
  if (!loaded.errors.length) classified = await spec.classify(specRun, loaded, decisions);
  const changesFp = classified ? fingerprint([classified.tiles, classified.sections, classified.decide, classified.writes]) : '';
  return { specRun, loaded, quality, classified, changesFp };
}

export interface ImportView {
  id: string; kind: string; filename: string; step: ImportStep | 'done'; blankRows: number;
  quality: Quality | null; errors: RowError[]; checks: string[];
  changes: Omit<Classified, 'writes'> | null; changesFp: string;
  decisions: Decisions; reasons: Decisions; asked: number; answered: number; reasonKeys: string[];
  final: FinalView | null; result: StoredResult | null;
}

export async function viewImport(session: SessionContext, kind: string, id: string, wanted: ImportStep): Promise<ImportView> {
  return withTenant(session, async (tx) => {
    await superOnly(tx, session);
    const spec = specOf(kind);
    const run = await loadRun(tx, session, kind, id);
    const base = {
      id: run.id, kind, filename: run.filename, blankRows: run.blankRows, checks: spec.checks,
      decisions: run.decisions, reasons: run.reasons,
    };
    if (run.result) {
      return { ...base, step: 'done' as const, quality: null, errors: [], changes: null, changesFp: '', asked: 0, answered: 0, reasonKeys: [], final: null, result: run.result };
    }
    const w = await work(tx, session, spec, run, run.decisions);
    const decide = w.classified?.decide ?? [];
    const decisions = cleanDecisions(decide, run.decisions);
    const open = undecided(decide, decisions);
    const step = stepFor({
      wanted, quality: w.quality, seenQuality: run.qualityFp, changesFp: w.changesFp, seenChanges: run.changesFp,
      open, reasonIssue: reasonIssue(decide, decisions, run.reasons, refused),
    });
    const shown = step !== 'quality' && w.classified
      ? { tiles: w.classified.tiles, sections: w.classified.sections, decide } : null;
    const asked = askedItems(decide).length;
    return {
      ...base, step, decisions, quality: w.quality, errors: w.loaded.errors.slice(0, 100), changes: shown, changesFp: w.changesFp, asked, answered: asked - open,
      reasonKeys: reasonsAsked(decide, decisions).map((r) => r.key),
      final: step === 'apply' && w.classified ? spec.final(w.classified, decisions, run.reasons) : null, result: null,
    };
  });
}

/** Step 2 passed: no error, and anything worth a look was looked at, on the findings shown. */
export async function passQuality(session: SessionContext, kind: string, id: string, seen: string, looked: boolean): Promise<void> {
  await withTenant(session, async (tx) => {
    await superOnly(tx, session);
    const spec = specOf(kind);
    const run = await loadRun(tx, session, kind, id);
    const w = await work(tx, session, spec, run, run.decisions);
    if (w.quality.errorCount) throw new ImportRefusal("Fix the rows that can't be imported in your file and choose it again: nothing was applied.");
    if (seen !== w.quality.fingerprint) throw new ImportRefusal("Check the file's quality first: something in OneHR has changed since you looked.");
    if (w.quality.look.length && !looked) throw new ImportRefusal("Tick “I've looked at these” to go on, or fix them in your file and choose it again.");
    await tx.execute(sql`UPDATE public.onehr_import_run SET quality_fp = ${seen}, changes_fp = NULL WHERE id = ${run.id}::uuid`);
    await audit(tx, session, run.id, 'import_quality_passed', { kind, findings: w.quality.look.map((l) => [l.key, l.n]) });
  });
}

/** Step 3: keeps the answers. With `toApply`, also records the changes as seen, once everything is answered. */
export async function answerImport(session: SessionContext, kind: string, id: string, p: {
  seen: string; decisions: Decisions; reasons: Decisions; toApply: boolean;
}): Promise<void> {
  const issue = await withTenant(session, async (tx) => {
    await superOnly(tx, session);
    const spec = specOf(kind);
    const run = await loadRun(tx, session, kind, id);
    const before = await work(tx, session, spec, run, run.decisions);
    if (!before.classified || run.qualityFp !== before.quality.fingerprint) throw new ImportRefusal("Check the file's quality first: nothing was applied.");
    if (p.seen !== before.changesFp) throw new ImportRefusal(IMPORT_MOVED);
    const decisions = cleanDecisions(before.classified.decide, p.decisions);
    const after = await work(tx, session, spec, run, decisions);
    const decide = after.classified?.decide ?? [];
    const reasons = cleanReasons(decide, decisions, p.reasons);
    const open = undecided(decide, decisions);
    const why = !p.toApply ? null
      : open ? `Answer each one to go on: ${open} still to answer.`
      : reasonIssue(decide, decisions, reasons, refused);
    // Words the screen refuses are never stored.
    const kept = Object.fromEntries(Object.entries(reasons).filter(([, words]) => !refused(words)));
    await tx.execute(sql`UPDATE public.onehr_import_run SET decisions = ${JSON.stringify(decisions)}::jsonb,
      reasons = ${JSON.stringify(kept)}::jsonb, changes_fp = ${p.toApply && !why ? after.changesFp : null} WHERE id = ${run.id}::uuid`);
    await audit(tx, session, run.id, 'import_answered', { kind, answered: Object.keys(decisions).length });
    return why; // thrown outside the transaction, so the answers given so far stay
  });
  if (issue) throw new ImportRefusal(issue);
}

export async function applyImport(session: SessionContext, kind: string, id: string, seen: string): Promise<StoredResult> {
  return withTenant(session, async (tx) => {
    await superOnly(tx, session);
    const spec = specOf(kind);
    const run = await loadRun(tx, session, kind, id);
    if (run.result) return run.result; // a second press changes nothing
    const w = await work(tx, session, spec, run, run.decisions);
    const decide = w.classified?.decide ?? [];
    const decisions = cleanDecisions(decide, run.decisions);
    const step = stepFor({
      wanted: 'apply', quality: w.quality, seenQuality: run.qualityFp, changesFp: w.changesFp, seenChanges: run.changesFp,
      open: undecided(decide, decisions), reasonIssue: reasonIssue(decide, decisions, run.reasons, refused),
    });
    if (step !== 'apply' || !w.classified || seen !== w.changesFp) throw new ImportRefusal(IMPORT_MOVED);
    const done = await spec.apply(w.specRun, w.classified, decisions, run.reasons);
    const result: StoredResult = { ...done, at: new Date().toISOString(), decided: Object.keys(decisions).length };
    const count = (created: boolean, removed: boolean) =>
      w.classified!.writes.filter((r) => (r.before === null) === created && (r.after === null) === removed).length;
    const counts = { rows: w.loaded.rows, valid: w.loaded.valid, added: count(true, false), changed: count(false, false), removed: count(false, true) };
    await tx.execute(sql`UPDATE public.onehr_import_run SET applied_at = now(), applied_by = ${session.userId}::uuid,
      file_rows = NULL, counts = ${JSON.stringify(counts)}::jsonb, before_images = ${JSON.stringify(w.classified.writes)}::jsonb,
      result = ${JSON.stringify(result)}::jsonb WHERE id = ${run.id}::uuid`);
    await audit(tx, session, run.id, 'import_applied', { kind, ...counts });
    return result;
  });
}

/** The changes or the final list, worked out again so it matches the page's counts. */
export async function importSheet(session: SessionContext, kind: string, id: string, what: 'issues' | 'changes' | 'final') {
  return withTenant(session, async (tx) => {
    await superOnly(tx, session);
    const spec = specOf(kind);
    const run = await loadRun(tx, session, kind, id);
    const w = await work(tx, session, spec, run, run.decisions);
    if (what === 'issues') {
      return {
        name: `${kind}-issues`, header: ['Row', 'Employee ID', 'Why'],
        rows: [...w.loaded.errors.map((e) => [e.row ?? '', e.eid, e.why]),
          ...w.quality.look.flatMap((l) => l.found.map((f) => [f.row ?? '', f.eid, `${l.what}: ${f.detail}`]))],
      };
    }
    if (!w.classified || !spec.downloads) throw new ImportRefusal('There is nothing to download for this file.');
    return spec.downloads(w.classified, cleanDecisions(w.classified.decide, run.decisions), what);
  });
}
