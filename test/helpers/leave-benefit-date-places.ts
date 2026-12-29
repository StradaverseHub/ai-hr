/** 52307561 revision 2 — where the Benefit Effective card has everything, for its two browser tests: to half a pixel. */
const rect = (el: Element) => { const r = el.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map((n) => Math.round(n * 2) / 2); };
const at = (el: Element) => rect(el).join(' ');
/** A line of text may say something else and be longer or shorter; where it starts, and the height it takes, may not change. */
const line = (el: Element) => { const [left, top, , height] = rect(el); return [left, top, height].join(' '); };
const named = (name: string) => document.querySelector(`[data-testid="benefit-effective-${name}"]`);
const label = (el: Element, i: number) => `${i} ${el.tagName} ${el.getAttribute('data-testid') ?? el.getAttribute('name') ?? ''}`;

/** THE JOB GRADE, THE DATE AND THE BOX, with every line that belongs to them: the same places in every state there is, whatever
 *  is shown or not shown below them. */
export function fixedPlaces(): Record<string, string> {
  const card = named('card')!, fields = card.querySelector('form > div')!;
  const [left, top, width] = rect(card);
  const parts = [card.querySelector('[data-ui-section-header]')!, fields, ...fields.querySelectorAll('input, a, label, p, [data-date-field]')];
  return { card: [left, top, width].join(' '), ...Object.fromEntries(parts.map((el, i) => [label(el, i), at(el)])) };
}

/** Every place on the card that must stay where it is as long as the box stays ticked, or stays not ticked: the comparison or the
 *  prompt in its place, the notes, the message's area, fields, buttons, links and headings. What is inside the notes and inside
 *  the message's area comes and goes there; the two themselves stay. */
export function cardPlaces(): Record<string, string> {
  const card = named('card')!;
  const areas = { comparison: card.querySelector('[data-stale]') ?? named('enter-date'), notes: named('notes'), area: named('area') };
  const fields = [...card.querySelectorAll('input, button, a, h3, form, label')].filter((el) => !named('notes')?.contains(el) && !named('area')?.contains(el));
  return {
    card: at(card),
    ...Object.fromEntries(Object.entries(areas).map(([name, el]) => [name, el ? at(el) : 'not there'])),
    ...Object.fromEntries(fields.map((el, i) => [label(el, i), ['A', 'H3', 'LABEL'].includes(el.tagName) ? line(el) : at(el)])),
  };
}

/** The two boxes of the comparison; null while they are not there. */
export function boxPlaces(): string[] | null {
  const boxes = ['not-ticked', 'ticked'].map(named).filter((el) => el !== null);
  return boxes.length ? boxes.map(at) : null;
}
