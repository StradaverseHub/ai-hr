// OneHR CSF port, C4b piece 7: the CSF emails' kinds and templates. The kind registry (the nine kinds of source_module_review plus the pending one, their
// placeholder lists, TPL_FIELDS, OneHR's own words TPL_DEFAULT, the CSF rows of the platform's EMAIL_TPL_KINDS), the template word lookup every CSF send goes through
// (the platform email_tpl_words and what it calls, restricted to CSF keys: a non-CSF key is a NameError here, the other emails are not this pack's), _tpl_fill,
// _csf_email_shown, email_when (the "when it goes" text on Cycle > Emails) and email_sample (the example mail an admin sees).
// Source: OneHR @ rev-b. Parity oracle: scripts/onehr-parity/csf/csf_c4b7.py (fixtures/csf-c4b7-rev-b.json).
// Sending is NOT here: nothing in this file queues or sends mail; buildMail (csf-review-notify.ts) and queueMail stay where piece 1 put them. The copy mail's body
// (build_copy_mail), the pending mail and the BG mails are piece 8; email_sample reaches the copy body through the `buildCopyMail` seam.
import { MONTH_NAMES, dshort } from "./csf-checkin-pure";
import { type ReviewPlatform, buildMail } from "./csf-review-notify";
import { type Dict, PyDate, PyError, isDict, truthy } from "./csf-py";

// GENERATED from the oracle's `consts` op (S source_module_review 1449-1640 and the CSF rows of EMAIL_TPL_KINDS in the platform @ rev-b; the two signing reminder kinds are left out until source_module_commit_mail is ported); the replay compares every value with the fixture.
export const IN_REVIEW_KIND = "csf_in_review";
export const DATES_KIND = "csf_dates";
export const SIGNOFF_READY_KIND = "csf_signoff_ready";
export const BG_BACK_KIND = "csf_bg_sent_back";
export const PLAN_CHANGED_KIND = "csf_plan_changed";
export const COPY_KIND = "csf_copy";
export const COMMIT_COPY_KIND = "csf_commit_copy";
export const COMMIT_READY_KIND = "csf_commit_ready";
export const COMMIT_RESIGN_KIND = "csf_commit_resign";
export const PENDING_KIND = "csf_pending";
export const PENDING_SETTING = "csf_pending_email_on";
export const PENDING_LAST_KEY = "csf_pending_last";

/** The placeholder names each kind's template may use (S's *_PLACEHOLDERS). */
export const PLACEHOLDERS: Record<string, readonly string[]> = {
  "BB_PLACEHOLDERS": [
    "display_name",
    "first_name",
    "full_name",
    "unit",
    "month",
    "kpis"
  ],
  "CC_PLACEHOLDERS": [
    "display_name",
    "first_name",
    "full_name",
    "what",
    "unit",
    "group",
    "fy",
    "units",
    "signers",
    "replaces"
  ],
  "CH_PLACEHOLDERS": [
    "display_name",
    "first_name",
    "full_name",
    "unit",
    "fy",
    "item",
    "change"
  ],
  "CP_PLACEHOLDERS": [
    "unit",
    "group",
    "month",
    "fy",
    "score",
    "status",
    "approved_on"
  ],
  "CR_PLACEHOLDERS": [
    "display_name",
    "first_name",
    "full_name",
    "whose",
    "scope",
    "group",
    "fy",
    "progress",
    "signed_count",
    "total_count",
    "opens_on",
    "closes_on",
  ],
  "DT_PLACEHOLDERS": [
    "display_name",
    "first_name",
    "full_name",
    "group",
    "month",
    "fy",
    "dates",
    "signoff",
    "exco"
  ],
  "IR_PLACEHOLDERS": [
    "display_name",
    "first_name",
    "full_name",
    "unit",
    "month",
    "in_count",
    "total_count",
    "due"
  ],
  "PN_PLACEHOLDERS": [
    "display_name",
    "first_name",
    "full_name",
    "date"
  ],
  "PU_PLACEHOLDERS": [
    "display_name",
    "first_name",
    "full_name",
    "unit",
    "month",
    "kpi",
    "due"
  ],
  "RS_PLACEHOLDERS": [
    "display_name",
    "first_name",
    "full_name",
    "unit",
    "group",
    "fy",
    "closes_on"
  ],
  "SR_PLACEHOLDERS": [
    "display_name",
    "first_name",
    "full_name",
    "unit",
    "month",
    "fy",
    "signoff_on"
  ]
};

