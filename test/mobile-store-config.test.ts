import { generateKeyPairSync } from 'node:crypto';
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

function setStoreInputs() {
  for (const [key, value] of Object.entries({
    ...eas.build.production.env,
    AIHR_STORE_IOS_BUNDLE_ID: 'com.example.aihr',
    AIHR_STORE_ANDROID_PACKAGE: 'com.example.aihr',
    AIHR_STORE_IOS_BUILD_NUMBER: '5',
    AIHR_STORE_ANDROID_VERSION_CODE: '5',
    AIHR_STORE_PRIVACY_URL: 'https://example.test/mobile-privacy',
    AIHR_STORE_WORKPLACE_TRUST: JSON.stringify(releaseTrust),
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

  it('uses the registered store identifiers, public trust and privacy URL', () => {
    setStoreInputs();
    expect(releaseConfig({ config: preview })).toMatchObject({
      name: 'AI HR',
      ios: { bundleIdentifier: 'com.example.aihr', buildNumber: '5', entitlements: { 'aps-environment': 'production' } },
      android: {
        package: 'com.example.aihr', versionCode: 5,
        blockedPermissions: expect.arrayContaining(['android.permission.SYSTEM_ALERT_WINDOW']),
      },
      extra: { eas: preview.extra.eas, storeRelease: {
        workplaceTrust: releaseTrust,
        privacyUrl: 'https://example.test/mobile-privacy',
      } },
    });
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
});
