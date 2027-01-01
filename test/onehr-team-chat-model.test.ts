/** How the team chat reads who and what a message means. Every name here is invented. */
import { describe, expect, it } from 'vitest';
import { locales } from '../i18n/config';
import { namesAnother, readTeamIntent, type TeamIntent } from '../packs/performance/onehr/team-chat-model';
import { CROSSED, ENGLISH_LEAD, FORMS, LEADS, LED_CROSSED, NAMES, OPEN_NAME, TITLED, TITLED_CROSSED } from './onehr-team-chat-name-table';

const people = (...names: string[]) => names.map((name) => ({ name }));
/** What becomes of a message with the first person open: an act on them, a refusal, or whom it names instead. */
function read(message: string, names: string[]): string {
  const team = people(...names), [open] = team, intent = readTeamIntent(message, open.name);
  const clash = namesAnother(message, intent.kind, open, team);
  return clash ? `${clash.fits}: ${clash.people.map((p) => p.name).join(', ')}` : intent.kind;
}

/** Every act, with the place a name goes. */
const ACTS = ['Lock the KPI results for @', "Lock @'s KPI results", 'Confirm KPI for @: Example delivery', "Approve @'s competencies", 'Approve competencies for @', "Close @'s development plan", 'Close the plan for @: we talked', 'Lock it for @', 'approve everything for @'];
const COMMENTS = ['Goal comment for @: Facilitation: good', 'Plan comment for @: good', "Career comment on @'s plan: good"];
const PASSED_ON = ['Record 95 for @', "Show @'s figures", 'Set the first result to 95 for @'];

