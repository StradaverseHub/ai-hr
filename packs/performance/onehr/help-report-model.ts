// "Report a problem": what it asks, its limits and its refusals, in production's
// words. The report itself is a ticket in the support desk; nothing is stored here.

export const HELP_ABOUT = [
  { key: 'broken', label: "Something isn't working", category: 'function_not_working' },
  { key: 'figure', label: 'A figure or result looks wrong', category: 'data_information' },
  { key: 'find', label: "I can't find or do something", category: 'how_to' },
  { key: 'access', label: 'My sign-in or access', category: 'access_permission' },
  { key: 'details', label: 'My work details are wrong', category: 'employee_personnel' },
  { key: 'other', label: 'Something else', category: 'other' },
] as const;

export const HELP_MAX_TEXT = 1000;
export const HELP_SHOT_MAX_BYTES = 2 * 1024 * 1024;
export const HELP_PER_HOUR = 10;

export const aboutFor = (key: string) => HELP_ABOUT.find((a) => a.key === key) ?? null;

/** Their words: one space between words, their own line breaks kept, never trimmed to fit. */
export const cleanDetail = (raw: string) =>
  raw
    .replace(/\r/g, '')
    .split('\n')
    .map((line) => line.split(/\s+/).filter(Boolean).join(' '))
    .join('\n')
    .trim();

export function detailRefusal(detail: string): string | null {
  if (!detail) return 'Say what happened, in a line or two.';
  const length = [...detail].length;
  return length > HELP_MAX_TEXT ? `Keep it to ${HELP_MAX_TEXT} characters (${length} now).` : null;
}

export function shotRefusal(name: string, size: number): string | null {
  if (size > HELP_SHOT_MAX_BYTES) return 'The screenshot is over 2 MB. Take a smaller one, or leave it out.';
  return /\.(png|jpe?g)$/i.test(name) ? null : 'The screenshot must be an image: PNG or JPG.';
}

export const rateRefusal = (sent: number) =>
  sent >= HELP_PER_HOUR ? `You've sent ${sent} reports in the last hour, and Group People has them.` : null;

/** Browser and system, by name only, from the request's own header. */
export function browserName(userAgent: string): string {
  const browser =
    [
      ['Edg/', 'Edge'],
      ['OPR/', 'Opera'],
      ['Firefox/', 'Firefox'],
      ['Chrome/', 'Chrome'],
      ['Safari/', 'Safari'],
    ].find(([mark]) => userAgent.includes(mark!))?.[1] ?? 'A browser';
  const system = [
    ['Windows', 'Windows'],
    ['iPhone', 'iPhone'],
    ['iPad', 'iPad'],
    ['Android', 'Android'],
    ['Mac OS X', 'Mac'],
    ['Linux', 'Linux'],
  ].find(([mark]) => userAgent.includes(mark!))?.[1];
  return system ? `${browser} on ${system}` : browser;
}