/** TPL_FIELDS: [key, label, ceiling, required]. */
export type TplField = readonly [string, string, number, boolean];
export const TPL_FIELDS: readonly TplField[] = [["subject", "Subject", 200, true], ["heading", "Heading", 120, true], ["sub", "Under the heading", 120, false], ["greeting", "Greeting", 80, true], ["opening", "Opening", 500, true], ["closing", "Closing line", 500, false], ["button", "Button", 40, true], ["footer", "Footer", 500, false]];

/** TPL_DEFAULT: OneHR's own words for each CSF email. */
export const TPL_DEFAULT: Record<string, Record<string, string>> = {
  "csf_bg_sent_back": {
    "button": "Open the review",
    "closing": "Open the review to read the note. You can ask the CSF coordinator in a comment on a KPI, or approve the month again and it goes back to your BG CEO for sign-off.",
    "footer": "You get this because you hold the BU CEO seat. The note is in AI+ OneHR, not in this email.",
    "greeting": "Hi {display_name},",
    "heading": "Your BG CEO sent {kpis} back",
    "opening": "Your BG CEO sent {kpis} back to you for {month}, so the month is in your review again.",
    "sub": "{unit} · {month} CSF review",
    "subject": "{unit} · {month}: your BG CEO sent a KPI back to you"
  },
  "csf_commit_copy": {
    "button": "Open in AI+ OneHR",
    "closing": "It stays in AI+ OneHR under CSF Scorecard › FY{fy} commitment.",
    "footer": "Sent to the signers only. The PDF is confidential to the Group; please don't forward it.",
    "greeting": "Dear {display_name},",
    "heading": "Your signed copy",
    "opening": "The FY{fy} Budget and CSF plan of {what} are signed by {signers}. Your signed copy is attached.",
    "sub": "{what} · FY{fy} commitment",
    "subject": "FY{fy} Budget and CSF plan signed: {what}{replaces}"
  },
  "csf_commit_ready": {
    "button": "Open the commitment",
    "closing": "Open the commitment, read both documents, then sign.",
    "footer": "You get this because you sign this commitment. No figure is in this email: sign in to read the documents.",
    "greeting": "Hi {display_name},",
    "heading": "{whose} FY{fy} Budget and CSF are ready for you",
    "opening": "The FY{fy} Budget & CSF for {scope} is ready for your signature.\n\nWhy we sign: your signature is your commitment to deliver the FY{fy} Budget & CSF: the budget and the critical success factors (CSF) in the plan. Each leader signs for their own part, from the units up to the business group and the Group approver, so the whole Group starts FY{fy} on one agreed plan.\n\n{progress}",
    "sub": "{scope} · FY{fy} Budget & CSF",
    "subject": "Please sign: FY{fy} Budget & CSF, {scope}"
  },
  "csf_commit_resign": {
    "button": "Open signing",
    "closing": "The signing window closes on {closes_on}.",
    "footer": "You get this because you sign this commitment. No figure is in this email: sign in to read the documents.",
    "greeting": "Dear {display_name},",
    "heading": "Please sign again",
    "opening": "The FY{fy} Budget and CSF plan of {unit} was updated after you agreed or signed it, so your earlier signature has been set aside. Please read the document as it is now and sign again.",
    "sub": "{group} · FY{fy} commitment",
    "subject": "Please sign again: FY{fy} Budget and CSF plan, {unit}"
  },
  "csf_copy": {
    "button": "Open {month} in AI+ OneHR",
    "closing": "",
    "footer": "You get this because you are the BG CEO for {unit}'s group, or on Group committee. The link opens the CSF report for that month; sign-in needed. Figures and scores are worked out by AI+ OneHR.",
    "greeting": "Hello,",
    "heading": "{unit}'s {month} CSF is approved",
    "opening": "The BU CEO approved {month} on {approved_on}. The month score, the KPIs and the decisions asked are below; AI+ OneHR worked out every status and score.",
    "sub": "{month} CSF Scorecard · FY{fy}",
    "subject": "{unit} · {month} CSF approved: {score}"
  },
  "csf_dates": {
    "button": "Open my dashboard",
    "closing": "These dates are shared by every unit in the group. Open your planner to check your own dates still fit.",
    "footer": "You get this because you are a CSF coordinator in this business group. Nothing in your own plan moved by itself.",
    "greeting": "Hi {display_name},",
    "heading": "The group's dates changed",
    "opening": "Another coordinator in {group} changed the group's dates for {month}: {dates}.",
    "sub": "{group} · {month} CSF Scorecard",
    "subject": "{group}'s {month} CSF dates changed"
  },
  "csf_in_review": {
    "button": "Open the review",
    "closing": "Please review it by {due}.",
    "footer": "You get this because you hold the BU CEO seat. No figure is in this email: sign in to see them.",
    "greeting": "Hi {display_name},",
    "heading": "{month} is ready for your review",
    "opening": "{in_count} of {total_count} KPIs are in for {unit}. You can edit the month's story, comment on a KPI or approve the month.",
    "sub": "{unit} · CSF Scorecard",
    "subject": "{month} is ready for your review in AI+ OneHR"
  },
  "csf_pending": {
    "button": "Open CSF Scorecard",
    "closing": "Sign in to AI+ OneHR to finish them.",
    "footer": "You get this because a CSF item is waiting on you. No figure is in this email: sign in to read the details.",
    "greeting": "Hi {display_name},",
    "heading": "Your pending CSF items",
    "opening": "These CSF Scorecard items are still waiting on you:",
    "sub": "CSF Scorecard · {date}",
    "subject": "CSF Scorecard: your pending items, {date}"
  },
  "csf_plan_changed": {
    "button": "Open the CSF Scorecard",
    "closing": "Open the CSF Scorecard to see the plan as it stands now. Months already approved keep their figures.",
    "footer": "You get this because you own this line in the CSF Scorecard. What changed and why are in AI+ OneHR, not in this email.",
    "greeting": "Hi {display_name},",
    "heading": "A line you own changed",
    "opening": "A CSF admin changed {unit}'s FY{fy} plan: {item} {change}.",
    "sub": "{unit} · FY{fy} CSF Scorecard",
    "subject": "{unit}'s FY{fy} CSF plan changed"
  },
  "csf_signoff_ready": {
    "button": "Open the sign-off",
    "closing": "Please sign it off by {signoff_on}. Once you do, the copies go to Group committee. You can also send a KPI back to the BU CEO.",
    "footer": "You get this because you are the BG CEO for {unit}'s group. No figure is in this email: sign in to see them.",
    "greeting": "Hi {display_name},",
    "heading": "{unit}'s {month} is ready for your sign-off",
    "opening": "The BU CEO approved {month} for {unit}. It is ready for your sign-off.",
    "sub": "{month} CSF Scorecard · FY{fy}",
    "subject": "{unit} · {month} is ready for your sign-off"
  }
};