describe('a message that names someone', () => {
  const OPEN = 'Example Subject';
  it.each([
    // Short names, names that are ordinary or command words, marks, hyphens and full names.
    ['Ng', 'Ng Sample'], ['ng', 'Ng Sample'], ['Li', 'Li Sample'], ['May', 'May Sample'], ['may', 'May Sample'], ['Will', 'Will Sample'], ['Mark', 'Mark Sample'], ['mark', 'Mark Sample'], ['Grace', 'Grace Sample'],
    ['An', 'An Sample'], ['Plan', 'Plan Sample'], ['Zoe', 'Zoë Sample'], ['Anne-Marie', 'Anne-Marie Sample'], ["O'Dell", "Pat O'Dell"], ['Ng Sample', 'Ng Sample'], ['May Will Mark', 'May Will Mark'], ['Samp', 'Ng Sample'],
  ])('never acts on the open person for "%s"', (said, name) => {
    for (const form of [...ACTS, ...COMMENTS, ...PASSED_ON]) expect(read(form.replace('@', said), [OPEN, name]), form.replace('@', said)).toBe(`another: ${name}`);
  });

  it.each([
    ['Ali', ['Alison Sample', 'Ali Example'], 'another: Ali Example'],
    ['Alison', ['Ali Example', 'Alison Sample'], 'another: Alison Sample'],
    ['Mei Tan', ['Mei Ling Tan', 'Mei Tan'], 'both: Mei Ling Tan, Mei Tan'],
    ['Mei', ['Mei Ling Tan', 'Mei Sample'], 'both: Mei Ling Tan, Mei Sample'],
    ['Tan', ['Mei Ling Tan', 'Example Tan'], 'both: Mei Ling Tan, Example Tan'],
    ['Ali', ['Ali Sample', 'Ali Example'], 'both: Ali Sample, Ali Example'],
    ['Exam', ['Example Subject', 'Examiner Sample'], 'both: Example Subject, Examiner Sample'],
    ['Mei and Ng', ['Mei Ling Tan', 'Ng Sample'], 'another: Ng Sample'],
    ['Mei and may', ['Mei Ling Tan', 'May Sample'], 'another: May Sample'],
  ])('asks, or opens the other one, for "%s" among %j', (said, names, expected) => {
    for (const form of [...ACTS, ...COMMENTS, ...PASSED_ON]) expect(read(form.replace('@', said), names), form.replace('@', said)).toBe(expected);
  });

  it.each([
    ['Example', ['Example Subject', 'Sample Colleague']], ['Exam', ['Example Subject', 'Sample Colleague']], ['Mei Tan', ['Mei Tan', 'Mei Ling Tan']], ['Mei Ling Tan', ['Mei Ling Tan', 'Mei Tan']], ['Ng', ['Ng Sample', 'Ali Example']], ['May', ['May Sample', 'Ali Example']],
  ])('acts on the open person by their own name: "%s"', (said, names) => {
    for (const form of ACTS.filter((a) => !a.startsWith('Confirm KPI for'))) expect(read(form.replace('@', said), names), form.replace('@', said)).toBe('act');
    for (const form of PASSED_ON) expect(['other', 'open', 'band'], form).toContain(read(form.replace('@', said), names));
  });

  it('refuses a name nobody in the team has, in every act and comment', () => {
    for (const said of ['Zorro', 'zo', 'Exampleton', 'Example Zorro']) for (const form of [...ACTS, ...COMMENTS]) expect(read(form.replace('@', said), [OPEN, 'Sample Colleague']), form.replace('@', said)).toBe('unread');
  });

  it('reads a name written as one without "for", and a name with its apostrophe left out', () => {
    expect(read('Approve May competencies', [OPEN, 'May Sample'])).toBe('another: May Sample');
    expect(read('Approve Alis competencies', [OPEN, 'Ali Sample'])).toBe('another: Ali Sample');
    expect(read('approve ng competencies', [OPEN, 'Ng Sample'])).toBe('another: Ng Sample');
    expect(read('Approve the competencies but not for Ng', [OPEN, 'Ng Sample'])).toBe('another: Ng Sample');
  });

  it('leaves a colleague mentioned inside a comment, the talk or a KPI title alone', () => {
    const team = [OPEN, 'Ng Sample', 'May Example'];
    for (const words of ["Plan comment: Learn from Ng and do May's course.", 'Goal comment: Facilitation: Run one for May.', "Career comment: Could take Ng's role."]) expect(read(words, team), words).toBe('comment');
    for (const words of ['Close development plan: Ng will coach.', "Confirm KPI: Ng's accounts"]) expect(read(words, team), words).toBe('act');
  });

  it('does not take ordinary words for a name', () => {
    const team = [OPEN, 'May Will', 'Mark An', 'Grace So', 'Low Long'];
    for (const words of ['Is there anything I may add so it will not look low?', 'What mark would be an average one for the year?', 'Set sales to 95']) expect(read(words, team), words).not.toMatch(/another|both/);
    for (const words of ['Approve the competencies', 'approve it now please', 'Close development plan', 'Lock all KPI results']) expect(read(words, team), words).toBe('act');
  });
});

