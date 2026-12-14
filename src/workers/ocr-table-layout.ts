import type { Word } from 'tesseract.js';

export function ocrTableText(words: readonly Word[]): string {
  const items = words
    .filter(word => word.text.trim())
    .map(word => ({
      text: word.text,
      confidence: word.confidence,
      left: word.bbox.x0,
      right: word.bbox.x1,
      height: word.bbox.y1 - word.bbox.y0,
      middle: (word.bbox.y0 + word.bbox.y1) / 2,
    }));
  const heights = items
    .map(item => item.height)
    .filter(height => height > 0)
    .sort((a, b) => a - b);
  const typicalHeight = heights[Math.floor(heights.length / 2)];
  if (!typicalHeight) return '';

  const rows: Array<{ middle: number; words: typeof items }> = [];
  for (const item of items.sort((a, b) => a.middle - b.middle)) {
    const row = rows.at(-1);
    if (row && item.middle - row.middle <= typicalHeight * 0.55) row.words.push(item);
    else rows.push({ middle: item.middle, words: [item] });
  }
  return rows
    .map(({ words: row }) => {
      if (row.some(word => word.confidence < 80)) return '';
      let right: number | undefined;
      let text = '';
      for (const word of row.sort((a, b) => a.left - b.left)) {
        if (right !== undefined) text += word.left - right > typicalHeight * 1.15 ? '  ' : ' ';
        text += word.text;
        right = word.right;
      }
      return text;
    })
    .join('\n');
}
