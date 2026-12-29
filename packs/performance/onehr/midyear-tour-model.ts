// Mid-Year slice 7b: the dashboard tour's stops, a port of OneHR static/onboarding.js at 1be8eeee (STOPS and the
// filter that picks the stops this page can show). The words are midyear-tour-source.json, generated from the
// JS itself by gen_midyear_tour.py; this file is the pure filter. A page is a count of nodes per selector; nothing here
// touches a DOM or a database.
import source from './midyear-tour-source.json';

type Stop = { sel: string[]; only?: string; not?: string; all?: boolean; phone?: string[]; title?: string; text?: string;
  variants?: [string, string][]; variantBy?: Record<string, number> };

/** What the words depend on: the pill's signing-only mark, a running cycle, data-flow27 (null / "0" / "1"), chat history,
 *  the IDP check-in emails being on, and a screen so small that the Ask panel starts folded. */
export type TourParams = { csfSigningOnly: boolean; running: boolean; flow27: string | null; chatHistory: boolean;
  idpMail: boolean; askTight: boolean };

/** What the page draws: nodes per selector, and which of them have no client rects (hidden). */
export type TourPage = { present: Record<string, number>; hidden?: Record<string, boolean>; phone?: boolean };

export type TourStop = { title: string; text: string; nodes: string[] };

const STOPS = source.stops as unknown as Stop[];

/** onboarding.js: the variant key is csfSigningOnly, running, flow27 (- for none), chatHistory, idpMail, askTight. */
export function tourKey(p: TourParams): string {
  return `${p.csfSigningOnly ? 1 : 0}${p.running ? 1 : 0}${p.flow27 || '-'}${p.chatHistory ? 1 : 0}${p.idpMail ? 1 : 0}${p.askTight ? 1 : 0}`;
}

/** The stops a page can show, in order: `only` / `not` read the page, only drawn nodes count, a stop with none drops out. */
export function tourStops(p: TourParams, page: TourPage): TourStop[] {
  const key = tourKey(p);
  const count = (s: string) => page.present[s] ?? 0;
  const out: TourStop[] = [];
  for (const s of STOPS) {
    // (!s.only || document.querySelector(s.only)) && (!s.not || !document.querySelector(s.not))
    if (s.only && count(s.only) <= 0) continue;
    if (s.not && count(s.not) > 0) continue;
    const words = s.variants ? s.variants[s.variantBy?.[key] ?? 0] : [s.title as string, s.text as string];
    // a phone uses s.phone when the stop has one
    const sels = page.phone && s.phone ? s.phone : s.sel;
    let nodes: string[] = [];
    for (const sel of sels) {
      const found: string[] = [];
      for (let i = 0; i < count(sel); i++) if (!page.hidden?.[`${sel}#${i}`]) found.push(`${sel}#${i}`);
      if (found.length) {
        nodes = nodes.concat(s.all ? found : [found[0] as string]);
        if (!s.all) break;
      }
    }
    if (nodes.length) out.push({ title: words[0] as string, text: words[1] as string, nodes });
  }
  return out;
}
