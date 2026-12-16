/**
 * A SERVER component may pass a client component only SERIALISABLE props.
 *
 * ⚠️ THIS FILE EXISTS BECAUSE r123 SHIPPED A BROKEN PAGE TO PRODUCTION AND NOTHING IN THE GATE SAW IT.
 *
 * 10e96227 dropped `ChipMultiSelect` (a 'use client' component) into
 * app/admin/leave-config/types/page.tsx (a server component) and passed it two closures over the server's
 * translator, `removeLabelFor` and `countLabelFor`. React cannot serialise a function across the boundary,
 * so it threw at RENDER time and the whole Entitlements tab returned "This page couldn't load". The
 * reporter raised it as b55fdf33.
 *
 * WHY EVERY EXISTING GATE STEP MISSED IT, which is the part worth internalising:
 *   - `tsc --noEmit` is happy: a function prop is perfectly well-typed.
 *   - `next build` is happy: this is a RUNTIME serialisation error, not a build error.
 *   - the suite is happy: this repo's component tests are static source scans and core-behaviour tests
 *     against the database. Nothing rendered the page.
 *   - the idiom LOOKED safe because every other ChipMultiSelect caller lives inside
 *     components/leave-type-panel.tsx, which is itself a client component — where function props are legal.
 *
 * So the defect is invisible to types, invisible to the build, and invisible to every test that does not
 * actually render. A static scan is the cheapest thing that can see it, and that is what this is.
 *
 * WHAT IT CHECKS: for each server component under app/ (no 'use client' at the top), find JSX elements
 * whose tag is a known client component and flag any prop whose value is an arrow function or a function
 * expression. That is exactly the shape React refuses.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(here, '..');

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === '.next' || entry.startsWith('.')) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.tsx$/.test(entry)) out.push(full);
  }
  return out;
}

const isClientFile = (src: string) => /^\s*['"]use client['"]\s*;/m.test(src.slice(0, 400));

/** Every component file that declares 'use client', by exported component name. */
function clientComponentNames(): Map<string, string> {
  const byName = new Map<string, string>();
  for (const dir of ['components', 'app']) {
    for (const file of walk(join(ROOT, dir))) {
      const src = readFileSync(file, 'utf8');
      if (!isClientFile(src)) continue;
      for (const m of src.matchAll(/export\s+(?:default\s+)?function\s+([A-Z]\w*)/g)) {
        byName.set(m[1], relative(ROOT, file));
      }
      for (const m of src.matchAll(/export\s+const\s+([A-Z]\w*)\s*[:=]/g)) {
        byName.set(m[1], relative(ROOT, file));
      }
    }
  }
  return byName;
}

/**
 * Function-valued JSX props on `<Tag ...>`, scanned crudely but conservatively: we only look at the
 * attribute region between the tag name and the first `>` at depth zero, and only flag `prop={(…) =>` or
 * `prop={function`. Event handlers (onX) are excluded — a server component cannot legally use them either,
 * but they are a different, louder mistake and this file is about the quiet one.
 */
