import { Router } from "express";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { digest } from "./crypto";
import { sessions } from "./sessions";
import { query } from "./db";
import { ip, limited } from "./security";
import { allow } from "./operations";

export const phone = Router(),
  register = Router();
const uuid = z.string().uuid();
const expired = "Pairing ended. Scan a new code at the register.";
// The phone holds only a short-lived write capability, never a staff cookie.
phone.post("/scan", async (req, res) => {
  const { token, code, id } = z
    .object({
      token: z.string().regex(/^[a-f0-9]{48}$/),
      code: z.string().trim().min(1).max(260),
      id: uuid,
    })
    .parse(req.body);
  const filter = {
    kind: "staff" as const,
    "pair.hash": digest(token),
    "pair.until": { $gt: new Date() },
    expires: { $gt: new Date() },
    support: { $exists: false },
  };
  const session = await sessions().findOne(filter);
  if (!session?.tenant || !session.pair) {
    if (await limited("scan/" + ip(req), 30))
      return res.status(429).json({ error: "Pairing unavailable" });
    throw Error(expired);
  }
  const key = code.replace(/^item:/, "");
  const [product] = await query.find(
    "products",
    {
      tenant_id: session.tenant,
      catalog_kind: "retail",
      $or: [{ barcode: key }, { sku: key }],
    },
    {},
    "id name stock",
  );
  if (!product) throw Error("No matching product");
  if (product.stock <= 0) throw Error("Out of stock");
  const result = await sessions().updateOne(
    {
      ...filter,
      _id: session._id,
      "pair.pending.49": { $exists: false },
      "pair.recent": { $ne: id },
    },
    {
      $push: {
        "pair.pending": { id, product: product.id },
        "pair.recent": { $each: [id], $slice: -100 },
      },
    },
  );
  if (!result.modifiedCount && !session.pair.recent.includes(id))
    throw Error("Register unavailable or busy. Check the cart.");
  res.json({ name: product.name });
});
register.use((_req, res, next) => {
  allow(res.locals.user, ["owner", "manager", "cashier", "floor"]);
  if (!res.locals.tenant.features.retail) throw Error("Retail unavailable");
  next();
});
register.post("/pair", async (_req, res) => {
  const token = randomBytes(24).toString("hex"),
    until = new Date(Date.now() + 900000);
  await sessions().updateOne(
    { _id: res.locals.sid },
    { $set: { pair: { hash: digest(token), until, pending: [], recent: [] } } },
  );
  res.json({ token, until });
});
register.post("/poll", async (req, res) => {
  const { token, ack, stop } = z
    .object({
      token: z.string().max(48),
      ack: z.array(uuid).max(50),
      stop: z.boolean(),
    })
    .parse(req.body);
  const filter = {
    _id: res.locals.sid,
    "pair.hash": digest(token),
    "pair.until": { $gt: new Date() },
  };
  if (ack.length)
    await sessions().updateOne(filter, {
      $pull: { "pair.pending": { id: { $in: ack } } },
    });
  if (
    stop &&
    (
      await sessions().updateOne(
        { ...filter, "pair.pending.0": { $exists: false } },
        { $unset: { pair: 1 } },
      )
    ).modifiedCount
  )
    return res.json({ ended: true });
  const row = await sessions().findOne(filter, { projection: { pair: 1 } });
  if (!row?.pair) return res.json({ ended: true });
  res.json({ pending: row.pair.pending });
});
