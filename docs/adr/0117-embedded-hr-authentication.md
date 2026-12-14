# ADR-0117: First-party authentication inside the HR application

> Decision record at its recorded date; implementation/status observations are historical. Verify current source and later amendments. [Branch/release policy](../REPOSITORY-AND-ENVIRONMENTS.md) governs operations.

Status: Owner-directed replacement, 2026-10-15. Supersedes ADR-0098's Keycloak implementation direction. The owner explicitly requires username/password, MFA and password recovery inside the HR app for cloud and on-prem, and cancelled Keycloak activation. No claim of completed activation or device acceptance is made by this decision.

## Ownership and graph

The HR server owns the login experience, credentials, challenges, sessions and password recovery. PostgreSQL is its durable state; no separate identity server or cloud directory is required. Cryptographic primitives come from Node crypto and authenticator calculations from maintained otplib; this does not mean inventing cryptographic algorithms or implementing an OAuth/OIDC authorization server.

Organization code → configured tenant → normalized username → exact local credential subject → existing external-identity binding → existing app_user → grants/person/employments. Namespaces are tenant-specific. Email and organization branding never confer HR access. Preserve all existing internal IDs and grants. Employee creation continues to create an activation candidate; an administrator explicitly enrolls credentials or issues an invitation. Installation bootstrap is an audited operator action selecting an exact existing HR user, not email-based adoption or public registration.

Private authentication records are AES-256-GCM encrypted in the application using a deployment key outside PostgreSQL; purpose binds each record to its exact key. Passwords are salted scrypt hashes inside encrypted credential records. Browser and native credentials are random opaque handles stored only as hashes. Database privileges refuse direct application-role access to the private table. Rate limits, MFA challenges, recovery and token rotation are durable and serialized across workers. The same application/database boundary applies on-prem. Compromise of the application process and its key is a trusted-boundary compromise; encryption is not a promise against that attacker.

## User journeys and acceptance

- Web and native: organization, username and password; temporary password change; authenticator enrollment with QR/manual key; actual OTP confirmation; one-time backup codes; subsequent OTP or backup-code login. A partial challenge grants no HR access. Failed, expired and replayed challenges are refused.
- MFA is required for enrolled accounts. TOTP uses 30-second steps and bounded clock tolerance; successful steps cannot be reused. Recovery codes are independently random, hashed and consumed atomically.
- Recovery: generic response whether the account exists, per-account limits, single-use short-lived mail link through the installation's tested SMTP settings. Existing MFA remains required; resetting a password does not disable MFA. Successful reset revokes all prior sessions and challenges. No raw token, password, OTP or recovery link enters logs/audit. The delivery ledger records the destination address within its existing administrator scope; recovery history is restricted to the exact installation operator. SMTP activation never replays held account failures. Explicit retries retain the original organization/account binding and mint a fresh link.
- Administration: existing role/company restrictions govern manual enrollment; local provider creates disabled credentials, commits exact identity/HR binding, then enables. Repeat/resume never resets a live password. Preserve pending employee and invitation workflows without adopting identities by email.
- Deployment isolation: runtime company profiles select only trusted application endpoints. Switching deployment clears session/device/drafts and prevents stale completions. Native tokens are isolated by organization/installation and accepted only by the selected app server.
- Live revocation: archived/offboarded HR accounts, revoked identity bindings and removed grants apply during each session resolution. Authentication failure never falls back to demo access.
- Installation: explicit internal provider configuration, operator bootstrap, key backup/restore and rotation procedure, owner MFA enrollment, tested SMTP, TLS and secure cutover/rollback. Certificate renewal remains infrastructure work, independent of the cancelled Keycloak route.

Verification must include actual browser/native journeys, two organizations with colliding usernames, concurrent OTP/recovery/refresh replay, forged/expired records, anonymous refusals, role escalation and cross-tenant invitations. Focused cryptography/state tests do not establish UI or deployment acceptance. Existing Keycloak/WorkOS adapters remain inactive compatibility code until a separately verified cleanup; never activate or automatically fall back to them in internal mode. Enterprise SSO federation/passkeys are separate capabilities, not silently represented as implemented by local passwords and MFA.

