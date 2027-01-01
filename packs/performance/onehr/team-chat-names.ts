/**
 * Who a typed message means (the line manager's team chat). Pure, as team-chat-model.ts. Whom a command names is read
 * from its own words; whom a comment is for is read from its start ("for Ng: good", "Ng - good", "for Ng good") or its end
 * ("good (for Ng)"). A colleague mentioned inside a comment stays a mention.
 */
const words = (list: string) => new Set(list.split(' '));
/** The only words a command may hold beside its date and the open person's name. Any other word would not be recorded
    or followed, so it refuses the command: "a", "my" and "plans" are not here, as they can mean the whole team. */
export const FILL = words('lock approve confirm close sign off signoff finalise finalize submit accept '
  + 'kpi kpis result results performance scorecard assessment competency competencies competence competences review rating ratings development career plan conversation answers statements '
  + 'the it this that these those them him his her their all both everything rest of for me and but also only just too then now yet please thanks thank you ok okay yes');
/** Ordinary words some people are called. Alone, one is a name only where it is written as one: "for May", "May's", "Approve May". */
const ORDINARY = words([...FILL].join(' ') + ' a an my our your we us he she i is are was were be been being am has have had do does did done can could would should will may might must shall '
  + 'to with on up at in or not if as by from no so go such than except without other apart rather instead never dont who what when where why how which '
  + 'mark bill art pat rich frank drew chase grant dean sue hope joy grace faith rose summer may june april august ray guy man low long young new old good well best better more less high fair fine '
  + 'bright wise kind real main king page day song sun son see say set show open check look add note record change move rate sales price stone field case bin binti pros cons');
/** Words that follow "for", "of", "to" or "give" without being anybody: "for next year: ...", "to improve: ...". */
const COMMON = words([...ORDINARY].join(' ') + ' next last this every each any some another one two three first second third half full final overall whole top key big small short great strong clear '
  + 'year years quarter month months week weeks today tomorrow future present past time date deadline start end january february march july september october november december monday tuesday wednesday thursday friday '
  + 'goal goals target targets actual actuals figure figures score scores mark marks band bands number numbers amount total value percent points point item items line lines part parts section objective objectives skill skills behaviour behaviours statement '
  + 'improve improvement improvements develop grow growth learn learning training course courses work working job role roles reach meet keep build make take get give help support lead leading leadership manage managing become prepare consider continue focus finish complete achieve strengthen '
  + 'example examples instance reference information info context detail details feedback advice comment comments remark remarks notes reason reasons evidence attention credit guidance ideas idea tips summary draft reply answer question thought thoughts '
  + 'team teams company business department unit group customer customers client clients employee employee\'s colleague colleagues person people everyone everybody someone anyone staff manager himself herself themselves myself yourself me them '
  + 'delivery quality safety cost costs revenue profit budget project projects process service compliance efficiency productivity attendance above below met exceeded zero 明年 今年 下年 将来 未来 大家');
/** Malay "for" and "to". "pada" and "buat" are left out: they are ordinary words. */
const MALAY = 'untuk kepada bagi';
const LED = words(`for of to about re regarding on 给 給 为 為 致 对 對 ${MALAY}`);
/** The titles people put before a name, and the Chinese ones put after it. A title is stepped over to reach the name;
    on its own it is never anybody. */
