import { RESOURCE_MIME_TYPE, registerAppResource, registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import { McpServer } from "@modelcontextprotocol/server";
import viewHtml from "../../dist/view.html";
import { SCOPE_OF_TOOL, type ToolName } from "../auth/scopes";
import { cleanText, languageTag, unprintable } from "../posters";
import { ACCOUNT_LIFETIME_DAYS, ACCOUNT_LIFETIME_MS, accountCreatedAt } from "../store/accounts";
import { briefExists, createBrief } from "../store/briefs";
import { getBalance, listLedger } from "../store/credits";
import { createRender, findByRequestKey, getRender, listRenders } from "../store/renders";
import { CHECKOUT_LIFETIME_MS, createCheckout, PACKS, paymentsAreOn } from "../stripe";
import { describeRender, isStalled, renderResult, wakeJob } from "./renders";
import * as schemas from "./schemas";
import { answer, ToolError } from "./tool-error";

// Hosts cache the view by this address. Change the number when the view changes.
const VIEW_URI = "ui://poster-connector/render-v1.html";

const INSTRUCTIONS = `Makes event posters from your words. You write the copy, this server sets the type and renders it.
Call create_brief with the text, its language and a style, then start_render with the brief id and the sizes the person needs.
Rendering takes a few seconds. Call get_render until the status is done, then give the person the links.
One render costs one credit, whatever the number of sizes.`;

const security = (tool: ToolName) => ({ securitySchemes: [{ type: "oauth2", scopes: [SCOPE_OF_TOOL[tool]] }] });
const reads = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const writes = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };

const isoTime = (milliseconds: number) => new Date(milliseconds).toISOString();

