import { env, exports } from "cloudflare:workers";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { createMcpHandler } from "@modelcontextprotocol/server";
import Stripe from "stripe";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildServer } from "../src/mcp/server";
import { ACCOUNT_LIFETIME_MS, createAccount } from "../src/store/accounts";
import { getBalance, listLedger } from "../src/store/credits";
import { call, ORIGIN } from "./helpers";

afterEach(() => {
  vi.restoreAllMocks();
});

const newAccount = () => createAccount(env.DB, Date.now());

function checkoutEvent(accountId: string, session: Record<string, unknown> = {}, type = "checkout.session.completed") {
  return JSON.stringify({
    id: `evt_${crypto.randomUUID()}`,
    object: "event",
    type,
    data: {
      object: {
        id: "cs_test_1",
        object: "checkout.session",
        payment_status: "paid",
        metadata: { account_id: accountId, pack: "small", credits: "9999" },
        ...session,
      },
    },
  });
}

async function deliver(payload: string, secret = env.STRIPE_WEBHOOK_SECRET): Promise<Response> {
  const signature = await Stripe.webhooks.generateTestHeaderStringAsync({
    payload,
    secret,
    cryptoProvider: Stripe.createSubtleCryptoProvider(),
  });
  return exports.default.fetch(`${ORIGIN}/stripe/webhook`, {
    method: "POST",
    headers: { "Stripe-Signature": signature },
    body: payload,
  });
}

it("adds a paid pack once, however often the event arrives", async () => {
  const error = vi.spyOn(console, "error");
  const accountId = await newAccount();
  const event = checkoutEvent(accountId, { id: "cs_test_repeat" });
  expect((await deliver(event)).status).toBe(200);
  expect(await getBalance(env.DB, accountId)).toBe(15);

  const repeated = await Promise.all(Array.from({ length: 10 }, () => deliver(event)));
  expect(repeated.map((response) => response.status)).toEqual(Array(10).fill(200));
  expect(await getBalance(env.DB, accountId)).toBe(15);
  expect(error).not.toHaveBeenCalled();
});

it("adds a pack once when ten deliveries arrive together", async () => {
  const accountId = await newAccount();
  const metadata = { account_id: accountId, pack: "large" };
  const events = Array.from({ length: 10 }, () => checkoutEvent(accountId, { id: "cs_test_parallel", metadata }));
  await Promise.all(events.map((event) => deliver(event)));
  expect(await getBalance(env.DB, accountId)).toBe(55);
  expect(await listLedger(env.DB, accountId)).toHaveLength(2);
});

it("refuses a wrong, missing or outdated signature", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const accountId = await newAccount();
  const event = checkoutEvent(accountId, { id: "cs_test_forged" });
  expect((await deliver(event, "whsec_other")).status).toBe(400);
  const unsigned = await exports.default.fetch(`${ORIGIN}/stripe/webhook`, { method: "POST", body: event });
  expect(unsigned.status).toBe(400);
  const signature = await Stripe.webhooks.generateTestHeaderStringAsync({
    payload: event,
    secret: env.STRIPE_WEBHOOK_SECRET,
    timestamp: Math.floor(Date.now() / 1000) - 3600,
    cryptoProvider: Stripe.createSubtleCryptoProvider(),
  });
  const old = await exports.default.fetch(`${ORIGIN}/stripe/webhook`, {
    method: "POST",
    headers: { "Stripe-Signature": signature },
    body: event,
  });
  expect(old.status).toBe(400);
  expect(await getBalance(env.DB, accountId)).toBe(5);
});

it("adds nothing for an unpaid session until the late payment is reported", async () => {
  const accountId = await newAccount();
  const unpaid = checkoutEvent(accountId, { id: "cs_test_late", payment_status: "unpaid" });
  expect((await deliver(unpaid)).status).toBe(200);
  expect(await getBalance(env.DB, accountId)).toBe(5);
  await deliver(checkoutEvent(accountId, { id: "cs_test_late" }, "checkout.session.async_payment_succeeded"));
  expect(await getBalance(env.DB, accountId)).toBe(15);
});

