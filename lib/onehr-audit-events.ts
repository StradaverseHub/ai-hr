const WORDS: Record<string, string> = { ai: 'AI', kpi: 'KPI', kpis: 'KPIs', idp27: 'development plan' };

/** OneHR's event code in plain words, for the audit page's own filter: `onehr.kpi-setting-saved` reads "KPI setting saved". */
export function onehrEventLabel(type: string): string {
  return type
    .replace(/^onehr\./, '')
    .split(/[.\-_]/)
    .map((word) => WORDS[word] ?? word)
    .join(' ')
    .replace(/^\w/, (c) => c.toUpperCase());
}