## Signed workplace onboarding — 2026-10-23

The owner requested one mobile app that connects by QR code or setup link to an exact cloud or
on-prem installation and organization. Extend the existing signed company profile with an optional
canonical `organization` code for embedded authentication. The operator signs this alongside the
installation addresses; it does not carry a tenant UUID, identity, password, invitation or grant.
Existing profiles without the field retain their original behavior and credential storage namespace.

Offline operator tooling produces a signed setup file, an HTTPS fragment link and its QR image. The
installation's public `/login/mobile-setup` page hands off through the existing app scheme only after
an explicit tap. This requires no central directory or per-client associated-domain app rebuild. The
app verifies its installed signing anchors and asks the employee to review the workplace, server and
organization before changing anything. A confirmation uses the existing session/file/device cleanup;
review retains the mounted session/draft providers while closing private screens. Cancel, including
Android Back, preserves employee drafts and attachments as well as credentials and saved selection. A new incoming link cannot
automatically select a different tenant. Organization-bound profiles add the organization to the
credential namespace, preventing a shared cloud URL/profile ID from reopening another tenant's stored
credentials. Login uses that signed organization with username/password and the normal MFA process.

Cloud and on-prem share this contract. Reachability, VPN and phone-trusted TLS remain installation
requirements. The setup is public routing information, not proof of membership; the server still
resolves the exact existing HR identity and grants. Production authentication remains dormant until
valid origin TLS, supported operator runtime, private key/database backup, owner setup and reviewed
activation prerequisites pass. This decision does not assert production activation or physical-device
acceptance.

## V9 lifecycle sender bindings — 29 October 2026

The owner-pinned V9 application has three business senders: HR Onboarding, Human Resource Department and Kingdee AI HR. Their production addresses come from confirmed SMTP connections; prototype mailbox addresses are never credentials or sender authority. The existing enrolled installation email operator configures these through the same encrypted settings owner, not through an HR role or posted tenant ID.

A binding stores a confirmed connection-version snapshot under the actual tenant and business profile. It requires the selected current connection version, the same operator's successful test within 30 minutes, explicit receipt and an unchanged sender-binding revision. Editing a saved connection leaves its working confirmed snapshot intact and visibly pending. Another binding change invalidates stale test receipts. Applying a lifecycle binding preserves the installation default used for account recovery and other email. An unbound profile follows that default. Compatibility providers do not advertise or accept this new binding operation.

The private lifecycle sender chooses the frozen message profile in its actual tenant, reads only a confirmed snapshot or applied default, and rechecks its revision before committing SMTP start. The durable private proof records the actual sender address/profile and relay revision without secrets. Neither a template nor the browser posts credentials or an arbitrary From address. This is a candidate implementation amendment; testing, merge, installation and staging acceptance remain separate, and it grants no production deployment authority.


## Optional Entra federation and workforce provisioning — 2 November 2026

The owner requested Microsoft Entra login on web/mobile and HR-driven provisioning to both cloud
Entra and on-premises AD from launch. Implement this as an optional capability alongside embedded
HR authentication. HR still owns users, permissions, session revocation and effective employment
eligibility. Microsoft owns its credentials and configured MFA/Conditional Access. No email-based
adoption, Microsoft-group-to-HR-role inference or activation of the compatibility providers is allowed.

An explicitly administrator-enabled provisioning policy may create baseline employee logins for
newly provisioned people after exact immutable directory verification; it cannot adopt an existing HR
login or grant administrative access. Existing logins require explicit ownership-verified linking.
See the [Entra candidate decision and scope](entra-workforce-integration-proposal.md) and
[IT setup](../../deploy/entra/README.md). Source implementation and hosted checks are separate from
real tenant/AD acceptance and installation. No deployment authority is added by this amendment.

