type Rgb = [number, number, number];

function parse(hex: string): Rgb {
  const value = Number.parseInt(hex.slice(1), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

const format = (rgb: Rgb) => `#${rgb.map((part) => Math.round(part).toString(16).padStart(2, "0")).join("")}`;

function luminance(hex: string): number {
  const [r, g, b] = parse(hex).map((part) => {
    const value = part / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  }) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio, 1 to 21. */
export function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}

/** Moves `colour` towards `target` until it stands out from `ground` by at least `ratio`. */
export function readable(colour: string, ground: string, target: string, ratio: number): string {
  const from = parse(colour);
  const to = parse(target);
  for (let step = 0; step <= 20; step++) {
    const mixed = format(from.map((part, i) => part + (((to[i] ?? part) - part) * step) / 20) as Rgb);
    if (contrast(mixed, ground) >= ratio) return mixed;
  }
  return target;
}
