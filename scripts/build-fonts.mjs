// Rebuilds fonts/: downloads the open-licence originals, pins each to one instance,
// cuts them down to Latin and Latin Extended, and writes the measurements that
// src/posters/text.ts uses. Run it by hand when a font or the character set changes.
import { mkdir, writeFile } from "node:fs/promises";
import * as fontkit from "fontkit";
import subsetFont from "subset-font";

const SOURCE = "https://raw.githubusercontent.com/google/fonts/ba5b6e57f9ba58c967fbe54dafb5eaa12fcc77c9/ofl";

const FONTS = [
  { name: "archivo-black", dir: "archivo", file: "Archivo[wdth,wght].ttf", axes: { wght: 800, wdth: 100 } },
  { name: "archivo-text", dir: "archivo", file: "Archivo[wdth,wght].ttf", axes: { wght: 500, wdth: 100 } },
  { name: "league-gothic", dir: "leaguegothic", file: "LeagueGothic[wdth].ttf", axes: { wdth: 100 } },
  { name: "besley-bold", dir: "besley", file: "Besley[wght].ttf", axes: { wght: 700 } },
  { name: "newsreader-light", dir: "newsreader", file: "Newsreader[opsz,wght].ttf", axes: { opsz: 72, wght: 300 } },
  { name: "newsreader-text", dir: "newsreader", file: "Newsreader[opsz,wght].ttf", axes: { opsz: 24, wght: 400 } },
];

const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const CHARACTERS = [
  ...range(0x20, 0x7e),
  ...range(0xa1, 0x17f).filter((code) => code !== 0xad),
  ...range(0x218, 0x21b),
  ...[0x1e9e, 0x2013, 0x2014, 0x2018, 0x2019, 0x201a, 0x201c, 0x201d, 0x201e],
  ...[0x2022, 0x2026, 0x2039, 0x203a, 0x20ac, 0x20ba, 0x2116, 0x2122],
].map((code) => String.fromCodePoint(code));

async function download(path) {
  const response = await fetch(`${SOURCE}/${path.split("/").map(encodeURIComponent).join("/")}`);
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

function measure(buffer) {
  const font = fontkit.create(buffer);
  const em = (units) => Math.round((units / font.unitsPerEm) * 10000) / 10000;
  const supported = CHARACTERS.filter((char) => font.hasGlyphForCodePoint(char.codePointAt(0)));
  const advances = Object.fromEntries(
    supported.map((char) => [char, em(font.glyphForCodePoint(char.codePointAt(0)).advanceWidth)]),
  );
  // Where the ink of a letter starts, how deep it goes and how high, from its origin on the baseline.
  const bounds = {};
  for (const char of supported) {
    const { minX, minY, maxY } = font.glyphForCodePoint(char.codePointAt(0)).bbox;
    if (maxY > minY)
      bounds[char] = [minX, minY, maxY].map((units) => Math.round((units / font.unitsPerEm) * 1000) / 1000);
  }
  // Most kerning pulls letters together, so a plain sum of advances is a safe upper bound.
  // The pairs that push apart would break that bound, so those are recorded.
  const spreads = {};
  for (const left of supported) {
    for (const right of supported) {
      const run = font.layout(left + right, { liga: false, clig: false });
      const kern = em(run.advanceWidth) - advances[left] - advances[right];
      if (kern > 0.0004) spreads[left + right] = Math.round(kern * 10000) / 10000;
    }
  }
  return {
    capHeight: em(font.capHeight),
    advances,
    bounds,
    spreads,
  };
}

await mkdir("fonts", { recursive: true });
const metrics = {};
for (const { name, dir, file, axes } of FONTS) {
  const original = await download(`${dir}/${file}`);
  const woff2 = await subsetFont(original, CHARACTERS.join(""), { targetFormat: "woff2", variationAxes: axes });
  metrics[name] = measure(
    await subsetFont(original, CHARACTERS.join(""), { targetFormat: "sfnt", variationAxes: axes }),
  );
  await writeFile(`fonts/${name}.woff2`, woff2);
  await writeFile(`fonts/${dir}-OFL.txt`, await download(`${dir}/OFL.txt`));
  console.log(name, `${(woff2.length / 1024).toFixed(1)} KB`, Object.keys(metrics[name].advances).length, "characters");
}
await writeFile("fonts/metrics.json", `${JSON.stringify(metrics)}\n`);