export function buildServer(env: Env, accountId: string): McpServer {
  const { DB: db } = env;
  const server = new McpServer(
    { name: "poster-connector", title: "Poster connector", version: "1.0.0", websiteUrl: env.PUBLIC_URL },
    { instructions: INSTRUCTIONS },
  );

  server.registerTool(
    "create_brief",
    {
      title: "Write a poster brief",
      description:
        "Saves the words and the style of one poster and returns a brief id for start_render. " +
        "Free of charge. To change the text, create a new brief.",
      inputSchema: schemas.briefInput,
      outputSchema: schemas.briefOutput,
      annotations: writes,
      _meta: security("create_brief"),
    },
    (input) =>
      answer(async () => {
        const language = languageTag(input.language);
        if (!language) {
          throw new ToolError(
            `"${input.language}" is not a language tag. Use the BCP 47 tag of the poster text, for example en, tr or de.`,
          );
        }
        const brief = {
          title: cleanText(input.title),
          subtitle: cleanText(input.subtitle),
          dateLine: cleanText(input.date_line),
          place: cleanText(input.place),
          language,
          style: input.style,
          accent: input.accent?.toLowerCase() ?? null,
        };
        if (!brief.title) throw new ToolError("The title is empty. Give the poster a title of 1 to 60 characters.");
        const missing = unprintable(brief);
        if (missing.length > 0) {
          throw new ToolError(
            `The ${brief.style} style cannot print these characters: ${missing.join(" ")}. ` +
              "The fonts cover Latin letters with accents, digits and common punctuation. Rewrite the text without them.",
          );
        }
        const id = await createBrief(db, accountId, brief, Date.now());
        const { dateLine, ...rest } = brief;
        return {
          content: [
            {
              type: "text",
              text: `Brief ${id} saved: "${brief.title}" in ${brief.style}. Pass the id to start_render.`,
            },
          ],
          structuredContent: { brief_id: id, ...rest, date_line: dateLine },
        };
      }),
  );

  registerAppTool(
    server,
    "start_render",
    {
      title: "Render a poster",
      description:
        "Takes one credit and starts rendering a brief in one to four sizes. Returns at once with a render id. " +
        "Call get_render afterwards for progress and links.",
      inputSchema: schemas.startInput,
      outputSchema: schemas.renderOutput,
      annotations: writes,
      _meta: {
        ...security("start_render"),
        ui: { resourceUri: VIEW_URI },
        "openai/toolInvocation/invoking": "Starting the render",
        "openai/toolInvocation/invoked": "Render started",
      },
    },
    (input) =>
      answer(async () => {
        const now = Date.now();
        const requestKey = input.request_key ?? null;
        const created = await createRender(
          db,
          accountId,
          { briefId: input.brief_id, formats: [...new Set(input.formats)], requestKey },
          now,
        );
        const id = created ?? (requestKey && (await findByRequestKey(db, accountId, requestKey)));
        if (!id) {
          if (!(await briefExists(db, accountId, input.brief_id))) {
            throw new ToolError("There is no brief with this id. Call create_brief first and use the id it returns.");
          }
          const balance = await getBalance(db, accountId);
          throw new ToolError(`This render needs 1 credit and ${balance} are left. buy_credits adds more.`);
        }
        const render = await getRender(db, accountId, id);
        if (!render) throw new Error(`Render ${id} disappeared`);
        if (created || isStalled(render, now)) await wakeJob(env, id);
        const note = created
          ? ` One credit was taken, ${await getBalance(db, accountId)} left.`
          : " This request key was used before, so no credit was taken.";
        return renderResult(await describeRender(env, render, now), note);
      }),
  );

  registerAppTool(
    server,
    "get_render",
    {
      title: "Check a render",
      description:
        "Returns the progress of a render and, for every finished size, links to view and download the poster. " +
        "Links work for one hour. Call it again for fresh ones.",
      inputSchema: schemas.renderInput,
      outputSchema: schemas.renderOutput,
      annotations: reads,
      _meta: {
        ...security("get_render"),
        ui: { resourceUri: VIEW_URI },
        "openai/toolInvocation/invoking": "Checking the render",
        "openai/toolInvocation/invoked": "Render checked",
      },
    },
    (input) =>
      answer(async () => {
        const now = Date.now();
        const render = await getRender(db, accountId, input.render_id);
        if (!render) throw new ToolError("There is no render with this id. list_renders shows the ones you have.");
        if (isStalled(render, now)) await wakeJob(env, render.id);
        return renderResult(await describeRender(env, render, now));
      }),
  );

  server.registerTool(
    "list_renders",
    {
      title: "List renders",
      description: "Lists the last 20 renders of this account, newest first. Use get_render for the links of one.",
      inputSchema: schemas.noInput,
      outputSchema: schemas.rendersOutput,
      annotations: reads,
      _meta: security("list_renders"),
    },
    () =>
      answer(async () => {
        const renders = (await listRenders(db, accountId)).map(({ id, created_at, ...render }) => ({
          render_id: id,
          ...render,
          created_at: isoTime(created_at),
        }));
        const lines = renders.map((r) => `${r.render_id}: "${r.title}", ${r.style}, ${r.status}, ${r.created_at}`);
        return {
          content: [{ type: "text", text: lines.join("\n") || "There are no renders yet. Start with create_brief." }],
          structuredContent: { renders },
        };
      }),
  );

  server.registerTool(
    "get_credits",
    {
      title: "Show credits",
      description: "Returns the credit balance and the last 20 changes to it. One render costs one credit.",
      inputSchema: schemas.noInput,
      outputSchema: schemas.creditsOutput,
      annotations: reads,
      _meta: security("get_credits"),
    },
    () =>
      answer(async () => {
        const balance = await getBalance(db, accountId);
        const ledger = (await listLedger(db, accountId)).map(({ delta, reason, created_at }) => ({
          change: delta,
          reason,
          time: isoTime(created_at),
        }));
        const lines = ledger.map((line) => `${line.time} ${line.reason} ${line.change > 0 ? "+" : ""}${line.change}`);
        return {
          content: [{ type: "text", text: [`Credits left: ${balance}.`, ...lines].join("\n") }],
          structuredContent: { balance, ledger },
        };
      }),
  );

  server.registerTool(
    "buy_credits",
    {
      title: "Buy credits",
      description:
        "Creates a Stripe Checkout page for 10 or 50 credits and returns its link. Nothing is charged until " +
        "the person pays there. Give them the link and let them decide.",
      inputSchema: schemas.buyInput,
      outputSchema: schemas.buyOutput,
      annotations: { ...writes, openWorldHint: true },
      _meta: security("buy_credits"),
    },
    ({ pack }) =>
      answer(async () => {
        if (!paymentsAreOn(env)) throw new ToolError("Payments are switched off on this server.");
        const now = Date.now();
        const createdAt = await accountCreatedAt(db, accountId);
        // A payment that arrives after the account was deleted could not be booked.
        if (createdAt === null || createdAt + ACCOUNT_LIFETIME_MS <= now + CHECKOUT_LIFETIME_MS) {
          throw new ToolError(
            "This demo account is about to be deleted, so it can no longer buy credits. " +
              "Connecting again after the nightly clean-up gives a new account with free credits.",
          );
        }
        const { credits } = PACKS[pack];
        const url = await createCheckout(env, accountId, pack, now);
        const text =
          `Pay here within half an hour to add ${credits} credits: ${url}\nThey arrive a few seconds after the payment. ` +
          `Demo accounts and their credits are deleted in the first nightly clean-up after ${ACCOUNT_LIFETIME_DAYS} days.`;
        return { content: [{ type: "text", text }], structuredContent: { pack, credits, checkout_url: url } };
      }),
  );

  registerAppResource(
    server,
    "Poster view",
    VIEW_URI,
    { description: "Shows the progress of a render and the finished posters." },
    () => ({
      contents: [
        {
          uri: VIEW_URI,
          mimeType: RESOURCE_MIME_TYPE,
          text: viewHtml,
          _meta: {
            ui: {
              csp: { connectDomains: [env.PUBLIC_URL], resourceDomains: [env.PUBLIC_URL] },
              prefersBorder: false,
            },
            // ui.domain is left out on purpose: each host expects its own format there.
            "openai/widgetDomain": env.PUBLIC_URL,
          },
        },
      ],
    }),
  );

  return server;
}
