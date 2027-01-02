/**
 * Board 10581fd1 — THE BROWSER'S BACK ON A LEAVE TYPE WITH UNSAVED CHANGES, WHERE ITS DOCUMENT ENDS, in Chromium, Firefox and WebKit.
 *
 * Back to another page of the same document tells the screen first. Back to another document does not: it leaves, and all there is then
 * is the browser's own question, which Safari on an iPhone does not ask. HR gets there by a bookmark, a link in a mail, a click on a
 * list that is still loading, or a reload. Held here, each in a page of its own with the real guard (test/helpers/own-page.ts):
 *
 *   · HR is asked our question, once, and the browser asks nothing; Stay keeps the address, the step and what was typed; Leave goes
 *     where Back leads in one press. The same where the browser has no question of its own;
 *   · Back to another step asks nothing; the next one asks;
 *   · quick repeated presses never leave without an answer and never ask two of our questions;
 *   · no entry is left that HR notices: after Save or Discard one press leaves; a screen without changes gets no entry;
 *   · a drawing by the router in between, a Save and a reload do not make the guard forget where it stands;
 *   · the page HR goes to takes its time and the leave type stays on the screen until then: their answer stands, nothing is asked and no
 *     entry is added to that page; come back to the leave type meanwhile, they are asked again;
 *   · the browsers without the Navigation API (Safari before 26.2, Firefox before 147): nothing is lost, for one question too many.
 *
 * Not shown here: an iPhone. The browser without a question of its own stands for it; no real iPhone was used. Nor what a browser's
 * own Back button passes over (Chromium and Safari skip entries that a page added by itself): these presses come from the test.
 * The real pages with Next's router: test/leave-config-workspace-10581fd1-rendered.test.ts.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { commands } from 'vitest/browser';
import en from '../messages/en.json';
import { LEAVE_TYPE_HREF, leaveTypeScreenHref } from '../lib/leave-configuration-tabs';
import type { OwnPageRequest, OwnPageSeen } from './helpers/own-page';

const LEAVE_ID = '10581fd1-0000-4000-8000-000000000001';
const LIST = LEAVE_TYPE_HREF;
const TYPE = leaveTypeScreenHref(LEAVE_ID);
const POLICY = leaveTypeScreenHref(LEAVE_ID, 'policy');
const QUESTION = en.admin.leave.workspaceSaveFirstTitle.replace('{name}', 'Fictional Leave');
const STAY = en.admin.leave.workspaceLeaveUnsavedStay;
const LEAVE = en.admin.leave.workspaceLeaveUnsavedLeave;
/** Another site with links to these addresses, as a mail or a page of bookmarks. */
const elsewhere = (...links: string[]) => `http://elsewhere.test/?links=${links.map((link) => encodeURIComponent(encodeURIComponent(link))).join('+')}`;

const ask = async (request: OwnPageRequest) => (await commands.ownPage(request)) as OwnPageSeen;
const PAGE = { script: '/test/helpers/leave-back-page.tsx', navigation: '/test/helpers/leave-back-router.ts' };
const open = (at: string, ...without: ('navigation' | 'beforeunload')[]) => ask({ do: 'open', at, ...PAGE, without });
const press = (name: string) => ask({ do: 'press', name });
const type = (field: 'type' | 'policy', text: string) => ask({ do: 'type', field, text });
const back = () => ask({ do: 'back' });
const forward = () => ask({ do: 'forward' });
const reload = () => ask({ do: 'reload' });
const run = (script: string) => ask({ do: 'run', script });

/** What HR has before them. `native`: the browser asked in its own words, which it must not where our question can. */
const shown = (page: OwnPageSeen) => ({ at: page.at, step: page.drawn, asked: page.asked, native: page.native });
const on = (at: string, step: string, asked: string[] = []) => ({ at, step, asked, native: 0 });
const FROM = elsewhere(TYPE, POLICY);
const away = on(FROM, 'elsewhere');

afterEach(async () => {
  await commands.ownPage({ do: 'close' });
});

