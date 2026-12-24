import * as z from "zod/v4";
import { FORMATS, STYLES } from "../posters";

export const briefInput = z.object({
  title: z.string().min(1).max(60).describe("The headline, up to 60 characters. Two to five words look best."),
  subtitle: z.string().max(120).default("").describe("One supporting line, up to 120 characters."),
  date_line: z
    .string()
    .max(60)
    .default("")
    .describe('Date and time as they should be printed, for example "Saturday 9 January, 21.30".'),
  place: z.string().max(60).default("").describe("Venue, address or city, up to 60 characters."),
  language: z
    .string()
    .max(35)
    .describe('Language of the poster text as a BCP 47 tag, for example "en", "tr" or "de". It decides the capitals.'),
  style: z
    .enum(STYLES)
    .describe(
      "signal: Swiss style, large sans serif on white with one flat accent. Talks, sport, openings. " +
        "matinee: printed cinema bill, condensed capitals in a double frame. Films, theatre, markets. " +
        "nocturne: dark ground, one large disc, light serif title. Concerts, dinners, readings.",
    ),
  accent: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional()
    .describe("Accent colour as #rrggbb. Leave it out to use the colour of the style."),
});

export const briefOutput = z.object({
  brief_id: z.string(),
  title: z.string(),
  subtitle: z.string(),
  date_line: z.string(),
  place: z.string(),
  language: z.string(),
  style: z.enum(STYLES),
  accent: z.string().nullable(),
});

export const startInput = z.object({
  brief_id: z.string().max(64).describe("The id that create_brief returned."),
  formats: z
    .array(z.enum(FORMATS))
    .min(1)
    .max(4)
    .describe("square 1080x1080, story 1080x1920, landscape 1200x628, a3 for print. All of them cost one credit."),
  request_key: z
    .string()
    .min(1)
    .max(100)
    .optional()
    .describe("Any text that names this request. Sending it again returns the same render and takes no credit."),
});

export const renderInput = z.object({
  render_id: z.string().max(64).describe("The id that start_render or list_renders returned."),
});

export const renderOutput = z.object({
  render_id: z.string(),
  title: z.string(),
  style: z.enum(STYLES),
  status: z.enum(["queued", "working", "done", "failed"]),
  finished: z.number().int(),
  total: z.number().int(),
  formats: z.array(z.object({ format: z.enum(FORMATS), status: z.enum(["pending", "done", "failed"]) })),
  files: z.array(
    z.object({
      format: z.enum(FORMATS),
      label: z.string(),
      width: z.number(),
      height: z.number(),
      url: z.string(),
      download_url: z.string(),
      expires_at: z.string(),
    }),
  ),
  error: z.string().nullable(),
});

export type RenderOutput = z.infer<typeof renderOutput>;

export const noInput = z.object({});

export const rendersOutput = z.object({
  renders: z.array(
    z.object({
      render_id: z.string(),
      title: z.string(),
      style: z.enum(STYLES),
      status: z.enum(["queued", "working", "done", "failed"]),
      created_at: z.string(),
    }),
  ),
});

export const creditsOutput = z.object({
  balance: z.number().int(),
  ledger: z.array(z.object({ change: z.number().int(), reason: z.string(), time: z.string() })),
});

export const buyInput = z.object({
  pack: z.enum(["small", "large"]).describe("small adds 10 credits, large adds 50."),
});

export const buyOutput = z.object({
  pack: z.enum(["small", "large"]),
  credits: z.number().int(),
  checkout_url: z.string(),
});
