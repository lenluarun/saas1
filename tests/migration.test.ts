import test from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
import { MongoClient } from "mongodb";
import { randomUUID } from "node:crypto";
import { transfer } from "../deploy/transfer";

test("legacy PostgreSQL schema reconciles against MongoDB and cannot overwrite existing data", async (t) => {
  const sql = new PGlite();
  const client = new MongoClient(
    process.env.MONGODB_TEST_URI || "mongodb://127.0.0.1:27017/?replicaSet=rs0",
  );
  const db = client.db("lenlu_test_" + randomUUID().replaceAll("-", ""));
  t.after(async () => {
    await sql.close();
    await db.dropDatabase();
    await client.close();
  });
  await sql.exec(
    await readFile(new URL("../deploy/legacy.sql", import.meta.url), "utf8"),
  );
  await sql.exec(`
 INSERT INTO tenants(id,name,slug) VALUES('a','A','a');
 INSERT INTO sales(tenant_id,id,reference,customer,channel,subtotal,tax,discount,total,cashier) VALUES ('a','s','INV-0000001','Buyer','Retail POS',10000,1800,0,11800,'Operator');
 INSERT INTO payments VALUES ('a','s','Cash',11800);
 INSERT INTO invoice_counters VALUES ('a',1);
 INSERT INTO products(tenant_id,id,name,sku,barcode,symbology,category,price,stock,reorder) VALUES ('a','p','Item','SKU','BAR','code128','Other',10000,1,0);
 INSERT INTO lots VALUES ('a','lot','p','batch',null,1);
 INSERT INTO sale_lines VALUES ('a','s','p',1,'Item',10000,1800,0,1800,11800);
 `);
  const read = async (table: string) =>
    (await sql.query<any>("SELECT * FROM " + table)).rows;
  await assert.rejects(
    transfer(async (k) => (k === "payments" ? [] : read(k)), db, true),
    /reconciliation/,
  );
  await assert.rejects(
    transfer(async (k) => (k === "products" ? [] : read(k)), db, true),
    /Broken reference/,
  );
  const result = await transfer(read, db, true);
  assert.equal(result.salesPaise, "11800");
  assert.equal(result.paymentsPaise, "11800");
  assert.equal(
    (await db.collection("invoice_counters").findOne({}))?.next_value,
    1,
  );
  await assert.rejects(transfer(read, db, true), /not empty/);
});
