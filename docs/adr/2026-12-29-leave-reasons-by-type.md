# Leave reasons by leave type: Required or Optional (board df384f3d)

Date: 29 December 2026. Status: built on branch `claude/leave-reasons-by-type-df384f3d` for review. Migration:
`10930_leave_type_reason` (journal index 14330). Not installed. The approved plan on board item df384f3d (revision 2, D1 to
D7) is the requirement. This record grants no deployment authority. **Amended on 31 December 2026 (revision 3): see the end.**
Not shown is gone, and Optional offers the ticked reasons too; decisions 1, 2, 3 and 5 below are as they were first built.

## Context

[Leave reasons](2026-12-18-leave-reasons.md) gave HR one list for the whole account. The "Required / Optional" choice on
a leave type (`leave_type.employee_remark_required`) was enforced against the Employee Remark box, not against the
Reason, and every leave type offered the whole list. HR asked to choose, for each leave type, whether a reason is asked
and which ones.

## Decisions

1. **One setting with three values.** Application Rules > Application Fields > Reason: Required, Optional, Not shown.
   `employee_remark_required` stays the stored Required flag and `leave_type.reason_shown` (default true) says whether
   the field is drawn; Not shown stores Required as false. `lib/leave-reason-choice.ts` is the only reader of the pair,
   for the settings card, the forms and the services.

2. **The ticks are rows.** `leave_type_reason` (leave type, leave reason, tenant) holds the reasons ticked for a Required
   leave type. Both foreign keys carry the tenant, so a reason or a leave type of another account cannot be ticked; the
   tenant reads it, only an administrator writes it. Ticks are kept, unread, while a type is Optional or Not shown.
   The ticks of a deleted leave type go with it (ON DELETE CASCADE); duplicating one copies them. `core/leave-type-reasons.ts` owns them.

3. **Required needs an active reason.** Saving Required, or changing the ticks, with no active reason ticked is refused.
   A type that was Required before this change has none ticked: it offers every active reason until HR ticks some, and its
   other settings go on saving. The last active reason ticked for a Required type, active or not, cannot be deactivated;
   the message names the leave types.

4. **One lock for both sides.** A leave type's save and a deactivation take the leave configuration lock
   (`core/leave-dependency-lock.ts`) first and read under it. It does not wait: of two administrators at the same moment
   one is told to try again, so the two checks cannot pass each other.

5. **What an application may record** is still decided in one place, `resolveLeaveReasonForApplicationTx`, now by the
   setting of the leave type the employee chose (for Emergency Leave, before it is divided). Since board 559b2b0e an
   application with too little notice is judged by the setting of the leave type it is submitted as
   ([decision 6](2026-12-30-short-notice-is-emergency-leave.md)).

   | Caller | Has the list | Required | Not shown |
   | --- | --- | --- | --- |
   | Web forms: apply, on behalf, edit, resubmit | yes | an offered reason; a remark does not stand in for it | nothing is recorded |
   | Mobile app, assistant, the Leave pack's stored changes, scripts | no | a typed reason or a remark | typed text is recorded as before |

   "Has the list" is set by the server (`lib/leave-reason-form.ts`), never read from the post.

6. **A recorded reason is not judged again.** An edit that stays on its leave type may keep what is recorded, even when
   the reason was renamed, deactivated or unticked since, and keeps it when the field is no longer shown. On another
   leave type the form asks again. Approvals never look at the setting.

7. **Read with what is read already.** Each leave type's reason ids come in the type list's own statement
   (`reasonRule`), and the settings card's list in the Application Rules statement. No screen makes a query more.

8. **An older open page.** The new setting is posted in a field of its own. A page opened before the update posts the old
   Required / Optional field, which is no longer read, so the setting and the ticks stay as stored.

## Consequences

- On the web, a leave type set to Required now asks for a reason where it used to ask for a remark.
- The mobile app needs its own release to follow the list. Until then it works as before.
- Deactivating a reason can be refused for a moment while leave settings or applications are being saved.

## Amendment of 31 December 2026: two settings, and ticks for both (revision 3)

Built on branch `claude/leave-policy-pay-items-d5444f97` for review. Migration: `11140_leave_reason_two_settings` (journal index
14540), data only. Not installed. HR sent revision 2 back: no empty room above the list, ticks for Optional as well, and no Not
shown. The approved plan, revision 3, D1 to D3, is the requirement.

1. **Required or Optional.** Not shown is removed from the card, the forms, the services and the words. `leave_type.reason_shown` is
   neither read nor written; it stays for the previous build and is dropped in a later clean-up. 11140 sets it to true everywhere: a
   type that was Not shown becomes Optional (D2).

2. **The ticks mean the same for both settings.** The form offers the ticked reasons, and every active reason while none of the ticked
   ones is active (D1). `resolveLeaveReasonForApplicationTx` refuses any other id for an Optional type too, and accepts no reason at
   all. Required still cannot be saved with none ticked, and a type that was Required before ticks existed is still left alone.

3. **The last active ticked reason of any leave type is not deactivated** (D3). Otherwise the short list of an Optional type would
   become the whole list from one moment to the next. A type with nothing ticked never stands in the way.

4. **Ticks nobody read do not come into force.** Until now an Optional type kept the ticks of an earlier Required, unread. 11140
   removes them, with a system event for each leave type that names them. The effect of the release is therefore nil for every type that
   was Required or Optional. `scripts/count-leave-reason-settings-df384f3d.sql` counts both kinds before a release.

5. **A page opened before the release** that posts Not shown, or Optional without its list, is refused whole with "This page has
   changed since you opened it". It said something else about Optional than what now happens. The page posts the list with both settings.

6. **The card.** Label, box, one line of text, then the tags, which grow downwards. The empty room that held the tags above the box is
   gone. The line reserves the room of its longer sentence, so ticking the first reason moves nothing.

The mobile app and the assistant are as before: typed text, and a remark still counts when Reason is Required.
