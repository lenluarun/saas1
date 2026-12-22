import { randomBytes } from "node:crypto";
import { MongoClient } from "mongodb";
import { digest } from "./crypto";
import { query } from "./db";

type Identity =
  | { kind: "staff"; tenant: string; user: string }
  | { kind: "portal"; tenant: null; user: string };
type Session = Identity & { _id: string; seen: Date; expires: Date };

export const sessionLifetime = 12 * 60 * 60 * 1000;
const uri = process.env.MONGODB_URI;
const client = uri
  ? new MongoClient(uri, {
      appName: "lenlu-bm",
      serverSelectionTimeoutMS: 5000,
      socketTimeoutMS: 8000,
      waitQueueTimeoutMS: 5000,
      maxPoolSize: 15,
      readPreference: "primary",
    })
  : null;
const sessions = client
  ?.db(process.env.MONGODB_DB || "lenlu_bm")
  .collection<Session>("sessions");

if (sessions) {
  // Creating the indexes also provisions a new database and collection.
  await sessions.createIndex({ expires: 1 }, { expireAfterSeconds: 0 });
  await sessions.createIndex({ kind: 1, tenant: 1, user: 1, seen: -1 });
}

export async function checkSessions() {
  if (sessions)
    await sessions.findOne({ _id: "readiness" }, { projection: { _id: 1 } });
}

export async function closeSessions() {
  await client?.close();
}

export async function createSession(identity: Identity) {
  const token = randomBytes(32).toString("hex");
  const id = digest(token);
  const expires = new Date(Date.now() + sessionLifetime);
  if (sessions) {
    await sessions.insertOne({
      ...identity,
      _id: id,
      seen: new Date(),
      expires,
    });
  } else if (identity.kind === "staff") {
    await query(
      "insert into sessions(token,tenant_id,staff_id,expires_at) values($1,$2,$3,$4)",
      [id, identity.tenant, identity.user, expires],
    );
  } else {
    await query(
      "insert into portal_sessions(token,account_id,expires_at) values($1,$2,$3)",
      [id, identity.user, expires],
    );
  }
  return token;
}

export async function readSession(
  kind: Identity["kind"],
  token: string,
  touch = false,
): Promise<Identity | null> {
  if (!token) return null;
  const id = digest(token);
  if (sessions) {
    // TTL deletion is asynchronous. Expired documents must never authenticate.
    const now = new Date();
    const filter = { _id: id, kind, expires: { $gt: now } };
    return touch
      ? sessions.findOneAndUpdate(filter, { $set: { seen: now } })
      : sessions.findOne(filter);
  }
  const table = kind === "staff" ? "sessions" : "portal_sessions";
  const fields = kind === "staff" ? "tenant_id, staff_id" : "account_id";
  const where = " where token=$1 and expires_at>now()";
  const [row] = await query(
    touch
      ? `update ${table} set seen=now()${where} returning ${fields}`
      : `select ${fields} from ${table}${where}`,
    [id],
  );
  if (!row) return null;
  return kind === "staff"
    ? { kind, tenant: row.tenant_id, user: row.staff_id }
    : { kind, tenant: null, user: row.account_id };
}

export async function revokeSession(kind: Identity["kind"], token: string) {
  if (!token) return;
  const id = digest(token);
  if (sessions) await sessions.deleteOne({ _id: id, kind });
  else
    await query(
      kind === "staff"
        ? "delete from sessions where token=$1"
        : "delete from portal_sessions where token=$1",
      [id],
    );
}

// Only look up accounts visible in the authenticated operator's roster.
export async function onlineUsers(tenant: string, ids: string[]) {
  const staff = ids
    .filter((s) => s.startsWith("staff/"))
    .map((s) => s.slice(6));
  const portal = ids
    .filter((s) => s.startsWith("portal/"))
    .map((s) => s.slice(7));
  if (sessions) {
    const rows = await sessions
      .find(
        {
          $or: [
            { kind: "staff", tenant, user: { $in: staff } },
            { kind: "portal", tenant: null, user: { $in: portal } },
          ],
          expires: { $gt: new Date() },
          seen: { $gt: new Date(Date.now() - 65000) },
        },
        { projection: { kind: 1, user: 1, _id: 0 } },
      )
      .toArray();
    return new Set(rows.map((r) => r.kind + "/" + r.user));
  }
  const rows = await query(
    `select 'staff/' || staff_id id from sessions
      where tenant_id=$1 and staff_id=any($2::text[]) and expires_at>now() and seen>now()-interval '65 seconds'
     union select 'portal/' || account_id from portal_sessions
      where account_id=any($3::text[]) and expires_at>now() and seen>now()-interval '65 seconds'`,
    [tenant, staff, portal],
  );
  return new Set<string>(rows.map((r) => r.id));
}
