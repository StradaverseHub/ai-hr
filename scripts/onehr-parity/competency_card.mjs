// Records what OneHR's own card functions answer on invented cases (tcPagesOf, tcRemarkRule, todoNote in
// static/journey_chat.js; _tc_comp_pages in app.py). Reads the named commit, changes nothing in OneHR.
// Usage: node scripts/onehr-parity/competency_card.mjs <OneHR checkout> [commit] > test/fixtures/onehr/competency-card-golden.json
import { execFileSync } from 'node:child_process';

const [repo, commit = '30b0b8e3'] = process.argv.slice(2);
const show = (path) => execFileSync('git', ['-C', repo, 'show', `${commit}:${path}`], { maxBuffer: 1 << 28 }).toString();
const js = show('static/journey_chat.js');
const cut = (name) => {
  const from = js.indexOf(`  function ${name}(`);
  if (from < 0) throw new Error(`${name} is gone from OneHR`);
  return js.slice(from, js.indexOf('\n  }\n', from) + 4);
};
const source = ['tcPagesOf', 'tcRemarkRule', 'todoNote', 'tcAnswerOf'].map((name) => {
  if (name !== 'tcAnswerOf') return cut(name);
  return js.split('\n').find((line) => line.startsWith('  function tcAnswerOf('));
}).join('\n');
const make = new Function('tc', 'document', `${source}\nreturn { tcPagesOf, tcRemarkRule, todoNote };`);
const page = { createElement: () => ({ setAttribute() {} }) };

const item = (id, title, future, answer) => ({ assignment_id: id, title, is_future: future, answer });
const sets = {
  pairs: [{ category: 'Technical', items: [item(1, 'Skill A', false, null), item(2, 'Skill B', false, null), item(3, 'Skill A', true, null)] },
    { category: 'Core', items: [item(4, 'Skill A', false, null), item(5, 'Skill C', false, null), item(6, 'Skill C', true, null)] }],
  one: [{ category: '', items: [item(1, 'Skill A', false, null)] }],
  empty: [],
};
const rules = [{ high_pct: 75, w_current: 1, w_future: 1.5, w_dev_current: 0, w_dev_future: 0 },
  { high_pct: 75, w_current: 2, w_future: 3, w_dev_current: 1, w_dev_future: 1.5 },
  { high_pct: 75, w_current: 1, w_future: 1, w_dev_current: 1, w_dev_future: 1 },
  { high_pct: 75, w_current: 0, w_future: 0, w_dev_current: 0, w_dev_future: 0 }];
const python = (groups) => JSON.parse(execFileSync('python3', ['-I', '-c', `
import ast, json, sys
tree = ast.parse(sys.stdin.buffer.read())
fn = next(n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == '_tc_comp_pages')
ns = {}
exec(compile(ast.Module([fn], []), 'onehr', 'exec'), ns)
print(json.dumps(ns['_tc_comp_pages'](json.loads(sys.argv[1]))))`, JSON.stringify(groups)], { input: show('app.py'), maxBuffer: 1 << 28 }).toString());
const brief = (pages) => pages.map((p) => ({ key: p.key, category: p.category, title: p.title, ids: p.items.map((i) => String(i.assignment_id)) }));

const pages = Object.entries(sets).map(([name, groups]) => {
  const card = brief(make({ pending: {} }, page).tcPagesOf(groups));
  if (JSON.stringify(card) !== JSON.stringify(brief(python(groups)))) throw new Error(`OneHR's page and server disagree: ${name}`);
  return { name, groups, want: card };
});
const tones = [];
for (const [r, rule] of rules.entries()) {
  for (let bits = 0; bits < 3 ** 6; bits += r ? 7 : 1) {
    const pending = {};
    for (let i = 0, left = bits; i < 6; i += 1, left = Math.floor(left / 3)) if (left % 3) pending[i + 1] = left % 3 === 1 ? 'yes' : 'no';
    tones.push([r, Object.entries(pending).map(([k, v]) => k + v[0]).join(' '), make({ pending }, page).tcRemarkRule({ groups: sets.pairs, remark_rule: rule })]);
  }
}
const todo = [[1, 1], [1, 0], [4, 2], [4, 4], [4, 0], [2, 1]].map(([n, here]) =>
  [n, here, make({ pending: {} }, page).todoNote(n, here, 'competency', 'competencies').textContent]);
process.stdout.write(`${JSON.stringify({ commit, rules, pages, tones, todo })}\n`);
