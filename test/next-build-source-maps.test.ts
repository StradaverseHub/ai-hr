// ADR-0184 (amended 22 December 2026): production builds emit no Turbopack source maps. Server maps were 1.3 GB of
// output held in memory during compilation; dropping them took the build peak from about 11.8 to 7.95 GiB.
import {readFileSync} from 'node:fs';
import {describe,expect,it} from 'vitest';

describe('production build source maps',()=>{
 it('turns Turbopack source maps off for production builds only, once',()=>{
  const config=readFileSync(new URL('../next.config.ts',import.meta.url),'utf8');
  expect(config).toContain('...(phase === PHASE_PRODUCTION_BUILD && { turbopackSourceMaps: false }),');
  expect(config.match(/\bturbopackSourceMaps\b/g)).toHaveLength(1);
  // Browser source maps stay at Next's default (off); nothing turns them back on.
  expect(config).not.toMatch(/productionBrowserSourceMaps\s*:\s*true/);
 });
});