## Configurable password expiry and reuse prevention — 2 November 2026

The owner requested recurring password changes with a configurable number of days or months and
no reuse of previous passwords. Embedded authentication owns this policy per tenant. Organization-wide
HR administrators and super administrators configure it in System Settings → Login; company-scoped
administrators and employees cannot edit it. The service verifies the current database principal and
group grant, derives the tenant from the authenticated session, rejects stale revisions, and commits
an audit event with the policy. Compatibility identity providers continue to own their own policies.

Expiry is initially disabled to avoid an unannounced installation-wide lockout. Administrators may
choose 1–3,650 elapsed days or 1–120 calendar months. Month arithmetic uses the HR calendar in
Asia/Kuala_Lumpur, preserving wall-clock time and clamping the day to the last valid target-month day.
A policy edit applies to existing credentials and sessions immediately, using the last successful
password assignment time. Legacy credentials without a recorded date require a change when expiry
is enabled. Expired credentials cannot resolve browser/native sessions, rotate refresh tokens, or use
other services guarded by the canonical active-credential check. Login verifies existing MFA before
issuing the password-change challenge, then revokes old sessions/challenges when a new password is set.
No recurring scheduler or privileged bypass session is needed.

All subsequent password assignments (required changes, recovery, and disabled-account enrollment)
refuse the current password and every password recorded by this feature. Bootstrap and invitation
credentials record their assignment time; their first replacement retains the original scrypt hash.
A random per-subject history salt is encrypted in the existing private auth record store. History
fingerprints run the same scrypt parameters as login, then SHA-256 for bounded record keys. Markers
are namespaced by subject; each marker persists as its own encrypted,
non-expiring record, permitting constant-cost indexed history lookup without plaintext, growing
credential blobs, or trimming old passwords. The original pre-history password remains covered by
its encrypted salted scrypt hash. History cannot recover passwords used before tracking began.
History creation and markers share the subject-locked password transaction; rejected/replayed changes
cannot consume recovery factors, alter history, or partially replace a credential. Session revocation
and expired-record pruning preserve history. The per-subject history salt stays encrypted across
deployment-key re-encryption. As in the existing boundary, application-process/key compromise can
expose decrypted authentication material; history markers do not claim to protect against that attacker.
Disabling expiry preserves reuse protection. Existing recovery still requires MFA and revokes sessions.

This amendment describes the source candidate; hosted checks, installation and rendered acceptance
remain separate evidence. It grants no production deployment authority.

## Amendment: administrator authenticator pause (board 07c98c36, 10 November 2026)

The Security Center recovery exemption becomes an administrator "authenticator pause" with an absolute
end chosen in Malaysia time, at least 5 minutes and at most 7 days ahead, and a required reason. It is
single use and applies to exactly two paths: the reset-email completion (as before) and the first
sign-in with an administrator-issued temporary password (`mustChange` with a temporary-password expiry).
Consuming it retires the old authenticator secret and recovery codes and rotates the credential version,
so the person must still change the password and enrol a new authenticator before any session exists;
`assertActiveCredential` continues to require a TOTP secret. MFA therefore remains mandatory; a request
to enter HR without any authenticator is a separate security-policy decision. An administrator can
switch the check back on at any time (the record is deleted; sessions are unaffected). An ended pause
is deleted and audited once as expired when the next locked read, sign-in or reset observes it.
Audit events carry times, actor and the administrator's reason only, never passwords, links or codes.
Temporary-password issuance keeps policy, history, single-use and session revocation unchanged; its
reason becomes optional. Password Policy settings are not changed by either action.

## Amendment: one On/Off Boarding sender name per tenant (board 5a8c382c, 12 November 2026)

