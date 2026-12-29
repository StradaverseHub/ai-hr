/**
 * The preview server of the rendered tests (test/helpers/owned-visual-preview.ts) when it ends by itself before it answers: it is
 * started once more and says how the first one ended; a second end fails. The server here is a stand-in, in a folder of its own.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { OwnedVisualPreview } from './helpers/owned-visual-preview';

const ORIGIN = 'http://127.0.0.1:3219';
let folder = '', preview: OwnedVisualPreview | undefined;
afterEach(async () => {
  await preview?.close();
  preview = undefined;
  vi.restoreAllMocks();
  if (folder) rmSync(folder, { recursive: true, force: true });
});

/** A `next` that writes why it stops and ends with code 7 the first `deaths` times, and answers after that. */
function standIn(deaths: number) {
  folder = mkdtempSync(join(tmpdir(), 'aihr-preview-restart-'));
  mkdirSync(join(folder, 'node_modules/next/dist/bin'), { recursive: true });
  mkdirSync(join(folder, 'test/helpers'), { recursive: true });
  writeFileSync(join(folder, 'test/helpers/heap-peak-preload.cjs'), '');
  writeFileSync(join(folder, 'node_modules/next/dist/bin/next'), `
    const fs = require('node:fs'), at = ${JSON.stringify(join(folder, 'starts'))};
    fs.appendFileSync(at, 'x');
    if (fs.readFileSync(at, 'utf8').length <= ${deaths}) { process.stderr.write('Fictional reason to stop\\n'); process.exitCode = 7; }
    else require('node:http').createServer((_, answer) => answer.end('ready')).listen(Number(process.argv[process.argv.indexOf('--port') + 1]), '127.0.0.1');
  `);
  vi.spyOn(process, 'cwd').mockReturnValue(folder);
  preview = new OwnedVisualPreview(ORIGIN, join(folder, 'preview.log'), new AbortController().signal, folder);
  return preview;
}
const starts = () => (existsSync(join(folder, 'starts')) ? readFileSync(join(folder, 'starts'), 'utf8').length : 0);

it('starts a server that ended before it answered once more, and says how it ended', async () => {
  const said = vi.spyOn(console, 'warn').mockImplementation(() => {});
  await standIn(1).start();
  expect(starts()).toBe(2);
  expect(await (await fetch(`${ORIGIN}/login`)).text()).toBe('ready');
  expect(said).toHaveBeenCalledTimes(1);
  expect(said.mock.calls[0]![0]).toMatch(/before readiness \(code 7, signal null\)[\s\S]*Fictional reason to stop/);
}, 60_000);

it('fails when the second one ends too', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  await expect(standIn(9).start()).rejects.toThrow(/before readiness \(code 7, signal null\)[\s\S]*Fictional reason to stop/);
  expect(starts()).toBe(2);
}, 60_000);

it('starts a healthy server once and says nothing', async () => {
  const said = vi.spyOn(console, 'warn').mockImplementation(() => {});
  await standIn(0).start();
  expect(starts()).toBe(1);
  expect(said).not.toHaveBeenCalled();
}, 60_000);
