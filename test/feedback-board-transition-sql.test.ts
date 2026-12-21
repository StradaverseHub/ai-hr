/**
 * The board's status-transition SQL may only append its event beside a real move (item 773bab8f).
 *
 * On 18 Dec 2026 build-complete ran against an item that was still `approved`. The status-guarded UPDATE
 * matched nothing, the event INSERT ran anyway, psql exited 0 and the CLI printed "status → done"; the
 * board stayed `approved` for four days. These assertions read the generated text only — no database, no
 * SSH. test/feedback-operator-binding.test.ts executes the same text against local Postgres.
 */
import { describe, expect, it } from 'vitest';
import { markBuildCompletedSql, markBuildStartedSql, markDeployedSql } from '../scripts/improve/remote';

const binding = {
  id: '11111111-2222-4333-8444-555555555555',
  tenantId: '66666666-7777-4888-8999-aaaaaaaaaaaa',
  reporterEmploymentId: null,
};
const buildRef = 'claude/fictional-ref';

const cases = [
  { name: 'build-start', sql: markBuildStartedSql(binding), guard: "AND status = $fb$approved$fb$", to: 'building', event: 'feedback.build.started' },
  { name: 'build-complete', sql: markBuildCompletedSql({ ...binding, buildRef }), guard: "AND status = $fb$building$fb$", to: 'done', event: 'feedback.build.completed' },
  { name: 'mark-deployed', sql: markDeployedSql({ ...binding, buildRef }), guard: null, to: 'deployed', event: 'feedback.deployed' },
] as const;

describe.each(cases)('$name transition SQL', ({ name, sql, guard, to, event }) => {
  const lines = sql.split('\n');
  const at = (needle: string) => {
    const i = lines.findIndex(l => l.includes(needle));
    expect(i, `missing: ${needle}`).toBeGreaterThanOrEqual(0);
    return i;
  };

  it('puts the UPDATE, the row-count check, the RAISE and the event in one DO block, in that order', () => {
    expect(lines[0]).toBe('BEGIN;');
    expect(lines[lines.length - 1]).toBe('COMMIT;');
    const open = at('DO $mv$');
    const update = at('UPDATE feedback_request SET');
    const count = at('GET DIAGNOSTICS n = ROW_COUNT;');
    const check = at('IF n <> 1 THEN');
    const raise = at("RAISE EXCEPTION 'Feedback % was NOT moved");
    const endIf = lines.indexOf('  END IF;', raise);
    const insert = at('INSERT INTO domain_event');
    const close = lines.indexOf('$mv$;');
    expect(open).toBeLessThan(update);
    expect(update).toBeLessThan(count);
    expect(count).toBeLessThan(check);
    expect(check).toBeLessThan(raise);
    expect(raise).toBeLessThan(endIf);
    // The event follows the guard, unconditionally reachable only when exactly one row moved.
    expect(endIf).toBeLessThan(insert);
    expect(insert).toBeLessThan(close);
    // Exactly one statement of each — no second, unguarded event outside the block.
    expect(sql.match(/INSERT INTO domain_event/g)).toHaveLength(1);
    expect(sql.match(/UPDATE feedback_request SET/g)).toHaveLength(1);
  });

  it('guards the UPDATE on the expected status and names it in the refusal', () => {
    const update = lines.find(l => l.includes('UPDATE feedback_request SET'))!;
    expect(update).toContain(`WHERE id = '${binding.id}'`);
    if (guard) expect(update).toContain(guard);
    else expect(update).not.toMatch(/AND status/);
    const raise = lines.find(l => l.includes("RAISE EXCEPTION 'Feedback % was NOT moved"))!;
    expect(raise).toBeDefined();
    expect(raise).toContain('was NOT moved to %: it is %');
    expect(raise).toContain(`${name} needs`);
    expect(raise).toContain(`$fb$${to}$fb$`);
    expect(raise).toContain("coalesce(cur, 'not on this board')");
    expect(sql).toContain(`SELECT status INTO cur FROM feedback_request WHERE id = '${binding.id}';`);
  });

  it('writes the right event type', () => {
    expect(lines.find(l => l.includes('INSERT INTO domain_event'))).toContain(`$fb$${event}$fb$`);
  });
});

describe('transition SQL inputs', () => {
  it('refuses a malformed id before building any SQL', () => {
    expect(() => markBuildStartedSql({ ...binding, id: "x'; DROP TABLE feedback_request; --" })).toThrow(/not a valid UUID/);
    expect(() => markBuildCompletedSql({ ...binding, buildRef, tenantId: 'nope' })).toThrow(/not a valid UUID/);
  });

  it('keeps a build ref that contains the block delimiter inside the block', () => {
    const sql = markBuildCompletedSql({ ...binding, buildRef: 'ref-with-$mv$-and-$fb$' });
    // doBlock and dq both lengthen their tags rather than let the payload close them early.
    expect(sql).not.toMatch(/^DO \$mv\$$/m);
    expect(sql).toContain('ref-with-$mv$-and-$fb$');
  });
});