/** The CSF rows of EMAIL_TPL_KINDS: what Cycle > Emails lists. */
export interface TplKindRow { key: string; title: string; who: string; first: string; fields: readonly TplField[]; placeholders: readonly string[]; multiline: readonly string[]; page: string; lists: string }
export const CSF_TPL_KINDS: readonly TplKindRow[] = [
  {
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
        "sub",
        "Under the heading",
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
        "closing",
        "Closing line",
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
        "footer",
        "Footer",
        500,
        false
      ]
    ],
    "first": "Month in review",
    "key": "csf_in_review",
    "lists": "How many KPIs are in, and a link to the review. No figure and no other name is in it.",
    "multiline": [
      "opening",
      "closing",
      "footer"
    ],
    "page": "admin_emails",
    "placeholders": [
      "display_name",
      "first_name",
      "full_name",
      "unit",
      "month",
      "in_count",
      "total_count",
      "due"
    ],
    "title": "CSF · a month in review",
    "who": "The BU CEO of a unit whose month is ready to review"
  },
  {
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
        "sub",
        "Under the heading",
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
        "closing",
        "Closing line",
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
        "footer",
        "Footer",
        500,
        false
      ]
    ],
    "first": "Plan line changed",
    "key": "csf_plan_changed",
    "lists": "The line's name, the unit and the year, and a link to the CSF Scorecard. The figures, the reason and who made the change stay in OneHR.",
    "multiline": [
      "opening",
      "closing",
      "footer"
    ],
    "page": "admin_emails",
    "placeholders": [
      "display_name",
      "first_name",
      "full_name",
      "unit",
      "fy",
      "item",
      "change"
    ],
    "title": "CSF · a frozen plan line changed",
    "who": "The owner of a KPI or action plan a CSF admin changed, removed or put back on a frozen plan, or whose past month was corrected"
  },
  {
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
        "sub",
        "Under the heading",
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
        "closing",
        "Closing line",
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
        "footer",
        "Footer",
        500,
        false
      ]
    ],
    "first": "Group dates changed",
    "key": "csf_dates",
    "lists": "The business group, the month and the new dates, and a link to their dashboard. No person is named in it.",
    "multiline": [
      "opening",
      "closing",
      "footer"
    ],
    "page": "admin_emails",
    "placeholders": [
      "display_name",
      "first_name",
      "full_name",
      "group",
      "month",
      "fy",
      "dates",
      "signoff",
      "exco"
    ],
    "title": "CSF · the group's dates changed",
    "who": "The other CSF coordinators of a business group whose sign-off or Group committee date a coordinator changed"
  },
  {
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
        "sub",
        "Under the heading",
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
        "closing",
        "Closing line",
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
        "footer",
        "Footer",
        500,
        false
      ]
    ],
    "first": "Approved month copy",
    "key": "csf_copy",
    "lists": "OneHR fills in the month score and its status, the KPI counts, each off-track KPI with its variance in plain words, the KPIs that asked for a decision, and the button to the read-only view. No person is named in it.",
    "multiline": [
      "opening",
      "closing",
      "footer"
    ],
    "page": "admin_emails",
    "placeholders": [
      "unit",
      "group",
      "month",
      "fy",
      "score",
      "status",
      "approved_on"
    ],
    "title": "CSF · a copy of an approved month",
    "who": "The BG CEO of the unit's group and each person on the Group committee copy list"
  },
  {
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
        "sub",
        "Under the heading",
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
        "closing",
        "Closing line",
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
        "footer",
        "Footer",
        500,
        false
      ]
    ],
    "first": "Ready for sign-off",
    "key": "csf_signoff_ready",
    "lists": "The unit, the month and the group's sign-off date, and a link to the review. No figure and no other name is in it.",
    "multiline": [
      "opening",
      "closing",
      "footer"
    ],
    "page": "admin_emails",
    "placeholders": [
      "display_name",
      "first_name",
      "full_name",
      "unit",
      "month",
      "fy",
      "signoff_on"
    ],
    "title": "CSF · a unit is ready for the BG CEO's sign-off",
    "who": "The BG CEO of the group of a unit whose BU CEO has approved its month"
  },
  {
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
        "sub",
        "Under the heading",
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
        "closing",
        "Closing line",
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
        "footer",
        "Footer",
        500,
        false
      ]
    ],
    "first": "KPIs sent back by the BG CEO",
    "key": "csf_bg_sent_back",
    "lists": "The unit, the month, the KPI numbers and names, and a link to the review. The BG CEO's note stays in AI+ OneHR.",
    "multiline": [
      "opening",
      "closing",
      "footer"
    ],
    "page": "admin_emails",
    "placeholders": [
      "display_name",
      "first_name",
      "full_name",
      "unit",
      "month",
      "kpis"
    ],
    "title": "CSF · KPIs sent back by the BG CEO",
    "who": "The BU CEO of a unit whose KPIs the BG CEO sent back"
  },
  {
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
        "sub",
        "Under the heading",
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
        "closing",
        "Closing line",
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
        "footer",
        "Footer",
        500,
        false
      ]
    ],
    "first": "Your signed copy",
    "key": "csf_commit_copy",
    "lists": "The unit or group, who signed and the dates, and the signed PDF as an attachment. No figure is in the words; the PDF is confidential.",
    "multiline": [
      "opening",
      "closing",
      "footer"
    ],
    "page": "admin_emails",
    "placeholders": [
      "display_name",
      "first_name",
      "full_name",
      "what",
      "unit",
      "group",
      "fy",
      "units",
      "signers",
      "replaces"
    ],
    "title": "CSF · the signed commitment copy",
    "who": "Each signer of a group's Budget and CSF plan commitment: the BU CEO (their unit's pack), the BG CEO and the Group approver (the group pack)"
  },
  {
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
        "sub",
        "Under the heading",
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
        "closing",
        "Closing line",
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
        "footer",
        "Footer",
        500,
        false
      ]
    ],
    "first": "Your signature is next",
    "key": "csf_commit_ready",
    "lists": "The unit or group, why we sign, the group's count (BG CEO and Group approver only), the closing date, and a link to the commitment. No figure and no other name is in it.",
    "multiline": [
      "opening",
      "closing",
      "footer"
    ],
    "page": "admin_emails",
    "placeholders": [
      "display_name",
      "first_name",
      "full_name",
      "whose",
      "scope",
      "group",
      "fy",
      "progress",
      "signed_count",
      "total_count",
      "opens_on",
      "closes_on"
    ],
    "title": "CSF · your signature is next",
    "who": "Each signer of a group's commitment in an invitation tier the super admin has released (BU CEOs and branch managers, then BG CEOs, then the Group approver), unless they have signed. Copied: a branch manager's to their unit's BU seat holder (BU COO), a BU leader's to their BG CEO; the BG CEO's and the Group approver's to nobody"
  },
  {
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
        "sub",
        "Under the heading",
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
        "closing",
        "Closing line",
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
        "footer",
        "Footer",
        500,
        false
      ]
    ],
    "first": "Please sign again",
    "key": "csf_commit_resign",
    "lists": "The unit, the group, the closing date, and a link to the commitment. No figure, no reason and no other name is in it.",
    "multiline": [
      "opening",
      "closing",
      "footer"
    ],
    "page": "admin_emails",
    "placeholders": [
      "display_name",
      "first_name",
      "full_name",
      "unit",
      "group",
      "fy",
      "closes_on"
    ],
    "title": "CSF · please sign again",
    "who": "Each person whose agree or signature the super admin cleared with Reset signing (Email them ticked, window open)"
  },
  {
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
        "sub",
        "Under the heading",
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
        "closing",
        "Closing line",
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
        "footer",
        "Footer",
        500,
        false
      ]
    ],
    "first": "Your pending CSF items",
    "key": "csf_pending",
    "lists": "The person's own part only: an owner's lines still to fill (code and name), a coordinator's count of due lines not filled, a BU CEO's KPIs in, a BG CEO's units waiting. No figure is in it.",
    "multiline": [
      "opening",
      "closing",
      "footer"
    ],
    "page": "admin_emails",
    "placeholders": [
      "display_name",
      "first_name",
      "full_name",
      "date"
    ],
    "title": "CSF · your pending items",
    "who": "Each person a CSF item waits on, in one email a day (08:30 run, while the super admin has it on): KPI and action plan owners and coordinators 3 days before the owners' date and on it, a BU CEO from the review-by date until the review is in, a BG CEO on the sign-off date, everyone still pending 2 days before Group committee (calendar days, weekends included); never anyone the super admin took off reminders"
  }
];

