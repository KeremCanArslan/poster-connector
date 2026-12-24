import archivoBlack from "../fonts/archivo-black.woff2";
import archivoText from "../fonts/archivo-text.woff2";
import besleyBold from "../fonts/besley-bold.woff2";
import leagueGothic from "../fonts/league-gothic.woff2";
import newsreaderLight from "../fonts/newsreader-light.woff2";
import newsreaderText from "../fonts/newsreader-text.woff2";
import { embedFonts, type Format, type Style } from "./posters";
import type { FontName } from "./posters/text";
import { sign, verify } from "./signing";
import { getFile } from "./store/renders";

export const FONT_FILES: Record<FontName, ArrayBuffer> = {
  "archivo-black": archivoBlack,
  "archivo-text": archivoText,
  "besley-bold": besleyBold,
  "league-gothic": leagueGothic,
  "newsreader-light": newsreaderLight,
  "newsreader-text": newsreaderText,
};

const LINK_LIFETIME_SECONDS = 60 * 60;

const encodedFonts = new Map<FontName, string>();

function fontAsBase64(font: FontName): string {
  let encoded = encodedFonts.get(font);
  if (!encoded) {
    let binary = "";
    for (const byte of new Uint8Array(FONT_FILES[font])) binary += String.fromCharCode(byte);
    encoded = btoa(binary);
    encodedFonts.set(font, encoded);
  }
  return encoded;
}

export function svgResponse(svg: string, style: Style, headers: Record<string, string>): Response {
  return new Response(embedFonts(svg, style, fontAsBase64), {
    headers: {
      "Content-Type": "image/svg+xml; charset=utf-8",
      // Opened on its own, the file may use its inline style and embedded fonts and nothing else.
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; font-src data:",
      "X-Content-Type-Options": "nosniff",
      // The in-chat view runs on the host's sandbox origin and has to read the file.
      "Access-Control-Allow-Origin": "*",
      "Cross-Origin-Resource-Policy": "cross-origin",
      ...headers,
    },
  });
}

export async function signedLinks(env: Env, renderId: string, format: Format, now: number) {
  const expires = Math.floor(now / 1000) + LINK_LIFETIME_SECONDS;
  const signature = await sign(env.SIGNING_SECRET, "file", `${renderId}/${format}/${expires}`);
  const url = `${env.PUBLIC_URL}/files/${renderId}/${format}.svg?exp=${expires}&sig=${signature}`;
  return { url, downloadUrl: `${url}&download=1`, expiresAt: new Date(expires * 1000).toISOString() };
}

const refuse = (status: number, message: string) =>
  new Response(message, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });

/** `GET /files/<render>/<format>.svg?exp=<seconds>&sig=<signature>` */
export async function serveFile(url: URL, env: Env, now: number): Promise<Response> {
  const [, renderId, format] = /^\/files\/([\w-]+)\/(\w+)\.svg$/.exec(url.pathname) ?? [];
  if (!renderId || !format) return refuse(404, "Not found.");

  const expires = url.searchParams.get("exp") ?? "";
  const signature = url.searchParams.get("sig") ?? "";
  if (!(await verify(env.SIGNING_SECRET, "file", `${renderId}/${format}/${expires}`, signature))) {
    return refuse(403, "This link is not valid.");
  }
  const secondsLeft = Number(expires) - Math.floor(now / 1000);
  if (secondsLeft <= 0) return refuse(403, "This link has expired. Ask your assistant for fresh links.");

  const file = await getFile(env.DB, renderId, format);
  if (!file) return refuse(404, "This poster no longer exists.");
  const headers: Record<string, string> = { "Cache-Control": `private, max-age=${secondsLeft}` };
  if (url.searchParams.get("download") === "1") {
    headers["Content-Disposition"] = `attachment; filename="${fileName(file.title, format)}"`;
  }
  return svgResponse(file.svg, file.style, headers);
}

function fileName(title: string, format: string): string {
  const plain = title
    .normalize("NFKD")
    .replace(/[^\w\s-]/g, "")
    .trim()
    .replace(/[\s_-]+/g, "-")
    .toLowerCase();
  return `${plain || "poster"}-${format}.svg`;
}
