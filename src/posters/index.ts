import type { Brief, Canvas, Format, Style } from "./brief";
import { matinee } from "./matinee";
import { nocturne } from "./nocturne";
import { signal } from "./signal";
import { escapeMarkup } from "./svg";
import { type FontName, missingCharacters } from "./text";

export * from "./brief";

export const SIZES: Record<Format, Canvas & { label: string; printed?: [string, string] }> = {
  square: { width: 1080, height: 1080, label: "Square, 1080 × 1080" },
  story: { width: 1080, height: 1920, label: "Story, 1080 × 1920" },
  landscape: { width: 1200, height: 628, label: "Landscape, 1200 × 628" },
  a3: { width: 1191, height: 1684.2, label: "A3 print, 297 × 420 mm", printed: ["297mm", "420mm"] },
};

const LAYOUTS: Record<Style, (brief: Brief, canvas: Canvas) => string> = { signal, matinee, nocturne };

export const STYLE_FONTS: Record<Style, FontName[]> = {
  signal: ["archivo-black", "archivo-text"],
  matinee: ["league-gothic", "besley-bold"],
  nocturne: ["newsreader-light", "newsreader-text"],
};

/** Collapses white space and drops invisible characters, so what is measured is what is drawn. */
export const cleanText = (text: string) =>
  text
    .normalize("NFC")
    .replace(/\p{Cf}/gu, "")
    .replace(/[\s\p{Cc}]+/gu, " ")
    .trim();

/** The canonical form of a language tag, or null when it is not one. No registered language has more than 3 letters. */
export function languageTag(text: string): string | null {
  try {
    const [tag = ""] = Intl.getCanonicalLocales(text);
    return /^[a-z]{2,3}(-|$)/.test(tag) ? tag : null;
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
}

/** Characters the fonts of this style cannot draw. The poster would fall back to an unmeasured font. */
export function unprintable(brief: Brief): string[] {
  const text = brief.title + brief.subtitle + brief.dateLine + brief.place;
  const printed = brief.style === "matinee" ? text + text.toLocaleUpperCase(brief.language) : text;
  return missingCharacters(printed, STYLE_FONTS[brief.style]);
}

const FONT_STYLES = "<style></style>";

/** The same brief and format always give the same string. Fonts are added when the file is served. */
export function renderPoster(brief: Brief, format: Format): string {
  const { width, height, printed } = SIZES[format];
  const label = escapeMarkup([brief.title, brief.subtitle, brief.dateLine, brief.place].filter(Boolean).join(", "));
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${printed?.[0] ?? width}" height="${printed?.[1] ?? height}"`,
    ` viewBox="0 0 ${width} ${height}" role="img" lang="${brief.language}" aria-label="${label}">`,
    FONT_STYLES,
    LAYOUTS[brief.style](brief, { width, height }),
    "</svg>",
  ].join("");
}

/** Makes the file stand alone by embedding the two fonts its style uses. */
export function embedFonts(svg: string, style: Style, fontData: (font: FontName) => string): string {
  const rules = STYLE_FONTS[style].map(
    (font) =>
      `@font-face{font-family:"${font}";src:url(data:font/woff2;base64,${fontData(font)}) format("woff2")}` +
      `.${font}{font-family:"${font}";font-variant-ligatures:none}`,
  );
  return svg.replace(FONT_STYLES, () => `<style>${rules.join("")}</style>`);
}