/** CSF_EMAIL_KEYS / CSF_SIGNING_EMAIL_KEYS. */
export const CSF_EMAIL_KEYS: ReadonlySet<string> = new Set(["csf_bg_sent_back", "csf_commit_copy", "csf_commit_ready", "csf_commit_resign", "csf_copy", "csf_dates", "csf_in_review", "csf_pending", "csf_plan_changed", "csf_signoff_ready"]);
export const CSF_SIGNING_EMAIL_KEYS: ReadonlySet<string> = new Set(["csf_commit_copy", "csf_commit_ready", "csf_commit_resign"]);

// ---- _tpl_fill ---------------------------------------------------------------------------------------------------------------------------------

/** _tpl_fill: `{name}` becomes vals[name] when there is one, else stays; a value that is not text is a TypeError (re.sub's callable must return str). */
export function tplFill(text: unknown, vals: Dict): string {
  const src = truthy(text) ? (text as string) : "";
  return src.replace(/\{([\p{L}\p{N}_]+)\}/gu, (whole, name: string) => {
    if (!Object.hasOwn(vals, name)) return whole;
    const v = vals[name];
    if (typeof v !== "string") throw new PyError("TypeError", "expected str instance");
    return v;
  });
}

// ---- the template word lookup ----------------------------------------------------------------------------------------------------------------------------

