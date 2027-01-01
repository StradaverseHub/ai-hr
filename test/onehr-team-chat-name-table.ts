/** Every kind of name, in every place, in every kind of message, for the team chat's tests. Every name here is invented. */
export const OPEN_NAME = 'Example Subject';
export type NameRow = { kind: string; said: string; team: string[]; expected: 'another' | 'several' | 'both' | 'unknown' };
/** `team`: who else is in the team. `several`: more than one teammate has the name. `both`: the open person has it too. */
export const NAMES: NameRow[] = [
  { kind: 'short', said: 'Ng', team: ['Ng Sample'], expected: 'another' },
  { kind: 'short, no capital', said: 'li', team: ['Li Sample'], expected: 'another' },
  { kind: 'an ordinary word', said: 'May', team: ['May Sample'], expected: 'another' },
  { kind: 'an ordinary word, no capital', said: 'will', team: ['Will Sample'], expected: 'another' },
  { kind: 'a command word', said: 'Mark', team: ['Mark Sample'], expected: 'another' },
  { kind: 'a command word', said: 'Grant', team: ['Grant Sample'], expected: 'another' },
  { kind: 'a hyphen', said: 'Anne-Marie', team: ['Anne-Marie Sample'], expected: 'another' },
  { kind: 'a full name', said: 'Grace Sample', team: ['Grace Sample'], expected: 'another' },
  { kind: 'shared with the open person', said: 'Example', team: ['Example Ling'], expected: 'both' },
  { kind: 'two people, one first name', said: 'Ali', team: ['Ali Sample', 'Ali Colleague'], expected: 'several' },
  { kind: 'unknown', said: 'Zorro', team: ['Ng Sample'], expected: 'unknown' },
  { kind: 'unknown, short', said: 'Jon', team: ['Ng Sample'], expected: 'unknown' },
  { kind: 'Chinese', said: '陈示例', team: ['陈示例'], expected: 'another' },
  { kind: 'Chinese, given name', said: '示例', team: ['陈示例'], expected: 'another' },
  { kind: 'Chinese, unknown', said: '王示范', team: ['陈示例'], expected: 'unknown' },
  { kind: 'Tamil', said: 'மாதிரி', team: ['மாதிரி உதாரணம்'], expected: 'another' },
];

/** `@` is the name. `known`: a bare name nobody has is only words there ("Delivery: good"), so unknown names are left out. */
export type Form = { place: string; words: string; known?: true };
const COLONS = [': ', '：', ' - ', ' – ', '—', ' － '];
const comment = (lead: string): Form[] => [
  ...[`${lead} for @: good`, `${lead} (@): good`].map((words) => ({ place: 'before the colon', words })),
  ...COLONS.map((c) => ({ place: 'just after the colon', words: `${lead}: for @${c}good` })),
  ...['of', 'to'].map((w) => ({ place: 'just after the colon', words: `${lead}: ${w} @: good` })),
  ...['for', 'of', 'to'].map((w) => ({ place: 'just after the colon, no break', words: `${lead}: ${w} @ good`, known: true as const })),
  ...COLONS.map((c) => ({ place: 'just after the colon', words: `${lead}: @${c}good`, known: true as const })),
  ...[`${lead}: good - for @`, `${lead}: good (for @)`].map((words) => ({ place: 'at the end', words, known: true as const })),
  { place: 'at the end', words: `${lead}: good - @`, known: true },
  { place: 'possessive', words: `${lead} on @'s plan: good` },
  { place: 'possessive', words: `${lead}: for @'s plan: good` },
  { place: 'possessive', words: `${lead}: @'s plan: good`, known: true },
];
const afterTitle = ['Facilitation', '[Facilitation]'].flatMap((goal): Form[] => [
  ...COLONS.map((c) => ({ place: 'after the goal title', words: `Goal comment: ${goal}: for @${c}good` })),
  ...COLONS.map((c) => ({ place: 'after the goal title', words: `Goal comment: ${goal}: @${c}good`, known: true as const })),
  ...['for', 'of', 'to'].map((w) => ({ place: 'after the goal title, no break', words: `Goal comment: ${goal}: ${w} @ good`, known: true as const })),
  { place: 'at the end', words: `Goal comment: ${goal}: good - for @`, known: true },
  { place: 'possessive', words: `Goal comment: ${goal}: for @'s plan: good` },
]);
const act = (lead: string, thing: string): Form[] => [
  { place: 'before the colon', words: `${lead} ${thing} for @: good` }, { place: 'at the end', words: `${lead} ${thing} for @` }, { place: 'possessive', words: `${lead} @'s ${thing}` },
  { place: 'just after the colon', words: `${lead} ${thing}: for @: good` }, { place: 'just after the colon', words: `${lead} ${thing}: @ - good`, known: true },
  { place: 'just after the colon, no break', words: `${lead} ${thing}: for @ good`, known: true },
];
export const FORMS: Record<string, Form[]> = {
  'plan comment': comment('Plan comment'), 'career comment': comment('Career comment'), 'goal comment': [...comment('Goal comment'), ...afterTitle],
  'lock results': act('Lock', 'KPI results'), 'approve competencies': act('Approve', 'competencies'), 'close plan': act('Close', 'development plan'),
  'lock one KPI': [{ place: 'before the colon', words: 'Confirm KPI for @: Example delivery' }, { place: 'just after the colon', words: 'Confirm KPI: for @: Example delivery' }, { place: 'at the end', words: 'Confirm KPI: Example delivery for @', known: true }],
  'passed on': [
    ...['Give @ 95', '@: 95', '@ 95'].map((words) => ({ place: 'at the start', words })),
    ...['Record 95 to @', 'Record 95 for @', 'Please give 95 to @', 'Set the first result to 95 for @'].map((words) => ({ place: 'at the end', words })),
    { place: 'at the end', words: 'Record 95 - @', known: true },
    { place: 'possessive', words: "Set @'s first result to 95" }, { place: 'possessive', words: "Show @'s figures" }, { place: 'just after the colon', words: 'Record: @ - 95', known: true },
  ],
};
/** Written without spaces, as Chinese is. */
const RUNS = ['批准@', '给@95分', '锁定@的结果', '@：95'];
export type Crossed = { row: NameRow; kind: string; place: string; words: string };
export const CROSSED: Crossed[] = NAMES.flatMap((row) => [
  ...Object.entries(FORMS).flatMap(([kind, forms]) => forms.filter((f) => !f.known || row.expected !== 'unknown').map((f) => ({ row, kind, place: f.place, words: f.words.replace('@', row.said) }))),
  ...(row.kind.startsWith('Chinese') ? RUNS.map((words) => ({ row, kind: 'passed on', place: 'no spaces', words: words.replace('@', row.said) })) : []),
]);

