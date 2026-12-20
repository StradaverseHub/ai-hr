import 'server-only';
import { AGENCY_LOGOS, agencyLogoRefusal, pngSize, readAgencyLogo } from './agency-logo';

/**
 * Board 66175cd2 — THE KWSP LOGO, for Borang A and BBCD.
 *
 * The reporter asked for the official KWSP logo at the top left of both forms, as on their reference forms.
 * Plan r2 (26 Nov 2026): the file at `KWSP_LOGO_PATH` is KWSP's OWN crest, cropped (not traced, redrawn,
 * recoloured or upscaled) from the logo KWSP publishes on kwsp.gov.my; its source and SHA-256 are in
 * assets/kwsp/README.md. The vendor reproduction inside the reporter's reference PDFs is never used. Without
 * the file both forms still lay out their masthead correctly (the space is left blank).
 *
 * Board b8b9972e: the reading, the full PNG chunk/CRC/inflate validation and the once-per-process log moved to
 * lib/agency-logo.ts, which now also reads PERKESO's logo. This file keeps the KWSP names exactly as they were,
 * so the routes and tests that use them are unchanged.
 */
export const KWSP_LOGO_PATH = AGENCY_LOGOS.kwsp.path;
/**
 * The shorter side, in pixels. 180 px across the ~0.78 in box prints at about 230 dpi, sharp on an office
 * printer. Plan r2 lowered it from 300: KWSP publishes its crest at 180 px, and an official 180 px crest beats
 * an empty box. A larger official copy can replace the file with no other change.
 */
export const KWSP_LOGO_MIN_PX = AGENCY_LOGOS.kwsp.minPx;

export { pngSize };

/** Why a candidate KWSP logo file may not be printed, or null when it may. Pure, for the test. */
export function kwspLogoRefusal(bytes: Uint8Array): string | null {
  return agencyLogoRefusal(bytes, KWSP_LOGO_MIN_PX);
}

/** The official KWSP logo's bytes, or null when no acceptable file is installed at `KWSP_LOGO_PATH`. */
export function readKwspLogo(): Uint8Array | null {
  return readAgencyLogo('kwsp');
}