export type TplRow = Dict;
export interface MailTplStore {
  /** email_tpl_rows: SELECT * FROM email_templates WHERE email=? AND retired_at IS NULL ORDER BY usual DESC, COALESCE(date_from, '9999-12-31'), id. */
  templateRows(key: string): TplRow[];
}
export interface MailTplDeps extends MailTplStore {
  /** _today_myt() */
  todayMyt(): PyDate;
}

/** own_id_of: the id an own email's key names ('own:12' -> 12), else null. */
export function ownIdOf(key: unknown): number | null {
  const m = /^own:([0-9]{1,9})$/.exec(truthy(key) ? String(key) : "");
  return m ? Number(m[1]) : null;
}

/** _email_tpl_default for a CSF key (a key of no CSF email is outside this pack: NameError, as the source's fall-through reads a name this pack has not got). */
export function emailTplDefault(key: string): Record<string, string> {
  if (key === "own" || ownIdOf(key) !== null) throw new PyError("NameError", "OWN_TPL_DEFAULT");
  const d = Object.hasOwn(TPL_DEFAULT, key) ? TPL_DEFAULT[key] : undefined;
  if (d === undefined) throw new PyError("NameError", "not a CSF email");
  return { ...d };
}

/** the platform EMAIL_TPL_RENAMED: defaults renamed AI+ OneHR; a saved word that still is the old default reads as the new one. */
const EMAIL_TPL_RENAMED = new Map<string, string>([
  ["Open OneHR", "Open AI+ OneHR"],
  ["Open OneHR, fill in the new item and submit it. Everything else you have already entered or submitted stays as it is.", "Open AI+ OneHR, fill in the new item and submit it. Everything else you have already entered or submitted stays as it is."],
  ["OneHR {what_short} {when}, {from} – {until} ({length})", "AI+ OneHR {what_short} {when}, {from} – {until} ({length})"],
  ["OneHR {what_short} {when}", "AI+ OneHR {what_short} {when}"],
  ["OneHR will close {when} for {planned}.", "AI+ OneHR will close {when} for {planned}."],
  ["OneHR has {planned} {when}. It stays open.", "AI+ OneHR has {planned} {when}. It stays open."],
  ["Please save what you're working on before {from}. While OneHR is closed you can't sign in or save; you'll see a page saying {being}.", "Please save what you're working on before {from}. While AI+ OneHR is closed you can't sign in or save; you'll see a page saying {being}."],
  ["OneHR is back", "AI+ OneHR is back"],
  ["{done} is done and OneHR is open again. Everything you saved is there, so you can carry on where you left off.", "{done} is done and AI+ OneHR is open again. Everything you saved is there, so you can carry on where you left off."],
  ["The BU CEO approved {month} on {approved_on}. The month score, the KPIs and the decisions asked are below; OneHR worked out every status and score.", "The BU CEO approved {month} on {approved_on}. The month score, the KPIs and the decisions asked are below; AI+ OneHR worked out every status and score."],
  ["You get this because you are the BG CEO for {unit}'s group, or on Group committee. The link opens the CSF report for that month; sign-in needed. Figures and scores are worked out by OneHR.", "You get this because you are the BG CEO for {unit}'s group, or on Group committee. The link opens the CSF report for that month; sign-in needed. Figures and scores are worked out by AI+ OneHR."],
  ["It stays in OneHR under CSF Scorecard › FY{fy} commitment.", "It stays in AI+ OneHR under CSF Scorecard › FY{fy} commitment."],
  ["Open in OneHR", "Open in AI+ OneHR"],
]);

