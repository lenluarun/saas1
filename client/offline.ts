import { ticketNumber } from "../shared/tickets";
import { openDB } from "idb";
import type { Data } from "../shared/model";
const db = openDB("tillmark-device-v1", 1, {
  upgrade(db) {
    for (const k of ["state", "queue", "manifests"]) db.createObjectStore(k);
  },
});
export async function api(path: string, body?: unknown, signal?: AbortSignal) {
  const res = await fetch("/api" + path, {
    signal,
    method: body === undefined ? "GET" : "POST",
    headers: body === undefined ? {} : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
  });
  const data = await res.json();
  if (!res.ok)
    throw Object.assign(Error(data.error || "Request failed"), {
      status: res.status,
    });
  return data;
}
// Bound startup requests, including a stalled response body. Never retry a write.
export async function loadApi(path: string, timeout = 12000, body?: unknown) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    return await api(path, body, controller.signal);
  } catch (error) {
    if (controller.signal.aborted)
      throw Error("The server took too long to respond. Please try again.");
    if (error instanceof SyntaxError || error instanceof TypeError)
      throw Error("The service is temporarily unavailable. Please try again.");
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
export const scope = (d: Data) => d.tenant.id + "/" + d.user.id;
export async function remember(d: Data) {
  const identity = scope(d);
  sessionStorage.setItem("tm.scope", identity);
  await (
    await db
  ).put(
    "state",
    {
      ...d,
      sales: [],
      staff: [],
      customers: d.customers.map((c) => ({ ...c, email: "", wallet: 0 })),
      orders: [],
      attendance: [],
    },
    identity,
  );
}
export async function recalled() {
  return (await db).get(
    "state",
    sessionStorage.getItem("tm.scope") || "-",
  ) as Promise<Data | undefined>;
}
export async function forget() {
  const id = sessionStorage.getItem("tm.scope");
  if (id) {
    await (await db).delete("state", id);
    for (const key of await (await db).getAllKeys("manifests"))
      if (String(key).startsWith(id + "/"))
        await (await db).delete("manifests", key);
  }
  sessionStorage.removeItem("tm.scope");
}
export async function pending(d: Data) {
  return (await (await db).getAll("queue"))
    .filter((r) => r.scope === scope(d))
    .sort((a, b) => a.time - b.time);
}
export async function action(
  d: Data,
  kind: string,
  input: any,
  id: string = crypto.randomUUID(),
) {
  const body = { id, tenant: d.tenant.id, actor: d.user.id, input };
  if (!navigator.onLine && kind === "sale") {
    if (input.payments.some((p: any) => p.method !== "Cash"))
      throw Error("Offline checkout accepts cash");
    const held = await pending(d);
    for (const l of input.items) {
      const p = d.products.find((p) => p.id === l.product_id);
      const reserved = held
        .filter((r) => r.kind === "sale")
        .reduce(
          (n, r) =>
            n +
            (r.body.input.items.find((x: any) => x.product_id === l.product_id)
              ?.qty || 0),
          0,
        );
      if (!p || p.stock - reserved < l.qty)
        throw Error("Insufficient cached stock");
    }
    await (
      await db
    ).add("queue", { id, scope: scope(d), kind, body, time: Date.now() }, id);
    return {
      offline: true,
      reference: "LOCAL-" + id.slice(0, 6).toUpperCase(),
    };
  }
  if (kind === "sale") {
    const row = { id, scope: scope(d), kind, body, time: Date.now() };
    const store = await db;
    await store.add("queue", row, id);
    try {
      const result = await api("/action/sale", body);
      await store.delete("queue", id);
      return result;
    } catch (error) {
      const status = (error as any).status;
      if (status && status < 500) {
        await store.delete("queue", id);
        throw error;
      }
      return {
        offline: true,
        uncertain: true,
        reference: "LOCAL-" + id.slice(0, 6).toUpperCase(),
      };
    }
  }
  return api("/action/" + kind, body);
}
export async function sync(d: Data) {
  for (const r of await pending(d)) {
    try {
      const result = await api("/action/" + r.kind, r.body);
      if (r.kind === "checkin" && result.status !== "valid")
        throw Error("Gate conflict: " + result.status);
      await (await db).delete("queue", r.id);
    } catch (err) {
      r.error = (err as Error).message;
      await (await db).put("queue", r, r.id);
    }
  }
}
export async function cachePasses(d: Data, event: string) {
  const rows = await api("/passlist/" + event);
  const store = await db,
    key = scope(d) + "/" + event;
  const tx = store.transaction(["queue", "manifests"], "readwrite"),
    m = tx.objectStore("manifests"),
    old = (await m.get(key)) || [];
  const local = old.filter((p: any) => p.used_at);
  for (const r of rows) {
    const used = local.find((p: any) => p.digest === r.digest);
    if (used && !r.used_at) {
      r.used_at = used.used_at;
      r.gate = used.gate;
    }
  }
  await m.put(rows, key);
  await tx.done;
  return rows.length;
}
export async function checkOffline(
  d: Data,
  event: string,
  token: string,
  gate: string,
  confirm = false,
) {
  const data = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)),
  );
  const hash = Array.from(data, (b) => b.toString(16).padStart(2, "0")).join(
    "",
  );
  const tx = (await db).transaction(["manifests", "queue"], "readwrite"),
    key = scope(d) + "/" + event,
    m = tx.objectStore("manifests"),
    list = await m.get(key);
  if (!list) throw Error("Sync the event pass list while online");
  const pass = list.find((p: any) => p.digest === hash || p.shortHash === hash);
  if (
    !pass ||
    Date.parse(pass.starts_at) > Date.now() ||
    Date.parse(pass.ends_at) <= Date.now()
  )
    return { status: "invalid" };
  const number =
    pass.shortHash === hash
      ? token
      : pass.id
        ? ticketNumber(pass.id)
        : undefined;
  if (pass.used_at)
    return { status: "duplicate", number, time: pass.used_at, gate: pass.gate };
  if (!confirm)
    return {
      status: "review",
      number,
      holder: pass.holder,
      tier: pass.tier,
      admit: pass.admit,
      offline: true,
    };
  pass.used_at = new Date().toISOString();
  pass.gate = gate;
  const id = crypto.randomUUID();
  await m.put(list, key);
  await tx.objectStore("queue").add(
    {
      id,
      scope: scope(d),
      kind: "checkin",
      body: {
        id,
        tenant: d.tenant.id,
        actor: d.user.id,
        input: { token, gate, event_id: event, offlineAt: pass.used_at },
      },
      time: Date.now(),
    },
    id,
  );
  await tx.done;
  return {
    status: "valid",
    number,
    holder: pass.holder,
    tier: pass.tier,
    admit: pass.admit,
    offline: true,
  };
}
