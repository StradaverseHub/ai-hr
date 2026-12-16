/** Append-only journal AND applied SQL bytes, compared to the PR's base commit. */
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {isDeepStrictEqual} from 'node:util';
const JOURNAL = 'db/migrations/meta/_journal.json';
export function migrationProblems(before, after, previousSql, currentSql) {
  const problems = [];
  if (!Array.isArray(before) || !Array.isArray(after)) return ['Missing migration entries'];
  const tags = new Set(); let lastWhen = Math.max(-1, ...before.map(e => e.when)), lastIdx = Math.max(-1, ...before.map(e => e.idx));
  for (const [i, entry] of after.entries()) {
    if (!entry || !/^[a-zA-Z0-9_-]+$/.test(entry.tag) || tags.has(entry.tag) ||
        !Number.isSafeInteger(entry.when) || entry.when < 0 ||
        !Number.isSafeInteger(entry.idx) || entry.idx < 0 ||
        (i >= before.length && (entry.when <= lastWhen || entry.idx <= lastIdx))) {
      problems.push(`Invalid, duplicate or non-increasing migration entry ${i}`); continue;
    }
    tags.add(entry.tag); if (i >= before.length) { lastWhen = entry.when; lastIdx = entry.idx; }
    try {
      if (!currentSql(entry.tag).length) problems.push(`Empty SQL: ${entry.tag}`);
      if (i < before.length && !Buffer.from(previousSql(entry.tag)).equals(Buffer.from(currentSql(entry.tag)))) problems.push(`Applied SQL changed: ${entry.tag}`);
    } catch { problems.push(`Missing SQL: ${entry.tag}`); }
  }
  before.forEach((entry, i) => { if (!isDeepStrictEqual(entry, after[i])) problems.push(`Applied journal entry changed at index ${i}`); });
  return problems;
}
/** Owner-approved, centrally allocated correction of ONE never-applied canonical entry.
 * The 504 already-applied staging entries remain exact; this does not permit replay or SQL edits.
 * Exact source identities make this a single transition, not a general journal-reordering waiver.
 */
export function approvedEmailOrdering(before,after,previousSql,currentSql){
 const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
 if(!Array.isArray(before)||!Array.isArray(after)||before.length!==504||after.length!==505
  ||hash(JSON.stringify(before))!=='70e8a8b00e45aed447f159cc29bf071852b9747e32268a9e007c7fc770029149')return false;
 const pending=before[503],email={idx:618,version:'7',when:1793109999999,tag:'0641_account_email_delivery_history',breakpoints:true};
 if(pending.tag!=='0640_onehr_plan_reviewer_scope'||pending.idx!==618||pending.when!==1793110000000
  ||!isDeepStrictEqual(after,[...before.slice(0,503),email,{...pending,idx:619}]))return false;
 try{
  const scope='0640_onehr_plan_reviewer_scope',mail='0641_account_email_delivery_history';
  return hash(previousSql(scope))==='1fdac0addc780e87dc5d44e44f8ec93fa184f350649bc95e2bac73d084c6284b'
   &&hash(currentSql(scope))==='1fdac0addc780e87dc5d44e44f8ec93fa184f350649bc95e2bac73d084c6284b'
   &&hash(currentSql(mail))==='855e984c18da0949f13ddd697d1b8b82c1ff646c04f701728e609f5972b8115d';
 }catch{return false;}
}
/** Numbering from `7200` on (owner decision, 16 December 2026; docs/adr/2026-12-16-migration-numbering-five-digit.md):
 * a migration's number fixes its journal index and timestamp, idx = number + 3400 and when = 1795495000000 + number.
 * Tags have four digits up to 9699 and five or more from 10000; 9700-9999 is retired, because November 2026's unallocated
 * draft tags in that range still sit on stale branches and in history. It applies only to entries appended to a base whose
 * journal already reached this numbering, so older bases and the approved email ordering keep their own rules. The installer
 * never reads the tag's digits; this check keeps every new entry's `when` above the pending lower ones and below the clock. */
export const NUMBERED_WHEN_BASE = 1795495000000, NUMBERED_IDX_OFFSET = 3400;
export function numberingProblems(before, after) {
  if (!Array.isArray(before) || !Array.isArray(after) || !before.some(entry => Number.isSafeInteger(entry?.when) && entry.when >= NUMBERED_WHEN_BASE)) return [];
  const problems = [];
  for (const [i, entry] of after.entries()) {
    if (i < before.length) continue;
    const digits = /^([0-9]{4,})_[a-z0-9]+(?:_[a-z0-9]+)*$/.exec(entry?.tag ?? '')?.[1], number = Number(digits);
    if (!digits || !Number.isSafeInteger(number) || (digits.length > 4 && digits.startsWith('0'))) { problems.push(`Migration entry ${i}: tag must be <number>_<snake_case_name>`); continue; }
    if (digits.length === 4 && number >= 9700) { problems.push(`Migration ${entry.tag}: 9700-9999 is retired; take the next five-digit number from 10000`); continue; }
    if (entry.idx !== number + NUMBERED_IDX_OFFSET || entry.when !== NUMBERED_WHEN_BASE + number)
      problems.push(`Migration ${entry.tag}: number ${number} needs idx ${number + NUMBERED_IDX_OFFSET} and when ${NUMBERED_WHEN_BASE + number}`);
  }
  return problems;
}
export function reviewedMigrationProblems(before,after,previousSql,currentSql){
 const approved=approvedEmailOrdering(before,after,previousSql,currentSql);
 return {approvedEmailOrdering:approved,problems:[...migrationProblems(approved?before.slice(0,503):before,after,previousSql,currentSql),...numberingProblems(before,after)]};
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const base = process.argv[2];
  if (!base || /^0+$/.test(base)) throw Error('An existing base commit is required');
  // Resolve a commit first, so untrusted ref text cannot become an option to git show.
  const commit = execFileSync('git', ['rev-parse', '--verify', '--end-of-options', base + '^{commit}'], {encoding:'utf8'}).trim();
  const previous = path => execFileSync('git', ['show', `${commit}:${path}`]);
  const before = JSON.parse(previous(JOURNAL).toString()).entries, after = JSON.parse(readFileSync(JOURNAL, 'utf8')).entries;
  const path = tag => `db/migrations/${tag}.sql`;
  const {problems,approvedEmailOrdering:approved} = reviewedMigrationProblems(before, after, tag => previous(path(tag)), tag => readFileSync(path(tag)));
  if(approved)console.log('Approved one-unapplied-entry correction: installed 0641 idx618 precedes pending 0640 idx619; both SQL bytes and 503 earlier entries remain unchanged.');
  if (problems.length) { console.error(problems.join('\n')); process.exitCode = 1; }
  else console.log(`Journal ${before.length} -> ${after.length}: applied entries and SQL unchanged; additions strictly increasing`);
}
