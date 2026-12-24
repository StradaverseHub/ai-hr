/**
 * A table's scroll wrapper holds the hidden labels inside it, so the page behind it never slides sideways.
 *
 * WHAT WENT WRONG. A screen-reader-only label (`sr-only`) is `position: absolute`. A wrapper that only says `overflow-x-auto` is
 * not positioned, so it neither holds nor clips such a label: the label of a column beyond the right edge counted as part of
 * <main>, and the whole page could be dragged sideways into empty space on a phone. `relative` on the wrapper holds it.
 *
 * WHAT THIS READS. Every .tsx of the application, as JSX: a wrapper that scrolls sideways, is not positioned, and has an `sr-only`
 * element inside it with nothing positioned in between. A label drawn by another component inside the wrapper is not seen here;
 * the shared `tableWrapCls` is positioned for that reason. test/phone-width-tables-rendered.test.ts measures it in a browser.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { tableWrapCls } from '../components/ui';

const ROOTS = ['app', 'components', 'packs'];
const POSITIONED = new Set(['relative', 'absolute', 'fixed', 'sticky']);
const SCROLLS = /^(?:[\w@/[\]=-]+:)*overflow(?:-x)?-(?:auto|scroll)$/;

/** Fixed by pull request 706, which was open when this test was written. Delete this list once that change is in main. */
const FIXED_IN_706 = ['components/leave/adjustment-list.tsx', 'components/leave/generate-records.tsx'];

type Element = ts.JsxElement | ts.JsxSelfClosingElement;
const isElement = (node: ts.Node): node is Element => ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node);
const tagOf = (el: Element) => (ts.isJsxElement(el) ? el.openingElement : el);

/** The class names written in an element's `className`; the shared wrapper's constant stands for the classes it holds. */
function classesOf(el: Element): string[] {
  for (const attribute of tagOf(el).attributes.properties) {
    if (!ts.isJsxAttribute(attribute) || attribute.name.getText() !== 'className') continue;
    return (attribute.initializer?.getText() ?? '').replace(/\btableWrapCls\b/g, ` ${tableWrapCls} `).split(/[\s'"`{}(),?$]+/).filter(Boolean);
  }
  return [];
}

/** `file:line` of each wrapper that lets a hidden label out, with the lines of the labels. */
function lettingLabelsOut(name: string, source: string): string[] {
  const file = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const line = (node: ts.Node) => file.getLineAndCharacterOfPosition(node.getStart()).line + 1;
  const found: string[] = [];
  const labelsIn = (node: ts.Node, labels: number[]) => {
    if (isElement(node)) {
      const classes = classesOf(node);
      // A caption is laid out at the table's left edge whatever the table's width, so it never widens the page.
      if (classes.includes('sr-only') && tagOf(node).tagName.getText() !== 'caption') labels.push(line(node));
      if (classes.some((c) => POSITIONED.has(c))) return labels;
    }
    ts.forEachChild(node, (child) => void labelsIn(child, labels));
    return labels;
  };
  const walk = (node: ts.Node) => {
    if (ts.isJsxElement(node)) {
      const classes = classesOf(node);
      if (classes.some((c) => SCROLLS.test(c)) && !classes.some((c) => POSITIONED.has(c))) {
        const labels = node.children.flatMap((child) => labelsIn(child, []));
        if (labels.length) found.push(`${name}:${line(node)} (hidden label on line ${[...new Set(labels)].join(', ')})`);
      }
    }
    ts.forEachChild(node, walk);
  };
  walk(file);
  return found;
}

describe('a table wrapper holds the hidden labels inside it', () => {
  it('the shared wrapper is positioned', () => {
    expect(tableWrapCls.split(' ')).toEqual(expect.arrayContaining(['relative', 'overflow-x-auto']));
  });

  it('no wrapper in the application lets a hidden label out', () => {
    const files = ROOTS.flatMap((root) => readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.tsx')).map((f) => join(root, f)));
    const sources = files.map((f) => [f, readFileSync(f, 'utf8')] as const).filter(([, source]) => /overflow(?:-x)?-(?:auto|scroll)/.test(source) && source.includes('sr-only'));
    expect(sources.length, 'the screens were read').toBeGreaterThan(50);
    expect(sources.filter(([f]) => !FIXED_IN_706.includes(f)).flatMap(([f, source]) => lettingLabelsOut(f, source)), 'add `relative` to the className of each wrapper').toEqual([]);
  });

  it('sees the mistake, and only the mistake', () => {
    const table = (wrapper: string, inside: string) => lettingLabelsOut('x.tsx', `const x = <div className=${wrapper}><table><thead><tr><th>${inside}</th></tr></thead></table></div>;`);
    const label = '<span className="sr-only">Actions</span>';
    expect(table('"overflow-x-auto"', label)).toHaveLength(1);
    expect(table('"max-h-96 overflow-auto rounded-md"', label)).toHaveLength(1);
    expect(table("{cn('overflow-x-auto', wide && 'border')}", label)).toHaveLength(1);
    expect(table('"overflow-x-auto"', '{rows.map((row) => <label className="sr-only">{row.name}</label>)}')).toHaveLength(1);
    expect(table('"md:relative overflow-x-auto"', label), 'positioned only on a wide screen').toHaveLength(1);

    expect(table('"relative overflow-x-auto"', label)).toEqual([]);
    expect(table('{`${tableWrapCls} mt-4`}', label)).toEqual([]);
    expect(table('"overflow-x-auto"', `<span className="relative">${label}</span>`), 'held inside the cell').toEqual([]);
    expect(lettingLabelsOut('x.tsx', 'const x = <div className="overflow-x-auto"><table><caption className="sr-only">Runs</caption></table></div>;'), 'a caption').toEqual([]);
  });
});
