import { randomUUID } from "node:crypto";
import type { Query } from "./db";
import catalog from "./catalog.json";

// Prices are example pre-tax amounts in paise. Source URLs and attribution
// are kept alongside the photographs, outside the register's data payload.
export async function installCatalog(q: Query, tenant: string) {
  const products = catalog.map(({ source, ...item }, i) => ({
    ...item,
    tenant_id: tenant,
    id: randomUUID(),
    sku: "IN-" + (1001 + i),
    symbology: "ean13",
    stock: 24,
    reorder: 5,
    tax: 0,
    batch: "START",
    expiry: null,
  }));
  await q.replaceRetail(products);
}
