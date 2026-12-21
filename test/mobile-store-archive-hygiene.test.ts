/**
 * What reaches a store build: Firebase files and service-account keys stay out of the EAS archive and out of Git,
 * and the store app's bundle does not carry the preview (test company) setup it never offers.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';

type Resolution = { type: string; filePath?: string };
type Resolver = (context: { resolveRequest: Resolver }, moduleName: string, platform: string | null) => Resolution;

const mobile = path.resolve('mobile');
const previewCatalogue = path.join(mobile, 'connections/profiles.json');
const storeCatalogue = path.join(mobile, 'connections/store-catalogue.json');

/** Evaluates mobile/metro.config.js with a stand-in Expo default config, under the given environment. */
function metroConfig(env: Record<string, string>) {
  const module = { exports: {} as { resolver: { resolveRequest?: Resolver } } };
  const defaults = { watchFolders: [] as string[], resolver: {} as Record<string, unknown> };
  const require = (id: string) => {
    if (id === 'node:path') return path;
    if (id === 'expo/metro-config') return { getDefaultConfig: () => defaults };
    throw new Error(`unexpected require ${id}`);
  };
  runInNewContext(readFileSync('mobile/metro.config.js', 'utf8'), { module, exports: module.exports, require, __dirname: mobile, process: { env } });
  return module.exports;
}

const fileResolver = (filePath: string): Resolver => () => ({ type: 'sourceFile', filePath });

describe('store archive and bundle hygiene', () => {
  it('ships the preview catalogue to the preview app and an empty one to the store app', () => {
    expect(JSON.parse(readFileSync(previewCatalogue, 'utf8')).length).toBeGreaterThan(0);
    expect(JSON.parse(readFileSync(storeCatalogue, 'utf8'))).toEqual([]);
  });

  it('resolves the preview catalogue to the empty store catalogue only in a store build', () => {
    const store = metroConfig({ EXPO_PUBLIC_AIHR_STORE_BUILD: '1' }).resolver.resolveRequest!;
    expect(store({ resolveRequest: fileResolver(previewCatalogue) }, '../connections/profiles.json', 'android'))
      .toEqual({ type: 'sourceFile', filePath: storeCatalogue });
    const other = path.join(mobile, 'connections/trust.json');
    expect(store({ resolveRequest: fileResolver(other) }, '../connections/trust.json', 'android'))
      .toEqual({ type: 'sourceFile', filePath: other });
    expect(store({ resolveRequest: () => ({ type: 'empty' }) }, 'anything', 'ios')).toEqual({ type: 'empty' });

    expect(metroConfig({}).resolver.resolveRequest).toBeUndefined();
    expect(metroConfig({ EXPO_PUBLIC_AIHR_STORE_BUILD: '0' }).resolver.resolveRequest).toBeUndefined();
  });

  it('keeps Firebase files and service-account keys out of Git', () => {
    const ignored = (file: string) => {
      try { execFileSync('git', ['check-ignore', '--no-index', '-q', file]); return true; } catch { return false; }
    };
    for (const file of ['mobile/google-services.json', 'mobile/GoogleService-Info.plist', 'mobile/fcm-service-account.json', 'mobile/release.keystore', 'mobile/upload.jks']) {
      expect(ignored(file), file).toBe(true);
    }
    expect(ignored('mobile/app.json')).toBe(false);
  });

  it('keeps Firebase files and service-account keys out of the EAS archive', () => {
    const rules = readFileSync('.easignore', 'utf8').split('\n');
    for (const rule of ['/mobile/**/google-services.json', '/mobile/**/GoogleService-Info.plist', '/mobile/**/*service-account*.json', '**/*.keystore', '**/*.jks']) {
      expect(rules, rule).toContain(rule);
    }
  });
});
