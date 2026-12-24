import { EventEmitter } from "node:events";
import type { Request, Response } from "express";

import { readSession } from "./sessions";
import { database } from "./db";
const changes = new EventEmitter();
changes.setMaxListeners(0);
export async function notify(tenant: string) {
  changes.emit(tenant);
  await database()
    .collection("changes")
    .updateOne({ tenant }, { $inc: { version: 1 } }, { upsert: true })
    .catch(() => {});
}
export function listenDatabase() {
  const versions = new Map<string, number>();
  setInterval(async () => {
    const active = changes.eventNames().map(String);
    if (!active.length) return;
    try {
      for (const row of await database()
        .collection("changes")
        .find({ tenant: { $in: active } })
        .toArray()) {
        if (versions.get(row.tenant) !== row.version) changes.emit(row.tenant);
        versions.set(row.tenant, row.version);
      }
    } catch {
      console.error("Live refresh unavailable");
    }
  }, 5000).unref();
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
      const auth = await readSession("staff", token || "");
      if (auth?.tenant !== tenant) {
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
