import type { Db } from "mongodb";
export const keys: Record<string, string[]> = {
  agreements: ["tenant_id id"],
  homepage: ["id"],
  promotions: ["id"],
  tenants: ["id", "slug"],
  staff: ["tenant_id id", "email"],
  invites: ["tenant_id id", "hash"],
  products: ["tenant_id id", "tenant_id sku", "tenant_id barcode"],
  customers: ["tenant_id id", "tenant_id phone"],
  sales: ["tenant_id id", "tenant_id reference"],
  sale_lines: ["tenant_id sale_id product_id"],
  payments: ["tenant_id sale_id method"],
  orders: ["tenant_id id", "tenant_id tracking"],
  events: ["tenant_id id"],
  tickets: ["tenant_id id", "tenant_id digest"],
  holds: ["tenant_id id"],
  returns: ["tenant_id sale_id"],
  operations: ["tenant_id id"],
  audit: ["tenant_id id"],
  outbox: ["tenant_id id"],
  invoice_counters: ["tenant_id"],
  gateway_sessions: ["id", "tenant_id order_id"],
  lots: ["tenant_id id", "tenant_id product_id batch"],
  stock_movements: ["tenant_id id"],
  portal_accounts: ["id", "role email"],
  event_listings: ["tenant_id event_id"],
  bookings: ["id", "tenant_id id"],
  pass_claims: ["tenant_id ticket_id", "digest"],
  bills: ["tenant_id id", "tenant_id reference"],
  plans: ["name"],
  login_history: [],
  password_resets: [],
  sessions: [],
  limits: [],
  bill_archive: ["tenant_id id"],
  integrations: ["tenant_id"],
  notifications: [],
  branches: ["tenant_id id", "tenant_id name"],
};
const required: Record<string, string> = {
  agreements: "title state version created_at",
  promotions: "title placement position active mime",
  notifications: "email message created_at",
  tenants: "name features brand",
  staff: "name email role password",
  sales: "customer created_at total subtotal tax discount",
  customers: "points wallet",
  products: "price stock",
  sale_lines: "price total qty",
  payments: "amount",
  events: "starts_at ends_at tiers",
  tickets: "event_id admit",
  sessions: "expires seen kind user",
  lots: "quantity",
  bookings: "event_id account_id quantity unit_price state",
  bills: "document total version",
  gateway_sessions: "tenant_id state",
  invoice_counters: "next_value",
  audit: "actor action subject created_at",
  password_resets: "expires",
  limits: "expires",
  login_history: "created_at",
};
async function ensureCollections(
  db: Db,
  tables: string[],
  preserveExistingValidators: boolean,
) {
  const existing = new Set(
    (await db.listCollections({}, { nameOnly: true }).toArray()).map(
      (x) => x.name,
    ),
  );
  for (const table of tables) {
    const unique = keys[table];
    const fields = [
      ...new Set(
        [...unique, required[table] || ""].join(" ").split(" ").filter(Boolean),
      ),
    ];
    const properties: Record<string, any> = {};
    for (const k of fields) {
      if (
        [
          "total",
          "price",
          "unit_price",
          "amount",
          "wallet",
          "subtotal",
          "tax",
          "discount",
          "next_value",
          "version",
          "admit",
        ].includes(k)
      )
        properties[k] = {
          bsonType: "number",
          minimum: 0,
          maximum: Number.MAX_SAFE_INTEGER,
          multipleOf: 1,
        };
      if (["stock", "quantity", "qty"].includes(k))
        properties[k] = { bsonType: "number", minimum: 0 };
      if (
        [
          "tenant_id",
          "name",
          "password",
          "email",
          "role",
          "sku",
          "barcode",
          "reference",
          "user",
          "kind",
        ].includes(k)
      )
        properties[k] = { bsonType: "string", minLength: 1 };
      if (["expires", "seen", "created_at", "starts_at", "ends_at"].includes(k))
        properties[k] = { bsonType: "date" };
    }
    const validator = {
      $jsonSchema: { bsonType: "object", required: fields, properties },
    };
    if (existing.has(table)) {
      if (!preserveExistingValidators)
        await db.command({ collMod: table, validator });
    } else await db.createCollection(table, { validator });
    for (const index of unique)
      await db
        .collection(table)
        .createIndex(Object.fromEntries(index.split(" ").map((k) => [k, 1])), {
          unique: true,
        });
  }
}

async function eventIndexes(db: Db) {
  await db
    .collection("event_listings")
    .createIndex({ slug: 1 }, { unique: true, sparse: true });
  for (const field of ["checkout_id", "verified_upi"])
    await db.collection("bookings").createIndex(
      { [field]: 1 },
      {
        unique: true,
        partialFilterExpression: { [field]: { $type: "string" } },
      },
    );
  await db
    .collection("bookings")
    .createIndex({ state: 1, provider: 1, checked_at: 1 });
  await db
    .collection("promotions")
    .createIndex({ active: 1, placement: 1, position: 1 });
  await db
    .collection("agreements")
    .createIndex({ tenant_id: 1, updated_at: -1 });
}

// Only the booking upgrade uses this subset. Leave all existing validators,
// other collections and independently managed indexes alone.
export async function upgradeBookingSchema(db: Db) {
  await ensureCollections(
    db,
    ["agreements", "homepage", "promotions", "invites"],
    true,
  );
  await eventIndexes(db);
}

export async function initialize(db: Db, preserveExistingValidators = false) {
  await ensureCollections(db, Object.keys(keys), preserveExistingValidators);
  await eventIndexes(db);
  for (const table of ["sessions", "limits", "password_resets", "invites"])
    await db
      .collection(table)
      .createIndex({ expires: 1 }, { expireAfterSeconds: 0 });
  for (const [table, index] of Object.entries({
    sessions: "kind tenant user seen",
    sales: "tenant_id created_at",
    bookings: "tenant_id event_id tier state",
    tickets: "tenant_id event_id tier",
    outbox: "state next_attempt",
    lots: "tenant_id product_id expiry",
    stock_movements: "tenant_id source",
    pass_claims: "claimed_by",
    events: "tenant_id starts_at",
    bills: "tenant_id updated_at",
    audit: "tenant_id created_at",
    products: "tenant_id name",
  }))
    await db
      .collection(table)
      .createIndex(Object.fromEntries(index.split(" ").map((k) => [k, 1])));
  for (const key of [
    "workspace.hash",
    "workspace.setup",
    "googleAccounts.hash",
    "googleAccounts.setup",
  ])
    await db
      .collection("integrations")
      .createIndex({ [key]: 1 }, { sparse: true });
  await db
    .collection("outbox")
    .createIndex({ tenant_id: 1, kind: 1, state: 1 });
  await db
    .collection("outbox")
    .createIndex({ tenant_id: 1, created_at: -1, _id: -1 });
  await db
    .collection("staff")
    .createIndex({ username: 1 }, { unique: true, sparse: true });
  await db
    .collection("password_resets")
    .createIndex({ hash: 1 }, { unique: true });
  await db
    .collection("sessions")
    .createIndex({ "pair.hash": 1 }, { sparse: true });
  if (db.databaseName.startsWith("lenlu_bm_control"))
    await db.collection("sessions").createIndex({resumeHash:1}, {unique:true, sparse:true});
  await db.collection("changes").createIndex({ tenant: 1 }, { unique: true });
  await db
    .collection("bookings")
    .createIndex({ account_id: 1, created_at: -1 });
  await db
    .collection("login_history")
    .createIndex({ created_at: 1 }, { expireAfterSeconds: 90 * 86400 });
}