/** S COMMIT_READY_OLD: the invitation's earlier words of our own; a saved copy of one reads as today's. */
const COMMIT_READY_OLD: Record<string, readonly string[]> = {
  "subject": ["FY{fy} Budget and CSF plan: ready for your signature"],
  "heading": ["Ready for your signature", "Your signature is needed"],
  "sub": ["{group} · FY{fy} commitment"],
  "opening": ["The FY{fy} Budget and CSF plan of {group} are ready for your signature. {signed_count} of {total_count} signatures of the group are in so far."],
  "closing": ["The signing window closes on {closes_on}.", "Open the commitment, read both documents, then sign. The signing window closes on {closes_on}."],
};

/** _email_tpl_clean: OneHR's words with every saved word over them (only fields the template has, only text). */
export function emailTplClean(key: string, saved: unknown): Record<string, string> {
  const t = emailTplDefault(key);
  const own = emailTplDefault(key);
  if (truthy(saved) && isDict(saved)) {
    for (const [k, v] of Object.entries(saved)) if (Object.hasOwn(t, k) && typeof v === "string") t[k] = v;
  }
  for (const [f, o] of Object.entries(own)) if (EMAIL_TPL_RENAMED.get(t[f]!) === o) t[f] = o;
  if (key === COMMIT_READY_KIND) {
    for (const [f, old] of Object.entries(COMMIT_READY_OLD)) if (old.includes(t[f])) t[f] = own[f];
  }
  return t;
}

