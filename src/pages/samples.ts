import { type Brief, type Format, renderPoster, SIZES } from "../posters";

interface Sample {
  brief: Brief;
  format: Format;
  /** What a person would ask for to get this poster. */
  request: string;
}

/** The posters on the landing page. The events are invented. */
export const SAMPLES: Record<string, Sample> = {
  "open-studio": {
    format: "a3",
    request: "We open the studio on Sunday 17 January, 11 to 6, in the old tram depot. Poster for the door, please.",
    brief: {
      title: "Open Studio Sunday",
      subtitle: "Printmakers, potters and one very loud press open their doors",
      dateLine: "17 January, 11.00 to 18.00",
      place: "Old Tram Depot, Hall 3",
      language: "en",
      style: "signal",
      accent: null,
    },
  },
  clockmaker: {
    format: "square",
    request: "Old film with live piano, Saturday the 23rd at three. Make it look like a printed cinema bill.",
    brief: {
      title: "The Clockmaker of Ferry Street",
      subtitle: "Restored print with live piano, one showing only",
      dateLine: "Saturday 23 January, 15.00",
      place: "The Small Hall above the Fish Market",
      language: "en",
      style: "matinee",
      accent: null,
    },
  },
  "jazz-night": {
    format: "a3",
    request: "A poster for our Saturday jazz night, 9 January, Kadıköy. Something quiet and dark.",
    brief: {
      title: "Saturday Jazz Night",
      subtitle: "Two sets, low light, no talking during the ballads",
      dateLine: "9 January, 21.30",
      place: "Kadıköy, İstanbul",
      language: "en",
      style: "nocturne",
      accent: null,
    },
  },
};

const rendered = new Map<string, string>();

export function sampleSvg(name: string): { svg: string; brief: Brief } | null {
  const sample = Object.hasOwn(SAMPLES, name) ? SAMPLES[name] : undefined;
  if (!sample) return null;
  const svg = rendered.get(name) ?? renderPoster(sample.brief, sample.format);
  rendered.set(name, svg);
  return { svg, brief: sample.brief };
}

export const sampleSize = ({ format }: Sample) => SIZES[format];
