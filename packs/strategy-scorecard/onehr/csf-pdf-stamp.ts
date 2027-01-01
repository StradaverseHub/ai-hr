// The round "AGREED" stamp beside a signature, drawn on its own 100 x 100 grid (y down) and set at a radius in points.
// A signer still to sign keeps its place as a dashed ring with the unit's name.
import { degrees, StandardFonts, type PDFDocument, type PDFPage } from "pdf-lib";
import { INKS } from "./csf-pdf-base";

export interface Stamp { name: string; line: string; fy: number; signed: boolean }

const STAR: Array<[number, number]> = [[50, 30.5], [51.3, 33.6], [54.6, 33.8], [52, 35.9], [52.9, 39.1], [50, 37.3], [47.1, 39.1], [48, 35.9], [45.4, 33.8], [48.7, 33.6]];
const DIAMONDS: Array<Array<[number, number]>> = [[[15.5, 50.5], [16.9, 49.1], [18.3, 50.5], [16.9, 51.9]], [[81.7, 50.5], [83.1, 49.1], [84.5, 50.5], [83.1, 51.9]]];
const TILT = 8;
/** The stamp's face is a standard one: anything outside its alphabet is left out. */
const safe = (t: string): string => t.normalize("NFKD").replace(/[^\x20-\x7e\u00b7]/g, "").toUpperCase();

export async function drawStamp(doc: PDFDocument, page: PDFPage, cx: number, cy: number, r: number, s: Stamp): Promise<void> {
  const font = await doc.embedFont(StandardFonts.HelveticaBold), k = r / 50, color = INKS.navy;
  const ring = (radius: number, width: number, dash?: number[]) => page.drawCircle({ x: cx, y: cy, size: radius * k, borderColor: color, borderWidth: width * k, ...(dash ? { borderDashArray: dash.map((d) => d * k) } : {}) });
  /** A grid point, turned `turn` degrees anticlockwise about the centre. */
  const at = (x: number, y: number, turn = 0): { x: number; y: number } => {
    const dx = (x - 50) * k, dy = (50 - y) * k, a = (turn * Math.PI) / 180;
    return { x: cx + dx * Math.cos(a) - dy * Math.sin(a), y: cy + dx * Math.sin(a) + dy * Math.cos(a) };
  };
  const word = (text: string, x: number, y: number, size: number, turn: number) => {
    const half = font.widthOfTextAtSize(text, size) / 2, p = at(x, y, 0), a = (turn * Math.PI) / 180;
    page.drawText(text, { x: p.x - half * k * Math.cos(a), y: p.y - half * k * Math.sin(a), size: size * k, font, color, rotate: degrees(turn) });
  };
  const level = (text: string, y: number, size: number) => {
    const fit = Math.min(size, (size * 40) / Math.max(1, font.widthOfTextAtSize(text, size))), p = at(50, y, TILT);
    const half = (font.widthOfTextAtSize(text, fit) / 2) * k, a = (TILT * Math.PI) / 180;
    page.drawText(text, { x: p.x - half * Math.cos(a), y: p.y - half * Math.sin(a), size: fit * k, font, color, rotate: degrees(TILT) });
  };
  if (!s.signed) {
    ring(46, 1.5, [6, 5]);
    level(safe(s.name), 53, 11);
    return;
  }
  page.drawCircle({ x: cx, y: cy, size: 47 * k, color: INKS.white });
  ring(47, 3); ring(43, 0.9); ring(25, 0.9);
  const arc = (text: string, radius: number, size: number, spacing: number, top: boolean) => {
    if (!text) return;
    const total = () => [...text].reduce((w, c) => w + font.widthOfTextAtSize(c, size) + spacing, -spacing);
    if (total() / radius > 3) { const f = (3 * radius) / total(); size *= f; spacing *= f; }
    const span = total() / radius;
    let pos = 0;
    for (const c of text) {
      const w = font.widthOfTextAtSize(c, size), th = -span / 2 + (pos + w / 2) / radius, turn = ((top ? -th : th) * 180) / Math.PI;
      word(c, 50 + radius * Math.sin(th), 50 - (top ? 1 : -1) * radius * Math.cos(th), size, turn);
      pos += w + spacing;
    }
  };
  const name = safe(s.name), line = safe(s.line);
  arc(name, 33, Math.min(7.6, 86 / (Math.max(name.length, 1) * 0.68)), 0.4, true);
  arc(line, 38, Math.min(6.6, 98 / (Math.max(line.length, 1) * 0.68)), 0.3, false);
  for (const points of [STAR, ...DIAMONDS]) {
    const path = `M ${points.map(([x, y]) => `${(x - 50) * k} ${(y - 50) * k}`).join(" L ")} Z`;
    page.drawSvgPath(path, { x: cx, y: cy, color, borderWidth: 0 });
  }
  level("AGREED", 50, 8.2);
  page.drawLine({ start: at(31, 53.5, TILT), end: at(69, 53.5, TILT), thickness: 0.7 * k, color });
  level("COMMITTED", 61, 6);
  level(`FY${s.fy}`, 68.5, 5);
}
