import { capHeight, type FittedText, type FontName, inkBounds } from "./text";

const ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

export const escapeMarkup = (text: string) => text.replace(/[&<>"']/g, (char) => ENTITIES[char] ?? char);

export const round = (value: number) => Math.round(value * 100) / 100;

type Attributes = Record<string, string | number | undefined>;

function open(name: string, attributes: Attributes): string {
  const parts = Object.entries(attributes)
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => ` ${key}="${typeof value === "number" ? round(value) : escapeMarkup(String(value))}"`);
  return `<${name}${parts.join("")}`;
}

export const shape = (name: string, attributes: Attributes) => `${open(name, attributes)}/>`;

export const group = (attributes: Attributes, ...children: string[]) =>
  `${open("g", attributes)}>${children.join("")}</g>`;

export const rect = (x: number, y: number, width: number, height: number, fill: string) =>
  shape("rect", { x, y, width, height, fill });

interface LineOptions {
  x: number;
  baseline: number;
  size: number;
  font: FontName;
  fill: string;
  anchor?: "start" | "middle";
  tracking?: number;
}

export function textLine(text: string, { x, baseline, size, font, fill, anchor, tracking }: LineOptions): string {
  const attributes = {
    x,
    y: baseline,
    class: font,
    "font-size": size,
    fill,
    "text-anchor": anchor === "start" ? undefined : anchor,
    "letter-spacing": tracking ? size * tracking : undefined,
  };
  return `${open("text", attributes)}>${escapeMarkup(text)}</text>`;
}

/** Draws a fitted block whose first line has its cap height at `top`. The ink of every line starts at `x`. */
export function textBlock(
  block: FittedText,
  options: { x: number; top: number; fill: string; anchor?: "start" | "middle" },
): string {
  return block.lines
    .map((line, i) =>
      textLine(line, {
        x: options.x - (options.anchor === "middle" ? 0 : inkBounds(line, block.font).left * block.size),
        baseline: options.top + (capHeight(block.font) + i * block.leading) * block.size,
        size: block.size,
        font: block.font,
        fill: options.fill,
        anchor: options.anchor,
        tracking: block.tracking,
      }),
    )
    .join("");
}
