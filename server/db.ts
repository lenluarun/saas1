import { validateWindow } from "../shared/eventPage";
import { AsyncLocalStorage } from "node:async_hooks";
import { MongoClient, type ClientSession, type Document } from "mongodb";
import { randomUUID, createHash } from "node:crypto";
import { initialize, keys } from "./schema";
import { businessTables, sheetScope } from "./sheetStore";

const test = process.env.NODE_ENV === "test";
export const dataDir = process.env.DATA_DIR || ".data/live";
const configured = test
  ? process.env.MONGODB_TEST_URI || "mongodb://127.0.0.1:27017/?replicaSet=rs0"
  : process.env.MONGODB_URI;
if (!configured) throw Error("Set MONGODB_URI for a replica set");
// A separately managed Worker secret can be rotated without editing the URI.
function connectionString(value: string) {
  if (test || !process.env.ATLAS_PASSWORD) return value;
  const parsed = new URL(value);
  if (
    parsed.protocol !== "mongodb+srv:" ||
    !parsed.hostname.endsWith(".mongodb.net") ||
    !parsed.username ||
    parsed.password
  )
    throw Error("ATLAS_PASSWORD requires an Atlas URI with only a username");
  parsed.password = encodeURIComponent(process.env.ATLAS_PASSWORD);
  return parsed.href;
}
const uri = connectionString(configured);
const production =
  process.env.NODE_ENV === "production" &&
  !(
    process.env.EDGE_LOCAL === "1" &&
    uri === "mongodb://127.0.0.1:27017/?replicaSet=rs0"
  );
if (
  production &&
  (!process.env.PUBLIC_BASE_URL?.startsWith("https://") ||
    !uri.startsWith("mongodb+srv://") ||
    /tls=false|ssl=false|invalidcertificates=true|insecure=true/i.test(uri))
)
  throw Error("HTTPS and secure Atlas connection required");
function createConnection(control = false) {
  const address = control ? process.env.BM_CONTROL_URI : uri;
  if (!address || (control && (!/^lenlu_bm_control(?:_[a-z0-9]+)?$/.test(process.env.BM_CONTROL_DB || "") ||
      process.env.BM_CONTROL_DB === (process.env.MONGODB_DB || "lenlu_bm") ||
      (!test && !(process.env.EDGE_LOCAL==="1" && !production && address===uri && uri==="mongodb://127.0.0.1:27017/?replicaSet=rs0") && (!address.startsWith("mongodb+srv://") ||
        /tls=false|ssl=false|invalidcertificates=true|invalidhostnames=true|insecure=true/i.test(address))))))
    throw Error("Configure the separate OGD control database");
  const client = new MongoClient(address, {
    appName: "lenlu-bm",
    maxPoolSize: 15,
    serverSelectionTimeoutMS: 8000,
    waitQueueTimeoutMS: 5000,
    // A warm Durable Object can outlive its Atlas sockets. Server selection
    // alone doesn't put a deadline on I/O after a socket has been checked out.
    ...(process.env.EDGE_RUNTIME === "1"
      ? {
          connectTimeoutMS: 5000,
          socketTimeoutMS: 15000,
          maxIdleTimeMS: 30000,
          serverMonitoringMode: "poll" as const,
        }
      : {}),
    ignoreUndefined: true,
    ...(production ? { tls: true } : {}),
  });
  const db = client.db(
    control ? process.env.BM_CONTROL_DB : test
      ? "lenlu_test_" + randomUUID().replaceAll("-", "")
      : process.env.MONGODB_DB || "lenlu_bm",
  );
  return { client, db, control };
}