This replaces the three business senders of the 29 October 2026 section. On/Off Boarding mail has
one sender. Its internal key stays `noreply`, which queued payloads, the capture trigger and receipts
already accept; earlier `onboarding` and `hr` payloads and retries are normalised to it when sent.
The display name is not a product constant: it is the tenant's own setting, stored in the
operator-owned internal email state as `lifecycleSenderNames[tenantId] = {name, setAt, setBy}`,
keyed by the verified session's tenant and changed only by the enrolled installation email operator
(`identity-email.lifecycle-sender-named`). HR users cannot type a sender name. Without a name the
bound or default connection's own sender name is used. A name is 1–160 characters with no control
characters and no `@ < > "`. Compatibility providers refuse the operation.

Applying a connection to the On/Off Boarding sender binds `noreply` and retires that tenant's earlier
per-name bindings. Until then, an earlier `onboarding` or `hr` binding pointing at a different
connection or version holds delivery as `relayUnavailable`; nothing is sent from another address.
The name is resolved when each message is sent and the durable proof records `senderName` with the
address and relay revision. Sent receipts are unchanged. Inbox notification copies and account
email keep the installation relay's own name and address.

## Amendment: External User sign-in details and Delete account (board 15c75a96, 30 November 2026)

The owner approved editing an External User's username and email and deleting an External login from
Security Center > Users > View/Edit. External means the login's Personnel Profile holds no employment, or the
login has no person (GLOSSARY). Internal users keep the existing account rules.

- Authority: group administrators only, enforced on the page, in `core/account-management.ts` and in the
  database (`app.external_login_admit`, migration 7700). The database locks the login, its person and every
  employment row before the proof, so an employment inserted concurrently is seen and refused. Refused: the
  actor's own login, a login merged away under a master, a deleted login, and any target whose highest role
  ranks the same as or above the actor's (super_admin 3, tenant-wide hr_admin 2, company hr_admin 1, others 0;
  the ranking of the open account-action authority change). Delete also refuses a master that still has merged
  logins, the installation operator's login and the last group administrator. Compatibility providers refuse.
- Rename and email: the username stays canonical (lower case, 3-64 characters, not `service-account-`) and unique
  per organisation through the encrypted login index, locked after the subject lock as invitation acceptance
  does, and no other manual setup may hold it. The email must not be held by another person's live login or by
  a pending or accepted invitation for another person. The credential (username, recovery email) and the
  person's work email change in the same transaction. The password, authenticator secret and recovery codes are
  unchanged; the credential version rotates, so every session, refresh token, challenge and remembered factor
  ends. The corrected address stays verified: recovery still needs the person's own authenticator, so a wrong
  address cannot take the account over. No email is sent automatically.
- Pending Activation: a person with no login and no employment may have the email corrected; an open invitation
  is revoked and replaced by a fresh one to the corrected address with the same role, company and language,
  emailed after the commit.
- Delete is a tombstone, never a row delete: `app_user_deletion` records who, when and why; `archived_at` is set;
  every identity binding is revoked; the login index, credential and every private auth record of the subject
  are deleted (`app.internal_auth_forget`); every role and the AI assistant grant are revoked through their own
  writers and events; the person's open invitations are revoked. The app_user and person rows and every
  reference stay, so history keeps resolving names. A deleted login is never restored (Restore refuses it).
- Reuse: the username, the email and the manual setup's username claim are released. A later account with the
  same username or email is created only through the existing explicit flows; it gets a new subject and a new
  app_user and inherits no grant. Nothing is ever adopted or linked by email.
- Events carry the reason, actor and the before/after username and email, never a password, secret, code or link.

This amendment describes the source candidate. Hosted checks, installation and a rendered staging journey are
separate evidence; it grants no deployment authority.

## First-time login temporary password for Pending Activation accounts — 1 December 2026

Board 179689a3. Some employees never receive the invitation email. A group administrator (Super Admin, or HR Admin
for the whole group: the people who can already set up logins) can now give a Pending Activation person a username and
a temporary password directly, on Security Center > Users > View/Edit, whether or not an invitation was sent.

- Owner: `core/first-login-password.ts`. A person without a login gets one through the existing manual setup
  (`core/manual-identity.ts`, migration 0526), so tenant, person, username and identity proofs are unchanged. While the
  login has never been used, the same section replaces the temporary password and may rename the login.
