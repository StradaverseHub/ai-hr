'use client';
// What one role can do. Ticks and presets change only what is on screen; nothing is written until Save is confirmed.
import { useState } from 'react';
import { Button, Card, inputCls } from '@/components/ui';
import { ConfirmSubmit } from '@/components/ui/confirm-submit';
import { AREAS_OFF, ALL_ADMIN_ITEMS, itemModule, type AdminItem, type AdminScopeKind } from '@/packs/performance/onehr/access-admin-items';
import { PRESET_WORDS, addParents, offeredItems, peopleWords, presetTicks } from '@/packs/performance/onehr/role-admin-model';
import { ROLE_ITEM_LABELS, ROLE_ITEM_TIPS, ROLE_MODULES, ROLE_SUPER_LINES } from '@/packs/performance/onehr/role-admin-words';
import { saveRoleTicksAction } from './actions';

const same = (a: ReadonlySet<string>, b: readonly string[]) => a.size === b.length && b.every((i) => a.has(i));

export function RoleTicks({ roleId, name, scope, stamp, holders, items }: {
  roleId: string; name: string; scope: AdminScopeKind; stamp: string; holders: number; items: readonly string[];
}) {
  const offered = offeredItems(scope, AREAS_OFF);
  const before = offered.filter((i) => items.includes(i));
  const [ticked, setTicked] = useState<ReadonlySet<AdminItem>>(new Set(before));
  const [search, setSearch] = useState('');
  const want = search.trim().toLowerCase();
  const matches = (words: string) => !want || words.toLowerCase().includes(want);
  const preset = PRESET_WORDS.find(([key]) => same(ticked, presetTicks(key, scope, AREAS_OFF)))?.[0] ?? null;
  const changed = !same(ticked, before);
  const flip = (item: AdminItem) => {
    const next = new Set(ticked);
    if (!next.delete(item)) next.add(item);
    setTicked(addParents(next, new Set([itemModule(item)])));
  };

  return (
    <form action={saveRoleTicksAction} className="space-y-3">
      <input type="hidden" name="roleId" value={roleId} />
      <input type="hidden" name="stamp" value={stamp} />
      {offered.map((i) => <input key={i} type="hidden" name="shown" value={i} />)}
      {offered.filter((i) => ticked.has(i)).map((i) => <input key={i} type="hidden" name="ticked" value={i} />)}
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-semibold">What they can do</h3>
        <span className="text-sm text-muted-foreground">{ticked.size} of {offered.length}</span>
      </div>
      <input type="search" className={inputCls} placeholder="What it can do" aria-label="What it can do" value={search}
        onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }} />
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span>Start from:</span>
        {PRESET_WORDS.map(([key, label, note]) => (
          <Button key={key} type="button" variant={preset === key ? 'default' : 'outline'} title={note} aria-pressed={preset === key}
            onClick={() => setTicked(new Set(presetTicks(key, scope, AREAS_OFF)))}>{label}</Button>
        ))}
        {!preset && <span className="rounded-full bg-muted px-2 py-0.5 text-xs">Custom</span>}
      </div>
      {ROLE_MODULES.map(([module, label]) => {
        const here = offered.filter((i) => itemModule(i) === module);
        // A learning-only role is shown Learning alone; a module whose items are all switched off here is not listed.
        if (!here.length && (scope === 'learning' || ALL_ADMIN_ITEMS.some((i) => itemModule(i) === module))) return null;
        const rows = here.filter((i) => matches(`${label} ${ROLE_ITEM_LABELS[i]}`));
        const locked = [
          ...(ROLE_SUPER_LINES[module] ?? []).map((words) => ({ words, lock: 'Super admin', note: '' })),
          ...(module === 'learning' ? [{ words: 'The rest of Learning', lock: 'L&D admin',
            note: "A BG or unit admin reads their own people's; the confirmer of a group is named on Learning › Setup" }] : []),
        ].filter((row) => matches(`${label} ${row.words}`));
        if (!rows.length && !locked.length) return null;
        return (
          <Card key={module} className="p-3">
            <details open>
              <summary className="cursor-pointer font-medium">
                {label}{here.length > 0 && <span className="ml-2 text-sm font-normal text-muted-foreground">{here.filter((i) => ticked.has(i)).length} of {here.length}</span>}
              </summary>
              <ul className="mt-2 space-y-2 text-sm">
                {rows.map((i) => (
                  <li key={i}>
                    <label className="flex gap-2" title={ROLE_ITEM_TIPS[i]}>
                      <input type="checkbox" checked={ticked.has(i)} onChange={() => flip(i)} />
                      <span>{ROLE_ITEM_LABELS[i]}</span>
                    </label>
                  </li>
                ))}
                {locked.map((row) => (
                  <li key={row.words} className="flex flex-wrap items-baseline justify-between gap-2 text-muted-foreground">
                    <span>{row.words}{row.note && <span className="block text-xs">{row.note}</span>}</span>
                    <span className="rounded-full bg-muted px-2 py-0.5 text-xs">{row.lock}</span>
                  </li>
                ))}
              </ul>
            </details>
          </Card>
        );
      })}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {!changed && <span className="mr-auto text-sm text-muted-foreground">Nothing changed</span>}
        <Button type="button" variant="outline" disabled={!changed} onClick={() => setTicked(new Set(before))}>Cancel</Button>
        <ConfirmSubmit variant="default" disabled={!changed} disableWhilePending title={`Save ${name}?`}
          description={`${peopleWords(holders)} hold${holders === 1 ? 's' : ''} it. It applies from their next click and goes in the audit log.`}
          confirmLabel="Save">Save</ConfirmSubmit>
      </div>
    </form>
  );
}
