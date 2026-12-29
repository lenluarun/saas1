import { randomBytes, randomUUID } from "node:crypto";
import type { Edition } from "./nativeEdition";
import { digest } from "./crypto";
import { database, connection } from "./db";
type Identity =
  | { kind: "staff"; tenant: string; user: string }
  | { kind: "portal"; tenant: null; user: string };
type Session = Identity & {
  _id: string;
  device: string;
  edition?: Edition;
  resumeHash?: string;
  accessUntil?: Date;
  pair?: {
    hash: string;
    until: Date;
    pending: { id: string; product: string }[];
    recent: string[];
  };
  support?: { id: string; until: Date };
  seen: Date;
  expires: Date;
};
export function cookieToken(
  header: string | undefined,
  name: "tm_session" | "tm_portal",
) {
  const matches = (header || "")
    .split(";")
    .map((s) => s.trim())
    .filter((s) => s.startsWith(name + "="));
  const value = matches.length === 1 ? matches[0].slice(name.length + 1) : "";
  return /^[0-9a-f]{64}$/.test(value) ? value : "";
}
export function sessionOptions(kind: Identity["kind"]) {
  return {
    httpOnly: true,
    secure:
      process.env.NODE_ENV === "production" ||
      process.env.PUBLIC_BASE_URL?.startsWith("https://") === true,
    sameSite: kind === "staff" ? ("strict" as const) : ("lax" as const),
    path: "/",
  };
}
export const sessionLifetime = 12 * 3600000;
export const sessions = () => database().collection<Session>("sessions");
export async function checkSessions() {
  await sessions().findOne({ _id: "readiness" }, { projection: { _id: 1 } });
}
export async function closeSessions() {
  await connection().client.close();
}
// The grant and its short-lived cookie share a single revocable device row.
// Refreshes replace that row atomically, keeping the device ID for revocation.
export async function createSession(identity: Identity, ttl = sessionLifetime,
  native?: { edition: Edition; resume?: string; licenseEnd?: Date }) {
  const token = randomBytes(32).toString("hex");
  await sessions().insertOne({
    ...identity,
    _id: digest(token),
    device: randomUUID(),
    seen: new Date(),
    expires: new Date(Date.now() + ttl),
    ...(native ? {edition:native.edition} : {}),
    ...(native?.resume ? {
      accessUntil:new Date(Date.now()+ttl),
      resumeHash:digest(native.resume),
      expires:native.licenseEnd || new Date("9999-12-31T00:00:00Z")
    } : {}),
  });
  return token;
}
export async function readDevice(edition: Edition, resume: unknown) {
  if (!connection().control || typeof resume !== "string" || !/^[a-f0-9]{64}$/.test(resume)) return null;
  return sessions().findOne({kind:"staff",edition,resumeHash:digest(resume),expires:{$gt:new Date()}});
}

export async function renewDevice(sid: string, edition: Edition, licenseEnd?: Date) {
  const token = randomBytes(32).toString("hex"), resume = randomBytes(32).toString("hex");
  return connection().client.withSession(session => session.withTransaction(async () => {
    const prior = await sessions().findOneAndDelete({
      _id:sid, kind:"staff", edition, resumeHash:{$exists:true}, expires:{$gt:new Date()}
    }, {session});
    if (!prior) return null;
    await sessions().insertOne({...prior, _id:digest(token), resumeHash:digest(resume),
      accessUntil:new Date(Date.now()+sessionLifetime), seen:new Date(),
      expires:licenseEnd || new Date("9999-12-31T00:00:00Z")}, {session});
    return {token,resume};
  }));
}
export async function readSession(
  kind: Identity["kind"],
  token: string,
  touch = false,
) {
  if (!token) return null;
  const filter = { _id: digest(token), kind, expires: { $gt: new Date() },
    $or:[{accessUntil:{$exists:false}},{accessUntil:{$gt:new Date()}}] };
  return touch
    ? sessions().findOneAndUpdate(filter, { $set: { seen: new Date() } })
    : sessions().findOne(filter);
}
export async function revokeSession(kind: Identity["kind"], token: string) {
  if (token) await sessions().deleteOne({ _id: digest(token), kind });
}
export async function onlineUsers(tenant: string, ids: string[]) {
  const users = (kind: string) =>
    ids
      .filter((i) => i.startsWith(kind + "/"))
      .map((i) => i.slice(kind.length + 1));
  const rows = await sessions()
    .find({
      $or: [
        { kind: "staff", tenant, user: { $in: users("staff") } },
        { kind: "portal", tenant: null, user: { $in: users("portal") } },
      ],
      expires: { $gt: new Date() },
      seen: { $gt: new Date(Date.now() - 65000) },
    })
    .toArray();
  return new Set(rows.map((r) => r.kind + "/" + r.user));
}