describe('every kind of name, in every place, in every kind of message', () => {
  const titles = ['Facilitation', 'Example delivery'];
  const clashOf = (words: string, names: string[], known = titles) => { const team = people(...names); return namesAnother(words, readTeamIntent(words, names[0]).kind, team[0], team, known); };
  it.each(NAMES.map((row) => [row.kind, row.said, row] as const))('is never for the open person: %s, "%s"', (_kind, _said, row) => {
    const mine = CROSSED.filter((c) => c.row === row), wrong: string[] = [];
    for (const { words } of mine) {
      const clash = clashOf(words, [OPEN_NAME, ...row.team]);
      const got = clash ? clash.fits === 'another' && clash.people.length > 1 ? 'several' : clash.fits : readTeamIntent(words, OPEN_NAME).kind;
      // An unknown name before the colon is a stray word, which is refused as well.
      if (got !== row.expected && !(row.expected === 'unknown' && got === 'unread')) wrong.push(`${words} => ${got}`);
    }
    expect(wrong).toEqual([]);
    expect(new Set(mine.map((c) => c.kind))).toEqual(new Set(Object.keys(FORMS)));
  });

  it('still takes a comment for the open person, with their own name or a teammate mentioned in it', () => {
    const team = [OPEN_NAME, 'Ng Sample', 'May Colleague', 'Mark An', 'Anne-Marie Tan'];
    for (const words of ["Plan comment: Learn from Ng and do May's course.", 'Plan comment: Shadow Ng - twice a month', 'Plan comment: Good work - keep going', 'Plan comment: a well-run year', 'Plan comment: For next year: improve', 'Plan comment: Strengths: clear; to improve: speed', 'Plan comment: To improve delivery - join the May course',
      'Plan comment: In May: start the course', 'Career comment: Ready for more, with support from Ng.', `Plan comment: ${OPEN_NAME}: good`, 'Plan comment: for Example: good', 'Goal comment: Leadership: good', 'Goal comment: [Facilitation]: Run one for May.', 'Goal comment: Facilitation: For next year: lead two', 'Career comment: To be promoted: needs two projects']) expect([words, clashOf(words, team)]).toEqual([words, null]);
    // No break after the first words: a teammate mentioned further in, the open person, an ordinary word, or nobody's name.
    for (const words of ['Plan comment: Good work for Ng and the team', 'Plan comment: for the work with Ng this year', 'Plan comment: To work with Ng on delivery', 'Plan comment: for Example good', `Plan comment: for ${OPEN_NAME} good`, 'Plan comment: for an early start next year', 'Plan comment: To improve delivery with Mark',
      'Plan comment: for Zorro good', 'Plan comment: for next year improve speed', 'Goal comment: Facilitation: to lead two sessions with May', 'close the plan: we spoke for Ng']) expect([words, clashOf(words, team)]).toEqual([words, null]);
    for (const words of ['Record 95 for sales', 'Give sales 95', 'Sales: 95', 'Set Example to 95', 'Give me ideas', '批准计划', '给他95分']) expect([words, clashOf(words, team)]).toEqual([words, null]);
  });

  it("does not take the review's own KPI and goal names for a person", () => {
    const team = [OPEN_NAME, 'Grace Sample', 'May Colleague'], known = ['Grace period', 'May'];
    for (const words of ['Set Grace period to 95', 'Goal comment: May: good', 'Confirm KPI: Grace period']) {
      expect([words, clashOf(words, team, known)]).toEqual([words, null]);
    }
    expect(clashOf('Goal comment: May: for Grace: good', team, known)).toMatchObject({ fits: 'another', people: [{ name: 'Grace Sample' }] });
  });
});

