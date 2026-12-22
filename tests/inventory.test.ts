import assert from "node:assert/strict";
import test from "node:test";
import { parseRows, readItems } from "../client/inventoryFiles";
test("inventory import preserves leading zeroes and CSV quoting", async () => {
  const file = new File(
    ['name,sku,barcode,price,stock\n"Tea, Assam",AB,001,45.50,10'],
    "items.csv",
  );
  assert.deepEqual(JSON.parse(await readItems(file)), [
    { name: "Tea, Assam", sku: "AB", barcode: "001", price: 45.5, stock: 10 },
  ]);
  assert.throws(
    () =>
      parseRows([
        ["name", "sku", "barcode", "price", "stock"],
        ["Tea", "ABC", 12, 1, 1],
      ]),
    /leading zeros/,
  );
});
