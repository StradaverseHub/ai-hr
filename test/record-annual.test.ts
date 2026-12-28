/** ALIAS BRANCH ONLY (on the commit before 54667f1a): writes test/fixtures/annual-leave-before-54667f1a.json to the log. */
import { gzipSync } from 'node:zlib';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { closeAll, migrateTestDb, resetDb, seedBase } from './harness';
import { STORIES, kept, tellStory, type Kept } from './helpers/annual-leave-comparison';

beforeAll(migrateTestDb);
afterEach(() => { vi.useRealTimers(); });
afterAll(closeAll);
const rows: Kept[] = [];
it.each(STORIES)('$name', async (story) => {
  const tell = async () => { vi.useRealTimers(); await resetDb(); return (await tellStory(await seedBase(), story)).map((s) => ({ s, k: kept(story.name, s) })); };
  const once = await tell(), twice = await tell();
  const differ = once.filter(({ k }, i) => JSON.stringify(k) !== JSON.stringify(twice[i]!.k));
  for (const { s } of differ) console.info(`UNSTEADY ${story.name} | ${s.step}\n${s.answer.slice(0, 6000)}`);
  for (const { s } of once.filter(({ s }) => s.answer.includes('"refused"'))) console.info(`REFUSED ${story.name} | ${s.step}\n${s.answer.slice(0, 600)}`);
  expect(differ.map(({ s }) => s.step)).toEqual([]);
  rows.push(...once.map(({ k }) => k));
}, 240_000);
it('prints the file', () => {
  const text = gzipSync(JSON.stringify(rows)).toString('base64');
  for (let i = 0; i * 4000 < text.length; i++) console.info(`GOLDEN[${i}]${text.slice(i * 4000, (i + 1) * 4000)}`);
  console.info('GOLDEN_END');
});
