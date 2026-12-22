import express from "express";
import { query, transaction, audit } from "./db";
import { configFor, connections } from "./integrations";
import { seal, open, digest } from "./crypto";
export const billToken = (t: string, id: string) =>
  seal({ p: "bill", t, id, exp: Date.now() + 365 * 86400000 });
async function gateway(t: string, path: string, body?: unknown) {
  const c = configFor(t);
  if (!c.RAZORPAY_KEY || !c.RAZORPAY_SECRET)
    throw Error("The merchant has not configured Razorpay");
  const r = await fetch("https://api.razorpay.com/v1/payment_links" + path, {
    method: body ? "POST" : "GET",
    headers: {
      Authorization:
        "Basic " +
        Buffer.from(c.RAZORPAY_KEY + ":" + c.RAZORPAY_SECRET).toString(
          "base64",
        ),
      "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(9000),
  });
  if (!r.ok) throw Error("Payment provider unavailable");
  return r.json() as Promise<any>;
}
const reference = (b: any) =>
  digest(b.tenant_id + "/" + b.id + "/" + b.version).slice(0, 36);
export async function reconcileBill(b: any) {
  if (!b.gateway_id || b.paid_at) return;
  const remote = await gateway(
    b.tenant_id,
    "/" + encodeURIComponent(b.gateway_id),
  );
  if (
    remote.id !== b.gateway_id ||
    remote.reference_id !== reference(b) ||
    remote.currency !== "INR" ||
    remote.amount !== b.total
  )
    return;
  if (remote.status === "paid" && remote.amount_paid === b.total)
    await transaction(b.tenant_id, async (q) => {
      const changed = await q(
        "update bills set paid_at=now() where id=$1 and gateway_id=$2 and paid_at is null returning id",
        [b.id, b.gateway_id],
      );
      if (changed.length)
        await audit(q, b.tenant_id, "Razorpay", "bill.paid", b.id);
    });
  else if (["cancelled", "expired"].includes(remote.status))
    await query(
      "update bills set gateway_id=null,gateway_url=null,version=version+1 where tenant_id=$1 and id=$2 and gateway_id=$3 and paid_at is null",
      [b.tenant_id, b.id, b.gateway_id],
    );
}
export function digitalRoutes() {
  const r = express.Router();
  r.get("/:token", async (req, res) => {
    const { t, id } = open(req.params.token, "bill");
    let [b] = await query(
      "select * from bills where tenant_id=$1 and id=$2 and (paid_at is null or paid_at>now()-interval '60 days')",
      [t, id],
    );
    if (!b)
      return res.status(410).json({ error: "Bill expired or unavailable" });
    if (b.gateway_id && !b.paid_at) {
      await reconcileBill(b).catch(() => {});
      [b] = await query("select * from bills where tenant_id=$1 and id=$2", [
        t,
        id,
      ]);
    }
    const [tenant] = await query("select name,brand from tenants where id=$1", [
      t,
    ]);
    res.json({
      reference: b.reference,
      document: b.document,
      total: b.total,
      paid_at: b.paid_at,
      canPay:
        !b.paid_at &&
        b.total > 0 &&
        b.document.currency === "INR" &&
        connections(t)["Digital bills (Razorpay)"],
      tenant,
    });
  });
  r.post("/:token/pay", async (req, res) => {
    const { t, id } = open(req.params.token, "bill");
    const url = await transaction(t, async (q) => {
      const [b] = await q("select * from bills where id=$1 for update", [id]);
      if (!b || b.paid_at || b.total <= 0 || b.document.currency !== "INR")
        throw Error("Bill is unavailable for payment");
      if (b.gateway_url) return b.gateway_url;
      const ref = reference(b);
      let result;
      try {
        result = await gateway(t, "", {
          reference_id: ref,
          amount: b.total,
          currency: "INR",
          accept_partial: false,
          description: b.reference,
          callback_url:
            (process.env.PUBLIC_BASE_URL || "http://localhost:3000").replace(
              /\/$/,
              "",
            ) +
            "/bill/" +
            req.params.token,
          callback_method: "get",
        });
      } catch (err) {
        const found = await gateway(t, "?reference_id=" + ref);
        result = found.payment_links?.find((x: any) => x.reference_id === ref);
        if (!result) throw err;
      }
      if (
        result.reference_id !== ref ||
        typeof result.id !== "string" ||
        result.amount !== b.total ||
        result.currency !== "INR" ||
        !/^https:\/\//.test(result.short_url)
      )
        throw Error("Unexpected payment link");
      await q("update bills set gateway_id=$2,gateway_url=$3 where id=$1", [
        id,
        result.id,
        result.short_url,
      ]);
      return result.short_url;
    });
    res.json({ url });
  });
  return r;
}
export async function expirePaidBills() {
  await query("delete from bills where paid_at<=now()-interval '60 days'");
}
export function maintainBills() {
  let running = false;
  async function tick() {
    if (running) return;
    running = true;
    try {
      await expirePaidBills();
      const pending = await query(
        "select * from bills where paid_at is null and gateway_id is not null order by checked_at nulls first limit 20",
      );
      for (const b of pending) {
        await query(
          "update bills set checked_at=now() where tenant_id=$1 and id=$2",
          [b.tenant_id, b.id],
        );
        await reconcileBill(b).catch(() => {});
      }
    } catch {
      console.error("Bill maintenance unavailable");
    } finally {
      running = false;
    }
  }
  void tick();
  setInterval(tick, 60000).unref();
}
