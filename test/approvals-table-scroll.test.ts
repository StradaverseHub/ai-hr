import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/** The page, and the two leave tables it shares with Leave › HR › Approve on Behalf (8c6b510b). */
const files = ['page.tsx', 'leave-tables.tsx'].map((name) =>
  ts.createSourceFile(name, readFileSync(new URL(`../app/approvals/${name}`, import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX));

describe('approval tables remain reachable inside their cards', () => {
  it('places every approval table directly inside its own horizontal scroll container', () => {
    const tables: ts.JsxElement[] = [];
    const walk = (node: ts.Node) => {
      if (ts.isJsxElement(node) && node.openingElement.tagName.getText() === 'table') tables.push(node);
      ts.forEachChild(node, walk);
    };
    files.forEach(walk);
    // Non-vacuity: the six existing table queues must all be inspected.
    expect(tables).toHaveLength(6);
    for (const table of tables) {
      const wrapper = table.parent;
      expect(ts.isJsxElement(wrapper)).toBe(true);
      if (!ts.isJsxElement(wrapper)) throw new Error('Table has no element scroll container');
      expect(wrapper.openingElement.tagName.getText()).toBe('div');
      expect(wrapper.openingElement.attributes.getText()).toContain('className="overflow-x-auto"');
      expect(wrapper.openingElement.attributes.getText()).toContain('data-approvals-table-scroll');
    }
  });
});
