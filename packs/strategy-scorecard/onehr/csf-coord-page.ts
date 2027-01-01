// OneHR CSF port, C4b piece 3c: source_module_coord's page_label (PAGE_WORD at line 70, page_label at 276), the words a source page is called by the file's own kind. Source:
// OneHR @ rev-a. Replaces the logged stand-in 3a's from_cell was tested with: `fromCell` takes this as its default.
import { PyError, truthy } from "./csf-py";
import { pyIntOfText } from "./csf-pytext";

/** A Word file has no pages: its text is cut into sections. */
export const PAGE_WORD: Readonly<Record<string, string>> = { pdf: "p.%d", pptx: "slide %d", xlsx: "sheet %d", docx: "section %d" };

/** int(x) of the values a page number arrives as (a whole number, a float, or digit text). */
function pyInt(n: unknown): number {
  if (typeof n === "number") return Math.trunc(n);
  if (typeof n === "string") return pyIntOfText(n);
  if (typeof n === "boolean") return n ? 1 : 0;
  throw new PyError("TypeError", "int() argument must be a string or a real number");
}

/** page_label: 'p.4' for a PDF page, 'slide 3', 'sheet 2', 'section 5'; "" with no page. A kind it does not know reads as a PDF's "p.N". */
export function pageLabel(ext: unknown, n: unknown): string {
  if (!truthy(n)) return "";
  const word = Object.hasOwn(PAGE_WORD, truthy(ext) ? String(ext) : "pdf") ? (PAGE_WORD[truthy(ext) ? String(ext) : "pdf"] as string) : "p.%d";
  return word.replace("%d", String(pyInt(truthy(n) ? n : 0)));
}
