// OneHR CSF port: a signature picture as sent, made into the picture that is kept. Source: OneHR, source_module_commit (screen_signature).
// The picture is drawn again: only the ink is kept, on a clear background, trimmed and at most 900 x 300. Nothing else of the file stays.
import { Refuse } from "./csf-signing";

export interface SignaturePicture { kind: "draw" | "upload"; image: Uint8Array }

export const NO_PICTURE = "Choose a picture of your signature.";
export const PICTURE_TOO_BIG = "That file is too large. Use a picture under 2 MB.";
export const PICTURE_TYPE = "Use a PNG, JPEG or WebP picture.";
export const PICTURE_TOO_WIDE = "That picture is too large. Use one up to 4000 x 4000 pixels.";
export const PICTURE_UNREADABLE = "That picture could not be read. Try another.";
export const PICTURE_BLANK = "That picture looks blank. Draw or upload your signature.";

const MAX_BYTES = 2 * 1024 * 1024;
const MAX_SIDE = 4000;
const OUT = { width: 900, height: 300 };
const MIN_INK = 40; // pixels of ink below which the picture counts as blank
const FAINT = 16; // a pixel this clear is no ink
const PAD = 6;

const startsWith = (image: Uint8Array, bytes: readonly number[], at = 0): boolean => bytes.every((b, i) => image[at + i] === b);
const typeOf = (image: Uint8Array): "png" | "jpeg" | "webp" | null =>
  startsWith(image, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) ? "png"
    : startsWith(image, [0xff, 0xd8, 0xff]) ? "jpeg"
      : startsWith(image, [0x52, 0x49, 0x46, 0x46]) && startsWith(image, [0x57, 0x45, 0x42, 0x50], 8) ? "webp" : null;

/** Paper (near white) goes clear, dark ink stays solid, in between fades. */
const inkOf = (light: number): number => (light <= 150 ? 255 : light >= 235 ? 0 : Math.floor((255 * (235 - light)) / 85));

/** The PNG to keep, or the refusal in the signer's words. */
export async function screenSignature(image: Uint8Array): Promise<Uint8Array> {
  if (image.length === 0) throw new Refuse(NO_PICTURE);
  if (image.length > MAX_BYTES) throw new Refuse(PICTURE_TOO_BIG);
  const type = typeOf(image);
  if (!type) throw new Refuse(PICTURE_TYPE);
  const { default: sharp } = await import("sharp");
  const open = () => sharp(image, { limitInputPixels: MAX_SIDE * MAX_SIDE, failOn: "error" });
  let raw: { data: Buffer; info: { width: number; height: number } };
  try {
    // the size comes from the file's head, before a single pixel is read
    const head = await sharp(image, { limitInputPixels: false }).metadata();
    if (head.format !== type) throw new Refuse(PICTURE_TYPE);
    if (head.width > MAX_SIDE || head.height > MAX_SIDE) throw new Refuse(PICTURE_TOO_WIDE);
    raw = await open().autoOrient().toColourspace("srgb").ensureAlpha().raw({ depth: "uchar" }).toBuffer({ resolveWithObject: true });
  } catch (error) {
    if (error instanceof Refuse) throw error;
    throw new Refuse(PICTURE_UNREADABLE);
  }
  const { data, info: { width, height } } = raw;
  let ink = 0;
  let left = width, top = height, right = -1, bottom = -1;
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i += 4) {
      const light = (data[i]! * 19595 + data[i + 1]! * 38470 + data[i + 2]! * 7471 + 0x8000) >> 16;
      const alpha = Math.round((data[i + 3]! * inkOf(light)) / 255);
      data[i + 3] = alpha;
      if (alpha <= FAINT) continue;
      ink++;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      bottom = y;
    }
  }
  if (ink < MIN_INK) throw new Refuse(PICTURE_BLANK);
  return new Uint8Array(await sharp(data, { raw: { width, height, channels: 4 } })
    .extract({ left, top, width: right - left + 1, height: bottom - top + 1 })
    .resize({ ...OUT, fit: "inside", withoutEnlargement: true, kernel: "lanczos3" })
    .extend({ top: PAD, bottom: PAD, left: PAD, right: PAD, background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png({ compressionLevel: 9 }).toBuffer());
}