/** email_tpl_pick: the template for `day`: the one whose dates cover it, else the usual one, else null. */
export function emailTplPick(rows: TplRow[], day: PyDate): TplRow | null {
  const d = day.isoformat();
  for (const r of rows) {
    if (truthy(r.date_from) && truthy(r.date_to) && String(r.date_from) <= d && d <= String(r.date_to)) return r;
  }
  return rows.find((r) => truthy(r.usual)) ?? null;
}

/** email_tpl_saved: every word of one template, its own over OneHR's. */
export function emailTplSaved(row: TplRow): Record<string, string> {
  let saved: unknown = {};
  try {
    const raw = truthy(row.words) ? row.words : "{}";
    if (typeof raw !== "string") throw new PyError("TypeError", "the JSON object must be str");
    const parsed: unknown = JSON.parse(raw);
    saved = truthy(parsed) ? parsed : {};
  } catch {
    saved = {};
  }
  return emailTplClean(String(row.email), isDict(saved) ? saved : {});
}

/** email_tpl_words: every word of `key`'s email on `day` (today MYT): the template in use that day, else OneHR's own (a CSF email has no older settings). */
export function emailTplWords(deps: MailTplDeps, key: string, day: PyDate | null = null): Record<string, string> {
  const d = day ?? deps.todayMyt();
  const row = emailTplPick(deps.templateRows(key), d);
  return row ? emailTplSaved(row) : emailTplClean(key, null);
}

/** _csf_email_shown: whether this server shows and templates the email `key`: any non-CSF email; a CSF one while CSF is on, and only the signing's while signing only. */
export function csfEmailShown(key: string, csfOn: () => boolean, signingOnly: () => boolean): boolean {
  if (!CSF_EMAIL_KEYS.has(key)) return true;
  return csfOn() && (!signingOnly() || CSF_SIGNING_EMAIL_KEYS.has(key));
}

// ---- email_when and email_sample (source_module_review) -----------------------------------------------------------------------------------------------------

/** email_when: the "when it goes" line of Cycle > Emails; an unknown key reads the in-review line. */
export function emailWhen(key: string): string {
  switch (key) {
    case COMMIT_COPY_KIND:
      return "When a unit's plan is final (its last signature is in, in any order): once to each of its BU CEOs (their unit's pack); when every plan of the group is final, "
        + "to the BG CEO and the Approver (the group pack); with the signed PDF attached (a pack too large to email goes as a download link instead); a re-sign after a Reopen sends the copies again";
    case COMMIT_READY_KIND:
      return "Only to a tier the super admin has released (Email › Schedule): at the time set for the tier, or as soon as the window is open, in waves, to each "
        + "signer in it who has not signed (tier 1 each BU CEO and named branch manager, tier 2 the BG CEOs, tier 3 the Group approver); later turns at "
        + "08:30; once, again only after a Reopen, never after they sign, and dropped before it goes if they sign or the tier is put back on hold";
    case COMMIT_RESIGN_KIND:
      return "When the super admin resets a unit's signing with Email them ticked and the window open: at once, in waves, to each person whose agree or "
        + "signature was cleared, who can sign and whose invitation tier is released (the others hear when their tier is released); the 08:30 ready note does "
        + "not repeat it";
    case SIGNOFF_READY_KIND:
      return "When a BU CEO approves a unit's month in a group whose BG CEO signs off each unit: once a round, to that BG CEO, in the next 08:30 run";
    case BG_BACK_KIND:
      return "When a BG CEO sends KPIs of a unit back to its BU CEO";
    case COPY_KIND:
      return "When a unit's month is released to Group committee: once, on the BU CEO's approval (a group with no BG CEO, or a BG CEO who holds the unit's BU CEO seat: "
        + "the BG CEO is copied too), or on the BG CEO's sign-off (otherwise: Group committee alone)";
    case DATES_KIND:
      return "When a CSF coordinator changes their business group's sign-off or Group committee date: once to each of the group's other coordinators";
    default:
      return "When a unit's month goes into review: every KPI in, or the digest date";
  }
}