function functionPropsOn(src: string, tag: string): { prop: string; line: number }[] {
  const found: { prop: string; line: number }[] = [];
  const re = new RegExp(`<${tag}(\\s)`, 'g');
  for (const m of src.matchAll(re)) {
    const start = m.index!;
    let i = start;
    let depth = 0;
    for (; i < src.length; i++) {
      const c = src[i];
      if (c === '{') depth++;
      else if (c === '}') depth--;
      else if (c === '>' && depth === 0) break;
    }
    const attrs = src.slice(start, i);
    for (const p of attrs.matchAll(/(\w+)=\{\s*(?:\([^)]*\)|\w+)\s*=>/g)) {
      if (!/^on[A-Z]/.test(p[1])) found.push({ prop: p[1], line: src.slice(0, start).split('\n').length });
    }
    for (const p of attrs.matchAll(/(\w+)=\{\s*function\b/g)) {
      if (!/^on[A-Z]/.test(p[1])) found.push({ prop: p[1], line: src.slice(0, start).split('\n').length });
    }
    // 7f6ca478 — A FUNCTION ONE LEVEL DOWN IS STILL A FUNCTION, and the two scans above only see one at
    // the TOP of an attribute value. `labels={{ runsInMonth: (n) => t(…) }}` slipped straight through:
    // tsc was clean, the suite was green, and every request to /payroll returned 500 with "Functions
    // cannot be passed directly to Client Components". Found by rendering, which is the only reason we
    // know this hole existed.
    //
    // Scoped deliberately to OBJECT-LITERAL props (`name={{ … }}`) — the shape that actually broke.
    // Not widened to every brace: a prop holding a JSX element (`header={<Foo onClick={…} />}`) may
    // legitimately carry a handler bound inside another client component, and flagging those would make
    // this guard cry wolf. A guard with a known, documented edge beats one nobody trusts.
    for (const p of attrs.matchAll(/(\w+)=\{\{/g)) {
      if (/^on[A-Z]/.test(p[1])) continue;
      let j = p.index! + p[0].length - 1; // sit on the inner '{'
      let d = 0;
      for (; j < attrs.length; j++) {
        if (attrs[j] === '{') d++;
        else if (attrs[j] === '}') { d--; if (d === 0) break; }
      }
      const body = attrs.slice(p.index! + p[0].length, j);
      // A PROPERTY WHOSE VALUE IS A FUNCTION — `key: (a) => …` or `key: function`. Deliberately NOT a
      // bare search for `=>`: `items: xs.map((x) => f(x))` contains an arrow that is CALLED during
      // render and yields plain data, which is perfectly serializable. Measured — the loose version
      // flagged four such sites already in the tree (payroll-policy, personnel, import, analytics),
      // and a guard that reports four false alarms on day one is one nobody will trust on day two.
      // The params group forbids nested parens, which is what separates a function VALUE from an
      // IIFE: `allowedKinds: (() => {…})()` yields data and is fine, `runsInMonth: (n) => …` does not.
      if (/(?:^|[{,\s])\w+\s*:\s*(?:\([^()]*\)|\w+)\s*=>/.test(body) || /(?:^|[{,\s])\w+\s*:\s*function\s*\(/.test(body)) {
        found.push({ prop: p[1], line: src.slice(0, start).split('\n').length });
      }
    }
  }
  return found;
}

describe('b55fdf33 · a server component may not pass functions to a client component', () => {
  it('no server file under app/ passes a function prop to a known client component', () => {
    const clients = clientComponentNames();
    expect(clients.size, 'client components discovered').toBeGreaterThan(5);

    const offences: string[] = [];
    for (const file of walk(join(ROOT, 'app'))) {
      const src = readFileSync(file, 'utf8');
      if (isClientFile(src)) continue; // a client caller may pass functions freely
      for (const [name, defFile] of clients) {
        if (!new RegExp(`<${name}(\\s|/|>)`).test(src)) continue;
        for (const hit of functionPropsOn(src, name)) {
          offences.push(`${relative(ROOT, file)}:${hit.line} passes ${hit.prop}={…} to <${name}> (${defFile})`);
        }
      }
    }
    expect(offences, `server→client function props:\n${offences.join('\n')}`).toEqual([]);
  });

  it('the half-day card reaches ChipMultiSelect through the client wrapper, not directly', () => {
    // The specific regression. Kept alongside the general rule because the general scan is heuristic and
    // this one is exact — if the scan is ever weakened, this still fails.
    //
    // a6fe37fc ROUND 5 (cutover) — RE-POINTED. The half-day full-deduction card is a COMPANY rule and
    // moved to `/admin/leave-config/company-rules` (IA §2.0.3); the Entitlements page is a redirect stub
    // now and `components/leave-type-panel.tsx`, the client component this file's header names as the
    // reason the idiom LOOKED safe, was deleted with it. The regression this case pins is unchanged: a
    // SERVER component may not hand a function across the boundary, and the wrapper is what stops it.
    // r281 (a73d1e14) — RE-POINTED AGAIN, and the regression this case pins is unchanged: a SERVER
    // component may not hand a function across the boundary, and the wrapper is what stops it. The card
    // moved off Company rules to the Special Setting row, where the reporter asked for it under a heading
    // of its own. Both files are read, so the wrapper cannot be bypassed on either.
    const page = readFileSync(join(ROOT, 'app/admin/leave-config/special-setting/page.tsx'), 'utf8');
    expect(page).not.toContain('<ChipMultiSelect');
    expect(page).not.toMatch(/from '@\/components\/ui\/chip-multi-select'/);
    expect(page).toContain('<HalfDayCompanyPicker');
    const leftBehind = readFileSync(join(ROOT, 'app/admin/leave-config/company-rules/page.tsx'), 'utf8');
    expect(leftBehind).not.toContain('<ChipMultiSelect');
    expect(leftBehind, 'the card must not survive on the screen it left').not.toContain('<HalfDayCompanyPicker');

    const wrapper = readFileSync(join(ROOT, 'components/leave/half-day-company-picker.tsx'), 'utf8');
    expect(isClientFile(wrapper), 'the wrapper must be a client component').toBe(true);
    expect(wrapper).toContain('useTranslations');
    expect(wrapper).toContain('<ChipMultiSelect');
  });

  it('the wrapper takes only serialisable props', () => {
    const wrapper = readFileSync(join(ROOT, 'components/leave/half-day-company-picker.tsx'), 'utf8');
    const sig = wrapper.slice(wrapper.indexOf('export function HalfDayCompanyPicker'), wrapper.indexOf(') {'));
    // No function types in the prop signature — that is what makes it safe for a server caller.
    expect(sig).not.toMatch(/=>\s*(string|void|number|boolean)/);
    expect(sig).not.toContain('ReturnType<typeof useTranslations>');
  });
});

/**
 * Production 2026-11-24 — Transaction View › Export to Excel › the workbook list said "This page could not be
 * displayed" for every user whose workbook had FINISHED: the Download link was drawn with
 * `className={buttonVariants(...)}` from a server page, and components/ui/button.tsx is 'use client', so the RSC
 * server refused the call ("Attempted to call buttonVariants() from the server"). Preparing/failed rows never call
 * it, so the page only broke once there was something to download. Types, the build and source-only tests all pass
 * it; render a link-styled button from a server file with `<Button asChild variant=… size=…><a …/></Button>`.
 */
/** Resolve a local import specifier (`@/…` or relative) to the file it names, or null for a package. */
const resolveImport = (from: string, spec: string): string | null => {
  const base = spec.startsWith('@/') ? join(ROOT, spec.slice(2)) : spec.startsWith('.') ? resolve(dirname(from), spec) : null;
  if (!base) return null;
  for (const c of [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx')]) {
    if (existsSync(c) && statSync(c).isFile()) return c;
  }
  return null;
};
/** name → whether the module that DEFINES it is a client module, following `export { x } from '…'`. */
const cache = new Map<string, Map<string, boolean>>();
const exportsOf = (file: string, seen = new Set<string>()): Map<string, boolean> => {
  const hit = cache.get(file);
  if (hit) return hit;
  const out = new Map<string, boolean>();
  if (seen.has(file)) return out;
  seen.add(file);
  const src = readFileSync(file, 'utf8');
  const client = isClientFile(src);
  for (const m of src.matchAll(/export\s+(?:async\s+)?function\s+(\w+)|export\s+(?:const|let)\s+(\w+)/g)) {
    out.set(m[1] ?? m[2], client);
  }
  for (const m of src.matchAll(/export\s*\{([^}]+)\}\s*(?:from\s*['"]([^'"]+)['"])?/g)) {
    const target = m[2] ? resolveImport(file, m[2]) : null;
    const inner = target ? exportsOf(target, seen) : null;
    for (const part of m[1].split(',').map((x) => x.trim()).filter((x) => x && !x.startsWith('type '))) {
      const [orig, alias] = part.split(/\s+as\s+/).map((x) => x.trim());
      if (inner?.has(orig)) out.set(alias ?? orig, inner.get(orig)!);
      else if (!m[2]) out.set(alias ?? orig, client);
    }
  }
  cache.set(file, out);
  return out;
};

/** Every call in `file` of a non-component function that a 'use client' module defines (a client reference on the server). */
function clientCallsIn(file: string): string[] {
  const src = readFileSync(file, 'utf8');
  const body = src.replace(/\/\/.*$/gm, '');
  const out: string[] = [];
  for (const m of src.matchAll(/import\s+(?!type\b)\{([^}]+)\}\s*from\s*['"]([^'"]+)['"]/g)) {
    const target = resolveImport(file, m[2]);
    if (!target) continue;
    const exported = exportsOf(target);
    for (const part of m[1].split(',').map((x) => x.trim()).filter((x) => x && !x.startsWith('type '))) {
      const [orig, alias] = part.split(/\s+as\s+/).map((x) => x.trim());
      if (/^[A-Z]/.test(orig) || exported.get(orig) !== true) continue;
      if (new RegExp(`(?<![\\w.])${alias ?? orig}\\s*\\(`).test(body)) out.push(`${relative(ROOT, file)} calls ${orig}()`);
    }
  }
  return out;
}

describe('production 2026-11-24 · a server file under app/ never calls a function from a client module', () => {
  it('button.tsx is still a client module (otherwise this guard can be retired)', () => {
    expect(isClientFile(readFileSync(join(ROOT, 'components/ui/button.tsx'), 'utf8'))).toBe(true);
  });

  it('no server .tsx under app/ calls buttonVariants(', () => {
    const files = walk(join(ROOT, 'app'));
    expect(files.length).toBeGreaterThan(100);
    const offenders = files
      .filter((file) => {
        const src = readFileSync(file, 'utf8');
        return !isClientFile(src) && /buttonVariants\s*\(/.test(src.replace(/\/\/.*$/gm, ''));
      })
      .map((file) => relative(ROOT, file));
    expect(offenders).toEqual([]);
  });

  it('no server page, layout or template calls any non-component function exported from a client module', () => {
    // The general rule behind buttonVariants: a 'use client' module's exports reach a server file as client
    // references, so CALLING one throws at render. Rendering a capitalised export as JSX is fine and is not checked.
    const servers = walk(join(ROOT, 'app')).filter((f) => /\/(page|layout|template)\.tsx$/.test(f));
    expect(servers.length).toBeGreaterThan(300);
    const offenders: string[] = [];
    for (const file of servers) {
      if (!isClientFile(readFileSync(file, 'utf8'))) offenders.push(...clientCallsIn(file));
    }
    expect(offenders).toEqual([]);
  });

  it('no module a server page renders calls a non-component function from a client module, however many imports away', () => {
    // 9d152a92 shipped this to staging on 16 Dec 2026 (build 7prsG1FeP6OcbFegdRwRk): components/profile-option-select.tsx
    // has no directive, so when the Personnel record (a server page) renders it, it runs on the server too, and it
    // called legacyChoice() from the 'use client' components/ui/choice-select.tsx. Every record load logged
    // "Attempted to call legacyChoice() from the server", and "Add emergency contact" replaced the page with
    // "This page could not be displayed". The page-level check above could not see it: the call was one import
    // away. So walk the server module graph: from every server entry under app/, follow imports into local
    // modules without 'use client' (a client module is the boundary: what it imports runs in the browser), and
    // check every module reached exactly as the page-level check checks a page.
    const entries = walk(join(ROOT, 'app')).filter(
      (f) => /\/(page|layout|template|default|not-found|loading)\.tsx$/.test(f) && !isClientFile(readFileSync(f, 'utf8')),
    );
    expect(entries.length).toBeGreaterThan(300);
    const graph = new Set<string>();
    const queue = [...entries];
    while (queue.length) {
      const file = queue.shift()!;
      if (graph.has(file)) continue;
      graph.add(file);
      const src = readFileSync(file, 'utf8');
      // import { a } / import A / import A, { b } / import * as A / import '…' / export { a } from / export * from
      const specs = src.matchAll(/(?:import|export)\s+(?!type\b)(?:[^'";]*?\s+from\s+)?['"]([^'"]+)['"]/g);
      for (const m of specs) {
        const target = resolveImport(file, m[1]);
        if (!target || !/\.tsx?$/.test(target) || graph.has(target)) continue;
        if (isClientFile(readFileSync(target, 'utf8'))) continue;
        queue.push(target);
      }
    }
    // The walk reaches past the entries, and reaches the module that shipped the defect through the record page.
    expect(graph.size).toBeGreaterThan(entries.length * 2);
    expect(graph.has(join(ROOT, 'components/profile-option-select.tsx'))).toBe(true);
    const offenders = [...graph].flatMap(clientCallsIn);
    expect(offenders, 'move the pure helper into a module without a directive (see components/ui/choice-options.ts)').toEqual([]);
  });

  it('the transaction workbook list draws Download through Button asChild', () => {
    const src = readFileSync(join(ROOT, 'app/payroll/transaction-view/workbooks/page.tsx'), 'utf8');
    expect(isClientFile(src)).toBe(false);
    expect(src).toMatch(/<Button asChild variant="outline" size="sm">\s*<a href=\{`\/payroll\/transaction-view\/workbooks\/\$\{item\.id\}`\}>/);
  });
});