describe('10581fd1 · Back leaves the document', () => {
  for (const without of [[], ['beforeunload']] as const) {
    it(`from another site${without.length ? ', in a browser that asks nothing itself' : ''}: our question, as often as Back is pressed; Leave goes back in one press`, async () => {
      await open(FROM, ...without);
      await press('Link 1');
      await type('type', '7');
      for (let times = 0; times < 2; times++) {
        const asked = await back();
        expect([shown(asked), asked.values.type]).toEqual([on(TYPE, 'type', [QUESTION]), '7']);
        const stayed = await press(STAY);
        expect([shown(stayed), stayed.values.type]).toEqual([on(TYPE, 'type'), '7']);
      }
      await back();
      expect(shown(await press(LEAVE))).toEqual(away);
    });

    it(`from a page of the application that was another document${without.length ? ', in a browser that asks nothing itself' : ''}`, async () => {
      await open(LIST, ...without);
      await press('Type at once');
      await type('type', '7');
      const asked = await back();
      expect([shown(asked), asked.values.type]).toEqual([on(TYPE, 'type', [QUESTION]), '7']);
      // Save in the question saves, and then goes on.
      expect(shown(await press('Save'))).toEqual(on(LIST, 'list'));
    });

    it(`after going from step to step${without.length ? ', in a browser that asks nothing itself' : ''}: no question to the step before, then ours`, async () => {
      await open(FROM, ...without);
      await press('Link 1');
      await press('Policy');
      await type('policy', '5');
      const first = await back();
      expect([shown(first), first.values.policy]).toEqual([on(TYPE, 'type'), '5']);
      const asked = await back();
      expect([shown(asked), asked.values.policy]).toEqual([on(TYPE, 'type', [QUESTION]), '5']);
      const stayed = await press(STAY);
      expect([shown(stayed), stayed.values.policy]).toEqual([on(TYPE, 'type'), '5']);
      await back();
      expect(shown(await press(LEAVE))).toEqual(away);
    });
  }

  it('typed on the first step, then on to the next: Back goes to the first without a question, and the next one asks', async () => {
    await open(FROM);
    await press('Link 1');
    await type('type', '7');
    await press('Policy');
    await type('policy', '5');
    expect(shown(await back())).toEqual(on(TYPE, 'type'));
    const asked = await back();
    expect([shown(asked), asked.values]).toEqual([on(TYPE, 'type', [QUESTION]), { type: '7', policy: '5' }]);
    await press(STAY);
    // The way on still works as before.
    const next = await press('Policy');
    expect([shown(next), next.values]).toEqual([on(POLICY, 'policy'), { type: '7', policy: '5' }]);
  });

  it('after a reload on the second step: no question to the step before, then ours, and Stay keeps everything', async () => {
    await open(FROM);
    await press('Link 1');
    await press('Policy');
    await reload();
    await type('policy', '5');
    expect(shown(await back())).toEqual(on(TYPE, 'type'));
    const asked = await back();
    expect([shown(asked), asked.values.policy]).toEqual([on(TYPE, 'type', [QUESTION]), '5']);
    const stayed = await press(STAY);
    expect([shown(stayed), stayed.values.policy]).toEqual([on(TYPE, 'type'), '5']);
  });

  it('a value typed a moment before Back, not drawn yet: asked where the page before is of the same document', async () => {
    await open(LIST);
    await press('Type');
    await run('hand.drawsAfter = 400');
    await run("(() => { const field = document.querySelector('input[name=type]'); field.value = '7'; field.dispatchEvent(new Event('input', { bubbles: true })); history.back(); })()");
    const asked = await ask({ do: 'look' });
    expect([shown(asked), asked.values.type]).toEqual([on(TYPE, 'type', [QUESTION]), '7']);
  });
});

