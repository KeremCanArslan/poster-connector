import type { Brief, Canvas } from "./brief";
import { contrast, readable } from "./colour";
import { group, rect, shape, textBlock, textLine } from "./svg";
import { balancedLines, capHeight, type FittedText, fitText, inkBounds, measureText, splitLongWords } from "./text";

const STOCK = "#f6cf57";
const INK = "#1d1a3d";
const WOOD = "league-gothic";
const CLARENDON = "besley-bold";

// Space between the lines of the title in em.
const LINE_GAP = 0.13;

/** Sets every line to the full measure, the way a printer picks a larger size for a shorter line. */
function billLines(text: string, width: number, height: number): { text: string; size: number }[] {
  let best: { lines: { text: string; size: number }[]; cover: number } = { lines: [], cover: 0 };
  const { rise, drop } = inkBounds(text, WOOD);
  const lineHeight = rise + drop + LINE_GAP;
  for (const lines of balancedLines(splitLongWords(text, 20), WOOD, 0.01, 6)) {
    const sizes = lines.map((line) => width / measureText(line, WOOD, 0.01));
    const total = sizes.reduce((sum, size) => sum + size * lineHeight, 0);
    const scale = Math.min(1, height / total);
    // Reward filled space, but not lines short of the measure or a small word set far too large.
    const evenness = Math.min(...sizes) / Math.max(...sizes);
    const cover = Math.min(total, height) * scale * evenness;
    if (cover > best.cover) {
      best = { lines: lines.map((line, i) => ({ text: line, size: (sizes[i] ?? 0) * scale })), cover };
    }
  }
  return best.lines;
}

function curtain(x: number, y: number, width: number, height: number, unit: number, ink: string): string {
  const count = Math.round(width / (unit * 0.062)) | 1;
  const fold = width / count;
  const folds = Array.from({ length: count }, (_, i) => {
    const left = x + i * fold;
    const drop = height - fold / 2;
    return i % 2 === 0
      ? shape("path", { d: `M${left} ${y}h${fold}v${drop}a${fold / 2} ${fold / 2} 0 0 1 ${-fold} 0z`, fill: ink })
      : shape("path", { d: `M${left} ${y}h${fold}v${drop - fold * 0.5}h${-fold}z`, fill: INK });
  });
  return folds.join("");
}

function ornamentRule(centre: number, y: number, width: number, unit: number): string {
  const thick = unit * 0.006;
  const d = unit * 0.014;
  const arm = width / 2 - d * 2.4;
  return [
    rect(centre - width / 2, y - thick / 2, arm, thick, INK),
    rect(centre + width / 2 - arm, y - thick / 2, arm, thick, INK),
    shape("path", { d: `M${centre} ${y - d}l${d} ${d}l${-d} ${d}l${-d} ${-d}z`, fill: INK }),
  ].join("");
}

export function matinee(brief: Brief, { width: W, height: H }: Canvas): string {
  const unit = Math.min(W, H);
  const second = readable(brief.accent ?? "#c1121f", STOCK, "#000000", 3.2);
  const edge = unit * 0.035;
  const outer = unit * 0.014;
  const inset = edge + outer + unit * 0.012;
  const inner = unit * 0.004;
  const padding = inset + unit * 0.04;
  const centre = W / 2;
  const measure = W - padding * 2;
  const gap = unit * 0.034;

  const frame = [
    shape("rect", {
      x: edge + outer / 2,
      y: edge + outer / 2,
      width: W - edge * 2 - outer,
      height: H - edge * 2 - outer,
      fill: "none",
      stroke: INK,
      "stroke-width": outer,
    }),
    shape("rect", {
      x: inset + inner / 2,
      y: inset + inner / 2,
      width: W - inset * 2 - inner,
      height: H - inset * 2 - inner,
      fill: "none",
      stroke: INK,
      "stroke-width": inner,
    }),
  ];

  const set = (text: string, height: number, maxSize: number, minSize: number, maxLines: number) =>
    fitText({
      text,
      font: CLARENDON,
      width: measure * 0.94,
      height,
      maxSize,
      minSize,
      leading: 1.24,
      maxLines,
      gain: 1.35,
    });
  const place = set(brief.place, H * 0.11, unit * 0.044, unit * 0.026, 3);
  const subtitle = set(brief.subtitle, H * 0.15, unit * 0.05, unit * 0.026, 4);
  const date: FittedText = fitText({
    text: brief.dateLine.toLocaleUpperCase(brief.language),
    font: WOOD,
    width: measure * 0.92,
    height: H * 0.13,
    maxSize: unit * 0.115,
    minSize: unit * 0.06,
    leading: 1.02,
    tracking: 0.02,
    maxLines: 2,
  });

  type Part = { height: number; draw: (top: number) => string };
  const block = (text: FittedText, fill: string): Part => ({
    height: text.height,
    draw: (top) => textBlock(text, { x: centre, top, fill, anchor: "middle" }),
  });
  const ruleHeight = unit * 0.028;
  const rule: Part = {
    height: ruleHeight,
    draw: (top) => ornamentRule(centre, top + ruleHeight / 2, measure, unit),
  };

  const above: Part[] = place.lines.length > 0 ? [block(place, INK), rule] : [];
  const below: Part[] = [];
  if (subtitle.lines.length > 0) below.push(rule, block(subtitle, INK));
  if (date.lines.length > 0) {
    const pad = unit * 0.028;
    const ground = contrast(STOCK, INK) > 4.5 ? INK : "#000000";
    // Capitals only, so the band is measured from cap height to baseline and not to the descenders.
    const caps = date.size * (capHeight(WOOD) + (date.lines.length - 1) * date.leading);
    below.push({
      height: caps + pad * 2,
      draw: (top) =>
        rect(padding, top, measure, caps + pad * 2, ground) +
        textBlock(date, { x: centre, top: top + pad, fill: STOCK, anchor: "middle" }),
    });
  }

  const available = H - padding * 2;
  const fixed = [...above, ...below].reduce((sum, part) => sum + part.height + gap, 0);
  const titleText = brief.title.toLocaleUpperCase(brief.language);
  const lines = billLines(titleText, measure, available - fixed);
  // Accents and tails count, so a line with them never touches its neighbour.
  const { rise, drop } = inkBounds(titleText, WOOD);
  const lineHeight = rise + drop + LINE_GAP;
  const titleHeight = lines.reduce((sum, line) => sum + line.size * lineHeight, 0);
  const title: Part = {
    height: titleHeight,
    draw: (top) => {
      let y = top;
      return lines
        .map(({ text, size }) => {
          const baseline = y + size * (rise + LINE_GAP / 2);
          y += size * lineHeight;
          return textLine(text, {
            x: centre,
            baseline,
            size,
            font: WOOD,
            fill: second,
            anchor: "middle",
            tracking: 0.01,
          });
        })
        .join("");
    },
  };

  const parts = [...above, title, ...below];
  let spare = available - fixed - titleHeight;
  const art: string[] = [];
  let y = padding;
  // A short title leaves room above the text. A curtain fills it, small gaps are shared out instead.
  if (spare > H * 0.1) {
    const height = Math.min(spare - gap, H * 0.34);
    art.push(curtain(padding, y, measure, height, unit, second));
    y += height + gap;
    spare -= height + gap;
  }
  const extra = spare / Math.max(1, parts.length - 1);
  if (parts.length === 1) y += spare / 2;
  for (const part of parts) {
    art.push(part.draw(y));
    y += part.height + gap + extra;
  }
  return rect(0, 0, W, H, STOCK) + group({}, ...frame) + art.join("");
}
