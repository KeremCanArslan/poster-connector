import { html, page } from "./layout";

const STYLE = `
main { max-width: 38rem; padding: clamp(2rem, 8vw, 6rem) clamp(1rem, 6vw, 5rem); }
h1 { font-size: clamp(2rem, 1.5rem + 2.4vw, 3rem); margin-bottom: 1.5rem; }
p + p { margin-top: 0.75rem; }
`;

export const messagePage = (status: number, title: string, paragraphs: string[]) =>
  page({
    status,
    title: `${title} | Poster connector`,
    style: STYLE,
    body: html`<main><h1>${title}</h1>${paragraphs.map((text) => html`<p>${text}</p>`)}</main>`,
  });
