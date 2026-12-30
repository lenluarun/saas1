import { AsyncLocalStorage } from "node:async_hooks";
import { randomInt } from "node:crypto";
import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { connection, database } from "./db";
import { digest, resetCodeHash } from "./crypto";
import { changePassword, ip, limited } from "./security";
import { directoryUnavailable, nativeDirectoryBlocked, nativeStaffAvailable } from "./nativeSheets";

export interface ResetMail {
  configured(): Promise<boolean>;
  sendResetCode(email: string, code: string): Promise<boolean>;
}
type Delivery = { mail: ResetMail; waitUntil: (job: Promise<void>) => void };
const delivery = new AsyncLocalStorage<Delivery>();
export function withResetMail<T>(context: Delivery, run: () => T) {
  return delivery.run(context, run);
}

const address = z.string().trim().email().max(250).toLowerCase();
const validFor = 10 * 60 * 1000;
const eligible = { disabled: { $ne: true }, agency: { $ne: true } };
const unavailable = "Password reset email is unavailable. Contact your workspace owner.";
const invalid = "Invalid or expired code. Request a new code in Lenlu BM.";

// Use the private directory only. Legacy imports can have mixed-case addresses.
// Refuse ambiguous matches and do not send to disabled or platform identities.
async function staff(email: string) {
  const matches = await database().collection("staff")
    .find({ email }, { collation: { locale: "en", strength: 2 }, limit: 2,
      projection: { email: 1, id: 1, tenant_id: 1, password: 1, disabled: 1, agency: 1 } })
    .toArray();
  const u = matches[0];
  if (matches.length !== 1 || u.disabled || u.agency || !u.password ||
      !u.tenant_id || !u.id || u.email.toLowerCase() !== email) return;
  const tenant = await database().collection("tenants")
    .findOne({id: u.tenant_id, status: "active"}, {projection:{_id:1}});
  return tenant ? u : undefined;
}

async function issue(mail: ResetMail, email: string) {
  const u = await staff(email);
  if (!u) return;
  const code = randomInt(100_000_000).toString().padStart(8, "0");
  const hash = resetCodeHash(email, code);
  const resets = database().collection<{_id: string; [key: string]: unknown}>("password_resets");
  const _id = "native/" + digest(email);
  // A newer request supersedes any prior code, including one still in flight.
  await resets.replaceOne({_id}, {
    _id, hash, email: u.email, tenant: u.tenant_id, user: u.id, staffId: u._id,
    version: digest(u.password), active: false, expires: new Date(Date.now() + validFor)
  }, { upsert: true });
  let sent = false;
  try {
    sent = await mail.sendResetCode(u.email, code) === true;
  } finally {
    if (sent) await resets.updateOne({_id, hash}, { $set: { active: true } });
    else await resets.deleteOne({_id, hash});
  }
}

export const privateAccess: RequestHandler = async (req, res, next) => {
  if (req.get("X-BM-Client") !== "native" || !connection().control)
    return directoryUnavailable(res);
  if (!await nativeStaffAvailable()) return nativeDirectoryBlocked(res);
  next();
};

export const nativeResets = Router();
nativeResets.post("/forgot", privateAccess, async (req, res) => {
  const email = address.parse(req.body?.email);
  if (await limited("reset/" + ip(req), 10) || await limited("mail/" + email, 3))
    return res.status(429).json({error:"Try again in 15 minutes."});
  const ctx = delivery.getStore();
  if (!ctx || !await ctx.mail.configured().catch(() => false))
    return res.status(503).json({error:unavailable});
  // No account-dependent lookup or delivery delay in the public response.
  ctx.waitUntil(issue(ctx.mail, email).catch(() => {
    console.error("BM workspace reset delivery unavailable");
  }));
  res.json({ok:true});
});

nativeResets.post("/reset", privateAccess, async (req, res) => {
  const { email, code, password } = z.object({
    email: address, code: z.string().regex(/^[0-9]{8}$/), password: z.string().min(12).max(128)
  }).strict().parse(req.body);
  if (await limited("check-reset/" + ip(req), 25) || await limited("check-code/" + email, 5))
    return res.status(429).json({error:"Try again in 15 minutes."});
  const record = await database().collection<{_id: string; [key: string]: unknown}>("password_resets")
    .findOneAndDelete({_id:"native/" + digest(email), hash: resetCodeHash(email, code),
      active:true, expires:{$gt:new Date()}});
  if (!record) return res.status(400).json({error:invalid});
  const u = await staff(email);
  if (!u || String(u._id) !== String(record.staffId) || record.tenant !== u.tenant_id ||
      record.user !== u.id || record.email !== u.email || record.version !== digest(u.password))
    return res.status(400).json({error:invalid});
  await changePassword(u, password, { _id: u._id, email: u.email, ...eligible });
  res.json({ok:true});
});
