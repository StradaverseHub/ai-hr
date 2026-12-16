const { readFileSync } = require('node:fs');
const previewTrust = require('./connections/trust.json');

function required(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Set ${name} before building AI-HR for the stores.`);
  return value;
}

function workplaceTrust() {
  const value = required('AIHR_STORE_WORKPLACE_TRUST');
  let anchors;
  try {
    anchors = JSON.parse(value);
  } catch {
    throw new Error('AIHR_STORE_WORKPLACE_TRUST must contain the approved public Ed25519 trust JSON.');
  }
  if (!Array.isArray(anchors) || anchors.length === 0) {
    throw new Error('AIHR_STORE_WORKPLACE_TRUST must contain at least one public anchor.');
  }
  const keyIds = new Set();
  const publicKeys = new Set();
  return anchors.map((anchor) => {
    const { keyId, publicKey } = anchor ?? {};
    const decoded = typeof publicKey === 'string' ? Buffer.from(publicKey, 'base64url') : null;
    if (typeof keyId !== 'string' || !/^[A-Za-z0-9._-]{1,100}$/.test(keyId) ||
        decoded?.length !== 32 || decoded.toString('base64url') !== publicKey ||
        keyIds.has(keyId) || publicKeys.has(publicKey) ||
        previewTrust.some((preview) => preview.keyId === keyId || preview.publicKey === publicKey)) {
      throw new Error('Use unique, production-approved public Ed25519 anchors distinct from the preview anchors.');
    }
    keyIds.add(keyId);
    publicKeys.add(publicKey);
    return { keyId, publicKey };
  });
}

// The Firebase Android config comes from an EAS file environment variable (its value is the file's path), so it stays
// out of the public repository. Push notifications on Android need it, and it must belong to the store package.
function googleServicesFile(androidPackage) {
  const path = required('AIHR_STORE_GOOGLE_SERVICES_JSON');
  let services;
  try {
    services = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    throw new Error('AIHR_STORE_GOOGLE_SERVICES_JSON must point to the Firebase google-services.json for the store app.');
  }
  const packages = Array.isArray(services?.client)
    ? services.client.map((client) => client?.client_info?.android_client_info?.package_name)
    : [];
  if (!packages.includes(androidPackage)) {
    throw new Error(`The Firebase google-services.json has no Android app for ${androidPackage}.`);
  }
  return path;
}

module.exports = ({ config }) => {
  if (process.env.EXPO_PUBLIC_AIHR_STORE_BUILD !== '1') return config;

  const bundleIdentifier = required('AIHR_STORE_IOS_BUNDLE_ID');
  const androidPackage = required('AIHR_STORE_ANDROID_PACKAGE');
  if (!/^[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(bundleIdentifier) ||
      !/^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)+$/.test(androidPackage) ||
      bundleIdentifier === config.ios.bundleIdentifier || androidPackage === config.android.package) {
    throw new Error('Use the registered store identifiers, distinct from the preview app identifiers.');
  }
  const buildNumber = required('AIHR_STORE_IOS_BUILD_NUMBER');
  const versionCode = Number(required('AIHR_STORE_ANDROID_VERSION_CODE'));
  if (!/^[1-9]\d{0,3}(?:\.\d{1,2}){0,2}$/.test(buildNumber) ||
      !Number.isSafeInteger(versionCode) || versionCode < 1 || versionCode > 2_100_000_000) {
    throw new Error('Set valid iOS build and Android version numbers for the store records.');
  }

  let privacyPolicy;
  try {
    privacyPolicy = new URL(required('AIHR_STORE_PRIVACY_URL'));
  } catch {
    throw new Error('Set AIHR_STORE_PRIVACY_URL to the public HTTPS privacy policy.');
  }
  if (privacyPolicy.protocol !== 'https:' || privacyPolicy.username || privacyPolicy.password) {
    throw new Error('The store privacy policy requires a public HTTPS URL without credentials.');
  }

  return {
    ...config,
    name: 'AI-HR',
    ios: {
      ...config.ios,
      bundleIdentifier,
      buildNumber,
      entitlements: { ...config.ios.entitlements, 'aps-environment': 'production' },
    },
    android: {
      ...config.android,
      package: androidPackage,
      versionCode,
      // Android cloud backup must not copy the workplace setup, offline records or cached HR data to another device.
      allowBackup: false,
      googleServicesFile: googleServicesFile(androidPackage),
      blockedPermissions: [...config.android.blockedPermissions, 'android.permission.SYSTEM_ALERT_WINDOW'],
    },
    extra: {
      ...config.extra,
      storeRelease: { workplaceTrust: workplaceTrust(), privacyUrl: privacyPolicy.href },
    },
  };
};
