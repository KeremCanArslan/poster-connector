import type { Brief, Canvas } from "./brief";
import { readable } from "./colour";
import { group, rect, shape, textBlock } from "./svg";
import { fitText } from "./text";

const NIGHT = "#0c2b2b";
const PALE = "#f1f4ec";
const DISPLAY = "newsreader-light";
const TEXT = "newsreader-text";

export function nocturne(brief: Brief, { width: W, height: H }: Canvas): string {
  const unit = Math.min(W, H);
  const wide = W > H;
  const margin = unit * 0.075;
  const gap = unit * 0.04;
  // Type crossing the disc is drawn in the night colour, so the disc has to stay light.
  const moon = readable(brief.accent ?? "#f3b9a6", NIGHT, "#ffffff", 5);
  const measure = W - margin * 2;

  const radius = wide ? H * 0.52 : Math.min(W * 0.5, H * 0.36);
  // Small type stays clear of the disc on wide posters. Only the title may cross it.
  const small = wide ? W - radius * 1.86 - margin - gap : measure;

  const detail = (text: string, width: number) =>
    fitText({
      text,
      font: TEXT,
      width,
      height: unit * 0.17,
      maxSize: unit * 0.045,
      minSize: unit * 0.028,
      leading: 1.25,
      maxLines: 4,
    });
  const half = brief.dateLine && brief.place ? (small - gap) / 2 : small;
  const date = detail(brief.dateLine, half);
  const place = detail(brief.place, half);
  const footerHeight = Math.max(date.height, place.height);
  const footerTop = H - margin - footerHeight;

  const subtitle = fitText({
    text: brief.subtitle,
    font: TEXT,
    width: small,
    height: H * 0.16,
    maxSize: unit * 0.058,
    minSize: unit * 0.034,
    leading: 1.25,
    maxLines: 4,
  });
  const subtitleTop = footerTop - (footerHeight ? gap * 1.6 : 0) - subtitle.height;

  const titleBottom = subtitleTop - (subtitle.height ? gap * 0.7 : 0);
  const title = fitText({
    text: brief.title,
    font: DISPLAY,
    width: measure,
    height: wide ? titleBottom - margin : Math.min(H * 0.52, titleBottom - margin),
    maxSize: unit * (wide ? 0.42 : 0.4),
    minSize: unit * 0.075,
    leading: 1,
    tracking: -0.02,
    maxLines: 6,
  });
  const titleTop = titleBottom - title.height;

  // On tall posters the disc sets behind most of the title but stops above the small type.
  const height = Math.max(radius * 0.7, titleTop + title.height * 0.8 - radius);
  const disc = wide
    ? { cx: W - radius * 0.86, cy: H * 0.4, r: radius }
    : { cx: W - radius * 0.9, cy: Math.min(height, titleBottom - radius), r: radius };

  const type = (fill: string) =>
    [
      textBlock(title, { x: margin, top: titleTop, fill }),
      textBlock(subtitle, { x: margin, top: subtitleTop, fill }),
      textBlock(date, { x: margin, top: footerTop, fill }),
      textBlock(place, { x: brief.dateLine ? margin + half + gap : margin, top: footerTop, fill }),
    ].join("");

  return [
    `<clipPath id="disc">${shape("circle", disc)}</clipPath>`,
    rect(0, 0, W, H, NIGHT),
    group({}, type(PALE)),
    shape("circle", { ...disc, fill: moon }),
    group({ "clip-path": "url(#disc)", "aria-hidden": "true" }, type(NIGHT)),
  ].join("");
}
