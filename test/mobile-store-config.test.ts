import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { expo as preview } from '../mobile/app.json';
import eas from '../mobile/eas.json';
import previewTrust from '../mobile/connections/trust.json';

const releaseConfig = createRequire(import.meta.url)('../mobile/app.config.js') as
  (input: { config: typeof preview }) => typeof preview & { extra: { storeRelease?: unknown } };
const releaseTrust = [{
  keyId: 'release-fixture',
  publicKey: generateKeyPairSync('ed25519').publicKey.export({ format: 'jwk' }).x,
}];

const firebaseDir = mkdtempSync(join(tmpdir(), 'aihr-store-firebase-'));
function googleServices(name: string, packages: string[]) {
  const path = join(firebaseDir, name);
  writeFileSync(path, JSON.stringify({ project_info: { project_id: 'fixture' },
    client: packages.map((package_name) => ({ client_info: { android_client_info: { package_name } } })) }));
  return path;
}
const storeFirebase = googleServices('store.json', ['com.example.aihr']);

function setStoreInputs() {
  for (const [key, value] of Object.entries({
    ...eas.build.production.env,
    AIHR_STORE_IOS_BUNDLE_ID: 'com.example.aihr',
    AIHR_STORE_ANDROID_PACKAGE: 'com.example.aihr',
    AIHR_STORE_IOS_BUILD_NUMBER: '5',
    AIHR_STORE_ANDROID_VERSION_CODE: '5',
    AIHR_STORE_PRIVACY_URL: 'https://example.test/mobile-privacy',
    AIHR_STORE_DELETION_URL: 'https://example.test/delete-account',
    AIHR_STORE_WORKPLACE_TRUST: JSON.stringify(releaseTrust),
    AIHR_STORE_GOOGLE_SERVICES_JSON: storeFirebase,
  })) {
    vi.stubEnv(key, value);
  }
}

afterEach(() => vi.unstubAllEnvs());

describe('mobile store configuration', () => {
  it('retains the preview identity and omits store configuration by default', () => {
    vi.stubEnv('EXPO_PUBLIC_AIHR_STORE_BUILD', undefined);
    expect(releaseConfig({ config: preview })).toBe(preview);
  });

  it('uses the registered store identifiers, public trust and public page addresses', () => {
    setStoreInputs();
    expect(releaseConfig({ config: preview })).toMatchObject({
      name: 'AIHR',
      ios: { bundleIdentifier: 'com.example.aihr', buildNumber: '5', entitlements: { 'aps-environment': 'production' } },
      android: {
        package: 'com.example.aihr', versionCode: 5, allowBackup: false, googleServicesFile: storeFirebase,
        blockedPermissions: expect.arrayContaining(['android.permission.SYSTEM_ALERT_WINDOW']),
      },
      extra: { eas: preview.extra.eas, storeRelease: {
        workplaceTrust: releaseTrust,
        privacyUrl: 'https://example.test/mobile-privacy',
        deletionUrl: 'https://example.test/delete-account',
      } },
    });
  });

  it('refuses a missing Firebase file or one registered for another package', () => {
    setStoreInputs();
    vi.stubEnv('AIHR_STORE_GOOGLE_SERVICES_JSON', undefined);
    expect(() => releaseConfig({ config: preview })).toThrow('AIHR_STORE_GOOGLE_SERVICES_JSON');
    vi.stubEnv('AIHR_STORE_GOOGLE_SERVICES_JSON', join(firebaseDir, 'absent.json'));
    expect(() => releaseConfig({ config: preview })).toThrow('google-services.json for the store app');
    vi.stubEnv('AIHR_STORE_GOOGLE_SERVICES_JSON', googleServices('preview.json', [preview.android.package]));
    expect(() => releaseConfig({ config: preview })).toThrow('no Android app for com.example.aihr');
  });

  it('refuses missing anchors, preview keys under a new ID and unencrypted privacy links', () => {
    setStoreInputs();
    vi.stubEnv('AIHR_STORE_WORKPLACE_TRUST', undefined);
    expect(() => releaseConfig({ config: preview })).toThrow('AIHR_STORE_WORKPLACE_TRUST');
    vi.stubEnv('AIHR_STORE_WORKPLACE_TRUST', JSON.stringify([{ ...previewTrust[0], keyId: 'renamed' }]));
    expect(() => releaseConfig({ config: preview })).toThrow('distinct from the preview anchors');
    vi.stubEnv('AIHR_STORE_WORKPLACE_TRUST', JSON.stringify(releaseTrust));
    vi.stubEnv('AIHR_STORE_PRIVACY_URL', 'http://example.test/privacy');
    expect(() => releaseConfig({ config: preview })).toThrow('public HTTPS URL');
  });

  it.each(['AIHR_STORE_PRIVACY_URL', 'AIHR_STORE_DELETION_URL'])('refuses %s when missing, malformed, unencrypted or with credentials', (name) => {
    setStoreInputs();
    vi.stubEnv(name, undefined);
    expect(() => releaseConfig({ config: preview })).toThrow(`Set ${name} before building`);
    vi.stubEnv(name, 'example.test/page');
    expect(() => releaseConfig({ config: preview })).toThrow(`Set ${name} to the public HTTPS`);
    for (const url of ['http://example.test/page', 'https://user:secret@example.test/page']) {
      vi.stubEnv(name, url);
      expect(() => releaseConfig({ config: preview })).toThrow('public HTTPS URL without credentials');
    }
  });
});