// A Worker isolate can outlive a Durable Object and host several objects.
// Mongo sockets and collection handles must stay with the object that opened them.
type Connection = ReturnType<typeof createConnection>;
const active = new AsyncLocalStorage<Connection>();
const local = process.env.EDGE_RUNTIME === "1" ? undefined : createConnection();
export function createDatabaseScope() {
  const connection = createConnection();
  return <T>(run: () => T) => active.run(connection, run);
}
export function connection() {
  const current = active.getStore() ?? local;
  if (!current) throw Error("Database accessed outside its Durable Object");
  return current;
}
const controls = new WeakMap<Connection, Connection>();
export function withControl<T>(run: () => T) {
  const site = connection();
  let control = controls.get(site);
  if (!control) {
    control = createConnection(true);
    controls.set(site, control);
  }
  return active.run(control, run);
}
export function database() {
  const {db, control} = connection();
  const store = sheetScope.getStore();
  if (!store && !control) return db;
  return new Proxy(db, {
    get(target, prop) {
      if (prop !== "collection") return Reflect.get(target, prop, target);
      return (name: string) => {
        if (store && businessTables.has(name)) return store.collection(name);
        if (control && businessTables.has(name) && !["operations","audit"].includes(name))
          throw Error("Pair your workspace spreadsheet first");
        return target.collection(name);
      };
    },
  });
}
if (test) await initialize(database());
export const dayStart = (days = 0) =>
  new Date(
    (Math.floor((Date.now() + 19800000) / 86400000) - days) * 86400000 -
      19800000,
  );
