import { EventEmitter } from "node:events";
import type { Request, Response } from "express";
import pg from "pg";
import { digest } from "./crypto";
import { query } from "./db";
const changes = new EventEmitter();
changes.setMaxListeners(0);
export async function notify(tenant: string) {
  changes.emit(tenant);
  if (process.env.DATABASE_URL)
    await query("select pg_notify('tillmark_changes',$1)", [tenant]).catch(
      () => {},
    );
}
export function listenDatabase() {
  if (!process.env.DATABASE_URL) return;
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  let closed = false;
  const retry = () => {
    if (closed) return;
    closed = true;
    client.end().catch(() => {});
    setTimeout(listenDatabase, 5000).unref();
  };
  client.on("error", retry);
  client.on("end", retry);
  client.on("notification", (m) => {
    if (m.channel === "tillmark_changes" && m.payload) changes.emit(m.payload);
  });
  client
    .connect()
    .then(() => client.query("LISTEN tillmark_changes"))
    .catch(retry);
}
export function stream(req: Request, res: Response) {
  const tenant = res.locals.tenant.id,
    token = /\btm_session=([a-f0-9]{64})\b/.exec(req.get("cookie") || "")?.[1];
  res.set({
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-store",
    "X-Accel-Buffering": "no",
  });
  res.flushHeaders();
  res.write(": connected\n\n");
  const send = () => res.write("data: changed\n\n");
  changes.on(tenant, send);
  const heartbeat = setInterval(async () => {
    try {
      const auth = await query(
        "select 1 from sessions where token=$1 and expires_at>now()",
        [digest(token || "")],
      );
      if (!auth.length) {
        res.end();
        return;
      }
      res.write(": heartbeat\n\n");
    } catch {
      res.end();
    }
  }, 25000);
  res.on("close", () => {
    changes.off(tenant, send);
    clearInterval(heartbeat);
  });
}