/** Quicker than a hand. What happens under 20 ms is in the decision record: it is not always our question then. */
describe('10581fd1 · quick presses', () => {
  for (const apart of [40, 80, 130]) {
    it(`three presses, ${apart} ms apart: never out without an answer, and never two of our questions`, async () => {
      await open(FROM);
      await press('Link 1');
      await type('type', '7');
      await run(`(() => { for (let n = 0; n < 3; n++) setTimeout(() => history.back(), n * ${apart}); })()`);
      const asked = await ask({ do: 'look' });
      expect([asked.at, asked.drawn, asked.values.type, asked.asked]).toEqual([TYPE, 'type', '7', [QUESTION]]);
      await press(STAY);
      // And the guard is as it was.
      const again = await back();
      expect([again.at, again.values.type, again.asked]).toEqual([TYPE, '7', [QUESTION]]);
      const left = await press(LEAVE);
      expect([left.at, left.drawn]).toEqual([FROM, 'elsewhere']);
    });
  }

  // Firefox does this now and then after quick presses (full checks 53206720494 and 53213400280); here every browser does, every time.
  it('a return the browser never makes: our question still comes at every Back, and Stay and Leave do what they say', async () => {
    const DROPS = "(() => { const never = new Promise(() => {}); window.navigation.traverseTo = () => ({ committed: never, finished: never }); })()";
    await open(FROM);
    await press('Link 1');
    await type('type', '7');
    await run(DROPS);
    for (let times = 0; times < 3; times++) {
      const asked = await back();
      expect([shown(asked), asked.values.type]).toEqual([on(TYPE, 'type', [QUESTION]), '7']);
      const stayed = await press(STAY);
      expect([shown(stayed), stayed.values.type]).toEqual([on(TYPE, 'type'), '7']);
    }
    // Not answered: after a moment the next Back is kept here too.
    await back();
    await new Promise((done) => setTimeout(done, 1_200));
    expect(shown(await back())).toEqual(on(TYPE, 'type', [QUESTION]));
    expect(shown(await press(LEAVE))).toEqual(away);
  });

  it('Back while the question is open: still one question, and Stay and Leave do what they say', async () => {
    await open(FROM);
    await press('Link 1');
    await type('type', '7');
    await back();
    await back();
    const asked = await back();
    expect([shown(asked), asked.values.type]).toEqual([on(TYPE, 'type', [QUESTION]), '7']);
    expect(shown(await press(STAY))).toEqual(on(TYPE, 'type'));
    await back();
    await back();
    expect(shown(await press(LEAVE))).toEqual(away);
  });
});

describe('10581fd1 · nothing is left that HR notices', () => {
  it('without a change: no entry is added, Forward works, and the browser is not asked to ask', async () => {
    await open(FROM);
    const opened = await press('Link 1');
    const next = await press('Policy');
    expect(next.length).toBe(opened.length + 1);
    expect(shown(await back())).toEqual(on(TYPE, 'type'));
    expect(shown(await forward())).toEqual(on(POLICY, 'policy'));
    await back();
    expect(shown(await back())).toEqual(away);
    const again = await forward();
    expect([shown(again), again.length]).toEqual([on(TYPE, 'type'), next.length]);
    await run("(() => { const event = new Event('beforeunload', { cancelable: true }); dispatchEvent(event); document.querySelector('input').value = String(event.defaultPrevented); })()");
    expect((await ask({ do: 'look' })).values.type).toBe('false');
  });

  for (const done of ['Save now', 'Discard'] as const) {
    it(`after ${done}: Back leaves in one press without a question, and a new change is asked about`, async () => {
      await open(FROM);
      const opened = await press('Link 1');
      const typed = await type('type', '7');
      expect(typed.length, 'one entry more, with the same address').toBe(opened.length + 1);
      const saved = await press(done);
      expect([saved.length, shown(saved)]).toEqual([typed.length, on(TYPE, 'type')]);
      const more = await type('type', '8');
      expect(more.length, 'and no second one').toBe(typed.length);
      expect(shown(await back())).toEqual(on(TYPE, 'type', [QUESTION]));
      await press(STAY);
      await press(done);
      expect(shown(await back())).toEqual(away);
    });
  }

  it('after Save and a reload Back still leaves in one press; with a new change it asks', async () => {
    await open(FROM);
    await press('Link 1');
    await type('type', '7');
    await press('Save now');
    await reload();
    await type('type', '8');
    const asked = await back();
    expect([shown(asked), asked.values.type]).toEqual([on(TYPE, 'type', [QUESTION]), '8']);
    await press(STAY);
    await press('Discard');
    expect(shown(await back())).toEqual(away);
  });

  it('left by a link: Back opens the leave type once, and then the page HR came from', async () => {
    await open(FROM);
    await press('Link 1');
    await type('type', '7');
    expect(shown(await press('List'))).toEqual(on(TYPE, 'type', [QUESTION]));
    expect(shown(await press(LEAVE))).toEqual(on(LIST, 'list'));
    const opened = await back();
    expect([shown(opened), opened.values.type]).toEqual([on(TYPE, 'type'), '']);
    expect(shown(await back())).toEqual(away);
  });

  it('the first page of a tab: there is nothing to go back to, so nothing is asked', async () => {
    const opened = await ask({ do: 'open', at: TYPE, ...PAGE, first: true });
    expect(opened.length).toBe(1);
    await type('type', '7');
    const still = await back();
    expect([shown(still), still.values.type, still.length]).toEqual([on(TYPE, 'type'), '7', 1]);
  });

  it('Forward to another document loses nothing either', async () => {
    await open(FROM);
    await press('Link 1');
    await press('Other at once');
    await back();
    await type('type', '7');
    const still = await forward();
    expect([shown(still), still.values.type]).toEqual([on(TYPE, 'type'), '7']);
    expect(shown(await back())).toEqual(on(TYPE, 'type', [QUESTION]));
    expect(shown(await press(LEAVE))).toEqual(away);
  });
});

