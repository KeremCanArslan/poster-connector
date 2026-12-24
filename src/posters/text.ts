import metrics from "../../fonts/metrics.json";

export type FontName = keyof typeof metrics;

interface FontMetrics {
  capHeight: number;
  advances: Record<string, number>;
  /** Left edge, bottom and top of the ink. Characters without ink are not listed. */
  bounds: Record<string, number[]>;
  spreads: Record<string, number>;
}

const FONTS: Record<FontName, FontMetrics> = metrics;

/** How far the ink of a text goes left of its origin, below the baseline and above it, in em. */
export function inkBounds(text: string, font: FontName) {
  const { bounds, capHeight: cap } = FONTS[font];
  const letters = [...text].map((char) => bounds[char] ?? [0, 0, 0]);
  return {
    left: letters[0]?.[0] ?? 0,
    drop: Math.max(0, ...letters.map(([, bottom = 0]) => -bottom)),
    rise: Math.max(cap, ...letters.map(([, , top = 0]) => top)),
  };
}

export const capHeight = (font: FontName) => FONTS[font].capHeight;

export function missingCharacters(text: string, fonts: FontName[]): string[] {
  return [...new Set(text)].filter((char) => fonts.some((font) => FONTS[font].advances[char] === undefined));
}

/** Width of one line in em. Never smaller than what a browser draws, see scripts/build-fonts.mjs. */
export function measureText(text: string, font: FontName, tracking = 0): number {
  const { advances, spreads } = FONTS[font];
  let width = 0;
  let previous = "";
  for (const char of text) {
    const advance = advances[char];
    if (advance === undefined) throw new Error(`${font} has no glyph for U+${char.codePointAt(0)?.toString(16)}`);
    width += advance + tracking + (spreads[previous + char] ?? 0);
    previous = char;
  }
  return width;
}

// Marks a place where a long word may be cut. Input text never contains it.
const CUT = "\u00ad";

/** Measures every word once and returns the width of any run of words as a subtraction. */
function rangeWidths(words: string[], font: FontName, tracking: number) {
  const { advances, spreads } = FONTS[font];
  const starts: number[] = [];
  const ends: number[] = [];
  let position = 0;
  let previous = "";
  const step = (char: string) => {
    const advance = advances[char];
    if (advance === undefined) throw new Error(`${font} has no glyph for U+${char.codePointAt(0)?.toString(16)}`);
    position += advance + tracking + (spreads[previous + char] ?? 0);
    previous = char;
  };
  for (const word of words) {
    starts.push(position);
    const cut = word.endsWith(CUT);
    for (const char of cut ? word.slice(0, -1) : word) step(char);
    const hyphen = cut ? (advances["-"] ?? 0) + tracking + (spreads[`${previous}-`] ?? 0) : 0;
    ends.push(position + hyphen);
    if (!cut) step(" ");
  }
  return (from: number, to: number) => (ends[to - 1] ?? 0) - (starts[from] ?? 0);
}

/** All ways to use at most `maxLines` lines, each with its words spread as evenly as possible. */
export function balancedLines(text: string, font: FontName, tracking: number, maxLines: number): string[][] {
  const words = text.split(" ").filter(Boolean);
  const results: string[][] = [];
  if (words.length === 0) return results;

  const line = (from: number, to?: number) =>
    words.slice(from, to).join(" ").replaceAll(`${CUT} `, "").replace(CUT, "-");
  const width = rangeWidths(words, font, tracking);
  // best[i] is the narrowest possible longest line when words[0..i) fill the current number of lines.
  let best = words.map((_, i) => width(0, i + 1));
  let breaks: number[][] = words.map(() => []);
  results.push([line(0)]);

  for (let lines = 2; lines <= Math.min(maxLines, words.length); lines++) {
    const nextBest: number[] = words.map(() => Number.POSITIVE_INFINITY);
    const nextBreaks: number[][] = words.map(() => []);
    for (let end = lines - 1; end < words.length; end++) {
      for (let start = lines - 1; start <= end; start++) {
        const longest = Math.max(best[start - 1] ?? Number.POSITIVE_INFINITY, width(start, end + 1));
        if (longest < (nextBest[end] ?? 0)) {
          nextBest[end] = longest;
          nextBreaks[end] = [...(breaks[start - 1] ?? []), start];
        }
      }
    }
    best = nextBest;
    breaks = nextBreaks;
    const starts = [0, ...(breaks[words.length - 1] ?? [])];
    results.push(starts.map((start, i) => line(start, starts[i + 1])));
  }
  return results;
}

/** Offers cuts inside words that would otherwise force the whole text to shrink. */
export function splitLongWords(text: string, limit: number): string {
  return text
    .split(" ")
    .map((word) => {
      const letters = [...word];
      if (letters.length <= limit) return word;
      const size = Math.ceil(letters.length / Math.ceil(letters.length / limit));
      const pieces: string[] = [];
      for (let i = 0; i < letters.length; i += size) pieces.push(letters.slice(i, i + size).join(""));
      return pieces.join(`${CUT} `);
    })
    .join(" ");
}

export interface TextBox {
  text: string;
  font: FontName;
  width: number;
  height: number;
  maxSize: number;
  /** Below this size long words are cut instead of shrinking the text further. */
  minSize: number;
  leading: number;
  tracking?: number;
  maxLines: number;
  /** How much larger the type must get before another line is worth it, once it has reached minSize. */
  gain?: number;
}

export interface FittedText {
  lines: string[];
  size: number;
  font: FontName;
  leading: number;
  tracking: number;
  /** From the cap height of the first line to the lowest point of the last one. */
  height: number;
}

function fitOnce(box: TextBox, text: string): FittedText {
  const { font, leading, tracking = 0, gain = 1.02 } = box;
  const cap = capHeight(font);
  let fitted: FittedText = { lines: [], size: 0, font, leading, tracking, height: 0 };
  for (const lines of balancedLines(text, font, tracking, box.maxLines)) {
    // A letter that reaches left of its origin is moved right when it is drawn, so that counts as width.
    const longest = Math.max(
      ...lines.map((line) => measureText(line, font, tracking) - Math.min(0, inkBounds(line, font).left)),
    );
    const height = cap + (lines.length - 1) * leading + inkBounds(lines.at(-1) ?? "", font).drop;
    const accents = inkBounds(lines[0] ?? "", font).rise - cap;
    const size = Math.min(box.maxSize, box.width / longest, box.height / (height + accents));
    if (size > fitted.size * (fitted.size < box.minSize ? 1.02 : gain))
      fitted = { ...fitted, lines, size, height: size * height };
  }
  return fitted;
}

/** The largest setting of `text` that stays inside the box. Empty text takes no space. */
export function fitText(box: TextBox): FittedText {
  let fitted = fitOnce(box, box.text);
  for (const limit of [18, 14, 10]) {
    if (fitted.lines.length === 0 || fitted.size >= box.minSize) break;
    const split = fitOnce(box, splitLongWords(box.text, limit));
    if (split.size > fitted.size) fitted = split;
  }
  return fitted;
}