- The username starts as the Employee ID in lower case when that is a valid username (otherwise the box starts empty
  and says why). It is unique per organisation through the encrypted login index and the manual setup's username
  claim; two organisations may use the same username. It can be changed only while the account is Pending Activation.
- The temporary password follows the saved Password Policy (checked in the browser and authoritatively on the server),
  is valid for 24 hours, 72 hours (default) or 7 days, works once, and must be changed at first sign-in whatever the
  policy's first-change switch says. Replacing it rotates the credential version, so the previous password, every
  challenge and any half-finished first sign-in stop working at once. Lockout and sign-in rate limits apply as to any
  enabled credential. Generate runs in the browser from the same generator the server uses.
- The account stays Pending Activation (encrypted `pendingActivation` on the credential, and
  `app_manual_identity_enrollment.awaiting_first_login_since` in the database) until its first session, which needs the
  forced password change and authenticator enrolment first. That session, in its own transaction, revokes the person's
  open invitations, clears both marks and records `app-user.first-login-activated`.
- Coexistence: whichever first sign-in completes first wins. An invitation accepted first withdraws a never-used
  first-time login in the same transaction (`app.consume_identity_invitation`, migration 7900): the manual identity is
  revoked, its private auth records are deleted, its username is released and the accepting identity is bound to the
  same login id. It refuses when that login carries a grant the invitation does not confer (guard B's rule). Invitation
  acceptance takes the pending login's subject lock before its username and invitation locks, the order sign-in holds,
  so the two cannot both win.
- Authority: group administrators only, never the actor's own login, and only when the login's highest role (for a
  new login, the role it will carry) ranks strictly below the actor's (super_admin 3, group hr_admin 2, company
  hr_admin 1, others 0), enforced on the page, in the owner and in the database (`app.first_login_role_admitted`,
  `app.first_login_password_admit` with the 2106 scope proof and the exclusive Access lock). Other account commands
  (Reset Password, suspend, expiry, reset email, Edit sign-in details) refuse a login that is still pending.
- Secrecy: the password is never an event field, a log line, a URL, a server action result or readable storage. The
  server action returns the organisation code, username and expiry only; the section shows the password once from its
  own state for copying and clears it when closed. Nothing is emailed. Events `app-user.account-first-login-password-set`
  and `-replaced` carry the actor, expiry and username (before and after a rename).
- Not covered: a person with no email address on record (the login keeps a verified recovery address); raise a new
  request for that.

This amendment describes the source candidate. Hosted checks, installation and a rendered staging journey are
separate evidence; it grants no deployment authority.

## Amendment: remembering devices has an On/Off switch; MFA stays mandatory (board fb2641b9, 9 December 2026)

The owner decided on 9 December 2026 that the authenticator code stays required for every account
that signs in. The reporter's request for a master switch that turns the authenticator off is
declined. What ships instead is an On/Off switch for remembering devices under Security Center ›
Password Policy › Authenticator code frequency. It changes only how often the code is asked:

- The tenant policy is `{ enabled, rememberDays }` with `rememberDays` 1–90. On remembers a device
  for up to that many days, as before. Off remembers nothing, so the code is asked at every sign-in.
  The days are kept while off, so switching back on restores them.
- Records saved before the switch, `{ rememberDays: 0..90 }`, are read as off with 30 days when 0,
  and on with n days otherwise. They are not rewritten until an administrator saves; only the new
  shape is written. No migration.
- One helper, `effectiveRememberDays`, gives every consumer the remembered days: 0 when off. The
  login and native replies still carry `rememberDays` only when it is not 0, so the web sign-in form
  and the mobile app are unchanged.
- Every save, an on/off switch included, increments the revision. That invalidates earlier device
  proofs, as `remembered-device-mfa.md` already requires. The audit event payload now includes
  `enabled`.

TOTP enrolment, recovery, the administrator authenticator pause, session policy and password policy
are unchanged.
