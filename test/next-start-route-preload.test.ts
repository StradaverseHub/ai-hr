import {describe, expect, it} from 'vitest';
import {PHASE_PRODUCTION_BUILD, PHASE_PRODUCTION_SERVER} from 'next/constants';
import {defaultConfig} from 'next/dist/server/config-shared';
import configuration from '../next.config';

// Staging heap OOM, 15–16 Dec 2026 (next.config.ts, preloadEntriesOnStart). With Next's default, `next start` loaded all
// route entries at startup: 506 MB of an 816 MB heap before the first request, 839 MB after staging's own routes.
describe('next start loads route modules on demand', () => {
  it('turns off the startup preload of every route entry for the production server', () => {
    expect(configuration(PHASE_PRODUCTION_SERVER).experimental?.preloadEntriesOnStart).toBe(false);
  });

  it('keeps the same setting in the build phase, so the built config that is recorded matches the server', () => {
    expect(configuration(PHASE_PRODUCTION_BUILD).experimental?.preloadEntriesOnStart).toBe(false);
  });

  it('differs from the framework default, which preloads (the reason this setting exists)', () => {
    expect(defaultConfig.experimental?.preloadEntriesOnStart).toBe(true);
  });
});
