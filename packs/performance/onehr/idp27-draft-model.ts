/** AI draft for the 70-20-10: what a model's reply may put on the form, and how it goes on. Pure; nothing is saved. */
import { CAPS, KIND_PART, PART_KINDS, POINT_KIND, type Kind, type PlanBody, type PlanItem } from './idp27-plan-model';
import { screenMessage, storedTextRefusal } from './source-screen';

export type DraftCard = Partial<Pick<PlanItem, 'personRole' | 'frequency' | 'metric' | 'title' | 'details' | 'points'>>;
export type DraftWords = Partial<Record<Kind, DraftCard>>;

export const DRAFT_BAD_SHAPE = "That draft didn't come out right. Try again, or write it yourself.";

const BANNED = /\b(promot\w*|ready for|band|rating|rated|score[sd]?|super ?star|solid core)\b/i;

// People's names are never drafted: no field here takes one.
const SPEC: Partial<Record<Kind, Readonly<Record<string, number>>>> = {
  shadowing: { personRole: CAPS.role, frequency: CAPS.short, metric: CAPS.metric, points: CAPS.point },
  project: { title: CAPS.short, details: CAPS.details, points: CAPS.point },
  mentor: { personRole: CAPS.role, frequency: CAPS.short, points: CAPS.point },
  coach: { personRole: CAPS.role, frequency: CAPS.short, points: CAPS.point },
};
const REPLY_KEY: Partial<Record<string, string>> = { personRole: 'role' };
const POINT_KEY: Partial<Record<Kind, string>> = { shadowing: 'learn', project: 'kpis', mentor: 'topics', coach: 'topics' };

function clean(v: unknown, cap: number): string {
  if (typeof v !== 'string') return '';
  const t = [...v.split(/\s+/).filter(Boolean).join(' ')].slice(0, cap).join('');
  const screened = screenMessage(t);
  return !t || BANNED.test(t) || storedTextRefusal(t, 'manager') || screened === 'injection' || screened === 'not_allowed' ? '' : t;
}

/** Anything that doesn't read, or reads wrong, is left out. Null when nothing usable came back. */
export function draftWords(reply: Record<string, unknown> | null): DraftWords | null {
  const out: DraftWords = {};
  for (const [kind, fields] of Object.entries(SPEC) as [Kind, Record<string, number>][]) {
    const source = reply?.[kind];
    if (!source || typeof source !== 'object') continue;
    const from = source as Record<string, unknown>;
    const card: Record<string, unknown> = {};
    for (const [field, cap] of Object.entries(fields)) {
      if (field === 'points') {
        const list = from[POINT_KEY[kind]!];
        const points = (Array.isArray(list) ? list : []).map((p) => clean(p, cap)).filter(Boolean).slice(0, CAPS.points);
        if (points.length) card.points = points;
      } else {
        const t = clean(from[REPLY_KEY[field] ?? field], cap);
        if (t) card[field] = t;
      }
    }
    if (Object.keys(card).length) out[kind] = card;
  }
  return Object.keys(out).length ? out : null;
}

/** OneHR's `applyDraft`: a part with no pick takes both; only empty boxes are filled; what was typed stays. */
export function applyDraft(plan: PlanBody, words: DraftWords): PlanBody {
  const next: PlanBody = { ...plan, items: [...plan.items] };
  for (const part of [70, 20] as const) {
    const key = part === 70 ? 'c70' : 'c20';
    if (next[key]) continue;
    Object.assign(next, { [key]: 'both' });
    for (const kind of PART_KINDS[part]) {
      if (!next.items.some((i) => i.kind === kind)) next.items.push({ kind, part, points: [''] });
    }
  }
  next.items.sort((a, b) => KIND_PART[b.kind] - KIND_PART[a.kind]);
  next.items = next.items.map((item) => {
    const card = words[item.kind];
    if (!card) return item;
    const filled: PlanItem = { ...item };
    for (const field of ['personRole', 'frequency', 'metric', 'title', 'details'] as const) {
      if (card[field] && !filled[field]?.trim()) filled[field] = card[field];
    }
    if (card.points && POINT_KIND[item.kind] && !filled.points?.some((p) => p.trim())) filled.points = card.points;
    return filled;
  });
  return next;
}
