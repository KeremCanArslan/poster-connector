import Stripe from "stripe";
import { addPurchase } from "./store/credits";

/** Prices in US cents. A webhook only names the pack, the credits always come from here. */
export const PACKS = {
  small: { credits: 10, price: 300 },
  large: { credits: 50, price: 1200 },
} as const;

type Pack = keyof typeof PACKS;

/** Stripe accepts 30 minutes or more. The rest is room for clocks that disagree. */
export const CHECKOUT_LIFETIME_MS = 35 * 60 * 1000;

/** Without the webhook secret a payment would be taken and never booked. */
export const paymentsAreOn = (env: Env) => Boolean(env.STRIPE_SECRET_KEY && env.STRIPE_WEBHOOK_SECRET);

const isPack = (value: string | undefined): value is Pack => value !== undefined && Object.hasOwn(PACKS, value);

export async function createCheckout(env: Env, accountId: string, pack: Pack, now: number): Promise<string> {
  const stripe = new Stripe(env.STRIPE_SECRET_KEY, { httpClient: Stripe.createFetchHttpClient() });
  const { credits, price } = PACKS[pack];
  const session = await stripe.checkout.sessions.create({
    mode: "payment",
    line_items: [
      {
        quantity: 1,
        price_data: { currency: "usd", unit_amount: price, product_data: { name: `${credits} poster credits` } },
      },
    ],
    metadata: { account_id: accountId, pack },
    expires_at: Math.floor((now + CHECKOUT_LIFETIME_MS) / 1000),
    success_url: `${env.PUBLIC_URL}/paid`,
    cancel_url: env.PUBLIC_URL,
  });
  if (!session.url) throw new Error(`Checkout session ${session.id} has no address`);
  return session.url;
}

const reply = (status: number, text: string) => new Response(text, { status });

export async function handleStripeWebhook(request: Request, env: Env, now: number): Promise<Response> {
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } });
  if (!env.STRIPE_WEBHOOK_SECRET) return reply(404, "Payments are switched off");
  const signature = request.headers.get("Stripe-Signature");
  if (!signature) return reply(400, "Missing signature");

  let event: Stripe.Event;
  try {
    event = await Stripe.webhooks.constructEventAsync(
      await request.text(),
      signature,
      env.STRIPE_WEBHOOK_SECRET,
      undefined,
      Stripe.createSubtleCryptoProvider(),
    );
  } catch (error) {
    console.warn("Refused a Stripe webhook", error);
    return reply(400, "Invalid signature");
  }

  // Bank debits and similar methods complete unpaid and report the money later in the second event.
  if (event.type !== "checkout.session.completed" && event.type !== "checkout.session.async_payment_succeeded") {
    return reply(200, "Ignored");
  }
  const session = event.data.object;
  const accountId = session.metadata?.account_id;
  const pack = session.metadata?.pack;
  if (session.payment_status !== "paid" || !accountId || !isPack(pack)) return reply(200, "Ignored");

  const result = await addPurchase(env.DB, { accountId, credits: PACKS[pack].credits, sessionId: session.id }, now);
  // Stripe would only repeat the event after an error answer, so a person has to refund this one.
  if (result === "no account") console.error(`Checkout ${session.id} was paid but its account is gone`);
  return reply(200, result === "added" ? "Credits added" : "Nothing to add");
}