export interface SampleDeps {
  platform: ReviewPlatform;
  /** _today_myt() */
  todayMyt(): PyDate;
  /** build_copy_mail(db, facts, mname, path, words): piece 8's seam. */
  buildCopyMail(facts: Dict, mname: string, path: string, words: Dict | null): [string, string];
}

/** email_sample: [subject, html] of one CSF email as an example addressed to the admin `me`: a made-up unit and KPI, a made-up count. */
export function emailSample(deps: SampleDeps, key: string, words: Dict | null, me: Dict): [string, string] {
  const today = deps.todayMyt();
  const month = Math.max(1, today.m - 1);
  const mname = MONTH_NAMES[month - 1]!;
  const fy = String(today.y);
  const plus = (n: number): string => dshort(today.addDays(n));
  const mail = (k: string, vals: Dict, path: string, withFy: boolean): [string, string] => buildMail(deps.platform, k, me, vals, path, words, withFy ? today.y : null);
  switch (key) {
    case COPY_KIND: {
      const facts: Dict = { score: "94%", status: "Watch", tone: "amber", counts: { on: 4, watch: 3, off: 2, not_in: 1 }, n: 10,
        off: [["2.1 Net revenue", "6.5% short of plan year to date"], ["1.3 Lost-time incidents", "1 over plan year to date"]],
        decisions: [], approved_on: dshort(today), unit: "Sample unit", group: "Sample group", fy: today.y };
      return deps.buildCopyMail(facts, mname, "/dashboard?view=csf", words);
    }
    case COMMIT_COPY_KIND:
      return mail(key, { what: "Sample unit", unit: "Sample unit", group: "Sample group", fy, units: "3", replaces: "",
        signers: `you (${dshort(today)}), the BG CEO (${dshort(today)}) and the Approver (${dshort(today)})` }, "/csf/commit", true);
    case COMMIT_READY_KIND:
      return mail(key, { group: "Sample group", scope: "Sample group", fy, signed_count: "3", total_count: "5", progress: "3 of 5 signatures of the group are in so far.",
        whose: "Your BG", opens_on: dshort(today), closes_on: plus(7) }, "/csf/commit", true);
    case COMMIT_RESIGN_KIND:
      return mail(key, { unit: "Sample unit", group: "Sample group", fy, closes_on: plus(7) }, "/csf/commit", true);
    case DATES_KIND: {
      const d1 = plus(5);
      const d2 = plus(8);
      return mail(key, { group: "Sample group", month: mname, fy, signoff: d1, exco: d2, dates: `BG CEO sign-off ${d1}, Group committee ${d2}` }, "/dashboard?view=csf", false);
    }
    case SIGNOFF_READY_KIND:
      return mail(key, { unit: "Sample unit", month: mname, fy, signoff_on: dshort(today) }, "/dashboard?view=csf", true);
    case BG_BACK_KIND:
      return mail(key, { unit: "Sample unit", month: mname, kpis: "KPI 1.1 Sales secured and KPI 2.3 Build quality" }, "/dashboard?view=csf", false);
    default:
      return mail(key, { unit: "Sample unit", month: mname, in_count: "9", total_count: "10", due: dshort(today) }, "/dashboard?view=csf", false);
  }
}
