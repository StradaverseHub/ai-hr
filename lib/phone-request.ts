/**
 * Whether a page is asked for by the browser of a phone, from what the request itself says: the browser's own answer
 * (`Sec-CH-UA-Mobile`, which a tablet answers with no), or its name where it does not send one (Safari, Firefox).
 *
 * For what a page OPENS on, never for what it allows or holds: a small window on a computer is not a phone, and the layout
 * follows the width of the window as everywhere else.
 */
export function isPhoneRequest(headers: Pick<Headers, 'get'>): boolean {
  const said = headers.get('sec-ch-ua-mobile');
  if (said !== null) return said.trim() === '?1';
  return /iPhone|iPod|Android.*Mobile|Mobile.*Firefox/i.test(headers.get('user-agent') ?? '');
}
