import { describe, expect, it } from "vitest";
import { type Brief, embedFonts, FORMATS, renderPoster, SIZES, STYLE_FONTS, STYLES } from "../src/posters";
import { contrast } from "../src/posters/colour";
import { type FontName, fitText, inkBounds, measureText, missingCharacters } from "../src/posters/text";

const fill = (text: string, length: number) => text.repeat(Math.ceil(length / text.length)).slice(0, length);

const INPUTS: Record<string, Omit<Brief, "style" | "accent" | "language">> = {
  shortest: { title: "I", subtitle: "", dateLine: "", place: "" },
  "shortest with accents": { title: "Ç", subtitle: "", dateLine: "", place: "" },
  "short with details": { title: "Go", subtitle: "Now", dateLine: "9.00", place: "Here" },
  "longest in words": {
    title: "Wielkanocny Przegląd Filmów Krótkometrażowych i Animowanych!",
    subtitle: fill(
      "Ein Abend mit Überraschungen, Größen und Straßenmusik für alle aus Rīga, Łódź und Kadıköy ",
      119,
    ).padEnd(120, "."),
    dateLine: "Freitag, 29. Januar bis Sonntag, 31. Januar 2027, 19.30 Uhr.",
    place: "Großer Saal im alten Straßenbahndepot, Hinterhof, 2. Stock l",
  },
  "longest without spaces": {
    title: fill("W", 60),
    subtitle: fill("W", 120),
    dateLine: fill("Ğ", 60),
    place: fill("ß", 60),
  },
  "longest in single letters": {
    title: fill("W ", 59),
    subtitle: fill("M ", 119),
    dateLine: fill("Ą ", 59),
    place: fill("İ ", 59),
  },
};

interface Line {
  text: string;
  left: number;
  right: number;
  top: number;
  bottom: number;
}

