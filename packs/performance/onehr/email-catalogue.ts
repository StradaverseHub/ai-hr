// GENERATED from OneHR's EMAIL_TPL_KINDS and _email_tpl_default (production app.py): the Performance emails' titles, who
// gets each, the fields the super admin words and OneHR's own words. CSF, system notices and "Your own emails"
// are left out (GO-LIVE.md); the Grade H reminder's words are neutral ones written here. Addresses are invented.
export type EmailCatalogueEntry = {
  key: string; title: string; first: string; who: string; lists: string;
  /** [field, label, ceiling in characters, required] */
  fields: readonly (readonly [string, string, number, boolean])[];
  placeholders: readonly string[]; multiline: readonly string[]; defaults: Readonly<Record<string, string>>;
};

export const EMAIL_CATALOGUE: readonly EmailCatalogueEntry[] = [
 {
  "key": "reminder",
  "title": "Everyone's reminder",
  "first": "Reminder",
  "who": "Everyone with a part waiting on them",
  "lists": "OneHR lists what is waiting on each person and when each part closes, from what is open that day. An HOD's Department review line adds where their line managers stand: one table per department while the line managers' parts are open, or a green 'every line manager has finished' box once they all have.",
  "fields": [
   [
    "subject",
    "Subject",
    200,
    true
   ],
   [
    "heading",
    "Heading",
    120,
    true
   ],
   [
    "greeting",
    "Greeting",
    80,
    true
   ],
   [
    "button",
    "Button",
    40,
    true
   ],
   [
    "opening",
    "Opening",
    500,
    false
   ],
   [
    "sec_f360",
    "360 feedback",
    40,
    true
   ],
   [
    "sec_team",
    "Your team",
    40,
    true
   ],
   [
    "sec_own",
    "Your own review",
    40,
    true
   ],
   [
    "sec_lead",
    "What you lead",
    40,
    true
   ],
   [
    "closing",
    "Closing line",
    300,
    false
   ],
   [
    "footer",
    "Footer",
    500,
    false
   ]
  ],
  "placeholders": [
   "display_name",
   "first_name",
   "full_name",
   "count",
   "things",
   "cycle",
   "closes",
   "days_left",
   "tasks"
  ],
  "multiline": [
   "opening",
   "closing",
   "footer"
  ],
  "defaults": {
   "subject": "{days_left}: {tasks} you need to do in AI+ OneHR",
   "heading": "{count} {things} still waiting on you",
   "greeting": "Hi {display_name},",
   "button": "Continue in AI+ OneHR",
   "opening": "Here's what is still open for you in {cycle}. The first part closes on {closes}. You must finish it before the deadline: once a part closes, it can only be read.",
   "sec_f360": "360 feedback you give",
   "sec_team": "Your team's reviews",
   "sec_own": "Your own check-in",
   "sec_lead": "What you lead",
   "closing": "Your AI agent picks up where you left off. Check your results before you press Save & submit, because a submitted part is final.",
   "footer": "You get this because these parts are open and waiting on you. AI+ OneHR sends at most one reminder a day. Need help? Open Get Help in the account menu at the top right of AI+ OneHR or write to Group People."
  }
 },
 {
  "key": "lp_buceo",
  "title": "Leader progress · BU CEOs",
  "first": "BU CEO progress",
  "who": "BU CEOs: their unit, by department",
  "lists": "OneHR adds the table: each department, the share submitted, how many have and how many not yet.",
  "fields": [
   [
    "subject",
    "Subject",
    200,
    true
   ],
   [
    "heading",
    "Heading",
    120,
    true
   ],
   [
    "greeting",
    "Greeting",
    80,
    true
   ],
   [
    "opening",
    "Opening",
    500,
    false
   ],
   [
    "button",
    "Button",
    40,
    true
   ],
   [
    "closing",
    "Closing line",
    300,
    false
   ],
   [
    "note_head",
    "Note: bold first line",
    200,
    false
   ],
   [
    "note",
    "Note: advice",
    400,
    false
   ]
  ],
  "placeholders": [
   "display_name",
   "first_name",
   "full_name",
   "scope",
   "cycle",
   "as_at",
   "percent",
   "hod_closes",
   "scope_noun"
  ],
  "multiline": [
   "opening",
   "closing",
   "note"
  ],
  "defaults": {
   "subject": "{scope}: where your departments stand in the {cycle} check-in",
   "heading": "Your unit's progress",
   "greeting": "Hi {display_name},",
   "opening": "Here is where {scope} stands in the {cycle} check-in, as at {as_at}. The departments furthest behind come first. A word from you to your HODs now keeps your calibration on time.",
   "button": "Open AI+ OneHR",
   "closing": "Your HODs can see who is still to submit.",
   "note_head": "HODs are still on their Department Reviews, until {hod_closes}.",
   "note": "We recommend you start your BU calibration once every HOD in your {scope_noun} has completed their Department Review."
  }
 },
 {
  "key": "lp_cg",
  "title": "Leader progress · Calibrators",
  "first": "Calibrator progress",
  "who": "Calibrators: their Calibration Group, by department",
  "lists": "OneHR adds the table: each department of their group, the share submitted, how many have and how many not yet.",
  "fields": [
   [
    "subject",
    "Subject",
    200,
    true
   ],
   [
    "heading",
    "Heading",
    120,
    true
   ],
   [
    "greeting",
    "Greeting",
    80,
    true
   ],
   [
    "opening",
    "Opening",
    500,
    false
   ],
   [
    "button",
    "Button",
    40,
    true
   ],
   [
    "closing",
    "Closing line",
    300,
    false
   ],
   [
    "note_head",
    "Note: bold first line",
    200,
    false
   ],
   [
    "note",
    "Note: advice",
    400,
    false
   ]
  ],
  "placeholders": [
   "display_name",
   "first_name",
   "full_name",
   "scope",
   "cycle",
   "as_at",
   "percent",
   "hod_closes",
   "scope_noun"
  ],
  "multiline": [
   "opening",
   "closing",
   "note"
  ],
  "defaults": {
   "subject": "{scope}: where your departments stand in the {cycle} check-in",
   "heading": "Your Calibration Group's progress",
   "greeting": "Hi {display_name},",
   "opening": "Here is where {scope} stands in the {cycle} check-in, as at {as_at}. The departments furthest behind come first. A word from you to their HODs now keeps your calibration on time.",
   "button": "Open AI+ OneHR",
   "closing": "Their HODs can see who is still to submit.",
   "note_head": "HODs are still on their Department Reviews, until {hod_closes}.",
   "note": "We recommend you start your BU calibration once every HOD in your {scope_noun} has completed their Department Review."
  }
 },
 {
  "key": "lp_bgceo",
  "title": "Leader progress · BG CEOs",
  "first": "BG CEO progress",
  "who": "BG CEOs: their group, by business unit",
  "lists": "OneHR adds the table: each business unit, the share submitted, how many have and how many not yet.",
  "fields": [
   [
    "subject",
    "Subject",
    200,
    true
   ],
   [
    "heading",
    "Heading",
    120,
    true
   ],
   [
    "greeting",
    "Greeting",
    80,
    true
   ],
   [
    "opening",
    "Opening",
    500,
    false
   ],
   [
    "button",
    "Button",
    40,
    true
   ],
   [
    "closing",
    "Closing line",
    300,
    false
   ]
  ],
  "placeholders": [
   "display_name",
   "first_name",
   "full_name",
   "scope",
   "cycle",
   "as_at",
   "percent"
  ],
  "multiline": [
   "opening",
   "closing"
  ],
  "defaults": {
   "subject": "{scope}: where your business units stand in the {cycle} check-in",
   "heading": "Your group's progress",
   "greeting": "Hi {display_name},",
   "opening": "Here is where {scope} stands in the {cycle} check-in, as at {as_at}. The business units furthest behind come first.",
   "button": "Open AI+ OneHR",
   "closing": "Your BU CEOs get their own unit's figures by department."
  }
 },
 {
  "key": "lp_hod",
  "title": "Leader progress · HODs",
  "first": "HOD progress",
  "who": "HODs: their department, by line manager's team",
  "lists": "OneHR adds the table: each line manager's team, the share submitted, how many have and how many not yet; up to 10 teams, the rest in one row.",
  "fields": [
   [
    "subject",
    "Subject",
    200,
    true
   ],
   [
    "heading",
    "Heading",
    120,
    true
   ],
   [
    "greeting",
    "Greeting",
    80,
    true
   ],
   [
    "opening",
    "Opening",
    500,
    false
   ],
   [
    "button",
    "Button",
    40,
    true
   ],
   [
    "closing",
    "Closing line",
    300,
    false
   ],
   [
    "note_head",
    "Note: bold first line",
    200,
    false
   ],
   [
    "note",
    "Note: advice",
    400,
    false
   ]
  ],
  "placeholders": [
   "display_name",
   "first_name",
   "full_name",
   "scope",
   "cycle",
   "as_at",
   "percent",
   "lm_closes"
  ],
  "multiline": [
   "opening",
   "closing",
   "note"
  ],
  "defaults": {
   "subject": "{scope}: where your teams stand in the {cycle} check-in",
   "heading": "Your department's progress",
   "greeting": "Hi {display_name},",
   "opening": "Here is where {scope} stands in the {cycle} check-in, as at {as_at}. The teams furthest behind come first. A word from you to their line managers now keeps your Department Review on time.",
   "button": "Open AI+ OneHR",
   "closing": "Open AI+ OneHR to see who is still to submit in your department.",
   "note_head": "Line managers are still reviewing their teams, until {lm_closes}.",
   "note": "We recommend you start your Department Review once every line manager in your department has completed their team review."
  }
 },
 {
  "key": "lp_bgadmin",
  "title": "Leader progress · BG admins",
  "first": "BG admin progress",
  "who": "BG admins: their group, by business unit",
  "lists": "OneHR adds the table: each business unit, the share submitted, how many have and how many not yet.",
  "fields": [
   [
    "subject",
    "Subject",
    200,
    true
   ],
   [
    "heading",
    "Heading",
    120,
    true
   ],
   [
    "greeting",
    "Greeting",
    80,
    true
   ],
   [
    "opening",
    "Opening",
    500,
    false
   ],
   [
    "button",
    "Button",
    40,
    true
   ],
   [
    "closing",
    "Closing line",
    300,
    false
   ]
  ],
  "placeholders": [
   "display_name",
   "first_name",
   "full_name",
   "scope",
   "cycle",
   "as_at",
   "percent"
  ],
  "multiline": [
   "opening",
   "closing"
  ],
  "defaults": {
   "subject": "{scope}: business units' submission status, {as_at}",
   "heading": "Your group's submission status",
   "greeting": "Hi {display_name},",
   "opening": "Here is where {scope} stands in the {cycle} check-in, as at {as_at}. The business units furthest behind come first. This is the same view your BG CEO gets.",
   "button": "Open the admin portal",
   "closing": "Who is still to submit is in the admin portal, under each module's progress."
  }
 },
 {
  "key": "release_lead",
  "title": "Results to leaders",
  "first": "Results to leaders",
  "who": "Line managers, HODs and BU CEOs of the people released",
  "lists": "A count and a link only: no band and no other name is ever in it.",
  "fields": [
   [
    "subject",
    "Subject",
    200,
    true
   ],
   [
    "heading",
    "Heading",
    120,
    true
   ],
   [
    "greeting",
    "Greeting",
    80,
    true
   ],
   [
    "button",
    "Button",
    40,
    true
   ],
   [
    "opening",
    "Opening",
    500,
    true
   ],
   [
    "moved",
    "When the BG CEO moved some of them",
    300,
    false
   ],
   [
    "not_yet",
    "Released to the leaders only",
    300,
    false
   ],
   [
    "both",
    "Released to their people too",
    300,
    false
   ],
   [
    "sub_not_yet",
    "Under the heading, leaders only",
    120,
    false
   ],
   [
    "sub_both",
    "Under the heading, their people too",
    120,
    false
   ],
   [
    "footer",
    "Footer",
    500,
    false
   ]
  ],
  "placeholders": [
   "display_name",
   "first_name",
   "full_name",
   "cycle",
   "count",
   "moved",
   "units"
  ],
  "multiline": [
   "opening",
   "moved",
   "not_yet",
   "both",
   "footer"
  ],
  "defaults": {
   "subject": "Results for {count} of your people are ready in AI+ OneHR",
   "heading": "Your team's {cycle} results are ready",
   "greeting": "Hi {display_name},",
   "button": "See your team's results",
   "opening": "The {cycle} results for {count} of your people are now released to you in AI+ OneHR, with how each band moved through calibration.",
   "moved": "Your BG CEO moved {moved} of them from the bands you calibrated in {units}.",
   "not_yet": "Your people don't see their results yet. Group People will release them to them shortly, so this is your time to prepare each conversation.",
   "both": "They can see their own results now too, so expect them to come to you.",
   "sub_not_yet": "Released to you. Not to them yet.",
   "sub_both": "Released to you and to them.",
   "footer": "You get this because you lead them in AI+ OneHR. Nothing about anyone's result is in this email: sign in to see it."
  }
 },
 {
  "key": "release_person",
  "title": "Results to each person",
  "first": "Results to each person",
  "who": "Everyone whose results are released to them",
  "lists": "{what} is what was released to them. Their result itself is never in it.",
  "fields": [
   [
    "subject",
    "Subject",
    200,
    true
   ],
   [
    "heading",
    "Heading",
    120,
    true
   ],
   [
    "greeting",
    "Greeting",
    80,
    true
   ],
   [
    "button",
    "Button",
    40,
    true
   ],
   [
    "opening",
    "Opening",
    500,
    true
   ],
   [
    "closing",
    "Second paragraph",
    500,
    false
   ],
   [
    "sub",
    "Under the heading",
    120,
    false
   ],
   [
    "footer",
    "Footer",
    500,
    false
   ]
  ],
  "placeholders": [
   "display_name",
   "first_name",
   "full_name",
   "cycle",
   "what"
  ],
  "multiline": [
   "opening",
   "closing",
   "footer"
  ],
  "defaults": {
   "subject": "Your {cycle} results are ready in AI+ OneHR",
   "heading": "Your results are ready",
   "greeting": "Hi {display_name},",
   "button": "See my results",
   "opening": "Your {cycle} results are ready to see in AI+ OneHR: {what}.",
   "closing": "Thank you for the work you put into your check-in. Talk your results through with your line manager: it's the best way to turn them into your plan for next year.",
   "sub": "Sign in to see them.",
   "footer": "Your result itself is never in an email: sign in to see it. Questions? Ask your line manager or write to Group People."
  }
 },
 {
  "key": "redo_notice",
  "title": "Your KPI or competency changed",
  "first": "Something changed",
  "who": "A person whose KPI lines or competencies changed after they started, so they have something to fill in",
  "lists": "OneHR adds the list of what changed: each KPI or competency added, or the competencies swapped, in the person's own items only. A bulk save goes out in waves. It can be switched off at the top of this page.",
  "fields": [
   [
    "subject",
    "Subject",
    200,
    true
   ],
   [
    "heading",
    "Heading",
    120,
    true
   ],
   [
    "greeting",
    "Greeting",
    80,
    true
   ],
   [
    "opening",
    "Opening",
    500,
    true
   ],
   [
    "instruction",
    "What to do",
    500,
    true
   ],
   [
    "button",
    "Button",
    40,
    true
   ],
   [
    "closing",
    "Closing line",
    300,
    false
   ]
  ],
  "placeholders": [
   "display_name",
   "first_name",
   "full_name",
   "cycle"
  ],
  "multiline": [
   "opening",
   "instruction",
   "closing"
  ],
  "defaults": {
   "subject": "Something new to fill in on your {cycle} check-in",
   "heading": "Something changed on your check-in",
   "greeting": "Hi {display_name},",
   "opening": "Group People changed your KPI or competency in the {cycle} check-in, and there is something for you to fill in. This is what changed:",
   "instruction": "Open AI+ OneHR, fill in the new item and submit it. Everything else you have already entered or submitted stays as it is.",
   "button": "Open AI+ OneHR",
   "closing": "If this looks wrong, contact Group People."
  }
 },
 {
  "key": "ready_hod",
  "title": "Ready · HODs",
  "first": "HOD ready",
  "who": "HODs: once for each department when every line manager's team in it has finished",
  "lists": "OneHR adds the department's table: both parts at 100%. The Opening and Button of the window the HOD is in are used: (open) while their Department Review is open, (later) before it opens. The Note's first line is bold.",
  "fields": [
   [
    "subject",
    "Subject",
    200,
    true
   ],
   [
    "heading",
    "Heading",
    120,
    true
   ],
   [
    "greeting",
    "Greeting",
    80,
    true
   ],
   [
    "opening_open",
    "Opening (open)",
    500,
    false
   ],
   [
    "opening_later",
    "Opening (later)",
    500,
    false
   ],
   [
    "note_later",
    "Note (later)",
    300,
    false
   ],
   [
    "button_open",
    "Button (open)",
    40,
    true
   ],
   [
    "button_later",
    "Button (later)",
    40,
    true
   ],
   [
    "closing",
    "Closing line",
    300,
    false
   ]
  ],
  "placeholders": [
   "display_name",
   "first_name",
   "full_name",
   "scope",
   "cycle",
   "as_at",
   "opens",
   "closes"
  ],
  "multiline": [
   "opening_open",
   "opening_later",
   "note_later",
   "closing"
  ],
  "defaults": {
   "subject": "{scope}: every line manager has finished reviewing their team",
   "heading": "Your line managers are done",
   "greeting": "Hi {display_name},",
   "opening_open": "Every line manager in {scope} has finished reviewing their team in the {cycle} check-in. Your Department Review is open, so you can start now. It closes {closes}.",
   "opening_later": "Every line manager in {scope} has finished reviewing their team in the {cycle} check-in. Your Department Review opens on {opens}, and you can start it that day. It closes {closes}.",
   "note_later": "Opens {opens}.\nWe'll remind you that morning.",
   "button_open": "Start your Department Review",
   "button_later": "Open AI+ OneHR",
   "closing": "This note goes once for {scope} this cycle."
  }
 },
 {
  "key": "ready_buceo",
  "title": "Ready · BU CEOs",
  "first": "BU CEO ready",
  "who": "BU CEOs: once for each unit when every HOD in it has submitted their Department Review",
  "lists": "OneHR adds the unit's table: each department, Performance and Potential submitted. The Opening and Button of the window the BU CEO is in are used: (open) while BU calibration is open, (later) before it opens. The Note's first line is bold.",
  "fields": [
   [
    "subject",
    "Subject",
    200,
    true
   ],
   [
    "heading",
    "Heading",
    120,
    true
   ],
   [
    "greeting",
    "Greeting",
    80,
    true
   ],
   [
    "opening_open",
    "Opening (open)",
    500,
    false
   ],
   [
    "opening_later",
    "Opening (later)",
    500,
    false
   ],
   [
    "note_later",
    "Note (later)",
    300,
    false
   ],
   [
    "button_open",
    "Button (open)",
    40,
    true
   ],
   [
    "button_later",
    "Button (later)",
    40,
    true
   ],
   [
    "closing",
    "Closing line",
    300,
    false
   ]
  ],
  "placeholders": [
   "display_name",
   "first_name",
   "full_name",
   "scope",
   "cycle",
   "as_at",
   "opens",
   "closes"
  ],
  "multiline": [
   "opening_open",
   "opening_later",
   "note_later",
   "closing"
  ],
  "defaults": {
   "subject": "{scope}: every HOD has submitted their Department Review",
   "heading": "Your HODs are done",
   "greeting": "Hi {display_name},",
   "opening_open": "Every HOD in {scope} has submitted their Department Review in the {cycle} check-in. Your BU calibration is open, so you can start now. It closes {closes}.",
   "opening_later": "Every HOD in {scope} has submitted their Department Review in the {cycle} check-in. Your BU calibration opens on {opens}, and you can start it that day. It closes {closes}.",
   "note_later": "Opens {opens}.\nWe'll remind you that morning.",
   "button_open": "Start your BU calibration",
   "button_later": "Open AI+ OneHR",
   "closing": "This note goes once for {scope} this cycle."
  }
 },
 {
  "key": "ready_cg",
  "title": "Ready · Calibrators",
  "first": "Calibrator ready",
  "who": "Calibrators: once for each Calibration Group when every HOD in it has submitted their Department Review",
  "lists": "OneHR adds the group's table: each department, Performance and Potential submitted. The Opening and Button of the window the calibrator is in are used: (open) while calibration is open, (later) before it opens. The Note's first line is bold.",
  "fields": [
   [
    "subject",
    "Subject",
    200,
    true
   ],
   [
    "heading",
    "Heading",
    120,
    true
   ],
   [
    "greeting",
    "Greeting",
    80,
    true
   ],
   [
    "opening_open",
    "Opening (open)",
    500,
    false
   ],
   [
    "opening_later",
    "Opening (later)",
    500,
    false
   ],
   [
    "note_later",
    "Note (later)",
    300,
    false
   ],
   [
    "button_open",
    "Button (open)",
    40,
    true
   ],
   [
    "button_later",
    "Button (later)",
    40,
    true
   ],
   [
    "closing",
    "Closing line",
    300,
    false
   ]
  ],
  "placeholders": [
   "display_name",
   "first_name",
   "full_name",
   "scope",
   "cycle",
   "as_at",
   "opens",
   "closes"
  ],
  "multiline": [
   "opening_open",
   "opening_later",
   "note_later",
   "closing"
  ],
  "defaults": {
   "subject": "{scope}: every HOD has submitted their Department Review",
   "heading": "Your HODs are done",
   "greeting": "Hi {display_name},",
   "opening_open": "Every HOD in your Calibration Group, {scope}, has submitted their Department Review in the {cycle} check-in. Your calibration is open, so you can start now. It closes {closes}.",
   "opening_later": "Every HOD in your Calibration Group, {scope}, has submitted their Department Review in the {cycle} check-in. Your calibration opens on {opens}, and you can start it that day. It closes {closes}.",
   "note_later": "Opens {opens}.\nWe'll remind you that morning.",
   "button_open": "Start your calibration",
   "button_later": "Open AI+ OneHR",
   "closing": "This note goes once for {scope} this cycle."
  }
 },
 {
  "key": "tb_round2",
  "title": "Talent Box · PAT updated",
  "first": "PAT updated",
  "who": "The BG CEO of a business group, when Group People pushes a unit's Round 2 to them (and again on Remind)",
  "lists": "OneHR adds the table: each business unit, its PAT forecast to actual and its curve before to after. No name of a person, no band and no count of people is ever in it. {count} is how many units, {due} the lock-by day.",
  "fields": [
   [
    "subject",
    "Subject",
    200,
    true
   ],
   [
    "heading",
    "Heading",
    120,
    true
   ],
   [
    "greeting",
    "Greeting",
    80,
    true
   ],
   [
    "opening",
    "Opening",
    500,
    true
   ],
   [
    "kept",
    "Placements line",
    300,
    true
   ],
   [
    "lockby",
    "Lock-by line",
    300,
    true
   ],
   [
    "button",
    "Button",
    40,
    true
   ],
   [
    "closing",
    "Closing line",
    300,
    false
   ]
  ],
  "placeholders": [
   "display_name",
   "first_name",
   "full_name",
   "cycle",
   "count",
   "due"
  ],
  "multiline": [
   "opening",
   "kept",
   "lockby",
   "closing"
  ],
  "defaults": {
   "subject": "PAT updated for {count} of your business units: {cycle} Talent Box to review",
   "heading": "PAT updated: your Talent Box needs another look",
   "greeting": "Hi {display_name},",
   "opening": "Group People has entered the actual PAT for {count} of your business units, and the performance curve has changed. Your Talent Box is open again for these units only:",
   "kept": "Every placement is kept as you locked it. Look at where each person sits against the new curve, move who you need to, and lock the unit again.",
   "lockby": "Please lock by {due}.",
   "button": "Open my Talent Box",
   "closing": "If this looks wrong, contact Group People."
  }
 },
 {
  "key": "quick_start_open",
  "title": "Your part is open early",
  "first": "Open early",
  "who": "A line manager or BG CEO whose part has opened early because everyone they wait on is done (Quick start)",
  "lists": "{part} names what opened for them and {closes} is the day it still closes: the closing date never moves. Counts only: no name of anyone in their team.",
  "fields": [
   [
    "subject",
    "Subject",
    200,
    true
   ],
   [
    "heading",
    "Heading",
    120,
    true
   ],
   [
    "greeting",
    "Greeting",
    80,
    true
   ],
   [
    "opening",
    "Opening",
    500,
    true
   ],
   [
    "box_label",
    "Label over the box",
    60,
    false
   ],
   [
    "button",
    "Button",
    40,
    true
   ],
   [
    "note",
    "Note under the button",
    300,
    false
   ],
   [
    "sub",
    "Under the heading",
    120,
    false
   ],
   [
    "footer",
    "Footer",
    500,
    false
   ]
  ],
  "placeholders": [
   "display_name",
   "first_name",
   "full_name",
   "cycle",
   "part",
   "what",
   "done",
   "opens",
   "closes"
  ],
  "multiline": [
   "opening",
   "note",
   "footer"
  ],
  "defaults": {
   "subject": "Your {part} is open early",
   "heading": "Your team is done early",
   "greeting": "Hi {display_name},",
   "opening": "{done}, so your {part} is open now, ahead of {opens}.",
   "box_label": "Open now",
   "button": "Start your {part}",
   "note": "Each part opens on its own: the others follow when everyone you wait on has finished those too.",
   "sub": "Open early, for you only",
   "footer": "Sent once by AI+ OneHR for Group People."
  }
 },
 {
  "key": "kpi27_review",
  "title": "Set your team's 2027 KPIs and plans",
  "first": "The window opens",
  "who": "A line manager with direct reports taking part in a 2027 Early Year, when the line managers' window opens",
  "lists": "{count} and {people} say how many direct reports, {star_words} how many of them also need a 70-20-10 (a count, never who), {opens} and {closes} the window. Counts only: no name of anyone in the team, no talent status.",
  "fields": [
   [
    "subject",
    "Subject",
    200,
    true
   ],
   [
    "heading",
    "Heading",
    120,
    true
   ],
   [
    "greeting",
    "Greeting",
    80,
    true
   ],
   [
    "opening",
    "Opening",
    500,
    true
   ],
   [
    "steps",
    "What to do",
    500,
    true
   ],
   [
    "done",
    "What Done does",
    500,
    true
   ],
   [
    "button",
    "Button",
    40,
    true
   ],
   [
    "sub",
    "Under the heading",
    120,
    false
   ],
   [
    "footer",
    "Footer",
    500,
    false
   ]
  ],
  "placeholders": [
   "display_name",
   "first_name",
   "full_name",
   "cycle",
   "year",
   "last_year",
   "count",
   "people",
   "star_words",
   "opens",
   "closes"
  ],
  "multiline": [
   "opening",
   "steps",
   "done",
   "footer"
  ],
  "defaults": {
   "subject": "Set your team's {year} KPIs and development plans by {closes}",
   "heading": "Your team's {year} KPIs and plans",
   "greeting": "Hi {display_name},",
   "opening": "The {year} Early Year is open.",
   "steps": "For each of your {people}, set their {year} KPIs (we've started them from their {last_year} KPIs), then their development plan.{star_words}",
   "done": "When you press Done for someone, their KPIs are final and they get their {last_year}/{year} report card.",
   "button": "Open AI+ OneHR",
   "sub": "Window: {opens} to {closes}",
   "footer": "Sent once by AI+ OneHR for Group People."
  }
 },
 {
  "key": "kpi27_done",
  "title": "Your 2026/27 report card is ready",
  "first": "Report card ready",
  "who": "The person whose line manager pressed Done (one email, the line manager on copy)",
  "lists": "{count} and {kpis} say how many KPIs are final. Never a figure, a remark, a rating or the talent status: they are on the card.",
  "fields": [
   [
    "subject",
    "Subject",
    200,
    true
   ],
   [
    "heading",
    "Heading",
    120,
    true
   ],
   [
    "greeting",
    "Greeting",
    80,
    true
   ],
   [
    "opening",
    "Opening",
    500,
    true
   ],
   [
    "final",
    "Your KPIs are final",
    300,
    true
   ],
   [
    "card",
    "Where the card is",
    500,
    true
   ],
   [
    "button",
    "Button",
    40,
    true
   ],
   [
    "sub",
    "Under the heading",
    120,
    false
   ],
   [
    "footer",
    "Footer",
    500,
    false
   ]
  ],
  "placeholders": [
   "person_first",
   "manager_first",
   "person",
   "manager",
   "cycle",
   "year",
   "last_year",
   "count",
   "kpis"
  ],
  "multiline": [
   "opening",
   "final",
   "card",
   "footer"
  ],
  "defaults": {
   "subject": "Your {last_year}/{year} report card is ready",
   "heading": "Your {last_year}/{year} report card",
   "greeting": "Hi {person_first},",
   "opening": "{manager} has set your {year} KPIs and development plan.",
   "final": "Your {kpis} final.",
   "card": "Your {last_year}/{year} report card is in Your history on your dashboard: your {last_year} recap, your {year} KPIs and {manager_first}'s remark for the year.",
   "button": "Open my report card",
   "sub": "A copy goes to {manager}",
   "footer": "Sent once by AI+ OneHR for Group People."
  }
 },
 {
  "key": "late_pass_reminder",
  "title": "Late pass · daily reminder",
  "first": "Late pass reminder",
  "who": "A person holding a late pass, each day until they finish the part or the pass ends",
  "lists": "OneHR adds a box for each late pass still open for them: the part and when their extra time ends. {until} is the earliest of those times. Nothing goes the day a pass is given, or once it is used, ended or expired. It can be switched off at the top of this page.",
  "fields": [
   [
    "subject",
    "Subject",
    200,
    true
   ],
   [
    "heading",
    "Heading",
    120,
    true
   ],
   [
    "greeting",
    "Greeting",
    80,
    true
   ],
   [
    "opening",
    "Opening",
    500,
    true
   ],
   [
    "instruction",
    "What to do",
    500,
    true
   ],
   [
    "button",
    "Button",
    40,
    true
   ],
   [
    "closing",
    "Closing line",
    300,
    false
   ]
  ],
  "placeholders": [
   "display_name",
   "first_name",
   "full_name",
   "cycle",
   "until"
  ],
  "multiline": [
   "opening",
   "instruction",
   "closing"
  ],
  "defaults": {
   "subject": "Reminder: your extra time ends {until}",
   "heading": "You still have something to finish",
   "greeting": "Hi {display_name},",
   "opening": "Group People gave you more time to finish your {cycle} work. This is still open for you:",
   "instruction": "Open AI+ OneHR and finish it before your extra time ends. Once you submit or lock it, these reminders stop.",
   "button": "Open AI+ OneHR",
   "closing": "If this looks wrong, contact Group People."
  }
 },
 {
  "key": "kpi27_imported",
  "title": "Your 2027 KPIs are final (imported)",
  "first": "KPIs imported",
  "who": "The person whose 2027 KPIs the super admin's KPI import made final (one email, the line manager on copy)",
  "lists": "{person} and {manager} are their official names. Never a figure, a KPI name or the file's name.",
  "fields": [
   [
    "subject",
    "Subject",
    200,
    true
   ],
   [
    "heading",
    "Heading",
    120,
    true
   ],
   [
    "greeting",
    "Greeting",
    80,
    true
   ],
   [
    "opening",
    "Opening",
    500,
    true
   ],
   [
    "manager_line",
    "To the line manager",
    300,
    true
   ],
   [
    "button",
    "Button",
    40,
    true
   ],
   [
    "sub",
    "Under the heading",
    120,
    false
   ],
   [
    "footer",
    "Footer",
    500,
    false
   ]
  ],
  "placeholders": [
   "person_first",
   "manager_first",
   "person",
   "manager",
   "cycle",
   "year"
  ],
  "multiline": [
   "opening",
   "manager_line",
   "footer"
  ],
  "defaults": {
   "subject": "Your {year} KPIs are final",
   "heading": "Your {year} KPIs are final",
   "greeting": "Dear {person_first},",
   "opening": "Group People has set your {year} KPIs and they are final. You can read them on your AI+ OneHR dashboard. Your line manager has a copy of this email.",
   "manager_line": "To your line manager: there is no KPI check-in to do for {person} this round.",
   "button": "Open AI+ OneHR",
   "sub": "A copy goes to {manager}",
   "footer": "Sent once by AI+ OneHR for Group People."
  }
 },
 {
  "key": "idp27_ck_open",
  "title": "IDP check-in · your window is open",
  "first": "Window opens",
  "who": "A person with a saved development plan, from 08:30 on the day a check-in window opens (once a quarter, only if the plan asks something that quarter)",
  "lists": "{quarter} is Q1 to Q4, {opens} and {due} the window's own dates (the ones set on Cycle › Calendar). Never a remark, a status or anyone else's name.",
  "fields": [
   [
    "subject",
    "Subject",
    200,
    true
   ],
   [
    "heading",
    "Heading",
    120,
    true
   ],
   [
    "greeting",
    "Greeting",
    80,
    true
   ],
   [
    "opening",
    "Opening",
    500,
    true
   ],
   [
    "steps",
    "What to do",
    500,
    true
   ],
   [
    "button",
    "Button",
    40,
    true
   ],
   [
    "sub",
    "Under the heading",
    120,
    false
   ],
   [
    "footer",
    "Footer",
    500,
    false
   ]
  ],
  "placeholders": [
   "display_name",
   "person_first",
   "person",
   "quarter",
   "year",
   "opens",
   "due",
   "cycle"
  ],
  "multiline": [
   "opening",
   "steps",
   "footer"
  ],
  "defaults": {
   "subject": "Your {quarter} development plan check-in is open",
   "heading": "Your {quarter} check-in is open",
   "greeting": "Dear {display_name},",
   "opening": "Your {quarter} check-in on your development plan is open from today until {due}.",
   "steps": "For each item your line manager set, pick where it stands and add a short note. AI+ can guide you through it. Once you submit, your line manager sees it.",
   "button": "Open check-in",
   "sub": "Development plan · due {due}",
   "footer": "You get this because your line manager set a development plan for you this year."
  }
 },
 {
  "key": "idp27_ck_remind7",
  "title": "IDP check-in · one week left",
  "first": "One week left",
  "who": "A person who has not submitted, from 08:30 seven days before the check-in is due",
  "lists": "{quarter} is Q1 to Q4, {due} the day it is due. Nothing goes to someone who has submitted by then. Never a remark, a status or a name.",
  "fields": [
   [
    "subject",
    "Subject",
    200,
    true
   ],
   [
    "heading",
    "Heading",
    120,
    true
   ],
   [
    "greeting",
    "Greeting",
    80,
    true
   ],
   [
    "opening",
    "Opening",
    500,
    true
   ],
   [
    "steps",
    "What to do",
    500,
    true
   ],
   [
    "button",
    "Button",
    40,
    true
   ],
   [
    "sub",
    "Under the heading",
    120,
    false
   ],
   [
    "footer",
    "Footer",
    500,
    false
   ]
  ],
  "placeholders": [
   "display_name",
   "person_first",
   "person",
   "quarter",
   "year",
   "opens",
   "due",
   "cycle"
  ],
  "multiline": [
   "opening",
   "steps",
   "footer"
  ],
  "defaults": {
   "subject": "One week left: your {quarter} check-in",
   "heading": "One week left",
   "greeting": "Dear {display_name},",
   "opening": "Your {quarter} check-in on your development plan is due on {due}, and it isn't submitted yet.",
   "steps": "It takes a few minutes: where each item stands, and a short note.",
   "button": "Open check-in",
   "sub": "{quarter} development plan check-in · due {due}",
   "footer": "You get this because your {quarter} check-in isn't submitted yet."
  }
 },
 {
  "key": "idp27_ck_due",
  "title": "IDP check-in · due today",
  "first": "Due today",
  "who": "A person who has not submitted, from 08:30 on the day the check-in is due",
  "lists": "{quarter} is Q1 to Q4, {due} today's date; {after} says when it opens next. Nothing goes to someone who has submitted by then. Never a remark, a status or a name.",
  "fields": [
   [
    "subject",
    "Subject",
    200,
    true
   ],
   [
    "heading",
    "Heading",
    120,
    true
   ],
   [
    "greeting",
    "Greeting",
    80,
    true
   ],
   [
    "opening",
    "Opening",
    500,
    true
   ],
   [
    "button",
    "Button",
    40,
    true
   ],
   [
    "sub",
    "Under the heading",
    120,
    false
   ],
   [
    "footer",
    "Footer",
    500,
    false
   ]
  ],
  "placeholders": [
   "display_name",
   "person_first",
   "person",
   "quarter",
   "year",
   "opens",
   "due",
   "cycle",
   "after"
  ],
  "multiline": [
   "opening",
   "footer"
  ],
  "defaults": {
   "subject": "Your {quarter} check-in is due today",
   "heading": "Due today",
   "greeting": "Dear {display_name},",
   "opening": "Your {quarter} check-in on your development plan is due today, {due}. {after}",
   "button": "Open check-in",
   "sub": "{quarter} development plan check-in · {due}",
   "footer": "You get this because your {quarter} check-in isn't submitted yet."
  }
 },
 {
  "key": "idp27_ck_card",
  "title": "IDP check-in · submitted",
  "first": "Check-in submitted",
  "who": "The person who submitted a check-in (one email, their line manager on copy)",
  "lists": "{summary} says how many items and how many are at each status, and {manager} is the line manager's official name. Counts only: never a remark or what the person wrote.",
  "fields": [
   [
    "subject",
    "Subject",
    200,
    true
   ],
   [
    "heading",
    "Heading",
    120,
    true
   ],
   [
    "greeting",
    "Greeting",
    80,
    true
   ],
   [
    "opening",
    "Opening",
    500,
    true
   ],
   [
    "copy",
    "Where it goes",
    500,
    true
   ],
   [
    "button",
    "Button",
    40,
    true
   ],
   [
    "sub",
    "Under the heading",
    120,
    false
   ],
   [
    "footer",
    "Footer",
    500,
    false
   ]
  ],
  "placeholders": [
   "person_first",
   "person",
   "manager",
   "manager_first",
   "quarter",
   "year",
   "submitted",
   "count",
   "summary",
   "manager_line",
   "copy_to",
   "cycle"
  ],
  "multiline": [
   "opening",
   "copy",
   "footer"
  ],
  "defaults": {
   "subject": "Your {quarter} check-in is in",
   "heading": "{quarter} check-in submitted",
   "greeting": "Dear {person_first},",
   "opening": "Your {quarter} check-in is in: {summary}.",
   "copy": "{manager_line} You'll find it on your report card.",
   "button": "Open card",
   "sub": "Development plan · {submitted}",
   "footer": "{copy_to}Your notes stay in AI+ OneHR."
  }
 },
 {
  "key": "idp27_ck_missed",
  "title": "IDP check-in · missed in your team",
  "first": "Check-ins missed",
  "who": "A line manager, from 08:30 the day after a check-in closed, once a quarter, if someone in their own team did not submit",
  "lists": "{count} says how many of their own people did not submit; the people are listed under the opening by name. Names only: no remark, status or talent word, and nobody outside their own team.",
  "fields": [
   [
    "subject",
    "Subject",
    200,
    true
   ],
   [
    "heading",
    "Heading",
    120,
    true
   ],
   [
    "greeting",
    "Greeting",
    80,
    true
   ],
   [
    "opening",
    "Opening",
    500,
    true
   ],
   [
    "closing",
    "After the names",
    500,
    true
   ],
   [
    "button",
    "Button",
    40,
    true
   ],
   [
    "sub",
    "Under the heading",
    120,
    false
   ],
   [
    "footer",
    "Footer",
    500,
    false
   ]
  ],
  "placeholders": [
   "display_name",
   "manager_first",
   "quarter",
   "year",
   "count",
   "check_ins",
   "closed",
   "who_line",
   "next_line",
   "cycle"
  ],
  "multiline": [
   "opening",
   "closing",
   "footer"
  ],
  "defaults": {
   "subject": "{quarter} check-ins not submitted: {count} in your team",
   "heading": "{count} {quarter} {check_ins} missed",
   "greeting": "Dear {display_name},",
   "opening": "The {quarter} development plan check-in closed on {closed}. {who_line}",
   "closing": "Their plans stay as you set them. {next_line}",
   "button": "Open team",
   "sub": "Development plan · closed {closed}",
   "footer": "You get this as their line manager."
  }
 },
 // Added by hand: live OneHR words this notice in code (`_notify_joiners`), not in EMAIL_TPL_KINDS.
 {
  "key": "admin_joiners",
  "title": "New joiners to set up",
  "first": "New joiners",
  "who": "Each admin of the business group or units the joiners came into, at their notification addresses, once per add or import. Not the admin who added them.",
  "lists": "{joiners} reads like 2 new joiners; {who} reads Someone new, or how many people; {group} is the business group. No joiner is named.",
  "fields": [
   [
    "subject",
    "Subject",
    200,
    true
   ],
   [
    "heading",
    "Heading",
    120,
    true
   ],
   [
    "greeting",
    "Greeting",
    80,
    true
   ],
   [
    "opening",
    "Opening",
    500,
    true
   ],
   [
    "button",
    "Button",
    40,
    true
   ],
   [
    "sub",
    "Under the heading",
    120,
    false
   ],
   [
    "footer",
    "Footer",
    300,
    false
   ]
  ],
  "placeholders": [
   "display_name",
   "joiners",
   "who",
   "group"
  ],
  "multiline": [
   "opening"
  ],
  "defaults": {
   "subject": "{joiners} to set up in {group}",
   "heading": "{joiners} to set up",
   "greeting": "Hi {display_name},",
   "opening": "{who} came into {group} and may still need a line manager, their job, their KPI lines and their competencies.",
   "button": "Open New joiners",
   "sub": "",
   "footer": "You get this because this address is on an AI+ OneHR admin account's notification emails. The super admin changes them in AI+ OneHR."
  }
 },
 {
  "key": "gradeh_reminder",
  "title": "Grade H · staff reminder",
  "first": "Grade H reminder",
  "who": "A Grade H staff member with KPI achievement to enter or an appraisal to acknowledge",
  "lists": "OneHR sends a link only, never a result. Someone also due Everyone's reminder that day gets their Grade H item inside it instead. A submitted appraisal can still be acknowledged, and is still reminded, after its unit is signed off or released; KPI achievement stops at the release. The language is the one on the Grade H list, and Bahasa Malaysia when none is recorded there.",
  "fields": [
   [
    "subject",
    "Subject",
    200,
    true
   ],
   [
    "subject_ack",
    "Subject, to acknowledge",
    200,
    true
   ],
   [
    "heading",
    "Heading",
    120,
    true
   ],
   [
    "sub",
    "Under the heading",
    120,
    false
   ],
   [
    "sub_ack",
    "Under the heading, to acknowledge",
    120,
    false
   ],
   [
    "greeting",
    "Greeting",
    80,
    true
   ],
   [
    "opening",
    "Opening",
    500,
    true
   ],
   [
    "opening_ack",
    "Opening, to acknowledge",
    500,
    true
   ],
   [
    "deemed_ack",
    "Note when it counts by itself",
    300,
    false
   ],
   [
    "button",
    "Button",
    40,
    true
   ],
   [
    "footer",
    "Footer",
    500,
    false
   ],
   [
    "subject_bm",
    "Subject (Bahasa Malaysia)",
    200,
    true
   ],
   [
    "subject_ack_bm",
    "Subject, to acknowledge (Bahasa Malaysia)",
    200,
    true
   ],
   [
    "heading_bm",
    "Heading (Bahasa Malaysia)",
    120,
    true
   ],
   [
    "sub_bm",
    "Under the heading (Bahasa Malaysia)",
    120,
    false
   ],
   [
    "sub_ack_bm",
    "Under the heading, to acknowledge (Bahasa Malaysia)",
    120,
    false
   ],
   [
    "greeting_bm",
    "Greeting (Bahasa Malaysia)",
    80,
    true
   ],
   [
    "opening_bm",
    "Opening (Bahasa Malaysia)",
    500,
    true
   ],
   [
    "opening_ack_bm",
    "Opening, to acknowledge (Bahasa Malaysia)",
    500,
    true
   ],
   [
    "deemed_ack_bm",
    "Note when it counts by itself (Bahasa Malaysia)",
    300,
    false
   ],
   [
    "button_bm",
    "Button (Bahasa Malaysia)",
    40,
    true
   ],
   [
    "footer_bm",
    "Footer (Bahasa Malaysia)",
    500,
    false
   ]
  ],
  "placeholders": [
   "display_name",
   "first_name",
   "full_name",
   "cycle",
   "closes",
   "closes_at",
   "deemed_at"
  ],
  "multiline": [
   "opening",
   "opening_ack",
   "deemed_ack",
   "opening_bm",
   "opening_ack_bm",
   "deemed_ack_bm"
  ],
  "defaults": {
   "subject": "{cycle}: please enter your KPI achievement by {closes}",
   "subject_ack": "{cycle}: please read and acknowledge your appraisal by {closes}",
   "heading": "Your appraisal is waiting for you",
   "sub": "Open until {closes_at}",
   "sub_ack": "Please acknowledge by {closes_at}",
   "greeting": "Hi {display_name},",
   "opening": "Please enter what you achieved on each of your KPIs. Your line manager rates your year after you send it.",
   "opening_ack": "Your line manager has completed your appraisal. Please read it, then acknowledge it in AI+ OneHR.",
   "deemed_ack": "If you do nothing, your appraisal counts as acknowledged on {deemed_at}.",
   "button": "Open my appraisal",
   "footer": "Need help? Please ask your line manager or Group People.",
   "subject_bm": "{cycle}: sila isi pencapaian KPI anda sebelum {closes}",
   "subject_ack_bm": "{cycle}: sila baca dan akui penilaian anda sebelum {closes}",
   "heading_bm": "Penilaian anda sedang menunggu",
   "sub_bm": "Dibuka sehingga {closes_at}",
   "sub_ack_bm": "Sila akui sebelum {closes_at}",
   "greeting_bm": "Salam {display_name},",
   "opening_bm": "Sila isi pencapaian bagi setiap KPI anda. Pengurus anda akan menilai prestasi anda selepas anda menghantarnya.",
   "opening_ack_bm": "Pengurus anda telah melengkapkan penilaian anda. Sila baca, kemudian akui penilaian itu di AI+ OneHR.",
   "deemed_ack_bm": "Jika tiada tindakan diambil, penilaian anda dikira sebagai diakui pada {deemed_at}.",
   "button_bm": "Buka penilaian saya",
   "footer_bm": "Perlukan bantuan? Sila hubungi pengurus anda atau Group People."
  }
 },
 {
  "key": "gradeh_lp_hod",
  "title": "Grade H · progress for HODs",
  "first": "Grade H HOD progress",
  "who": "Grade H HODs who have not submitted both stages: the day their calibration opens, 3 days before it closes and on its last day",
  "lists": "OneHR adds the table: each line manager's team, how many people, how many appraisals are submitted and acknowledged, then where Potential and Performance stand. Counts only, never a name of anyone in a team.",
  "fields": [
   [
    "subject",
    "Subject",
    200,
    true
   ],
   [
    "heading",
    "Heading",
    120,
    true
   ],
   [
    "greeting",
    "Greeting",
    80,
    true
   ],
   [
    "opening",
    "Opening",
    500,
    false
   ],
   [
    "button",
    "Button",
    40,
    true
   ],
   [
    "closing",
    "Closing line",
    300,
    false
   ]
  ],
  "placeholders": [
   "display_name",
   "first_name",
   "full_name",
   "cycle",
   "scope",
   "closes",
   "days_left",
   "people",
   "acknowledged"
  ],
  "multiline": [
   "opening",
   "closing"
  ],
  "defaults": {
   "subject": "Grade H calibration: {days_left} · {acknowledged} of {people} acknowledged",
   "heading": "Your Grade H calibration closes on {closes}",
   "greeting": "Hi {display_name},",
   "opening": "Here is where your Grade H people stand in {scope}, in the {cycle} check-in.",
   "button": "Continue your Grade H calibration",
   "closing": "Open AI+ OneHR to see who is still to acknowledge, give a band to anyone with no line manager rating, and submit once the spread fits the curve."
  }
 },
 {
  "key": "gradeh_lp_buceo",
  "title": "Grade H · progress for BU CEOs",
  "first": "Grade H BU CEO progress",
  "who": "BU CEOs of a Grade H unit not yet signed off: the day their sign-off opens, 3 days before it closes and on its last day",
  "lists": "OneHR adds the table: each department, how many people, how many have been through the HOD stage (both stages submitted), and when sign-off closes. Counts only, never a name.",
  "fields": [
   [
    "subject",
    "Subject",
    200,
    true
   ],
   [
    "heading",
    "Heading",
    120,
    true
   ],
   [
    "greeting",
    "Greeting",
    80,
    true
   ],
   [
    "opening",
    "Opening",
    500,
    false
   ],
   [
    "button",
    "Button",
    40,
    true
   ],
   [
    "closing",
    "Closing line",
    300,
    false
   ]
  ],
  "placeholders": [
   "display_name",
   "first_name",
   "full_name",
   "cycle",
   "scope",
   "closes",
   "days_left",
   "people",
   "finished"
  ],
  "multiline": [
   "opening",
   "closing"
  ],
  "defaults": {
   "subject": "Grade H sign-off: {days_left} · {finished} of {people} people through the HOD stage",
   "heading": "Your Grade H sign-off closes on {closes}",
   "greeting": "Hi {display_name},",
   "opening": "Here is where the Grade H people in {scope} stand in the {cycle} check-in: how many each department's HOD has finished.",
   "button": "Continue your Grade H sign-off",
   "closing": "Open AI+ OneHR to see each department and to sign off."
  }
 }
];
