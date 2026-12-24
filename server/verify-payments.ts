import "dotenv/config";
import { configFor } from "./provider-config";

const config = await configFor(process.argv[2] || "maple");
const origin = process.env.PUBLIC_BASE_URL;
let webhook: string | undefined;
if (origin) {
  const url = new URL(origin);
  if (
    url.protocol === "https:" &&
    !url.username &&
    !url.password &&
    url.href === url.origin + "/"
  )
    webhook = url.origin + "/webhooks/bookings/stripe";
}

async function get(url: string, authorization: string) {
  const response = await fetch(url, {
    headers: { Authorization: authorization },
    signal: AbortSignal.timeout(10000),
    redirect: "error",
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw Error("Provider returned HTTP " + response.status);
  }
  return response;
}

async function stripe() {
  if (!/^(sk|rk)_live_/.test(config.STRIPE_KEY || ""))
    throw Error("Set a live STRIPE_KEY in the hosting secret manager");
  if (
    !(config.STRIPE_BOOKING_SECRET || config.STRIPE_WEBHOOK_SECRET)?.startsWith(
      "whsec_",
    )
  )
    throw Error("Set the signing secret for the booking webhook");
  if (!webhook) throw Error("Set PUBLIC_BASE_URL to the public HTTPS origin");
  const auth = "Bearer " + config.STRIPE_KEY;
  const account = await (
    await get("https://api.stripe.com/v1/account", auth)
  ).json();
  if (!account.charges_enabled)
    throw Error("Stripe has not enabled charges on this account");
  let cursor = "";
  do {
    const params = new URLSearchParams({ limit: "100" });
    if (cursor) params.set("starting_after", cursor);
    const page = await (
      await get("https://api.stripe.com/v1/webhook_endpoints?" + params, auth)
    ).json();
    const matches = page.data.some(
      (ep: {
        url: string;
        livemode: boolean;
        status: string;
        enabled_events: string[];
      }) =>
        ep.url === webhook &&
        ep.livemode &&
        ep.status === "enabled" &&
        (ep.enabled_events.includes("*") ||
          ["checkout.session.completed", "checkout.session.expired"].every(
            (e) => ep.enabled_events.includes(e),
          )),
    );
    if (matches)
      return "Live charges enabled and the booking webhook is registered";
    cursor = page.has_more ? page.data.at(-1)?.id : "";
  } while (cursor);
  throw Error(
    "Register an enabled live booking webhook at " +
      webhook +
      " for checkout.session.completed and checkout.session.expired",
  );
}

async function razorpay() {
  if (!config.RAZORPAY_KEY?.startsWith("rzp_live_") || !config.RAZORPAY_SECRET)
    throw Error(
      "Set live RAZORPAY_KEY and RAZORPAY_SECRET in the hosting secret manager",
    );
  const auth =
    "Basic " +
    Buffer.from(config.RAZORPAY_KEY + ":" + config.RAZORPAY_SECRET).toString(
      "base64",
    );
  const response = await get(
    "https://api.razorpay.com/v1/payment_links?count=1",
    auth,
  );
  await response.body?.cancel();
  return "Live credentials accepted by the Payment Links API";
}

for (const [name, check] of [
  ["Ticket bookings", stripe],
  ["Digital bills", razorpay],
] as const) {
  try {
    console.log(name + " — " + (await check()));
  } catch (err) {
    console.error(
      name +
        " — " +
        (err instanceof Error ? err.message : "Verification failed"),
    );
    process.exitCode = 1;
  }
}

await (await import("./db")).connection().client.close();
