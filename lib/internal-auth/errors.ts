/** Shared class identity for canonical Auth services and explicit-transaction readers.
 * Board 9a318f96: accountUnavailable and temporaryExpired are raised only AFTER the password matched, so they reveal
 * nothing to someone guessing usernames; an unknown username and a wrong password stay one invalidLogin. historyReused
 * is the password-history refusal, said separately because only the server can check it. */
export type InternalAuthErrorCode = 'invalidLogin' | 'invalidChallenge' | 'invalidCode' | 'passwordPolicy' | 'rateLimited' | 'unavailable' | 'conflict'
  | 'accountUnavailable' | 'temporaryExpired' | 'historyReused';
export class InternalAuthError extends Error {
  constructor(public code: InternalAuthErrorCode) { super(code); }
}
