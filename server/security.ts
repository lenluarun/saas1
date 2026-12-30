import { Router, type Request } from "express";
import { z } from "zod";
import { randomBytes } from "node:crypto";
import { TOTP, Secret } from "otpauth";
import nodemailer from "nodemailer";
import { database, connection, query } from "./db";
import { sessions } from "./sessions";
import { checkPassword, hashPassword, digest, protect, reveal } from "./crypto";
export function ip(req: Request) {
  return process.env.EDGE_RUNTIME === "1"
    ? req.get("x-client-ip") || "unknown"
    : req.ip || "unknown";
}
export async function limited(key: string, max: number) {
  const now = Date.now(),
    span = 900000;
  const id = digest(key + "/" + Math.floor(now / span));
  const row = await database()
    .collection<{ _id: string; count: number; expires: Date }>("limits")
    .findOneAndUpdate(
      { _id: id },
      { $inc: { count: 1 }, $setOnInsert: { expires: new Date(now + span) } },
      { upsert: true, returnDocument: "after" },
    );
  return !row || row.count > max;
}
const secret = () => randomBytes(32).toString("base64url");
const pass = z.string().min(12).max(128);
export function otp(key: string) {
  return new TOTP({
    secret: Secret.fromBase32(key),
    issuer: "Lenlu BM",
    label: "Bill Mark",
  });
}
export async function verifyFactor(user: any, code: string) {
  if (!user.factor) return true;
  if (!code) return false;
  const totp = otp(reveal(user.factor));
  const time = Date.now(),
    delta = totp.validate({ token: code, window: 1, timestamp: time });
  const staff = database().collection("staff");
  const filter = {
    id: user.id,
    tenant_id: user.tenant_id,
    factor: user.factor,
  };
  if (delta === null) {
    const hash = digest(code);
    return !!(
      await staff.updateOne(
        { ...filter, recovery: hash },
        { $pull: { recovery: hash } as any },
      )
    ).modifiedCount;
  }
  const step = Math.floor(time / 30000) + delta;
  return !!(
    await staff.updateOne(
      { ...filter, $or: [{ step: null }, { step: { $lt: step } }] },
      { $set: { step } },
    )
  ).modifiedCount;
}
export async function changePassword(u: any, password: string, checks: Record<string, unknown> = {}) {
  const hash = await hashPassword(password);
  await connection().client.withSession((s) =>
    s.withTransaction(async () => {
      const result = await database()
        .collection("staff")
        .updateOne(
          { ...checks, tenant_id: u.tenant_id, id: u.id, password: u.password },
          { $set: { password: hash } },
          { session: s },
        );
      if (!result.matchedCount) throw Error("Session has changed");
      await sessions().deleteMany(
        { kind: "staff", user: u.id, tenant: u.tenant_id },
        { session: s },
      );
      await database()
        .collection("password_resets")
        .deleteMany({ email: u.email }, { session: s });
    }),
  );
}
export const resets = Router();
resets.post("/forgot", async (req, res) => {
  const email = z.string().email().max(250).parse(req.body.email).toLowerCase();
  if (
    (await limited("reset/" + ip(req), 10)) ||
    (await limited("mail/" + email, 3))
  )
    return res.status(429).json({ error: "Try again later" });
  if (
    !process.env.SMTP_URL ||
    !process.env.MAIL_FROM ||
    !process.env.PUBLIC_BASE_URL
  )
    return res
      .status(503)
      .json({
        error: "Email delivery is not configured. Contact the platform owner.",
      });
  const [u] = await query.find("staff", { email });
  if (u) {
    const token = secret();
    await database()
      .collection("password_resets")
      .insertOne({
        hash: digest(token),
        email,
        version: digest(u.password),
        expires: new Date(Date.now() + 900000),
      });
    try {
      await nodemailer
        .createTransport(process.env.SMTP_URL)
        .sendMail({
          to: email,
          from: process.env.MAIL_FROM,
          subject: "Reset your Lenlu BM password",
          text:
            "Open this link within 15 minutes to reset your password. " +
            new URL("/reset#" + token, process.env.PUBLIC_BASE_URL).href,
        });
    } catch {
      console.error("Reset email unavailable");
    }
  }
  res.json({ ok: true });
});
resets.post("/reset", async (req, res) => {
  const { token, password } = z
    .object({ token: z.string().length(43), password: pass })
    .parse(req.body);
  const reset = await database()
    .collection("password_resets")
    .findOneAndDelete({ hash: digest(token), expires: { $gt: new Date() } });
  const u = reset && (await query.find("staff", { email: reset.email }))[0];
  if (!reset || !u || digest(u.password) !== reset.version)
    throw Error("Invalid or expired link");
  await changePassword(u, password);
  res.json({ ok: true });
});
export const security = Router();
security.use(async (req, res, next) => {
  const { id, tenant_id } = res.locals.user;
  const [u] = await query.find("staff", { id, tenant_id });
  if (req.method === "POST" && req.path !== "/revoke") {
    if (await limited("security/" + tenant_id + "/" + id, 15))
      return res.status(429).json({ error: "Try again in 15 minutes" });
    if (
      !(await checkPassword(
        z.string().max(128).parse(req.body.current),
        u.password,
      ))
    )
      throw Error("Check your current password");
  }
  res.locals.account = u;
  next();
});
security.get("/", async (_req, res) => {
  const u = res.locals.account;
  const devices = await sessions()
    .find(
      {
        kind: "staff",
        tenant: u.tenant_id,
        user: u.id,
        expires: { $gt: new Date() },
      },
      { projection: { _id: 0, device: 1, seen: 1, expires: 1 } },
    )
    .toArray();
  res.json({
    devices,
    email: u.email,
    enabled: !!u.factor,
    history: await query.find(
      "login_history",
      { email: u.email },
      { created_at: -1 },
      "success created_at agent unusual",
      20,
    ),
  });
});
security.post("/revoke", async (req, res) => {
  const u = res.locals.account,
    device = z
      .union([z.literal("all"), z.string().uuid()])
      .parse(req.body.device);
  await sessions().deleteMany({
    kind: "staff",
    tenant: u.tenant_id,
    user: u.id,
    ...(device === "all" ? {} : { device }),
  });
  res.json({ ok: true });
});
security.post("/password", async (req, res) => {
  await changePassword(res.locals.account, pass.parse(req.body.password));
  res.json({ ok: true });
});
security.post("/enroll", async (_req, res) => {
  const u = res.locals.account;
  if (u.factor) throw Error("Two-factor authentication is active");
  const key = new Secret({ size: 20 }).base32;
  await query.change(
    "staff",
    { id: u.id, tenant_id: u.tenant_id, factor: null },
    {
      $set: {
        pending: protect(key),
        pendingUntil: new Date(Date.now() + 600000),
      },
    },
  );
  res.json({ key, uri: otp(key).toString() });
});
security.post("/verify", async (req, res) => {
  const u = res.locals.account;
  const code = z
    .string()
    .regex(/^\d{6}$/)
    .parse(req.body.code);
  if (
    u.factor ||
    !u.pending ||
    u.pendingUntil <= new Date() ||
    otp(reveal(u.pending)).validate({ token: code, window: 1 }) === null
  )
    throw Error("Check the authenticator code");
  const codes = Array.from({ length: 8 }, () =>
    randomBytes(10).toString("hex"),
  );
  const changed = await query.change(
    "staff",
    { tenant_id: u.tenant_id, id: u.id, pending: u.pending, factor: null },
    {
      $set: { factor: u.pending, recovery: codes.map(digest) },
      $unset: { pending: 1, pendingUntil: 1 },
    },
  );
  if (!changed.length) throw Error("Start enrollment again");
  await sessions().deleteMany({
    kind: "staff",
    tenant: u.tenant_id,
    user: u.id,
  });
  res.json({ codes });
});