function defaults(table: string): Document {
  const values: Record<string, Document> = {
    tenants: {
      status: "active",
      plan: "Free",
      monthly_fee: 0,
      features: { retail: true, events: true, commerce: true },
    },
    staff: { agency: false, department: "all" },
    customers: { points: 0, wallet: 0 },
    sales: {
      created_at: new Date(),
      status: "Completed",
      loyalty_claimed: false,
    },
    products: {
      catalog_kind: "retail",
      promo: {},
      batch: "",
      image: "",
      unit: "ea",
      tax: 0,
    },
    orders: { status: "Awaiting packing", packed: {}, created_at: new Date() },
    tickets: { holder: "", used_at: null, gate: null },
    gateway_sessions: { state: "pending" },
    bookings: { passes: [], created_at: new Date() },
    bills: { updated_at: new Date(), paid_at: null },
    outbox: { state: "pending", attempts: 0, next_attempt: new Date() },
  };
  return values[table] || {};
}
const projection = (fields: string) => ({
  _id: 0,
  ...Object.fromEntries(
    fields
      .split(" ")
      .filter(Boolean)
      .map((k) => [k, 1]),
  ),
});
export function eventSlug(tenant: string, id: string, name: string) {
  const prefix =
    name
      .normalize("NFKD")
      .toLowerCase()
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .slice(0, 42)
      .replace(/^-|-$/g, "") || "event";
  return (
    prefix +
    "--" +
    createHash("sha256")
      .update(JSON.stringify([tenant, id]))
      .digest("hex")
      .slice(0, 12)
  );
}
// Keep uncertain Stripe sessions and submitted bank transfers reserved until verified.
export const activeHold = () => ({
  state: "reserved",
  $or: [
    { provider: "stripe" },
    { upi_ref: { $type: "string" } },
    { expires_at: { $gt: new Date() } },
  ],
});
function inventoryStages() {
  return (["tickets", "bookings"] as const).map((from) => {
    const held = from === "bookings";
    return {
      $lookup: {
        from,
        localField: "id",
        foreignField: "event_id",
        let: { tenant: "$tenant_id" },
        pipeline: [
          {
            $match: {
              $expr: { $eq: ["$tenant_id", "$$tenant"] },
              ...(held ? activeHold() : { voided_at: null }),
            },
          },
          {
            $group: {
              _id: "$tier",
              n: {
                $sum: held ? { $multiply: ["$quantity", "$admit"] } : "$admit",
              },
            },
          },
        ],
        as: held ? "heldRows" : "soldRows",
      },
    };
  });
}
function withInventory(rows: any[]) {
  return rows.map(({ soldRows, heldRows, ...event }) => ({
    ...event,
    slug: event.slug || eventSlug(event.tenant_id, event.id, event.name || ""),
    // Older public listings can predate pass setup. Keep them discoverable but closed for sale.
    tiers: (Array.isArray(event.tiers) ? event.tiers : []).map((t: any) => {
      const sold = soldRows.find((r: any) => r._id === t.name)?.n || 0;
      const held = heldRows.find((r: any) => r._id === t.name)?.n || 0;
      const remaining = Math.max(0, t.capacity - sold - held);
      return {
        ...t,
        sold,
        held,
        remaining,
        available: Math.floor(remaining / t.group),
      };
    }),
  }));
}
export class Query {
  constructor(
    private readonly tenant: string | null,
    private readonly session?: ClientSession,
  ) {}
  scoped(tenant: string) {
    if (!tenant || this.tenant !== null) throw Error("Tenant scope violation");
    return new Query(tenant, this.session);
  }
  private where(table: string, filter: Document) {
    if (!Object.hasOwn(keys, table)) throw Error("Unknown collection");
    if (this.tenant === null) return filter;
    if (
      !keys[table].some((k) => k.startsWith("tenant_id")) ||
      (filter.tenant_id !== undefined && filter.tenant_id !== this.tenant)
    )
      throw Error("Tenant scope violation");
    return { ...filter, tenant_id: this.tenant };
  }
  async ping() {
    await database().command({ ping: 1 });
  }
  async find<T = any>(
    table: string,
    filter: Document = {},
    sort: Record<string, 1 | -1> = {},
    fields = "",
    limit = 0,
  ): Promise<T[]> {
    return (await database()
      .collection(table)
      .find(this.where(table, filter), {
        session: this.session,
        projection: projection(fields),
        sort,
        limit,
      })
      .toArray()) as T[];
  }
  private async limit(table: string) {
    const bucket = ["sales", "bills"].includes(table) ? "invoices" : table;
    if (
      !this.tenant ||
      ![
        "staff",
        "branches",
        "products",
        "tickets",
        "events",
        "invoices",
      ].includes(bucket)
    )
      return;
    const session = this.session;
    const t = await database()
      .collection("tenants")
      .findOne({ id: this.tenant }, { session });
    if (!t) throw Error("Business unavailable");
    const plan = await database()
      .collection("plans")
      .findOne({ name: t.plan }, { session });
    const limit = plan?.limits?.[bucket];
    if (limit == null) return;
    // Write conflict forces concurrent claims for the same allowance to retry.
    if (!sheetScope.getStore()) await database()
      .collection("tenants")
      .updateOne(
        { id: this.tenant },
        { $inc: { quotaRevision: 1 } },
        { session },
      );
    let used = 0;
    for (const k of bucket === "invoices"
      ? ["bills", "sales", "bill_archive"]
      : [table])
      used += await database()
        .collection(k)
        .countDocuments(
          {
            tenant_id: this.tenant,
            ...(k === "products" ? { catalog_kind: "retail" } : {}),
            ...(k === "staff" ? { disabled: {$ne:true} } : {}),
          },
          { session },
        );
    if (used >= limit) throw Error("Plan limit reached for " + bucket);
  }
  async insert(table: string, data: Document): Promise<any[]> {
    await this.limit(table);
    const doc = this.where(table, { ...defaults(table), ...data });
    if (table === "events") {
      doc.starts_at = new Date(doc.starts_at);
      doc.ends_at = new Date(doc.ends_at);
    }
    await database()
      .collection(table)
      .insertOne({ ...doc }, { session: this.session });
    return [doc];
  }
  async insertOnce(table: string, key: Document, values: Document) {
    if (
      !["staff", "operations", "products", "returns"].includes(table) ||
      Object.hasOwn(values, "tenant_id")
    )
      throw Error("Tenant scope violation");

    const r = await database()
      .collection(table)
      .updateOne(
        this.where(table, key),
        { $setOnInsert: values },
        { session: this.session, upsert: true },
      );
    return r.upsertedCount ? [key] : [];
  }
  async change(
    table: string,
    filter: Document,
    update: Document | Document[],
    upsert = false,
  ): Promise<any[]> {
    if (table === "audit") throw Error("Permission denied");
    for (const stage of Array.isArray(update) ? update : [update])
      for (const [op, fields] of Object.entries(stage)) {
        if (
          !["$set", "$setOnInsert", "$inc", "$unset"].includes(op) ||
          Object.keys(fields as object).some(
            (k) => k.split(".")[0] === "tenant_id",
          )
        )
          throw Error("Tenant scope violation");
      }
    const doc = await database()
      .collection(table)
      .findOneAndUpdate(this.where(table, filter), update, {
        session: this.session,
        returnDocument: "after",
        projection: { _id: 0 },
        upsert,
      });
    return doc ? [doc] : [];
  }
  private async aggregate(
    table: string,
    filter: Document,
    stages: Document[],
  ): Promise<any[]> {
    return database()
      .collection(table)
      .aggregate([{ $match: this.where(table, filter) }, ...stages], {
        session: this.session,
      })
      .toArray();
  }
  private join(
    from: string,
    local: string,
    foreign: string,
    as: string,
    fields = "",
  ) {
    return {
      $lookup: {
        from,
        localField: local,
        foreignField: foreign,
        let: { tenant: "$tenant_id" },
        pipeline: [
          { $match: { $expr: { $eq: ["$tenant_id", "$$tenant"] } } },
          { $project: projection(fields) },
        ],
        as,
      },
    };
  }
  async olderCreditPayments(channels: (string | false)[], cutoff: Date, day: Date) {
    // Sale dates are BSON dates. Nested credit notes use UTC ISO strings on both stores.
    const dates = { $gte: day.toISOString(), $lt: new Date(+day + 86400000).toISOString() };
    return this.aggregate("sales", {
      channel: { $in: channels }, created_at: { $lt: cutoff },
      "credits.created_at": { $gte: dates.$gte },
    }, [
      { $unwind: "$credits" },
      { $match: { "credits.created_at": dates } },
      { $unwind: "$credits.payments" },
      { $group: { _id: "$credits.payments.method", amount: { $sum: "$credits.payments.amount" } } },
      { $project: { _id: 0, method: "$_id", amount: 1 } },
    ]);
  }
  async sales(filter: Document, limit?: number) {
    return this.aggregate("sales", filter, [
      { $sort: limit ? { created_at: -1, id: 1 } : { created_at: -1 } },
      ...(limit ? [{ $limit: limit }] : []),
      this.join("sale_lines", "id", "sale_id", "items"),
      this.join("payments", "id", "sale_id", "payments", "method amount ref"),
      { $project: { _id: 0, "items.tenant_id": 0, "items.sale_id": 0 } },
    ]);
  }
  async events(id?: string) {
    return this.aggregate("events", id ? { id } : {}, [
      { $sort: { starts_at: -1 } },
      this.join(
        "tickets",
        "id",
        "event_id",
        "entries",
        "admit used_at voided_at",
      ),
      {
        $set: {
          entries: {
            $filter: {
              input: "$entries",
              cond: { $eq: [{ $ifNull: ["$$this.voided_at", null] }, null] },
            },
          },
        },
      },
      this.join("event_listings", "id", "event_id", "visibility", "published"),
      {
        $set: {
          published: { $ifNull: [{ $first: "$visibility.published" }, false] },
          issued: { $sum: "$entries.admit" },
          admitted: {
            $sum: {
              $map: {
                input: "$entries",
                in: { $cond: ["$$this.used_at", "$$this.admit", 0] },
              },
            },
          },
        },
      },
      { $unset: ["entries", "visibility", "_id"] },
    ]);
  }
  async orders() {
    return this.aggregate("orders", {}, [
      { $sort: { created_at: -1, reference: -1 } },
      this.join("gateway_sessions", "id", "order_id", "gateway", "state"),
      {
        $set: {
          payment_state: { $ifNull: [{ $first: "$gateway.state" }, "unpaid"] },
        },
      },
      { $unset: ["_id", "gateway"] },
    ]);
  }
  async takeHold(id: string) {
    const r = await database()
      .collection("holds")
      .findOneAndDelete(this.where("holds", { id }), {
        session: this.session,
        projection: { _id: 0 },
      });
    return r ? [r] : [];
  }
  async stock(id: string, n: number) {
    if (
      !(
        await this.change("products", { id }, [
          { $set: { stock: { $round: [{ $add: ["$stock", n] }, 3] } } },
        ])
      ).length
    )
      throw Error("Product unavailable");
  }
  async adjustLot(id: string, n: number) {
    await this.change("lots", { id }, [
      { $set: { quantity: { $round: [{ $add: ["$quantity", n] }, 3] } } },
    ]);
  }
  async lots(product_id: string, expired: boolean) {
    const today = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
    return this.aggregate(
      "lots",
      {
        product_id,
        quantity: { $gt: 0 },
        ...(!expired
          ? { $or: [{ expiry: null }, { expiry: { $gte: today } }] }
          : {}),
      },
      [
        { $set: { sortDate: { $ifNull: ["$expiry", "9999-12-31"] } } },
        { $sort: { sortDate: 1, id: 1 } },
      ],
    );
  }
  async replaceRetail(products: Document[]) {
    if (!this.tenant || (!this.session?.inTransaction() && !sheetScope.getStore()))
      throw Error("Scoped transaction required");
    const tenant_id = this.tenant,
      session = this.session;
    const tenant = await database()
      .collection("tenants")
      .findOne({ id: tenant_id }, { session });
    if (!tenant || !tenant.features.retail) throw Error("Retail unavailable");
    const plan = await database()
      .collection("plans")
      .findOne({ name: tenant.plan }, { session });
    if (
      plan?.features?.retail === false ||
      (plan?.limits?.products ?? Infinity) < products.length
    )
      throw Error(
        "This plan does not support 50 products. Choose an empty inventory.",
      );
    if (
      (await this.find("holds", {}, {}, "id", 1)).length ||
      (
        await this.find(
          "orders",
          { status: { $in: ["Awaiting packing", "Packing"] } },
          {},
          "id",
          1,
        )
      ).length
    )
      throw Error("Finish held carts and open packing orders first.");
    if (!sheetScope.getStore()) await database()
      .collection("tenants")
      .updateOne(
        { id: tenant_id },
        { $inc: { quotaRevision: 1 } },
        { session },
      );
    // Keep product IDs, lots and movement history for historical refunds.
    await database()
      .collection("products")
      .updateMany(
        { tenant_id, catalog_kind: "retail" },
        [
          {
            $set: {
              catalog_kind: "archived",
              archived_at: "$$NOW",
              original_sku: "$sku",
              original_barcode: "$barcode",
              sku: { $concat: ["archived/", "$id"] },
              barcode: { $concat: ["archived/", "$id"] },
            },
          },
        ],
        { session },
      );
    await database()
      .collection("products")
      .insertMany(
        products.map((p) =>
          this.where("products", { ...defaults("products"), ...p }),
        ),
        { session },
      );
    await database()
      .collection("lots")
      .insertMany(
        products.map((p) => ({
          tenant_id,
          id: randomUUID(),
          product_id: p.id,
          batch: p.batch,
          quantity: p.stock,
          expiry: null,
        })),
        { session },
      );
  }
  async saveProduct(table: string, data: Document) {
    const { tenant_id, id, ...fields } = data;
    if (!(await this.find(table, { id })).length) await this.limit("products");
    const missing = defaults(table);
    for (const k in fields) delete missing[k];
    return this.change(
      table,
      { tenant_id, id, catalog_kind: "retail" },
      { $set: fields, $setOnInsert: missing },
      true,
    );
  }
  async ensureTicketProduct(table: string, data: Document) {
    const { tenant_id, id, ...fields } = data;
    return this.insertOnce(
      table,
      { tenant_id, id },
      { ...defaults(table), ...fields },
    );
  }
  async capacity(event_id: string, tier: string, held: boolean) {
    const [row] = await this.aggregate(
      held ? "bookings" : "tickets",
      {
        event_id,
        tier,
        ...(held ? activeHold() : { voided_at: null }),
      },
      [
        {
          $group: {
            _id: null,
            n: {
              $sum: held ? { $multiply: ["$quantity", "$admit"] } : "$admit",
            },
          },
        },
      ],
    );
    return [row || { n: 0 }];
  }
  // Serialize competing reservations even when their booking IDs differ.
  async lockEvent(id: string, publicOnly = false) {
    const rows = await this.change(
      "events",
      { id, deleted_at: null },
      { $inc: { revision: 1 } },
    );
    if (rows.length && publicOnly) {
      const [listing]=await this.find("event_listings",{event_id:id,published:true},{},"sales");
      rows[0].published=!!listing;
      rows[0].sales=listing?.sales;
    }
    return rows;
  }
  async ticket(filter: Document, fields = "") {
    return this.aggregate("tickets", { ...filter, voided_at: null }, [
      this.join(
        "events",
        "event_id",
        "id",
        "event",
        "starts_at ends_at questions name venue",
      ),
      { $unwind: "$event" },
      { $replaceWith: { $mergeObjects: ["$$ROOT", "$event"] } },
      { $unset: ["event", "_id"] },
      ...(fields
        ? [{ $project: projection(fields + " starts_at ends_at") }]
        : []),
    ]);
  }
  async publish({ id, pageVersion, ...fields }: any) {
    const [event] = await this.lockEvent(id);
    if (!event) throw Error("Unknown event");
    const [existing] = await this.find(
      "event_listings",
      { event_id: id },
      {},
      "slug sales pageVersion",
    );
    if(pageVersion !== undefined && pageVersion !== (existing?.pageVersion || 0))
      throw Error("Another editor saved changes. Reopen the listing before saving.");
    validateWindow(fields.sales || existing?.sales, new Date(event.ends_at));
    fields.pageVersion=(existing?.pageVersion || 0)+1;
    fields.slug =
      fields.slug ||
      existing?.slug ||
      eventSlug(event.tenant_id, id, event.name);
    await this.change(
      "event_listings",
      { event_id: id },
      { $set: fields },
      true,
    );
  }
  async listings(includeDeleted = false, id?: string) {
    return withInventory(
      await this.aggregate(
        "events",
        {
          ...(!includeDeleted ? { deleted_at: null } : {}),
          ...(id ? { id } : {}),
        },
        [
          { $sort: { starts_at: 1 } },
          this.join("event_listings", "id", "event_id", "listing"),
          {
            $replaceWith: {
              $mergeObjects: [
                { published: false },
                "$$ROOT",
                { $first: "$listing" },
              ],
            },
          },
          {
            $project: projection(
              "id tenant_id name venue category description cover banner slug theme info sales pageVersion published starts_at ends_at tiers questions deleted_at",
            ),
          },
          ...inventoryStages(),
        ],
      ),
    );
  }
  async programme(light = false, choicesOnly = false, target?: {tenant_id:string; id:string}) {
    const disabled = await database()
      .collection("plans")
      .distinct("name", { "features.events": false });
    return withInventory(
      await this.aggregate(
        "events",
        { ...target, deleted_at: null, ends_at: { $gt: new Date() } },
        [
          { $sort: { starts_at: 1, name: 1 } },
          this.join("event_listings", "id", "event_id", "listing"),
          { $unwind: "$listing" },
          { $match: { "listing.published": true } },
          {
            $lookup: {
              from: "tenants",
              localField: "tenant_id",
              foreignField: "id",
              as: "business",
            },
          },
          { $unwind: "$business" },
          {
            $lookup: {
              from: "tenants",
              localField: "business.parent_id",
              foreignField: "id",
              pipeline: [
                {
                  $match: {
                    status: "active",
                    "features.events": true,
                    plan: { $nin: disabled },
                    $or: [{ expires: null }, { expires: { $gt: new Date() } }],
                  },
                },
                { $project: { _id: 1 } },
              ],
              as: "parent",
            },
          },
          {
            $match: {
              $or: [
                { "business.parent_id": null },
                { "parent.0": { $exists: true } },
              ],
            },
          },
          {
            $match: {
              "business.features.events": true,
              "business.status": "active",
              "business.plan": { $nin: disabled },
              $or: [
                { "business.expires": null },
                { "business.expires": { $gt: new Date() } },
              ],
            },
          },
          {
            $project: {
              ...projection(
                "id tenant_id name venue starts_at ends_at tiers questions",
              ),
              category: "$listing.category",
              description: "$listing.description",
              slug: "$listing.slug",
              theme: "$listing.theme",
              sales: "$listing.sales",
              ...(!light && { info: "$listing.info" }),
              ...(light
                ? {}
                : { cover: "$listing.cover", banner: "$listing.banner" }),
              acceptsUpi: {
                $and: [
                  { $eq: ["$business.event_upi.enabled", true] },
                  {
                    $eq: [
                      { $ifNull: ["$business.brand.currency", "INR"] },
                      "INR",
                    ],
                  },
                ],
              },
              organizer: "$business.name",
              currency: { $ifNull: ["$business.brand.currency", "INR"] },
            },
          },
          ...(choicesOnly
            ? [
                {
                  $project: {
                    _id: 0,
                    id: 1,
                    tenant_id: 1,
                    slug: 1,
                    name: 1,
                    organizer: 1,
                  },
                },
              ]
            : inventoryStages()),
        ],
      ),
    );
  }
  async bookings(account_id: string, received: boolean) {
    const filter = received
      ? {
          id: {
            $in: (
              await this.find("pass_claims", { claimed_by: account_id })
            ).map((x) => x.booking_id),
          },
        }
      : { account_id };
    return this.aggregate("bookings", filter, [
      { $sort: { created_at: -1 } },
      this.join(
        "events",
        "event_id",
        "id",
        "event",
        "name venue starts_at ends_at",
      ),
      { $unwind: "$event" },
      { $replaceWith: { $mergeObjects: ["$$ROOT", "$event"] } },
      {
        $project: projection(
          "id tenant_id event_id tier quantity unit_price currency state provider upi_uri upi_ref review_note passes created_at checkout_url invoice_id name venue starts_at ends_at expires_at",
        ),
      },
    ]);
  }
  async passPage(event_id: string, page: number) {
    return this.aggregate("tickets", { event_id }, [
      { $sort: { issued_at: -1, id: 1 } },
      { $skip: (page - 1) * 50 },
      { $limit: 50 },
      { $project: projection("id holder tier admit used_at voided_at") },
    ]);
  }
  async bookingReport(filters?: {
    status: string; provider: string; event: string; search: string; page: number;
  }) {
    const scope: Record<string, any> = {};
    if (filters?.event) scope.event_id = filters.event;
    if (filters?.provider) scope.provider = filters.provider;
    if (filters?.search) {
      const literal = filters.search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      scope.$or = ["id","upi_ref","checkout_id","buyer.name","buyer.company"].map(
        field => ({ [field]: { $regex: literal, $options: "i" } }),
      );
    }
    return this.aggregate("bookings", scope, [
      {
        $set: {
          state: {
            $cond: [
              {
                $and: [
                  { $eq: ["$state", "reserved"] },
                  { $ne: ["$provider", "stripe"] },
                  { $eq: [{ $ifNull: ["$upi_ref", null] }, null] },
                  { $lte: ["$expires_at", new Date()] },
                ],
              },
              "expired",
              "$state",
            ],
          },
        },
      },
      {
        $set: {
          review: {
            $and: [
              { $eq: ["$state", "reserved"] },
              { $eq: ["$provider", "upi"] },
              { $ne: [{ $ifNull: ["$upi_ref", null] }, null] },
            ],
          },
        },
      },
      ...(filters?.status ? [{ $match: filters.status === "review" ? { review: true } : { state: filters.status } }] : []),
      { $sort: { review: -1, created_at: -1, id: -1 } },
      ...(filters?.page ? [{ $skip: filters.page * 40 }] : []),
      { $limit: filters ? 41 : 200 },
      this.join("events", "event_id", "id", "event", "name"),
      {
        $project: {
          ...projection(
            "id quantity tier state currency created_at provider upi_ref upi_payee checked_at paid_at expires_at review_note checkout_id",
          ),
          buyer: "$buyer.name",
          company: "$buyer.company",
          name: { $first: "$event.name" },
          total: { $multiply: ["$quantity", "$unit_price"] },
        },
      },
    ]);
  }
  async roster(
    tenant_id: string,
    department: string,
    id: string,
    events: boolean,
  ) {
    const fields = "id name role last_login last_seen";
    const staff = await this.find(
      "staff",
      {
        tenant_id,
        ...(department === "all" ? {} : { $or: [{ department }, { id }] }),
      },
      {},
      fields,
    );
    const ids = events
      ? (await this.find("bookings", { tenant_id }, {}, "account_id")).map(
          (b) => b.account_id,
        )
      : [];
    const people = await this.find(
      "portal_accounts",
      { id: { $in: ids } },
      {},
      fields,
    );
    return [
      ...staff.map((r) => ({ ...r, id: "staff/" + r.id })),
      ...people.map((r) => ({ ...r, id: "portal/" + r.id })),
    ];
  }
  async businesses() {
    const totals = await this.aggregate("sales", {}, [
      {
        $group: {
          _id: "$tenant_id",
          transactions: { $sum: 1 },
          volume: {
            $sum: {
              $cond: [
                { $eq: ["$status", "Refunded"] },
                0,
                { $subtract: ["$total", { $ifNull: ["$refundTotal", 0] }] },
              ],
            },
          },
        },
      },
    ]);
    const map = new Map(totals.map(({ _id, ...rest }) => [_id, rest]));
    const counts = await this.aggregate("staff", {role:"owner"}, [
      {$group:{_id:"$tenant_id",count:{$sum:1}}},
    ]);
    const owners = new Map(counts.map(row=>[row._id,row.count]));
    return (await this.find("tenants", {}, { name: 1 })).map((t) => ({
      ...t,
      ownerCount: owners.get(t.id) || 0,
      transactions: 0,
      volume: 0,
      ...map.get(t.id),
    }));
  }
  async googleSubscription() {
    if (!this.tenant || !this.session)
      throw Error("Tenant transaction required");
    return database()
      .collection("tenants")
      .findOne(
        { id: this.tenant },
        { session: this.session, projection: { plan: 1, google_extras: 1 } },
      );
  }
  async revokeGoogleJobs(accountId: string, lastSender: boolean) {
    if (!this.tenant || !this.session)
      throw Error("Tenant transaction required");
    await database()
      .collection("outbox")
      .updateMany(
        this.where("outbox", {
          kind: "Email",
          ...(lastSender
            ? { state: { $in: ["google", "leased"] } }
            : {
                state: "leased",
                googleSender:
                  accountId === "original"
                    ? { $in: [null, "original"] }
                    : accountId,
              }),
        }),
        {
          $set: {
            state: "failed",
            problem:
              "Google connection replaced or disconnected. Check delivery before retrying.",
          },
          $unset: { lease: "", leaseUntil: "" },
        },
        { session: this.session },
      );
  }
  async claimJobs() {
    const rows = await this.find(
      "outbox",
      {
        state: { $in: ["sending", "pending"] },
        attempts: { $lt: 8 },
        next_attempt: { $lte: new Date() },
      },
      { next_attempt: 1 },
      "",
      10,
    );
    const claimed = [];
    for (const row of rows) {
      // Treat an interrupted document submission as uncertain. Never repeat it automatically.
      if (
        row.state === "sending" &&
        ["WhatsApp", "Email"].includes(row.kind) &&
        row.payload?.filename
      ) {
        await this.change(
          "outbox",
          {
            tenant_id: row.tenant_id,
            id: row.id,
            state: "sending",
            lease: row.lease,
          },
          {
            $set: {
              state: "failed",
              problem:
                "Provider acknowledgement lost. Check delivery before retrying.",
            },
          },
        );
        continue;
      }
      claimed.push(row);
      row.lease = randomUUID();
      await this.change(
        "outbox",
        { tenant_id: row.tenant_id, id: row.id },
        {
          $set: {
            lease: row.lease,
            state: "sending",
            next_attempt: new Date(Date.now() + 120000),
          },
        },
      );
    }
    return claimed;
  }
  async archiveBills() {
    await transaction(null, async (q) => {
      const due = await q.find(
        "bills",
        { paid_at: { $lte: new Date(Date.now() - 60 * 86400000) } },
        { paid_at: 1 },
        "",
        10,
      );
      for (const bill of due) {
        await q.insert("bill_archive", bill);
        await database()
          .collection("bills")
          .deleteOne(
            { tenant_id: bill.tenant_id, id: bill.id },
            { session: q.session },
          );
      }
    });
  }
  async seedLots() {
    if (!test) throw Error("Test only");
    for (const p of await this.find("products", { tenant_id: "maple" }))
      await this.insert("lots", {
        tenant_id: "maple",
        id: p.id,
        product_id: p.id,
        batch: p.batch,
        expiry: p.expiry,
        quantity: p.stock,
      });
  }
  async seedMany(table: string, rows: Document[]) {
    if (!test) throw Error("Test only");
    await database()
      .collection(table)
      .insertMany(
        rows.map((r) => ({
          ...defaults(table),
          ...r,
          tenant_id: "maple",
          ...(r.created_at ? { created_at: new Date(r.created_at) } : {}),
        })),
        { session: this.session },
      );
  }
  async productBalance(sku: string) {
    return this.aggregate("products", { sku }, [
      this.join("lots", "id", "product_id", "lots"),
      { $set: { quantity: { $sum: "$lots.quantity" } } },
    ]);
  }
}
export const query = new Query(null);
export async function transaction<T>(
  tenant: string | null,
  fn: (q: Query) => Promise<T>,
): Promise<T> {
  if (tenant !== null && !tenant) throw Error("Tenant scope required");
  const store = sheetScope.getStore();
  if (store) {
    if (tenant !== store.tenant) throw Error("Tenant scope violation");
    const result = await fn(new Query(tenant));
    await store.publish();
    return result;
  }
  return connection().client.withSession((session) =>
    session.withTransaction(() => fn(new Query(tenant, session)), {
      readConcern: { level: "snapshot" },
      writeConcern: { w: "majority" },
    }),
  );
}
export async function audit(
  q: Query,
  t: string,
  who: string,
  action: string,
  subject: string,
) {
  await q.insert("audit", {
    tenant_id: t,
    id: randomUUID(),
    actor: who,
    action,
    subject,
    created_at: new Date(),
  });
}