describe("a name led by a word in the app's other languages", () => {
  const titles = ['Facilitation', 'Example delivery'];
  const clashOf = (words: string, names: string[]) => { const team = people(...names); return namesAnother(words, readTeamIntent(words, names[0]).kind, team[0], team, titles); };

  it('has rows for every language and every English lead', () => {
    expect(Object.keys(LEADS).sort()).toEqual(locales.filter((l) => l !== 'en').sort());
    const used = new Set(Object.values(FORMS).flat().map((f) => ENGLISH_LEAD.exec(f.words)?.[1]).filter(Boolean));
    expect([...used].sort()).toEqual(['for', 'of', 'to']);
    for (const [language, leads] of Object.entries(LEADS)) for (const lead of used) {
      const said = leads[lead as keyof typeof leads];
      expect(Array.isArray(said) ? said.length : said.none.length, `${language} ${lead}`).toBeGreaterThan(0);
    }
  });

  it.each(Object.keys(LEADS))('is never for the open person: %s', (language) => {
    const mine = LED_CROSSED.filter((c) => c.language === language), wrong: string[] = [];
    for (const { row, kind, words } of mine) {
      const clash = clashOf(words, [OPEN_NAME, ...row.team]);
      const got = clash ? clash.fits === 'another' && clash.people.length > 1 ? 'several' : clash.fits : readTeamIntent(words, OPEN_NAME).kind;
      // An act or a lock with a foreign word in it may be refused as unread, without a name; a comment names the person.
      if (got !== row.expected && !(got === 'unread' && !kind.endsWith('comment'))) wrong.push(`${words} => ${got}`);
    }
    expect(mine.length).toBeGreaterThan(0);
    expect(wrong).toEqual([]);
  });

  it.each([
    'Plan comment: untuk Ali bagus', 'Plan comment: untuk Ali: bagus', 'Plan comment: kepada Ali bagus', 'Plan comment: kepada Ali, bagus', 'Plan comment: bagi Ali kerja baik', 'Plan comment: bagus (untuk Ali)',
  ])('names the teammate: "%s"', (words) => {
    expect(clashOf(words, [OPEN_NAME, 'Ali Sample', 'Siti Sample'])).toMatchObject({ fits: 'another', people: [{ name: 'Ali Sample' }] });
  });

  it("finds the name in a goal's title too", () => {
    for (const words of ['Goal comment: Sales growth: untuk Siti bagus', 'Goal comment: Sales growth untuk Siti: bagus', 'Goal comment: Sales growth cho Siti: tốt', 'Goal comment: Sales growth สำหรับ Siti: ดี', 'Goal comment: Sales growth Siti-க்கு: நல்லது']) {
      expect(clashOf(words, [OPEN_NAME, 'Ali Sample', 'Siti Sample']), words).toMatchObject({ fits: 'another', people: [{ name: 'Siti Sample' }] });
    }
  });

  it('still takes an ordinary comment', () => {
    const team = [OPEN_NAME, 'Ali Sample', 'Siti Sample', 'Cho Example'];
    for (const words of [
      'Plan comment: bagus untuk Ali', 'Plan comment: untuk projek ini', 'Plan comment: untuk projek ini: bagus', 'Plan comment: kepada pelanggan', 'Plan comment: Kepada pelanggan: sentiasa mesra', 'Plan comment: bagi tahun 2027', 'Plan comment: Bagi tahun 2027: tingkatkan jualan',
      'Plan comment: untuk tahun depan, belajar daripada Ali', 'Plan comment: kerja baik untuk Ali dan pasukan', 'Plan comment: teruskan usaha', 'Plan comment: pada Ali ada banyak contoh', 'Plan comment: buat kursus bersama Siti', 'Goal comment: Facilitation: untuk suku kedua', 'Goal comment: Facilitation: bimbing Siti setiap minggu', 'Career comment: sedia untuk peranan lebih besar',
      'Plan comment: cho năm sau', 'Plan comment: cho năm sau: cần cố gắng', 'Plan comment: về dự án này: tốt', 'Plan comment: đối với khách hàng: luôn đúng hẹn', 'Plan comment: chờ Ali phản hồi', 'Plan comment: làm việc tốt với Ali', 'Plan comment: Cho Example học thêm',
      'Plan comment: สำหรับปีหน้า', 'Plan comment: สำหรับปีหน้า: พัฒนาต่อ', 'Plan comment: ถึงเป้าหมายแล้ว', 'Plan comment: ทำงานร่วมกับ Ali ได้ดี',
      'Plan comment: அடுத்த ஆண்டுக்கு', 'Plan comment: அடுத்த ஆண்டுக்கு: மேலும் கற்க', 'Plan comment: வாடிக்கையாளர்களுக்கு நல்ல சேவை', 'Plan comment: Ali உடன் நன்றாக வேலை செய்தார்', 'Plan comment: நல்ல வேலை Ali க்காக',
    ]) expect([words, clashOf(words, team)]).toEqual([words, null]);
  });
});

