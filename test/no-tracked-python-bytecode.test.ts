/** Compiled Python must never be committed beside trusted source: the import worker package refuses it, and that check runs
 * only after a release has passed its full gate (PR 684 committed three .pyc files and batch 33b's worker could not be packaged). */
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {expect,it} from 'vitest';

it('tracks no compiled Python file',()=>{
 const root=fileURLToPath(new URL('..',import.meta.url));
 const tracked=execFileSync('git',['ls-files','-z'],{cwd:root,encoding:'utf8',maxBuffer:64*1024**2}).split('\0').filter(Boolean);
 expect(tracked.length).toBeGreaterThan(1000);
 expect(tracked.filter(path=>/(?:^|\/)__pycache__\/|\.py[cod]$/.test(path))).toEqual([]);
});
