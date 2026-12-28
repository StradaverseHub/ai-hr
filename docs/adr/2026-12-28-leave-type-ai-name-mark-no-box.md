# A leave type's "keep this name from the AI" mark has no box: new types stay protected, a sensitive rename protects

Date: 28 December 2026. Status: built on branch `claude/leave-ai-box-e0a606e2` for review (board e0a606e2, approved
revision 1). No migration. Not installed. This record grants no deployment authority.

## Context

Since AI-native S6b (migration 9500) every leave, claim and pay item type carries a mark, `ai_sensitive`. When it is on,
the AI model is not sent the type's name; it sees a stand-in, and the person still sees the real name in the reply. The
2026-12-14 AI-native rebuild record said a new type "starts as sensitive until an administrator says otherwise", and the
leave type's Basic Information showed the box "Keep this type's name from the AI" (moved under Name by 808b50ea, owner
decision 21 December 2026). The owner asked for the box to be removed from Basic Information.

## Decisions

1. **The box goes, the mark stays.** Basic Information no longer shows the box, its explanation or its card form, and the
   leave type page no longer reads the mark. The column, its default (true), migration 9500 and everything an AI turn reads
   (`core/ai-sensitivity.ts`, `core/harness/disclosure.ts`) are unchanged. Every existing leave type keeps its choice.
2. **New leave types stay protected for good.** `createLeaveType` does not set the mark, so the default applies. Nobody can
   release a new type's name to the AI from a screen any more.
3. **A rename can only raise the mark.** `updateLeaveType` takes no mark input. When the name changes, the stored mark is
   off and the new name (or a stored localized name) matches the frozen word list (`seededLeaveTypeAiSensitive`, the
   rule 9500 used), the type becomes protected in the same update, recorded in the same `leave-type.updated` event. It
   never clears the mark. The word list stays out of `core/harness` on purpose.
4. **A stale post is ignored.** A tab opened before the update may still post `aiSensitivity` / `aiSensitive`; the action
   no longer reads them and the stored mark is kept.
5. **Scope.** Leave types only. The claim type, claim item and pay item boxes, their person-only rule
   (`assertAiMarkChangedByPerson`) and the AI Centre's strict per-company setting are unchanged. The catalogue keys
   `admin.leave.aiSensitiveLabel` and `admin.leave.aiSensitiveHelp` are removed from all six locales.

## What this replaces

For leave types only: the 2026-12-14 sentence "a new type starts as sensitive until an administrator says otherwise"
(an administrator can no longer say otherwise), and 808b50ea's placement of the box under Name.

## Consequences

- The word list knows known words only. A health-related name it does not know, given by renaming an unprotected type,
  stays visible to the AI. New types are not affected.
- Correcting a single type's mark now needs an operator's data change; no screen offers it.
- For a new type the AI can still count and group the leave but does not know what it is called.
- Not confirmed: production marks. If an unprotected type there already has a sensitive name, it should be marked before
  this is installed.