describe('a title beside a name', () => {
  const clashOf = (words: string, names: string[]) => { const team = people(...names); return namesAnother(words, readTeamIntent(words, names[0]).kind, team[0], team, ['Facilitation', 'Example delivery']); };
  const team = [OPEN_NAME, 'Ali Sample', 'Siti Sample', 'May Colleague'];

  it('has titles for every language', () => {
    expect(Object.keys(TITLED).sort()).toEqual([...locales].sort());
    for (const [language, titles] of Object.entries(TITLED)) expect(titles.length, `no titles are listed for "${language}"`).toBeGreaterThan(0);
  });

  it.each(Object.keys(TITLED))('is never for the open person: %s', (language) => {
    const mine = TITLED_CROSSED.filter((c) => c.language === language), wrong: string[] = [];
    for (const { row, kind, words } of mine) {
      const clash = clashOf(words, [OPEN_NAME, ...row.team]);
      const got = clash ? clash.fits === 'another' && clash.people.length > 1 ? 'several' : clash.fits : readTeamIntent(words, OPEN_NAME).kind;
      if (got !== row.expected && !(got === 'unread' && !kind.endsWith('comment'))) wrong.push(`${words} => ${got}`);
    }
    expect(mine.length).toBeGreaterThan(0);
    expect(wrong.slice(0, 20)).toEqual([]);
  });

  it.each([
    ['Plan comment: untuk Encik Ali bagus', 'Ali Sample'], ['Plan comment: cho anh Ali học thêm', 'Ali Sample'], ['Plan comment: Encik Ali: bagus', 'Ali Sample'], ['Plan comment: Mr Ali - good', 'Ali Sample'],
    ['Plan comment: Encik May, good', 'May Colleague'], ["Plan comment: Dato'Ali: good", 'Ali Sample'], ['Plan comment: untuk Tan Sri Dato Siti bagus', 'Siti Sample'], ['Plan comment: Mr Ali’s plan is good', 'Ali Sample'],
    ['Plan comment: Tan Sri Siti Sample-க்கு நல்லது', 'Siti Sample'], ['Record 95 for Encik May', 'May Colleague'], ['Give Puan May 95', 'May Colleague'], ['Approve competencies for Dr May', 'May Colleague'],
    ['Goal comment: Facilitation: untuk Puan Siti bagus', 'Siti Sample'],
  ])('names the teammate: "%s"', (words, name) => {
    expect(clashOf(words, team)).toMatchObject({ fits: 'another', people: [{ name }] });
  });

  it('reads a titled name with no break after it', () => {
    for (const [words, name] of [['Plan comment: untuk Encik day bagus', 'Siti Day'], ['Plan comment: Dato Seri Siti Day க்கு நல்லது', 'Siti Day']]) {
      expect(clashOf(words, [OPEN_NAME, 'Siti Day']), words).toMatchObject({ fits: 'another', people: [{ name }] });
    }
  });

  it('takes a title that is somebody’s name as the name, unless a name follows it', () => {
    const named = [OPEN_NAME, 'Anh Sample', 'Ong Colleague', 'Ali Sample'];
    for (const [words, name] of [['Plan comment: untuk Anh bagus', 'Anh Sample'], ['Plan comment: for Ong good', 'Ong Colleague'], ['Plan comment: cho anh Ali học', 'Ali Sample'], ['Plan comment: for Ong Colleague good', 'Ong Colleague']]) {
      expect(clashOf(words, named), words).toMatchObject({ fits: 'another', people: [{ name }] });
    }
    for (const words of [`Plan comment: cho anh ${OPEN_NAME} học`, 'Plan comment: for Ong Example good']) expect([words, clashOf(words, named)]).toEqual([words, null]);
  });

  it.each([
    ['Plan comment: สำหรับพี่สมชาย ดี', 'สมชาย ใจดี'], ['Plan comment: สำหรับดร.สมชาย ดี', 'สมชาย ใจดี'], ['Plan comment: สำหรับ น.ส.สมชาย ดี', 'สมชาย ใจดี'], ['Plan comment: น้องสมชาย: ดี', 'สมชาย ใจดี'],
    ['Plan comment: for Datuk Wira good', 'Wira Sample'], ['Plan comment: for Datuk Wira Ali good', 'Ali Sample'], ['Plan comment: for Dato Sri: good', 'Sri Sample'], ['Plan comment: untuk Toh Puan Siti bagus', 'Siti Sample'],
  ])('reads the name after a title: "%s"', (words, name) => {
    expect(clashOf(words, [...team, 'สมชาย ใจดี', 'Wira Sample', 'Sri Sample'])).toMatchObject({ fits: 'another', people: [{ name }] });
  });

  it('still takes a comment that only has a title in it, or titles the open person', () => {
    for (const words of [
      'Plan comment: untuk tuan rumah projek', 'Plan comment: kepada puan-puan pelanggan', 'Plan comment: cho em thời gian', 'Plan comment: for Dr appointments', 'Plan comment: en route to site',
      'Plan comment: for Dr: book early', 'Plan comment: untuk encik dan puan', 'Plan comment: bang up job on the launch', 'Plan comment: คุณภาพงานดี', 'Plan comment: นายจ้างพอใจ', 'Plan comment: 给经理：做得好',
      'Plan comment: 项目经理培训很好', 'Plan comment: திருப்திகரமான வேலை', 'Plan comment: chị em đoàn kết', 'Plan comment: Mr Example: good', 'Plan comment: untuk Puan Example Subject bagus', 'Plan comment: learn from Encik Ali',
      'Plan comment: bagus untuk Encik Ali', 'Career comment: ready for Datuk Seri level clients', 'Record 95 for Encik Example',
      'Plan comment: miss the deadline', 'Plan comment: bang on time', 'Plan comment: sir, noted', 'Plan comment: bro culture in the team', 'Plan comment: untuk saudara-mara pelanggan', 'Plan comment: cho bạn bè',
      'Plan comment: พี่น้อง', 'Plan comment: 为客户着想很好', 'Plan comment: to prof development', `Plan comment: for Datuk Wira ${OPEN_NAME}: good`, `Plan comment: for YB ${OPEN_NAME}: good`,
    ]) expect([words, clashOf(words, team)]).toEqual([words, null]);
  });
});