const TITLES = {
  before: 'mr|mrs|ms|miss|mdm|madam|dr|ir|ts|encik|en|puan|pn|cik|tuan|dato|datuk|datin|tan sri|puan sri|dato sri|dato seri|datuk sri|datuk seri|datin sri|datin seri|datuk wira|tun|toh puan|prof|bro|sir|yb|haji|hajah|hj|hjh|abang|bang|kak|kakak|saudara|saudari|anh|chị|em|ông|bà|cô|chú|bạn|bác|thầy|திரு|திருமதி|คุณ|นาย|นาง|นางสาว|พี่|น้อง|ดร|น.ส.|นส',
  after: '先生|女士|小姐|经理|經理',
};
/** After these a name nobody has is reported. */
const STRICT = words('for of to 给 給 为 為 致 对 對');
/** After these a teammate's name needs no break. */
const RUNS_ON = words([...STRICT, MALAY].join(' '));
/** The word after one of these is written as a name, as after "for". */
const MARKS = words(`${MALAY} 给 給 为 為 对 對 致 cho gui den toi cua ve voi สำหรับคุณ สำหรับ ถึง ของ เรียน คุณ เกี่ยวกับ`.normalize('NFKD'));
/** Vietnamese and Thai, matched as written: folded, "chờ" (wait) would read as "cho" (for). */
const VIETNAMESE = 'dành cho|cho|gửi cho|gửi đến|gửi tới|gửi|đến|tới|về|của|đối với'.normalize('NFKC');
const THAI = 'สำหรับ|ถึง|ของ|เกี่ยวกับ|เรียน'.normalize('NFKC');
const OTHER_LEAD = new RegExp(`^\\s*(?:(?:${VIETNAMESE})(?=\\s)|(?:${THAI})(?:\\s*${'คุณ'.normalize('NFKC')})?)\\s*(?=\\S)`, 'iu');
/** Tamil puts "to", "for" and "of" after the name, joined, hyphenated or apart. */
const TAMIL_JOIN = '(?:(?:ுக்|உக்|விற்|ிற்|க்)(?:கு|காக)|(?:யு|ு)டைய|உடைய|யின்|ின்|இன்)(?![\\p{L}\\p{M}])';
const TAMIL_WORD = new RegExp(`^${TAMIL_JOIN}$`, 'u');
const TAMIL_AFTER = new RegExp(`^(\\s*(?:\\p{L}[\\p{L}\\p{M}']*[ \\-]+){0,4}?\\p{L}[\\p{L}\\p{M}']*?)[ \\-]*${TAMIL_JOIN}`, 'u');
/** Where a name in another script touches Thai or Tamil letters, or a Latin name touches Chinese ones. */
const SCRIPT_EDGE = /(?<=[\p{Script=Thai}\p{Script=Tamil}]\p{M}*)(?=\p{Script=Latin})|(?<=\p{Script=Latin}\p{M}*)(?=[\p{Script=Thai}\p{Script=Tamil}])|(?<=\p{Script=Thai}\p{M}*)(?=[\p{Script=Tamil}\p{Script=Han}])|(?<=[\p{Script=Tamil}\p{Script=Han}]\p{M}*)(?=\p{Script=Thai})|(?<=\p{Script=Han}\p{M}*)(?=\p{Script=Latin})|(?<=\p{Script=Latin}\p{M}*)(?=\p{Script=Han})/gu;
const LEADS = `for|of|to|${MALAY.replaceAll(' ', '|')}|${VIETNAMESE}`;
const IN_TITLE = new RegExp(`\\s(?:(?:(?:${LEADS})\\s+|(?:${THAI}|[给給为為致对對])\\s*)(?:(?!\\s(?:${LEADS}|${THAI})\\s).)+|\\p{L}[\\p{L}\\p{M}']*[ \\-]*${TAMIL_JOIN})$`, 'iu');
const GREET = words('please ok okay hi hello hey dear note comment remark feedback this is');
const FILLER = words([...FILL].join(' ') + ' goal goals comment remark 的');
const GIVEN = /^(?:to|give|award|score|rate|tell|send)$/;
/** A request to put something down, which the review chat may turn into a saved draft. */
const RECORDS = /^\W*(?:(?:please|ok(?:ay)?|yes|now|and|can|could|would|you|let'?s)[ ,]+)*(?:give|record|set|put|enter|score|rate|award|add|note|save|mark|change|update|write|log|key in|fill|tell|send)\b/i;

/** A Chinese command with someone or something straight after it, and what that may be besides a person. */
const HAN_COMMAND = /^\W*(?:请|請)?(?:批准|核准|确认|確認|锁定|鎖定|关闭|關閉|给|給)\s*(\p{Script=Han}{2,4}?)(?=的|\P{Script=Han}|$)/u;
const HAN_COMMON = /计划|計劃|能力|结果|結果|目标|目標|绩效|績效|评|評|发展|發展|全部|所有|一切|这|這|那|他|她|它|我|你|大家|意见|意見|建议|建議|分/;

export type Said = { word: string; owned: boolean; after: boolean; led: boolean; given: boolean; capital: boolean; titled?: boolean };
/** A text's words, marks folded ("Zoë" is "zoe"), each with how it was written. Names are split the same way. */
export function saidIn(raw: string): Said[] {
  const text = raw.normalize('NFKC').replace(/[’‘ʼ`]/g, "'").replace(/(?<![\p{L}\p{N}])[asd]\/[lpo](?![\p{L}\p{N}])/giu, ' ');
  const out: Said[] = [];
  for (const m of text.matchAll(/[\p{L}\p{N}\p{M}][\p{L}\p{N}\p{M}']*/gu)) {
    const owned = /'s$/i.test(m[0]) || /s'$/i.test(m[0]);
    const word = m[0].replace(/'s$/i, '').replace(/'+$/, '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('en').replace(/đ/g, 'd');
    const last = out.at(-1), before = out.at(-2);
    const after = !!last && (/^(?:for|of)$/.test(last.word) || /^(?:and|or)$/.test(last.word) && !!before?.after);
    out.push({ word, owned, after, led: !!last && MARKS.has(last.word), given: !!last && GIVEN.test(last.word), capital: /^\p{Lu}/u.test(m[0]) && !!last && !/[.!?:：\n]\s*$/.test(text.slice(0, m.index)) });
    if (last && TAMIL_WORD.test(word)) last.led = true;
  }
  return out;
}
const partsOf = (name: string) => saidIn(name).map((t) => t.word);
const BEFORE = TITLES.before.split('|').map(partsOf).sort((x, y) => y.length - x.length);
const AFTER = new RegExp(`(?<=[\\p{L}\\p{M}] ?)(?:${TITLES.after})`, 'gu');
/** "Ng先生's" is "Ng's". */
const OWNED_AFTER = new RegExp(`(?<=[\\p{L}\\p{M}]) ?(?:${TITLES.after})(?=['’‘ʼ\`]s)`, 'gu');
/** Thai writes a title against the words around it: it stands apart before a space, a Latin name or another title. */
const THAI_TITLES = TITLES.before.split('|').filter((t) => /^\p{Script=Thai}/u.test(t)).sort((x, y) => y.length - x.length).join('|').replaceAll('.', '\\.').normalize('NFKC');
const THAI_TITLE = new RegExp(`(?:${THAI_TITLES})(?=\\s|\\.|\\p{Script=Latin}|${THAI_TITLES})`, 'gu');
/** A name written against its Thai title. */
const AFTER_THAI_TITLE = new RegExp(`(?:${THAI_TITLES})$`, 'u');
/** "Dato'Ali" is two words. */
const JOINED = /(?<!\p{L})(dato)['’‘ʼ`](?=\p{L}{2})/giu;
const isNumber = (word: string | undefined) => !!word && /^\p{N}/u.test(word);

/** Scripts written without spaces: a name is looked for inside the run of letters. */
const UNSPACED = /^[\p{Script=Han}\p{Script=Thai}\p{Script=Hiragana}\p{Script=Katakana}]{2,}\p{M}*$/u;
/** `base`: the whole name. `parts`: what may stand for it, a Chinese given name without its surname included. */
function namesOf(name: string): { base: string[]; parts: string[] } {
  const said = partsOf(name), han = said.length > 0 && said.every((p) => /^\p{Script=Han}+$/u.test(p));
  const base = han ? [said.join('')] : said, chars = [...base.join('')];
  return { base, parts: han ? [...base, ...said, ...(chars.length >= 3 ? [chars.slice(1).join('')] : []), ...(chars.length === 4 ? [chars.slice(2).join('')] : [])] : base };
}
/** What a Chinese teammate is called by surname and title: "陈先生". A name of three letters or more may have two as its surname. */
function bySurname(base: readonly string[]): string[] {
  const chars = [...(base[0] ?? '')];
  if (base.length !== 1 || chars.length < 2 || !chars.every((c) => /\p{Script=Han}/u.test(c))) return [];
  const surnames = chars.length >= 3 ? [chars[0], chars.slice(0, 2).join('')] : [chars[0]];
  return surnames.flatMap((s) => TITLES.after.split('|').map((title) => s + title));
}
/** Tamil joins "to", "of" and the like to the name's end, changing its last mark. */
const isPart = (part: string, word: string) => part === word || /^\p{Script=Tamil}/u.test(part) && part.length >= 3 && word.startsWith(part.replace(/\p{M}$/u, ''));

/** Words in a command that are neither its own nor the open person's name. */
export function strayWords(text: string, person: string): string[] {
  const mine = namesOf(person).parts;
  return saidIn(text).filter((t) => !FILL.has(t.word) && !mine.some((n) => isPart(n, t.word))
    && !((t.after || t.owned) && t.word.length >= 3 && mine.some((n) => n.startsWith(t.word)))).map((t) => t.word);
}

/** `another`: only someone else. `both`: the words fit the open person too. `unknown`: a name nobody in the team has. */
export type Clash<T> = { fits: 'another' | 'both' | 'unknown'; people: T[] };

/** Breaks between a name and the words for them. Soft ones (a comma, a stop, a tight hyphen) also stand inside a sentence. */
const BREAK = /[:;∶=>→|()[\]\n]|\s+[-‐‑‒–—―−~]+|[-‐‑‒~]+\s|[–—―−]+|[,.!?。、]|[-‐‑‒]/g;
const SOFT = /^[,.!?。、\-‐‑‒]$/;

export function nameReader<T extends { name: string }>(open: T, team: readonly T[], titles: readonly string[] = []) {
  const names = team.map((person) => {
    const { base, parts } = namesOf(person.name);
    return { person, base, parts: [...parts, ...bySurname(base)] };
  });
  const surnamed = [...new Set(names.flatMap((n) => bySurname(n.base)))];
  /** A Chinese title is stepped over, except where it and the surname before it are what a teammate is called. */
  const overTitle = (by: string) => (m: string, at: number, all: string) => {
    const upTo = all.slice(Math.max(0, at - 2), at + m.length);
    return surnamed.some((s) => upTo.endsWith(s)) ? m : by;
  };
  const mine = names.find((n) => n.person === open)?.parts ?? namesOf(open.name).parts;
  const titled = new Set(titles.flatMap(partsOf));
  const unspaced = [...new Set(names.flatMap((n) => n.parts.filter((p) => UNSPACED.test(p))))].sort((x, y) => y.length - x.length);
  /** "批准陈伟明" holds a name with no space before it. */
  const split = (raw: string) => unspaced.length ? raw.normalize('NFKC').replace(new RegExp(unspaced.join('|'), 'gu'), (m, at: number, all: string) =>
    `${/[\p{L}\p{N}]/u.test(all[at - 1] ?? '') || AFTER_THAI_TITLE.test(all.slice(Math.max(0, at - 8), at)) ? ' ' : ''}${m}${/[\p{L}\p{N}]/u.test(all[at + m.length] ?? '') ? ' ' : ''}`) : raw.normalize('NFKC');
  const holding = (run: string[]) => names.filter((n) => run.every((w) => n.parts.some((p) => isPart(p, w))));
  const starting = (w: string) => names.filter((n) => n.parts.some((p) => isPart(p, w) || w.length >= 3 && p.startsWith(w)));
  const known = (w: string) => holding([w]).length > 0 || w.length >= 3 && !ORDINARY.has(w) && starting(w).length > 0;
  const nobody = (w: string) => !COMMON.has(w) && !isNumber(w) && !titled.has(w) && !known(w);

  /** A text's words with the titles taken out. A title that is also somebody's name stays one, unless a name follows
      it. The word after a title is written as a name. */
  function bare(words: readonly Said[]): Said[] {
    const said = [...words], out: Said[] = [];
    for (let i = 0; i < said.length;) {
      // "Datuk Wira" with a Wira in the team and no name after it is the title "Datuk" and then Wira.
      const title = BEFORE.find((t) => t.every((w, k) => said[i + k]?.word === w) && !(t.length > 1 && BEFORE.some((s) => s.length === 1 && s[0] === t[0])
        && holding(t.slice(1)).length && !known(said[i + t.length]?.word ?? ''))), next = title && said[i + title.length];
      if (title && (!holding(title).length || next && known(next.word) && !holding([...title, next.word]).length)) {
        const { after, given } = said[i];
        i += title.length;
        if (next) said[i] = { ...next, after: next.after || after, given: next.given || given, led: true, titled: true };
      } else out.push(said[i++]);
    }
    return out;
  }
  const read = (text: string) => bare(saidIn(text.replace(OWNED_AFTER, overTitle('')).replace(AFTER, overTitle(' ')).replace(JOINED, '$1 ').replace(THAI_TITLE, ' $& ')));

  /** Whole names come first, at any length; the start of a name counts only when no whole one does. */
  function whom(said: Said[], how: 'command' | 'records' | 'passed' | 'address'): Clash<T> | null {
    const command = how === 'command', address = how === 'address';
    const found: (typeof names)[] = [];
    said = bare(said);
    for (let i = 0; i < said.length;) {
      let end = i;
      while (end < said.length && holding(said.slice(i, end + 1).map((t) => t.word)).length) end += 1;
      const run = said.slice(i, Math.max(end, i + 1)), spoken = run.map((t) => t.word), next = said[i + run.length]?.word, first = i === 0;
      i += run.length;
      const whole = end > i - run.length ? holding(spoken) : [];
      const marked = (t: Said) => t.after || t.led || t.owned || address || how === 'records' && t.given;
      if (whole.length) {
        const full = whole.filter((n) => n.base.length === spoken.length && n.base.every((p) => spoken.some((w) => isPart(p, w))));
        const asName = run.some((t) => !ORDINARY.has(t.word) || marked(t) || t.capital) || first && isNumber(next) || run.length > 1 && full.length > 0;
        // The open person's own full name is theirs, even where a longer name holds the same words.
        if (asName && !(full.length === 1 && full[0].person === open)) found.push(whole);
        continue;
      }
      const [t] = run;
      if (t.word.length < 3 || ORDINARY.has(t.word) || !command && !marked(t)) continue;
      const near = starting(t.word);
      // "Alis results": the name with its apostrophe left out.
      found.push(near.length || !command || !t.word.endsWith('s') ? near : starting(t.word.slice(0, -1)));
    }
    const clash = found.filter((f) => f.some((n) => n.person !== open));
    const another = clash.filter((f) => !f.some((n) => n.person === open)), use = another.length ? another : clash;
    return use.length ? { fits: another.length ? 'another' : 'both', people: [...new Set(use.flat().map((n) => n.person))] } : null;
  }

  /** The words after "for", "to", "please" and the like. `strict`: the last of them was "for", "of" or "to".
      `runs`: it was one of those, or the same in another language. */
  function afterLead(segment: string): { said: Said[]; led: boolean; strict: boolean; runs: boolean } {
    let text = split(segment).replace(SCRIPT_EDGE, ' ').replace(/^(\s*)([给給为為致对對])(?=\p{L})/u, '$1$2 ');
    // A teammate may be called what a lead word is spelt as: both words together are then the name.
    const two = saidIn(text).slice(0, 2).map((t) => t.word);
    const plain = (two.length === 2 && holding(two).length ? text : text.replace(OTHER_LEAD, '')).replace(TAMIL_AFTER, '$1 ');
    const other = plain !== text;
    text = plain;
    const said = read(text);
    let led = other, strict = false, runs = other;
    while (said.length && (LED.has(said[0].word) || GREET.has(said[0].word)) && !(said.length === 1 && known(said[0].word))) { const { word } = said.shift()!; led ||= LED.has(word); strict = STRICT.has(word); runs = RUNS_ON.has(word); }
    return { said, led, strict, runs };
  }

  /** "for Ng good": a teammate straight after "for", "of" or "to", with no break. An ordinary word with no capital
      ("for an early start") counts only as somebody's first name, and a name nobody has is only words here. */
  function runsOn(text: string): Clash<T> | null {
    const { said, runs } = afterLead(text);
    if (!runs || !said.length) return null;
    let end = 0;
    while (end < said.length && holding(said.slice(0, end + 1).map((t) => t.word)).length) end += 1;
    const [t] = said;
    if (!end) return t.word.length >= 3 && !COMMON.has(t.word) ? whom([t], 'address') : null;
    if (end === 1 && COMMON.has(t.word) && !t.capital && !t.titled && !names.some((n) => isPart(n.base[0], t.word))) return null;
    return whom(said.slice(0, end), 'address');
  }

  /** "for Ng's plan" is for someone; "Learn from Ng" is not. Undefined: not an address. Null: the open person's. */
  function addressed(segment: string, rule: { bare: 'any' | 'rare' | 'never'; strangers: 'any' | 'capital' | 'never' }): Clash<T> | null | undefined {
    const { said, led, strict } = afterLead(segment);
    const people = said.filter((t) => known(t.word));
    if (people.length && said.every((t) => known(t.word) || FILLER.has(t.word))) {
      const fits = led || rule.bare === 'any' || rule.bare === 'rare' && people.some((t) => t.titled || !ORDINARY.has(t.word));
      return fits ? whom(said, 'address') : undefined;
    }
    const rest = said.filter((t) => !FILLER.has(t.word) && !mine.includes(t.word));
    const stranger = strict && rest.length > 0 && rest.length <= 3 && rest.every((t) => nobody(t.word))
      && (rule.strangers === 'any' || rule.strangers === 'capital' && rest.every((t) => t.capital));
    return stranger ? { fits: 'unknown', people: [] } : undefined;
  }

  /** Whom a comment, the talk or a KPI is for, from its first words. The longest reading wins: "Anne-Marie:" is not "Anne".
      `breaks`: only a name set off by a colon, a dash or the like. */
  function atStart(body: string, breaks = false): Clash<T> | null {
    const text = body.normalize('NFKC').replace(/^[\s@([{"'*]+/, '');
    for (const m of [...text.slice(0, 90).matchAll(BREAK)].reverse()) {
      const soft = SOFT.test(m[0]), who = addressed(text.slice(0, m.index), { bare: soft ? 'rare' : 'any', strangers: soft ? 'never' : 'any' });
      if (who !== undefined) return who;
    }
    const [first, second] = read(split(text));
    if (first?.owned && known(first.word) && /^(?:plans?|goals?|review|results?|kpis?|competenc\w+|career|scorecard)$/.test(second?.word ?? '')) return whom([first], 'address');
    return breaks ? null : runsOn(text);
  }
  /** The same from its last words: "good - Ng", "good, for Ng". `title`: a KPI's or goal's name, where "for Ng" needs no break. */
  function atEnd(body: string, title = false): Clash<T> | null {
    const text = body.normalize('NFKC').replace(/[\s.!?)\]。"']+$/, ''), breaks = [...text.matchAll(BREAK)].slice(-4);
    const inTitle = title ? text.match(IN_TITLE) : null;
    // A name nobody has is reported only after the English words.
    if (inTitle) { const who = addressed(inTitle[0], { bare: 'never', strangers: /^\s(?:for|of|to)\s/i.test(inTitle[0]) ? 'capital' : 'never' }); if (who) return who; }
    // The longest reading wins here too: "- Anne-Marie" is not "Marie".
    for (const at of breaks) {
      const tail = text.slice(at.index + at[0].length), hard = !SOFT.test(at[0]) && !/[:;∶]/.test(at[0]) && !/\b(?:and|or)\b|&/i.test(tail);
      const who = addressed(tail, { bare: hard ? 'any' : 'never', strangers: at[0] === '-' ? 'never' : 'capital' });
      if (who !== undefined) return who;
    }
    return null;
  }

  /** A message for the review chat: every word is read, and a figure for a name nobody has is not passed on. */
  function passedOn(raw: string, opens: boolean): Clash<T> | null {
    // A KPI's or goal's own name is not a person's: "Set Grace period to 95".
    let text = split(raw).replace(SCRIPT_EDGE, ' ');
    for (const title of titles) if (title.trim()) text = text.replace(new RegExp(title.normalize('NFKC').replace(SCRIPT_EDGE, ' ').replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu'), ' - ');
    const said = read(text), records = RECORDS.test(text) || said.some((t) => isNumber(t.word));
    const who = whom(said, records ? 'records' : 'passed') ?? atStart(text, true) ?? (records ? atStart(text.slice(text.search(/[:：]/) + 1), true) : null) ?? atEnd(text);
    if (who) return who;
    const han = text.match(HAN_COMMAND)?.[1];
    if (han && !HAN_COMMON.test(han) && !mine.includes(han) && !titled.has(han)) return { fits: 'unknown', people: [] };
    if (!records && !opens) return null;
    const stranger = said.some((t, i) => nobody(t.word) && !mine.includes(t.word) && !(t.word.length >= 3 && mine.some((n) => n.startsWith(t.word)))
      && (t.owned || t.after || records && t.given || opens && i > 0 && said[i - 1].word === 'open' || opens && t.capital && i === said.length - 1
        || records && i === 0 && !RECORDS.test(text) && isNumber(said[1]?.word)));
    return stranger ? { fits: 'unknown', people: [] } : null;
  }

  return { command: (raw: string) => whom(read(split(raw).replace(SCRIPT_EDGE, ' ')), 'command'), atStart, atEnd, passedOn };
}
