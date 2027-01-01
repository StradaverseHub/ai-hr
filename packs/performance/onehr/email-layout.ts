// OneHR's one email shape (app.py `onehr_email`): navy head, brand "AI+ OneHR", white boxes, light only
// (bgcolor as well as CSS, for clients that drop styles). Text passed in is escaped here.
import type { EmailCatalogueEntry } from './email-catalogue';

const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

export const emEsc = (v: unknown): string => String(v ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;');

export const tplFill = (text: string, vals: Readonly<Record<string, string>>): string =>
  (text ?? '').replace(/\{(\w+)\}/g, (all, name: string) => vals[name] ?? all);

export const para = (html: string, style = `font:15px/1.6 ${FONT};color:#3a4060`, gap = 14) =>
  `<p style="margin:0 0 ${gap}px;${style}">${html}</p>`;
const lines = (text: string) => emEsc(text).replace(/\n/g, '<br>');

export type Email = {
  heading: string; bodyHtml: string; button?: readonly [label: string, url: string]; sub?: string; cycle?: string;
  footer?: string; afterHtml?: string;
};

export function onehrEmail({ heading, bodyHtml, button, sub = '', cycle = '', footer = '', afterHtml = '' }: Email): string {
  const btn = button
    ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:22px 0 10px"><tr>`
      + `<td bgcolor="#252A59" style="background:#252A59;border-radius:8px"><a href="${emEsc(button[1])}" style="display:inline-block;`
      + `padding:14px 28px;font:700 15px/1 ${FONT};color:#ffffff;text-decoration:none">${emEsc(button[0])}</a></td></tr></table>`
      + `<p style="margin:0 0 14px;font:13px/1.5 ${FONT};color:#5f6678">If the button doesn&#x27;t work, paste this into your `
      + `browser:<br><a href="${emEsc(button[1])}" style="color:#252A59;word-break:break-all">${emEsc(button[1])}</a></p>`
    : '';
  const pill = cycle
    ? `<span style="display:inline-block;padding:4px 10px;border:1px solid #6a6f9b;border-radius:999px;font:12px/1.2 ${FONT};`
      + `color:#ffffff;white-space:nowrap">${emEsc(cycle)}</span>`
    : '';
  const brand = '<span style="display:inline-block;width:12px;height:12px;border-radius:3px;background:#D61923;vertical-align:-1px">'
    + '</span>&nbsp; <span style="color:#ff6b72">AI+</span> OneHR';
  const cell = 'role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"';
  return '<!doctype html><html lang="en"><head><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width,initial-scale=1">'
    + '<meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light only">'
    + `<title>${emEsc(heading)}</title></head><body style="margin:0;padding:0;background:#eef0f5">`
    + `<table ${cell} style="background:#eef0f5"><tr><td align="center" style="padding:24px 12px">`
    + '<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff" '
    + 'style="width:100%;max-width:600px;background:#ffffff;border:1px solid #e1e4ec;border-radius:12px;border-collapse:separate">'
    + '<tr><td bgcolor="#252A59" style="background:#252A59;padding:20px 28px 22px;border-radius:12px 12px 0 0">'
    + `<table ${cell}><tr><td style="font:700 15px/1.2 ${FONT};color:#ffffff">${brand}</td><td align="right">${pill}</td></tr></table>`
    + `<div style="padding-top:16px;font:700 24px/1.25 ${FONT};color:#ffffff">${emEsc(heading)}</div>`
    + (sub ? `<div style="padding-top:4px;font:14px/1.5 ${FONT};color:#d3d6ec">${emEsc(sub)}</div>` : '')
    + `</td></tr><tr><td bgcolor="#ffffff" style="padding:26px 28px 14px;background:#ffffff;font:15px/1.6 ${FONT};color:#3a4060">`
    + `${bodyHtml}${btn}${afterHtml}</td></tr>`
    + '<tr><td bgcolor="#ffffff" style="padding:16px 28px 20px;border-top:1px solid #eceef3;background:#ffffff;'
    + `font:12px/1.55 ${FONT};color:#5f6678;border-radius:0 0 12px 12px">${footer ? `${emEsc(footer)}<br>` : ''}`
    + '<span style="font-weight:600;color:#3a4157"><span style="color:#D61923">AI+</span> OneHR</span></td></tr></table></td></tr></table></body></html>';
}

const NOT_BODY = new Set(['subject', 'heading', 'greeting', 'sub', 'footer', 'closing']);

/** One template's words laid out: subject and HTML. `middle` is the caller's escaped HTML (lists, tables), last
 * or straight after the field `middleAfter`. */
/** A white box with a coloured left edge. White is set twice: some mail apps drop the style, some the attribute. */
export const whiteBox = (inner: string, edge = '#252A59') =>
  '<table role="presentation" width="100%" bgcolor="#ffffff" class="oh-box" style="background:#ffffff;border:1px solid #c9cde3;'
  + `border-left:4px solid ${edge};border-radius:10px;border-collapse:separate;margin:0 0 10px"><tr><td bgcolor="#ffffff" `
  + `style="background:#ffffff;border-radius:10px;padding:10px 14px">${inner}</td></tr></table>`;

export function renderTemplate(entry: EmailCatalogueEntry, words: Readonly<Record<string, string>>,
  vals: Readonly<Record<string, string>>, url?: string, middle = '', middleAfter?: string, closingAbove = false): { subject: string; html: string } {
  const say = (key: string) => tplFill(words[key] ?? '', vals);
  const greeting = say('greeting');
  const body = [greeting ? para(emEsc(greeting), `font:700 16px/1.4 ${FONT};color:#1f2440`) : ''];
  for (const [key] of entry.fields) {
    if (NOT_BODY.has(key) || key.startsWith('button') || key.startsWith('sec_') || key.startsWith('sub_')) continue;
    const text = say(key);
    if (text) body.push(para(key === 'note_head' ? `<b>${lines(text)}</b>` : lines(text), undefined, key === 'note_head' ? 2 : 14));
    if (key === middleAfter) body.push(middle);
  }
  const closing = say('closing');
  const label = say('button') || say('button_open');
  const last = closing ? para(lines(closing)) : '';
  return {
    subject: say('subject'),
    html: onehrEmail({
      heading: say('heading'), bodyHtml: body.join('') + (middleAfter ? '' : middle) + (closingAbove ? last : ''), sub: say('sub'), cycle: vals.cycle ?? '', footer: say('footer'),
      button: url && label ? [label, url] : undefined, afterHtml: closingAbove ? '' : last,
    }),
  };
}

const SAMPLES: Readonly<Record<string, string>> = {
  display_name: 'Aina', first_name: 'Aina', full_name: 'Aina Example', cycle: 'Sample Year-End', count: '2',
  things: 'items', closes: '30 June', days_left: '3 days left', tasks: 'your self-assessment', scope: 'Sample Unit',
  as_at: '1 June', percent: '50', until: '30 June', closes_at: '30 June, 23:59', deemed_at: '30 June, 23:59',
  joiners: '2 new joiners', who: '2 people', group: 'Sample Group', people: '54', acknowledged: '40', finished: '36',
};

/** The Email page's preview: invented sample values; a placeholder with no sample shows its own name. */
export function previewTemplate(entry: EmailCatalogueEntry, words: Readonly<Record<string, string>>) {
  const vals = Object.fromEntries(entry.placeholders.map((p) => [p, SAMPLES[p] ?? `[${p.replace(/_/g, ' ')}]`]));
  // Wordings for another step or language are not a second paragraph of this one.
  const fields = entry.fields.filter(([key]) => !/_(ack|bm)$/.test(key));
  return renderTemplate({ ...entry, fields }, words, vals, 'https://onehr.example/');
}