describe('Chinese written straight against a name', () => {
  const clashOf = (words: string, names: string[]) => { const team = people(...names); return namesAnother(words, readTeamIntent(words, names[0]).kind, team[0], team, ['Facilitation']); };
  const team = [OPEN_NAME, 'Ali Sample', '陈示例'];

  it.each([
    ['给Ali很好', 'Ali Sample'], ['给陈先生很好', '陈示例'], ['给陈先生：很好', '陈示例'], ['给陈经理的很好', '陈示例'], ['陈先生：很好', '陈示例'],
  ])('names the teammate: "%s"', (said, name) => {
    for (const words of [said, `Plan comment: ${said}`]) expect(clashOf(words, team), words).toMatchObject({ fits: 'another', people: [{ name }] });
  });

  it('asks where two have the surname, and reports a surname nobody has', () => {
    expect(clashOf('Plan comment: 给陈先生很好', [...team, '陈范例'])).toMatchObject({ fits: 'another', people: [{ name: '陈示例' }, { name: '陈范例' }] });
    expect(clashOf('Plan comment: 给王先生：很好', team)).toMatchObject({ fits: 'unknown' });
  });

  it('still takes a comment for the open person, or one that mentions a teammate', () => {
    for (const words of ['Plan comment: 给陈先生很好', 'Plan comment: 给陈先生：很好']) expect([words, clashOf(words, ['陈示例', 'Ali Sample'])]).toEqual([words, null]);
    for (const words of ['Plan comment: 很好，向Ali学习', 'Plan comment: 很好，继续用Excel', 'Plan comment: 对Excel很熟练']) expect([words, clashOf(words, team)]).toEqual([words, null]);
  });
});