it("adds nothing for an unknown pack or another event", async () => {
  const accountId = await newAccount();
  for (const pack of ["huge", "constructor", undefined]) {
    const event = checkoutEvent(accountId, { id: "cs_test_pack", metadata: { account_id: accountId, pack } });
    expect((await deliver(event)).status).toBe(200);
  }
  expect((await deliver(checkoutEvent(accountId, {}, "checkout.session.expired"))).status).toBe(200);
  expect(await getBalance(env.DB, accountId)).toBe(5);
});

it("reports a payment for an account that no longer exists", async () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  expect((await deliver(checkoutEvent("nobody", { id: "cs_test_nobody" }))).status).toBe(200);
  expect(error).toHaveBeenCalledExactlyOnceWith("Checkout cs_test_nobody was paid but its account is gone");
});

describe("buy_credits", () => {
  /** Calls the tool on a server with these Stripe settings. */
  async function buy(settings: { STRIPE_SECRET_KEY: string; STRIPE_WEBHOOK_SECRET: string }, accountId: string) {
    const handler = createMcpHandler(() => buildServer({ ...env, ...settings }, accountId));
    const client = new Client({ name: "test", version: "1.0.0" });
    const transport = new StreamableHTTPClientTransport(new URL(`${ORIGIN}/mcp`), {
      fetch: (input, init) => handler.fetch(new Request(input, init)),
    });
    await client.connect(transport);
    return call(client, "buy_credits", { pack: "large" });
  }

  const mockStripe = () =>
    vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () => Response.json({ id: "cs_test_new", url: "https://checkout.stripe.test/pay" }));
  const on = { STRIPE_SECRET_KEY: "sk_test_fake", STRIPE_WEBHOOK_SECRET: "whsec_fake" };

  it.each([
    ["nothing is set", { STRIPE_SECRET_KEY: "", STRIPE_WEBHOOK_SECRET: "" }],
    ["the webhook secret is missing", { ...on, STRIPE_WEBHOOK_SECRET: "" }],
  ])("says that payments are off when %s", async (_name, settings) => {
    const stripe = mockStripe();
    const result = await buy(settings, await newAccount());
    expect(result).toMatchObject({ isError: true, text: "Payments are switched off on this server." });
    expect(stripe).not.toHaveBeenCalled();
  });

  it("returns a checkout for the account at our own price", async () => {
    const stripe = mockStripe();
    const accountId = await newAccount();
    const before = Math.floor(Date.now() / 1000);
    const result = await buy(on, accountId);
    expect(result.data).toEqual({ pack: "large", credits: 50, checkout_url: "https://checkout.stripe.test/pay" });
    expect(result.text).toContain("https://checkout.stripe.test/pay");
    const body = new URLSearchParams(String(stripe.mock.calls[0]?.[1]?.body));
    expect(Object.fromEntries(body)).toMatchObject({
      mode: "payment",
      "line_items[0][price_data][unit_amount]": "1200",
      "metadata[account_id]": accountId,
      "metadata[pack]": "large",
      success_url: `${ORIGIN}/paid`,
    });
    // Stripe refuses less than 30 minutes.
    const lifetime = Number(body.get("expires_at")) - before;
    expect(lifetime).toBeGreaterThan(31 * 60);
    expect(lifetime).toBeLessThan(40 * 60);
  });

  it("sells nothing to an account that may be gone before the checkout ends", async () => {
    const stripe = mockStripe();
    const bornAgo = (age: number) => createAccount(env.DB, Date.now() - age);
    const refused = await buy(on, await bornAgo(ACCOUNT_LIFETIME_MS - 34 * 60 * 1000));
    expect(refused).toMatchObject({ isError: true, text: expect.stringContaining("about to be deleted") });
    expect(stripe).not.toHaveBeenCalled();
    expect((await buy(on, await bornAgo(ACCOUNT_LIFETIME_MS - 36 * 60 * 1000))).isError).toBe(false);
  });
});
