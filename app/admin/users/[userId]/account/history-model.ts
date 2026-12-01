/** Security history labels (accountManagement.historyEvent.*). Client-safe; no secret ever reaches here. */
const LABELS:Record<string,string>={
 'app-user.account-suspend':'suspended',
 'app-user.account-reactivate':'reactivated',
 'app-user.account-expiry':'expiryChanged',
 'app-user.account-expired':'accountExpired',
 'app-user.account-temporary-password':'temporaryPassword',
 'app-user.account-reset-email':'resetEmail',
 'app-user.account-recovery-exemption':'paused',
 'app-user.account-recovery-exemption-cancelled':'resumed',
 'app-user.recovery-exemption-consumed':'consumed',
 'app-user.recovery-exemption-expired':'pauseExpired',
 'app-user.logged-in':'signedIn',
 'app-user.password-reset':'passwordChanged',
 'app-user.mfa-enrolled':'authenticatorEnrolled',
 'app-user.password-unlocked':'unlocked',
 // Board 0735d1b7 — login merge and its undo (core/login-merge.ts), recorded on both logins.
 'app-user.merged':'merged',
 'app-user.merge-undone':'mergeUndone',
 // Board 15c75a96 — Edit sign-in details and Delete account of an External User (core/account-management.ts).
 'app-user.account-details-changed':'detailsChanged',
 'app-user.account-deleted':'deleted',
 // Board 179689a3 — First-time login temporary password (core/first-login-password.ts and the first session).
 'app-user.account-first-login-password-set':'firstLoginSet',
 'app-user.account-first-login-password-replaced':'firstLoginReplaced',
 'app-user.first-login-activated':'firstLoginActivated',
 'app-user.first-login-password-withdrawn':'firstLoginWithdrawn',
};
export function historyLabelKey(eventType:string){return LABELS[eventType]??'other';}
/** Events an administrator performs; the history names that administrator. Others are the person's own or the system's. */
export function historyShowsActor(eventType:string){return eventType.startsWith('app-user.account-')||eventType==='app-user.password-unlocked'||eventType==='app-user.merged'||eventType==='app-user.merge-undone';}