describe('10581fd1 · the router and the screen write the address too', () => {
  it('from the list of the same document: asked, no entry added, and Leave shows the list', async () => {
    await open(LIST);
    const opened = await press('Type');
    await type('type', '7');
    const asked = await back();
    expect([shown(asked), asked.values.type, asked.length, asked.index]).toEqual([on(TYPE, 'type', [QUESTION]), '7', opened.length, opened.index]);
    await press(STAY);
    await back();
    const left = await press(LEAVE);
    expect([shown(left), left.length, left.index]).toEqual([on(LIST, 'list'), opened.length, opened.index! - 1]);
  });

  for (const from of ['the list', 'another site'] as const) {
    it(`the router writes while HR is being brought back (from ${from}): the same question, and Leave still goes there`, async () => {
      await open(from === 'the list' ? LIST : FROM);
      await press(from === 'the list' ? 'Type' : 'Link 1');
      await type('type', '7');
      await run('hand.writesAtBack()');
      const asked = await back();
      expect([shown(asked), asked.values.type]).toEqual([on(TYPE, 'type', [QUESTION]), '7']);
      expect(shown(await press(LEAVE))).toEqual(from === 'the list' ? on(LIST, 'list') : away);
    });
  }

  it('the address of the step changed without leaving it, as the search of the employees does: Back shows the earlier one, then asks', async () => {
    await open(FROM);
    await press('Link 2');
    await type('policy', '5');
    await run("history.replaceState(null, '', location.href + '&q=a')");
    await run("history.pushState(null, '', location.href + 'b')");
    expect(shown(await back())).toEqual(on(`${POLICY}&q=a`, 'policy'));
    expect(shown(await back())).toEqual(on(POLICY, 'policy'));
    const asked = await back();
    expect([shown(asked), asked.values.policy]).toEqual([on(POLICY, 'policy', [QUESTION]), '5']);
    expect(shown(await press(LEAVE))).toEqual(away);
  });
});

