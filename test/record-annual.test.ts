/** ALIAS BRANCH ONLY (on the commit before 54667f1a): writes test/fixtures/annual-leave-before-54667f1a.json to the log. */
import { gzipSync } from 'node:zlib';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { closeAll, migrateTestDb, resetDb, seedBase } from './harness';
import { STORIES, kept, tellStory, type Kept } from './helpers/annual-leave-comparison';

beforeAll(migrateTestDb);
afterEach(() => { vi.useRealTimers(); });
afterAll(closeAll);
const rows: Kept[] = [];
const full: [string, string, string][] = [];
it.each(STORIES)('$name', async (story) => {
  const tell = async () => { vi.useRealTimers(); await resetDb(); return (await tellStory(await seedBase(), story)).map((s) => ({ s, k: kept(story.name, s) })); };
  const once = await tell(), twice = await tell();
  const differ = once.filter(({ k }, i) => JSON.stringify(k) !== JSON.stringify(twice[i]!.k));
  for (const { s } of differ) console.info(`UNSTEADY ${story.name} | ${s.step}\n${s.answer.slice(0, 6000)}`);
  for (const { s } of once.filter(({ s }) => s.answer.includes('"refused"'))) console.info(`REFUSED ${story.name} | ${s.step}\n${s.answer.slice(0, 600)}`);
  rows.push(...once.map(({ k }) => k));
  full.push(...once.map(({ s }) => [story.name, s.step, s.answer] as [string, string, string]));
  expect(differ.map(({ s }) => s.step)).toEqual([]);
}, 240_000);
it('prints the file', () => {
  for (const [name, value] of [['GOLDEN', rows], ['ANSWERS', full]] as const) {
    const text = gzipSync(JSON.stringify(value)).toString('base64');
    for (let i = 0; i * 4000 < text.length; i++) console.info(`${name}[${i}]${text.slice(i * 4000, (i + 1) * 4000)}`);
    console.info(`${name}_END ${text.length}`);
  }
});
