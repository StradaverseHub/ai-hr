# With the box ticked, too little notice always means Emergency Leave

Date: 30 December 2026. Status: built on branch `claude/short-notice-emergency-leave-559b2b0e` for review (board 559b2b0e,
approved plan, decisions D1 to D5). No migration. Not installed. This record grants no deployment authority.

It supersedes decision 8 of [The minimum days per application decides which durations a leave type
allows](2026-12-29-leave-minimum-decides-durations.md), and narrows decision 5 of
[Leave reasons by leave type](2026-12-29-leave-reasons-by-type.md) for the applications it converts.

## Context

A leave type can have a minimum advance notice and a box that offers Emergency Leave when the notice is too short. The
employee was asked and had to agree. HR and Super Admin logins were not held to the notice at all, so the same application was
Annual Leave when HR typed it and Emergency Leave when the employee did. A conversion that needed unpaid days asked for a tick
the form never drew, so it could not be sent.

## Decisions

1. **The box decides, not the person.** An application of a leave type with the box ticked whose notice is too short is
   submitted as Emergency Leave, whoever sends it and from wherever: employee, manager, HR, Super Admin, web, mobile app,
   assistant, on behalf, resubmitted (D1). Nobody is asked. A start date that has passed is too little notice (D2). The box is
   now called "When the minimum advance notice is not met, submit as Emergency Leave"; the stored rule
   (`advance_notice_not_met`, `convert_to_emergency`) and its target are unchanged, so nothing is migrated.
2. **It is decided in one place, first.** `submittedLeaveTypeTx` (core/leave.ts) turns the leave type chosen into the leave
   type submitted, before eligibility, dates, documents, durations, balance and approval are read. Those rules are therefore
   Emergency Leave's own, and none of them knows about the conversion. The preview, the submission, each part of a longer
   submission, the refusal of a start date and through them the approval flow, the mobile app and the assistant ask it.
3. **The server decides again when it saves.** What the form believed is not posted and not read. A call with the original
   leave type, or with the agreement of an old page, gives Emergency Leave or a refusal, never the original leave type (D3).
4. **A refusal after the conversion names Emergency Leave.** "Not sent" and the rule's own reason, in one sentence that says
   why it is about a leave type the person did not choose. An unexpected database error is not worded that way.
5. **No active Emergency Leave: refused for everyone, HR too,** with a sentence that names the box. Before, HR passed and
   employees read the ordinary refusal. An administrator keeps passing the notice only where no box is ticked.
6. **The reason belongs to the leave type submitted.** Its Required, Optional or Not shown and its list decide. The web forms
   show that list while the application will be converted; a reason chosen before that Emergency Leave does not offer is no longer
   chosen, and comes back with dates that keep the original type. Callers that type a reason keep it.
7. **Unpaid days are still agreed to (D4).** A conversion into an Emergency Leave without a balance of its own is divided into
   Sick, Annual and Unpaid Leave as when it is chosen directly. The form now draws its two questions for it as well. The
   attachment and the remark of a converted application are kept: the attachment on the first part, the remark on every part.
8. **A waiting application cannot be moved to a date with too little notice while the box is ticked, HR included (D5).** An edit
   never converts, so it is refused. Without the box HR can still move it, and with it HR can still change the rest of an
   application whose start date stays.
9. **The form says it before anything is sent, and holds still.** "Will be submitted as" has the room of its longest message
   from the start; the figures, the approval flow and the submit button follow the leave type it names. While the days are
   counted again the last answer stays, dimmed. What the submission is known to refuse shows no approvers and says so in their
   place. An older open page still shows its question; the answer no longer matters.
10. **What is recorded.** A converted application carries `convertedBy: 'rule'` and the notice given and needed on its submitted
    event. Applications converted before this have `overrideConsentAt`, the time the employee agreed. Both are read; neither
    is rewritten.

## Consequences

- HR can no longer enter a late Annual Leave as Annual Leave where the box is ticked. To record one, HR unticks the box, or
  imports it: importing leave history does not go through these rules and is unchanged.
- Daily Accrual days that were earned and not added yet ([entitlement scheduler](2026-12-29-entitlement-scheduler.md), D5) are asked
  for the leave type the days of the converted application come from: Emergency Leave's own, the one its balance is taken from, or
  Annual and Sick Leave where it is divided. Never for the leave type that was chosen.
- The parts of a divided conversion show the leave types they are charged to, with "Emergency Leave" beside them, as directly
  chosen ones do.
- Dividing Emergency Leave now meets its eligibility rules first. A person it is not open to is refused; the forms already did
  not offer it to them.
- A box whose stored target is another leave type, which older settings allowed, submits as that leave type. It used to be
  divided like Emergency Leave.
- The mobile app asks the two questions of a divided conversion on its review screen only after its own release. Until then such
  an application is refused there with a message.
- The assistant leads a converted application that is divided or needs unpaid days to the leave page, for administrators as well.

## What does not change

How notice is counted, working days or calendar days, and that exactly the days required is enough. Leave types without the box.
How Emergency Leave is balanced and approved. Records already saved.
