/**
 * "confirm & submit" typed in a review chat (live OneHR's `_signoff_command`): is the message a sign-off command and nothing else?
 * Word lists and rules are live's own. Pure. A command only opens the confirmation the part's button opens; the person's Confirm
 * there is what submits, through the button's writer. No model reads these words and none can submit.
 */
const words = (list: string) => new Set(list.split(' '));
const VERBS = words('confirm submit send share lock');
const LEAD = words("yes yeah yep ok okay sure please pls go ahead and can could would you then so alright great perfect looks good fine all i i'd id i'm im like want to ready let's lets just now save & +");
const TAIL = new Set([...words("it this that these them now in please pls for me on my behalf to the and & + all everything final approver manager feedback assessment self-assessment self results result check-in checkin check kpi kpis scorecard card plan development competency competencies review submission locked go ahead their his her 360 answers remark as is it's its"), ...VERBS]);
const NEGATIVE = words("not don't dont later yet wait hold cancel undo never no before how what why when should if maybe unsubmit change edit");

export type SignOffPart = 'results' | 'feedback' | 'competency' | 'career';
/** The words that name one part. Words several parts share ("answers", "assessment", "results") name none. */
const NOUNS: Record<SignOffPart, Set<string>> = {
  results: words('kpi kpis scorecard check-in checkin'),
  feedback: words('360 feedback'),
  competency: words('competency competencies self-assessment'),
  career: words('plan development career'),
};
/** "Review and submit" asks for the confirmation too: the confirmation is the review. */
const REVIEW = /^[^\p{L}\p{N}_]*(?:(?:ok(?:ay)?|yes|please|let'?s|i'?d like to|i want to|i'?m ready to)[,!]?\s+)*review\s*(?:&|and|\+)\s*(?:submit|share)(?![\p{L}\p{N}_])[\p{L}\p{N}_\s'&+-]{0,40}[.!]*\s*$/iu;

function isCommand(message: string, names: readonly string[]): boolean {
  if (message.includes('?')) return false;
  const said = (message.toLowerCase().match(/[a-z0-9&+'’-]+/g) ?? []).map((w) => w.replace(/['’]s$/, '').replaceAll('’', "'")).filter(Boolean);
  if (!said.length || said.length > 12 || said.some((w) => NEGATIVE.has(w))) return false;
  const verb = said.findIndex((w) => VERBS.has(w));
  if (verb < 0 || said.slice(0, verb).some((w) => !LEAD.has(w))) return false;
  return said.slice(verb + 1).every((w) => TAIL.has(w) || names.includes(w));
}

/** `colleague` is the person being rated, whose name may be part of the command ("submit Ali's feedback"). */
export function signOffCommand(message: string, part: SignOffPart, colleague = ''): boolean {
  const names = colleague.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  const review = REVIEW.test(message) && !(message.toLowerCase().replaceAll('’', "'").match(/[a-z']+/g) ?? []).some((w) => NEGATIVE.has(w));
  if (!review && !isCommand(message, names)) return false;
  const said = message.toLowerCase().match(/[a-z0-9-]+/g) ?? [];
  // A command that names another part, and not this one, is not this part's.
  return said.some((w) => NOUNS[part].has(w)) || !Object.values(NOUNS).some((nouns) => said.some((w) => nouns.has(w)));
}

/** `_remark_approval`, for a sign-off typed right after a proposed reflection: does it also say yes to those words ("Yes, confirm",
 * "yes, save and submit")? The button's own words ("save & submit", "submit") are the sign-off alone. */
export function keepsReflection(message: string): boolean {
  const said = message.trim();
  return said.split(/\s+/).length <= 10 && !/^[^a-z0-9]*(?:save\s*(?:&|and|\+)\s*(?:submit|share)\b|(?:submit|share)[^a-z0-9]*$)/i.test(said)
    && /^\s*(?:yes|yeah|yep|ok(?:ay)?|sure|great|perfect|good|fine|all good|go ahead|(?:please )?save(?: it| that| this)?|(?:that|this|it)(?:'?s| is| looks)? ?(?:good|great|fine|perfect)|looks? (?:good|great|fine))\b/i.test(said);
}

export const SIGN_OFF_SAY = {
  open: "Here's the confirmation -- check the short summary, then tap Submit, or Cancel to keep editing. Once confirmed, you won't be able to make changes.",
  share: "Here's the confirmation -- check the short summary, then tap Share to send it to your manager, or Cancel to keep editing. Once shared, you won't be able to make changes.",
  check: "Let me check it's all in -- the confirmation shows anything still missing before you submit.",
} as const;