describe('10581fd1 · the page HR goes to takes its time, and the leave type is on the screen until it is there', { timeout: 60_000 }, () => {
  const wait = (ms: number) => run(`new Promise((done) => setTimeout(done, ${ms}))`);
  const OTHER = '/admin/fictional';
  /** From another site to `page`, the first of its document, and by the router to the leave type. */
  const openedFrom = async (page: string, ...without: ('navigation' | 'beforeunload')[]) => {
    await open(elsewhere(page), ...without);
    await press('Link 1');
    await press('Type');
  };
  const left = on(elsewhere(LIST), 'elsewhere');

  for (const [name, page, drawn] of [['the list', LIST, 'list'], ['another page', OTHER, 'other']] as const) {
    it(`Leave to ${name}, the first page of the document: no entry is added to it, and one press goes on from there`, async () => {
      await openedFrom(page);
      const length = (await type('type', '7')).length;
      await back();
      await run('hand.answers.after = 5000');
      const waiting = await press(LEAVE);
      expect([shown(waiting), waiting.length, waiting.entries, waiting.index]).toEqual([on(page, 'type'), length, [page, TYPE], 0]);
      const later = await wait(1_600);
      expect([shown(later), later.length, later.entries, later.index], 'longer than a second').toEqual([on(page, 'type'), length, [page, TYPE], 0]);
      const there = await wait(4_000);
      expect([shown(there), there.length, there.entries, there.index]).toEqual([on(page, drawn), length, [page, TYPE], 0]);
      expect(shown(await back())).toEqual(on(elsewhere(page), 'elsewhere'));
    });
  }

  for (const without of [[], ['beforeunload']] as const) {
    it(`another Back while it waits goes on, and HR is not asked what they have answered${without.length ? ', in a browser that asks nothing itself' : ''}`, async () => {
      await openedFrom(LIST, ...without);
      await type('type', '7');
      await back();
      await run('hand.answers.after = 6000');
      await press(LEAVE);
      expect(shown(await wait(1_600))).toEqual(on(LIST, 'type'));
      expect(shown(await back())).toEqual(left);
    });
  }

  for (const [name, again, at, step] of [['Forward', forward, TYPE, 'type'], ['a step', () => press('Policy'), POLICY, 'policy']] as const) {
    it(`back to the leave type by ${name} while it waits: what was typed is there, and is asked about again`, async () => {
      await openedFrom(LIST);
      await type('type', '7');
      await back();
      await run('hand.answers.after = 5000');
      await press(LEAVE);
      await wait(1_600);
      const here = await again();
      expect([shown(here), here.values.type]).toEqual([on(at, step), '7']);
      await run('hand.answers.after = 0');
      expect((await wait(4_000)).drawn, 'the list HR turned away from does not come any more').toBe(step);
      const asked = await back();
      expect([shown(asked), asked.values.type]).toEqual([on(at, step, [QUESTION]), '7']);
      expect(shown(await press(LEAVE))).toEqual(on(LIST, 'list'));
      expect(shown(await back())).toEqual(left);
    });
  }

  it('nothing was unsaved at Back, and HR types while it waits: no entry is added to the list either', async () => {
    await openedFrom(LIST);
    await run('hand.answers.after = 4000');
    await back();
    const waiting = await type('type', '7');
    expect([shown(waiting), waiting.entries, waiting.index]).toEqual([on(LIST, 'type'), [LIST, TYPE], 0]);
    const there = await wait(4_000);
    expect([shown(there), there.entries, there.index]).toEqual([on(LIST, 'list'), [LIST, TYPE], 0]);
    expect(shown(await back())).toEqual(left);
  });

  it('in a browser without the Navigation API', async () => {
    await openedFrom(LIST, 'navigation');
    await type('type', '7');
    const length = (await back()).length;
    await run('hand.answers.after = 5000');
    await press(LEAVE);
    const later = await wait(1_600);
    expect([shown(later), later.length]).toEqual([on(LIST, 'type'), length]);
    const there = await wait(4_000);
    expect([shown(there), there.length]).toEqual([on(LIST, 'list'), length]);
    expect(shown(await back())).toEqual(left);
  });
});

describe('10581fd1 · a browser without the Navigation API', () => {
  it('asks our question where the document ends, and Save or Discard leaves one press', async () => {
    await open(FROM, 'navigation', 'beforeunload');
    await press('Link 1');
    await type('type', '7');
    const asked = await back();
    expect([asked.entries, shown(asked), asked.values.type]).toEqual([null, on(TYPE, 'type', [QUESTION]), '7']);
    await press(STAY);
    await press('Discard');
    expect(shown(await back())).toEqual(away);
  });

  it('asks once too often on the way to the step before: Stay keeps everything, and Leave goes one step back with everything still there and guarded', async () => {
    await open(FROM, 'navigation', 'beforeunload');
    await press('Link 1');
    await press('Policy');
    await type('policy', '5');
    const early = await back();
    expect([shown(early), early.values.policy]).toEqual([on(POLICY, 'policy', [QUESTION]), '5']);
    const stayed = await press(STAY);
    expect([shown(stayed), stayed.values.policy]).toEqual([on(POLICY, 'policy'), '5']);
    await back();
    const before = await press(LEAVE);
    expect([shown(before), before.values.policy]).toEqual([on(TYPE, 'type'), '5']);
    const asked = await back();
    expect([shown(asked), asked.values.policy]).toEqual([on(TYPE, 'type', [QUESTION]), '5']);
    await press(STAY);
    await back();
    expect(shown(await press(LEAVE))).toEqual(away);
  });
});
