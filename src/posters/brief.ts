export const STYLES = ["signal", "matinee", "nocturne"] as const;
export const FORMATS = ["square", "story", "landscape", "a3"] as const;

export type Style = (typeof STYLES)[number];
export type Format = (typeof FORMATS)[number];

export interface Brief {
  title: string;
  subtitle: string;
  dateLine: string;
  place: string;
  /** BCP 47 tag of the text above. It decides how letters are capitalised. */
  language: string;
  style: Style;
  accent: string | null;
}

export interface Canvas {
  width: number;
  height: number;
}
