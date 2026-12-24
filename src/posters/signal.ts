import type { Brief, Canvas } from "./brief";
import { readable } from "./colour";
import { rect, textBlock } from "./svg";
import { type FittedText, fitText } from "./text";

const PAPER = "#ffffff";
const INK = "#000000";
const DISPLAY = "archivo-black";
const TEXT = "archivo-text";

/** Bars that grow by a constant ratio across `length`, thin at the start and heavy at the end. */
function growingBars(length: number, count: number): { offset: number; thickness: number }[] {
  const ratio = 1.55;
  const gap = length * 0.035;
  const smallest = ((length - gap * (count - 1)) * (ratio - 1)) / (ratio ** count - 1);
  let offset = 0;
  return Array.from({ length: count }, (_, i) => {
    const thickness = smallest * ratio ** i;
    const bar = { offset, thickness };
    offset += thickness + gap;
    return bar;
  });
}

export function signal(brief: Brief, { width: W, height: H }: Canvas): string {
  const unit = Math.min(W, H);
  const accent = readable(brief.accent ?? "#ff3d14", PAPER, INK, 1.6);
  const wide = W > H;
  const margin = unit * 0.06;
  const rule = Math.max(2, unit * 0.007);
  const gap = unit * 0.035;

  // Wide posters keep the type in the left seven tenths and stand the bars on end beside it.
  const measure = wide ? W * 0.68 - margin : W - margin * 2;
  const column = measure / 4;
  const parts: string[] = [];

  const detail = (text: string) =>
    fitText({
      text,
      font: TEXT,
      width: column * 2 - gap,
      height: unit * 0.16,
      maxSize: unit * 0.042,
      minSize: unit * 0.024,
      leading: 1.2,
      maxLines: 4,
    });
  const date = detail(brief.dateLine);
  const place = detail(brief.place);
  const drawText = (block: FittedText, x: number, top: number) => parts.push(textBlock(block, { x, top, fill: INK }));

  parts.push(rect(margin, margin, measure, rule, INK));
  const detailTop = margin + rule + gap * 0.8;
  drawText(date, margin, detailTop);
  drawText(place, brief.dateLine ? margin + column * 2 : margin, detailTop);
  const headerBottom = detailTop + Math.max(date.height, place.height);

  const subtitle = fitText({
    text: brief.subtitle,
    font: TEXT,
    width: measure,
    height: H * 0.17,
    maxSize: unit * 0.052,
    minSize: unit * 0.03,
    leading: 1.22,
    maxLines: 4,
  });
  let bottom = H - margin;
  if (subtitle.lines.length > 0) {
    bottom -= subtitle.height;
    drawText(subtitle, margin, bottom);
    bottom -= gap * 0.9;
  }
  parts.push(rect(margin, bottom - rule, measure, rule, INK));
  bottom -= rule + gap * 0.7;

  const title = fitText({
    text: brief.title,
    font: DISPLAY,
    width: measure,
    height: wide ? bottom - headerBottom - gap : Math.min(H * 0.55, bottom - headerBottom - unit * 0.2),
    maxSize: unit * (wide ? 0.55 : 0.42),
    minSize: unit * 0.075,
    leading: 0.98,
    tracking: -0.025,
    maxLines: 6,
  });
  drawText(title, margin, bottom - title.height);

  if (wide) {
    const start = W * 0.68 + gap * 1.4;
    for (const { offset, thickness } of growingBars(W - start, 6)) {
      parts.push(rect(start + offset, 0, thickness, H, accent));
    }
  } else {
    const start = headerBottom + gap * 1.2;
    const length = bottom - title.height - gap * 1.4 - start;
    const count = Math.max(4, Math.min(8, Math.round(length / (unit * 0.07))));
    for (const { offset, thickness } of growingBars(length, count)) {
      parts.push(rect(margin + column, start + offset, W, thickness, accent));
    }
  }
  return rect(0, 0, W, H, PAPER) + parts.join("");
}