type Lead = 'for' | 'of' | 'to';
/** An English lead before a name, as the forms above write it. "@'s" is English grammar and is left to those forms. */
export const ENGLISH_LEAD = /\b(for|of|to) @(?!')/;
/** The same in each other language of the app, `@` the name. `none`: the language has no such word. */
export const LEADS: Record<string, Record<Lead, string[] | { none: string }>> = {
  zh: { for: ['给 @', '为 @'], of: { none: 'the owner comes before 的, with no lead word' }, to: ['对 @', '致 @'] },
  ms: { for: ['untuk @', 'bagi @'], of: { none: 'the owner follows the noun, with no word between' }, to: ['kepada @'] },
  vi: { for: ['cho @', 'dành cho @'], of: ['của @', 'về @'], to: ['gửi @', 'gửi đến @', 'đến @', 'tới @', 'đối với @'] },
  th: { for: ['สำหรับ @', 'สำหรับ@', 'สำหรับคุณ@'], of: ['ของ @', 'เกี่ยวกับ @'], to: ['ถึง @', 'เรียน คุณ @'] },
  ta: { for: ['@-க்காக', '@ க்காக', '@க்காக'], of: ['@ உடைய', '@-இன்'], to: ['@-க்கு', '@ க்கு', '@க்கு'] },
};
export type Led = { language: string; row: NameRow; kind: string; words: string };
/** Every form with an English lead, in every language. A name nobody has is only reported after English and Chinese. */
export const LED_CROSSED: Led[] = Object.entries(LEADS).flatMap(([language, leads]) => NAMES.filter((row) => row.expected !== 'unknown').flatMap((row) =>
  Object.entries(FORMS).flatMap(([kind, forms]) => forms.flatMap((f) => {
    const lead = ENGLISH_LEAD.exec(f.words)?.[1] as Lead | undefined, said = lead ? leads[lead] : [];
    return Array.isArray(said) ? said.map((phrase) => ({ language, row, kind, words: f.words.replace(ENGLISH_LEAD, phrase).replace('@', row.said) })) : [];
  }))));

/** The titles each language of the app puts beside a name, `@` the name. */
export const TITLED: Record<string, string[]> = {
  en: ['Mr @', 'mr. @', 'Mrs @', 'MS @', 'Miss @', 'Mdm @', 'Madam @', 'Dr. @', 'Ir @', 'Ts. @', 'Prof @', 'prof. @', 'Sir @', 'Bro @'],
  ms: ['Encik @', 'En. @', 'Puan @', 'Pn @', 'Cik @', 'Tuan @', 'Dato @', "Dato' @", 'Dato’ @', 'Datuk @', 'Datin @', 'Tan Sri @', 'Puan Sri @', "Dato' Sri @", 'Datuk Seri @', 'Haji @', 'Hajah @', 'Abang @', 'Bang @', 'Kak @', 'Kakak @', 'Datuk Wira @', 'Tun @', 'Toh Puan @', 'YB @', 'Hj. @', 'Hjh @', 'Saudara @', 'Saudari @'],
  vi: ['anh @', 'Chị @', 'em @', 'Ông @', 'bà @', 'cô @', 'chú @', 'bạn @', 'bác @', 'thầy @'],
  th: ['คุณ@', 'คุณ @', 'นาย@', 'นาง @', 'นางสาว@', 'พี่ @', 'น้อง @', 'ดร. @', 'น.ส. @'],
  ta: ['திரு @', 'திருமதி @'],
  zh: ['@先生', '@ 女士', '@小姐', '@经理', '@經理'],
};
/** Every form, English or led in another language, with the name titled. A language's own titles go with its own
    lead words and with the English ones. A name nobody has is left to the forms above. */
export const TITLED_CROSSED: Led[] = Object.entries(TITLED).flatMap(([language, titles]) => {
  const forms = [
    ...NAMES.filter((row) => row.expected !== 'unknown').flatMap((row) => Object.entries(FORMS).flatMap(([kind, list]) => list.map((f) => ({ row, kind, words: f.words.replace('@', `\u0000`) })))),
    ...LED_CROSSED.filter((c) => c.language === language).map((c) => ({ row: c.row, kind: c.kind, words: c.words.replace(c.row.said, `\u0000`) })),
  ];
  // A list left empty fails the test that names the language, not the loading of this file.
  return (titles.length ? forms : []).map((f, i) => ({ language, row: f.row, kind: f.kind, words: f.words.replace('\u0000', titles[i % titles.length].replace('@', f.row.said)) }));
});