const decodeEntities = (text: string) =>
  text.replace(
    /&(amp|lt|gt|quot|#39);/g,
    (_, name: string) => ({ amp: "&", lt: "<", gt: ">", quot: '"' })[name] ?? "'",
  );

/** Where the ink of every text element ends up, measured with the letters of its own font. */
function textLines(svg: string): Line[] {
  return [...svg.matchAll(/<text ([^>]*)>([^<]*)<\/text>/g)].map(([, attributes = "", content = ""]) => {
    const read = (name: string) => new RegExp(`(?:^| )${name}="([^"]*)"`).exec(attributes)?.[1];
    const font = read("class") as FontName;
    const size = Number(read("font-size"));
    const text = decodeEntities(content);
    const width = measureText(text, font) * size + [...text].length * Number(read("letter-spacing") ?? 0);
    const ink = inkBounds(text, font);
    const origin = Number(read("x")) - (read("text-anchor") === "middle" ? width / 2 : 0);
    const baseline = Number(read("y"));
    return {
      text,
      left: origin + ink.left * size,
      right: origin + width,
      top: baseline - ink.rise * size,
      bottom: baseline + ink.drop * size,
    };
  });
}

const FIELDS = ["title", "subtitle", "dateLine", "place"] as const;

/** Every field is filled and no field contains a line of another one. */
const FULL_BRIEFS: Record<string, (typeof INPUTS)[string]> = {
  short: { title: "Go", subtitle: "Now", dateLine: "9.00", place: "Here" },
  long: INPUTS["longest in words"] as (typeof INPUTS)[string],
  "four-line": {
    title: "Gdy Żółw Śpiewa Pod Ślepą Gwiazdą",
    subtitle:
      "Ein langer Abend mit Überraschungen, Größen, Jongleuren, Gästen und Straßenmusik aus ganz Lettland für jeden",
    dateLine: "DONNERSTAGNACHT FREITAGMITTAG SAMSTAGABEND SONNTAGMORGEN",
    place: "GROSSMARKTHALLE KÜNSTLEREINGANG HINTERHOFHAUS OBERGESCHOSS",
  },
};

const letters = (text: string) => text.toLocaleUpperCase("en").replace(/[\s-]/g, "");

function fieldOf(line: Line, input: (typeof INPUTS)[string]) {
  const [field, ...others] = FIELDS.filter((name) => letters(input[name]).includes(letters(line.text)));
  if (!field || others.length > 0) throw new Error(`"${line.text}" does not belong to one field`);
  return field;
}

function boxAround(lines: Line[]) {
  expect(lines.length).toBeGreaterThan(0);
  return {
    left: Math.min(...lines.map((line) => line.left)),
    right: Math.max(...lines.map((line) => line.right)),
    top: Math.min(...lines.map((line) => line.top)),
    bottom: Math.max(...lines.map((line) => line.bottom)),
  };
}

describe.each(STYLES)("%s", (style) => {
  describe.each(FORMATS)("%s", (format) => {
    it.each(Object.keys(INPUTS))("keeps the %s text inside the frame", (name) => {
      const input = INPUTS[name];
      if (!input) throw new Error("No such input");
      const { width, height } = SIZES[format];
      const unit = Math.min(width, height);
      const lines = textLines(renderPoster({ ...input, style, language: "en", accent: null }, format));
      expect(lines.length).toBeGreaterThan(0);
      // The inner line of the bill's double frame, or the margin of the other two less a rounding error.
      const frame = { signal: 0.0599, matinee: 0.065, nocturne: 0.0749 }[style] * unit;
      for (const line of lines) {
        expect(line.left).toBeGreaterThanOrEqual(frame);
        expect(line.right).toBeLessThanOrEqual(width - frame);
        expect(line.top).toBeGreaterThanOrEqual(frame);
        expect(line.bottom).toBeLessThanOrEqual(height - frame);
        expect(line.bottom - line.top).toBeGreaterThan(unit * 0.012);
      }
    });

    it.each(Object.keys(FULL_BRIEFS))("keeps the text blocks of the %s brief apart", (name) => {
      const input = FULL_BRIEFS[name];
      if (!input) throw new Error("No such input");
      const lines = textLines(renderPoster({ ...input, style, language: "en", accent: null }, format));
      const blocks = FIELDS.map((field) => ({
        field,
        ...boxAround(lines.filter((line) => fieldOf(line, input) === field)),
      }));
      for (const [i, a] of blocks.entries()) {
        for (const b of blocks.slice(i + 1)) {
          const apart = a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top;
          expect(apart, `${a.field} and ${b.field}`).toBe(true);
        }
      }
    });

    it("prints every word it was given", () => {
      const input = INPUTS["longest in words"];
      if (!input) throw new Error("No such input");
      const printed = textLines(renderPoster({ ...input, style, language: "en", accent: null }, format))
        .map((line) => line.text)
        .join(" ")
        .replace(/- /g, "");
      for (const text of [input.title, input.subtitle, input.dateLine, input.place]) {
        for (const word of text.split(" ")) {
          expect([word, word.toLocaleUpperCase("en")].some((form) => printed.includes(form))).toBe(true);
        }
      }
    });
  });

  it("gives the same poster every time and embeds only its own fonts", () => {
    const brief: Brief = {
      title: "Harbour Swim",
      subtitle: "",
      dateLine: "",
      place: "",
      language: "en",
      style,
      accent: "#0055aa",
    };
    const svg = renderPoster(brief, "square");
    expect(renderPoster(brief, "square")).toBe(svg);
    const used: string[] = [];
    embedFonts(svg, style, (font) => {
      used.push(font);
      return "";
    });
    expect(used).toEqual(STYLE_FONTS[style]);
  });

  it.each(["#ffffff", "#000000", "#f6cf57", "#0c2b2b"])("stays readable with the accent %s", (accent) => {
    const brief: Brief = {
      title: "Harbour Swim",
      subtitle: "",
      dateLine: "",
      place: "",
      language: "en",
      style,
      accent,
    };
    const svg = renderPoster(brief, "square");
    const ground = /<rect x="0" y="0"[^>]*fill="(#\w+)"/.exec(svg)?.[1] ?? "";
    for (const [, colour = ""] of svg.matchAll(/fill="(#\w{6})"/g)) {
      if (colour !== ground) expect(contrast(colour, ground)).toBeGreaterThan(1.5);
    }
  });
});

describe("capitals", () => {
  const printed = (brief: Pick<Brief, "title" | "dateLine" | "place" | "language">) => {
    const svg = renderPoster({ ...brief, subtitle: "", style: "matinee", accent: null }, "square");
    return { svg, text: textLines(svg).map((line) => line.text) };
  };

  it("follow the language of the poster", () => {
    const turkish = printed({ title: "Film Gecesi", dateLine: "9 Ocak Cumartesi", place: "Kadıköy", language: "tr" });
    expect(turkish.text.join(" ")).toContain("FİLM GECESİ");
    expect(turkish.text.join(" ")).toContain("9 OCAK CUMARTESİ");
    expect(turkish.svg).toContain('lang="tr"');
    const azerbaijani = printed({ title: "Kino", dateLine: "", place: "", language: "az-Latn-AZ" });
    expect(azerbaijani.text).toEqual(["KİNO"]);
  });

  it("stay English when only the place is Turkish", () => {
    const { text } = printed({
      title: "Night Film",
      dateLine: "9 January",
      place: "Kadıköy, İstanbul",
      language: "en",
    });
    expect(text.join(" ")).toContain("NIGHT FILM");
    expect(text).toContain("Kadıköy, İstanbul");
  });
});

describe("text fitting", () => {
  const box = {
    font: "archivo-black",
    width: 900,
    height: 600,
    maxSize: 300,
    minSize: 80,
    leading: 1,
    maxLines: 6,
  } as const;

  it("takes no space for an empty text", () => {
    expect(fitText({ ...box, text: "" })).toMatchObject({ lines: [], height: 0 });
  });

  it("cuts a word only when it would become too small, and marks the cut", () => {
    expect(fitText({ ...box, text: "Neighbourhood" }).lines).toEqual(["Neighbourhood"]);
    const { lines, size } = fitText({ ...box, text: "Donaudampfschifffahrtsgesellschaftskapitän" });
    expect(size).toBeGreaterThanOrEqual(80);
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.slice(0, -1).every((line) => line.endsWith("-"))).toBe(true);
    expect(lines.join("").replaceAll("-", "")).toBe("Donaudampfschifffahrtsgesellschaftskapitän");
  });

  it("knows the letters of the languages it promises", () => {
    const letters = "ÇĞİÖŞÜçğıöşü ÄÖÜßäöü ĄĆĘŁŃÓŚŹŻąćęłńóśźż ĀČĒĢĪĶĻŅŠŪŽāčēģīķļņšūž";
    const text = letters + letters.replaceAll("ß", "SS").toUpperCase();
    expect(missingCharacters(text, Object.values(STYLE_FONTS).flat())).toEqual([]);
    expect(missingCharacters("Ж", ["archivo-black"])).toEqual(["Ж"]);
  });
});