describe('a long message written without spaces', () => {
  const team = people(OPEN_NAME, 'สมชาย ใจดี', '陈示例', 'மாதிரி உதாரணம்', ...Array.from({ length: 196 }, (_, i) => `Sample${i} Person${i}`));
  const long = (unit: string) => unit.repeat(Math.ceil(5000 / unit.length)).slice(0, 5000);

  // The limit leaves room for a busy machine.
  it.each([
    ['a Thai sentence', 'ในปีนี้คุณทำงานได้ดีมากและส่งมอบงานตรงเวลาทุกโครงการขอให้พัฒนาทักษะการนำเสนอและการสื่อสารกับลูกค้าต่อไปในปีหน้า'],
    ['Thai letters', long('กขคงจชซดตถทนบปพ')], ['Chinese letters', long('很好做得不错继续努力')], ['Tamil letters', long('அகசதபமநலவ')], ['mixed letters', long('abcกขคง很好做அகசத')],
    ['one title repeated', long('Encik ')], ['one Thai title repeated', long('ดร')], ['one goal title repeated', long('Facilitation ')],
  ])('is read within a second: %s', (_what, text) => {
    for (const message of [`Plan comment: ${text}`, `Plan comment: for ${text}`, `${text} 95`]) {
      const from = performance.now();
      namesAnother(message, readTeamIntent(message, OPEN_NAME).kind, team[0], team, ['Facilitation']);
      expect(performance.now() - from).toBeLessThan(1000);
    }
  });
});

describe('the words a command leaves over', () => {
  const ACT = ['Lock the KPI results', 'Approve the competencies', 'Close the plan', 'Lock it', 'Approve everything'];
  it('refuses every act with a word it would drop', () => {
    for (const act of ACT) for (const more of ['but change statement 3 to no', 'for everyone', 'for both', 'for all', 'for the rest', 'and tell me who is left', 'and raise the band', 'with a note', 'except statement 3', 'last Tuesday', '3', 'for my team', 'as agreed']) {
      expect(readTeamIntent(`${act} ${more}`, 'Example Subject').kind, `${act} ${more}`).toBe('unread');
    }
  });
  it('refuses words after a colon that only closing a plan records', () => {
    for (const words of ['close it: talked about next year', 'Lock the KPI results: well done', 'Approve the competencies: well done', 'approve everything: all good', 'lock: fine', 'Confirm KPI: ', 'close it on 2027-01-04']) {
      const intent: TeamIntent = readTeamIntent(words, 'Example Subject');
      expect(intent.kind, words).toBe(words === 'Confirm KPI: ' ? 'act' : 'unread');
    }
    expect(readTeamIntent('close the plan: talked about next year')).toEqual({ kind: 'act', acts: ['plan'], not: [], heldOn: null, text: 'talked about next year' });
  });
  it('refuses a part left out with more in it', () => {
    expect(readTeamIntent('approve the plan, not the competencies for statement 2').kind).toBe('unread');
    for (const words of ['Approve the competencies but not now', 'approve the plan but not for her']) expect(readTeamIntent(words).kind, words).toBe('unread');
  });
  it('tells how a comment starts instead of passing on one the review chat would not read', () => {
    for (const words of ['Please plan comment: good', 'Plan comments: good', 'Goal comment on the first goal: good']) expect(readTeamIntent(words, 'Example Subject').kind, words).toBe('unread');
  });
  it.each([
    ['Confirm all KPI results', ['results']], ['lock the kpis', ['results']], ['Ok, lock the KPI results now please', ['results']], ['Could you please approve the results?', ['results']], ['sign off the scorecard', ['results']],
    ['Approve competency review', ['competencies']], ['approve the competency results', ['competencies']], ['approve only the competencies, thanks', ['competencies']], ['Approve the competencies for Example', ['competencies']],
    ['Close development plan', ['plan']], ["close Example's career plan", ['plan']], ['Close the plan held on 2027-01-04', ['plan']],
    ['lock it', []], ['approve both', []], ['approve everything', []], ['submit that', []], ['approve it for him', []],
  ])('still does the ordinary "%s"', (words, acts) => {
    expect(readTeamIntent(words, 'Example Subject')).toMatchObject({ kind: 'act', acts });
  });
  it('still answers what is not a command', () => {
    for (const [words, kind] of [['Who is left?', 'left'], ['can you confirm who is left?', 'left'], ['yes', 'hold'], ['approve', 'hold'], ["don't close the plan", 'hold'], ['Open Ng', 'open'], ['raise the band', 'band'], ['How did the year go?', 'other']] as const) expect(readTeamIntent(words, 'Example Subject').kind, words).toBe(kind);
  });
});
