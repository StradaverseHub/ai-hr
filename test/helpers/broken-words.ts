/**
 * The words of an element that the browser drew over more than one line (1472380d). Thai is written without spaces between its
 * words, so the browser breaks a line between any two of them, and Chinese between any two characters: there a word is what the
 * dictionary says, or the letters and figures that stand together.
 */
const thai = new Intl.Segmenter('th', { granularity: 'word' });
const wordsOf = (text: string): { at: number; word: string }[] =>
  [...text.matchAll(/\S+/g)].flatMap(({ index, 0: word }) =>
    /[\u0e00-\u0e7f]/.test(word)
      ? [...thai.segment(word)].map((part) => ({ at: index + part.index, word: part.segment }))
      : /[\u2e80-\u9fff\uff00-\uffef]/.test(word)
        ? [...word.matchAll(/[^\u2e80-\u9fff\uff00-\uffef]+/g)].map((part) => ({ at: index + part.index, word: part[0] }))
        : [{ at: index, word }],
  );

export function brokenWords(el: Element): string[] {
  const text = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const out: string[] = [];
  while (text.nextNode()) {
    const node = text.currentNode as Text;
    if (node.parentElement!.closest('.sr-only')) continue;
    for (const { at, word } of wordsOf(node.data)) {
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + word.length);
      if (new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top))).size > 1) out.push(word);
    }
  }
  return out;
}
