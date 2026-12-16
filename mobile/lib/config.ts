/**
 * Build-time configuration. Expo inlines EXPO_PUBLIC_* variables into the bundle, so NOTHING secret may
 * live here — and nothing does: the WorkOS client id is public by design (PKCE, ADR-0088 §1), and the
 * API URL is just an address. See .env.example.
 */
import type { VerifiedCompanyProfile } from './company-profile';
import { validCompanyProfile } from '../../lib/mobile-connection';
export const storeBuild = process.env.EXPO_PUBLIC_AIHR_STORE_BUILD === '1';
export const runtimeConnections = storeBuild || process.env.EXPO_PUBLIC_RUNTIME_CONNECTIONS === '1';
/** Offline clocking build switch (owner decision 5, 2026-10-28). Default OFF: unless this is exactly '1' the app has no
 * offline behaviour at all. Even when on, offline also needs the server's offline capabilities (enabled, same apiOrigin). */
export const offlineClockingBuild = process.env.EXPO_PUBLIC_OFFLINE_CLOCKING === '1';
let selected: VerifiedCompanyProfile | null = null;
/** Called only after signature verification and successful session/file cleanup. */
export function applyCompanyConnection(profile: VerifiedCompanyProfile | null) { selected = profile; }
export const config = {
  get authProvider(): string { return selected ? selected.authProvider : process.env.EXPO_PUBLIC_AUTH_PROVIDER ?? 'workos'; },
  get issuer(): string { return selected?.issuer ?? (runtimeConnections ? '' : config.authProvider === 'internal' ? config.apiUrl + '/auth' : (process.env.EXPO_PUBLIC_KEYCLOAK_ISSUER ?? '').replace(/\/+$/, '')); },
  get keycloakClientId() { return selected?.clientId ?? (runtimeConnections ? '' : process.env.EXPO_PUBLIC_KEYCLOAK_CLIENT_ID ?? ''); },
  /** The AI HR server, e.g. https://hr.example.com. No trailing slash. */
  get apiUrl(): string { return selected?.apiOrigin ?? (runtimeConnections ? '' : (process.env.EXPO_PUBLIC_API_URL ?? '').replace(/\/+$/, '')); },
  get organization(): string { return selected?.organization ?? ''; },
  /** The WorkOS client id of the environment this build signs in against (Staging or Production). */
  workosClientId: process.env.EXPO_PUBLIC_WORKOS_CLIENT_ID ?? '',
  /** The custom URL scheme registered with WorkOS as `aihr://auth/callback` (placeholder until the store name is chosen). */
  scheme: 'aihr',
} as const;

/** A human-readable reason the build cannot sign anyone in, or null when it is configured. */
export function configProblem(): string | null {
  if (selected) { try { validCompanyProfile(selected); } catch { return 'The company setup has expired. Ask your administrator for a new setup file.'; } }
  if (!config.apiUrl) return 'EXPO_PUBLIC_API_URL is not set for this build.';
  const originProblem = apiOriginProblem(config.apiUrl);
  if (originProblem) return originProblem;
  if (config.authProvider === 'internal') return config.issuer === config.apiUrl + '/auth' ? null : 'The embedded sign-in endpoint must belong to this HR server.';
  if (config.authProvider === 'keycloak') {
    try {
      const url = new URL(config.issuer);
      if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || !/\/realms\/[a-zA-Z0-9_-]+$/.test(url.pathname)) return 'The identity issuer must be an HTTPS realm URL.';
    } catch { return 'EXPO_PUBLIC_KEYCLOAK_ISSUER is not configured.'; }
    return config.keycloakClientId ? null : 'EXPO_PUBLIC_KEYCLOAK_CLIENT_ID is not configured.';
  }
  if (config.authProvider !== 'workos') return 'Unsupported identity provider.';
  if (!config.workosClientId) return 'EXPO_PUBLIC_WORKOS_CLIENT_ID is not set for this build.';
  return null;
}

/** All builds require an HTTPS origin. Never attach bearer credentials to a cleartext URL. */
export function apiOriginProblem(value: string): string | null {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || !url.hostname || url.username || url.password ||
      url.search || url.hash || url.pathname !== '/') return 'The API URL must be an HTTPS origin without credentials, path, query or fragment.';
    return null;
  } catch { return 'The API URL must be a valid HTTPS origin.'; }
}

export function identityClientId(): string { return config.authProvider === 'internal' ? 'aihr-mobile' : config.authProvider === 'keycloak' ? config.keycloakClientId : config.workosClientId; }
export function identityNamespace(): string {
  const base=[config.authProvider,config.apiUrl,config.issuer,identityClientId()];
  // A shared cloud installation can host several organizations, including identical usernames.
  // Keep old setup-file namespaces stable; organization-bound setups get separate credential storage.
  return JSON.stringify(selected?[...base,selected.id,selected.audience,...(selected.organization?[selected.organization]:[])]:base);
}
