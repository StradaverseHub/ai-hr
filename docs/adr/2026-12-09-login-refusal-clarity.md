# Clearer sign-in refusals without username probing (board 9a318f96)

Date: 9 December 2026. Status: built on branch `claude/login-clarity-9a318f96`, no migration, not installed. The approved
plan on item 9a318f96 is the requirement. This record grants no deployment authority.

## Context

Embedded HR sign-in ([ADR-0117](0117-embedded-hr-authentication.md)) refused every failure with one message: "The
organization, username or password is incorrect, or this account is unavailable." It covered a wrong Organization
Code, an unknown username, a wrong password, a suspended, expired or locked account, and an expired or used first-time
password. The request asked for separate "username incorrect" and "password incorrect" messages, and also asked that
the page must not reveal which usernames exist. Those two asks conflict. The plan resolved the conflict as below.

## Decisions

1. **Unknown username and wrong password stay one refusal.** Both are `invalidLogin`: "The username or password is
   incorrect." Both paths keep the same password-hash work (the dummy hash), the same audit event and the same rate
   limits. A malformed login is the same refusal.
2. **Reasons only for the holder of the correct password.** `accountUnavailable` (suspended, expired, not yet enabled,
   or locked by the Security Center lockout) and `temporaryExpired` (first-time password expired or already used) are
   raised only after the password matched. Someone guessing learns nothing new. The audit event and lockout counting
   are unchanged.
3. **An Organization Code's existence is not a secret.** The code is given to every employee. `POST
   /login/api/organization` answers `{known}` only, at a 250 ms floor either way. It has its own limits (per source
   per 15 minutes, per installation per minute) on top of the route's source budget. It never authenticates:
   `startLogin` resolves the organization again from the username and password. If the check fails, sign-in still
   continues.
4. **Password rules are shown only once the person is identified.** The rules come from the effective Password
   Policy, or the legacy contract when none is saved. They are returned on the `password` challenge reply (after the
   password matched, and after MFA when an authenticator exists), by `POST /login/api/reset-rules` for a valid recovery
   link (read only, not consumed), and by the invitation page for the invitation's organisation. The live checklist and
   the server check share one rule owner (`passwordRuleResults` in `lib/password-policy.ts`). The server still decides.
   Only the server can check history, and a reuse is now said as `historyReused`.
5. **Installed mobile apps keep the codes they know.** The app shows an unknown code as "unavailable". Until it maps
   the new codes, native requests receive `invalidLogin` for `accountUnavailable` and `temporaryExpired`, and
   `passwordPolicy` for `historyReused`.
6. **Remembering the code is the browser's choice.** "Remember Organization Code on this browser" is ticked by
   default, which keeps the previous behaviour. Unticked, sign-in removes any saved code; "Forget this code" removes it
   at once. Only the code is stored. A remembered code skips the Organization Code step, and an explicit link still
   wins. The tickbox says that only the code is kept and to untick it on a shared computer. The sign-in step shows
   "Organization: <code>" with Change.
7. **Screens follow the approved mockups.** The rules box sits under the new password with its source ("Set by your
   organisation in Security Center"); "Passwords match" sits under the confirmation; while Continue waits, a line under
   it says why. "Forgot password?" sits inside the username-or-password refusal only.

## Consequences

- An attacker who holds a correct password learns whether the account is suspended, locked or expired. Holding the
  password is already the stronger position, and the person needs the reason to contact HR.
- An attacker can learn which Organization Codes exist, within the check's limits. Choose a different Organization Code
  design if codes ever need to be secret.
- The mobile app needs a follow-up to show the new messages; until then it shows the previous generic text.
