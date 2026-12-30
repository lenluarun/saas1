// Read a workbook from the native exporter with the same parser as the web
// inventory screen. Supply an independent workbook to the native importer.
import {readSheet} from "read-excel-file/node";
import write from "write-excel-file/node";
import {resolve,join} from "node:path";
import {tmpdir} from "node:os";
import {mkdtempSync} from "node:fs";
import {execFileSync} from "node:child_process";
import assert from "node:assert/strict";
const dir=mkdtempSync(join(tmpdir(),"bm-stock-"));
const fromNative=join(dir,"native.xlsx"),fromJS=join(dir,"independent.xlsx");
const data=[["name","sku","barcode","price","stock","unit","tax"],
  ['Rice, "fine"',"0001","0012345678",123.45,2.345,"kg",18.5]];
await write(data).toFile(fromJS);
execFileSync(resolve(process.argv[2]),[fromNative,fromJS],{stdio:"inherit",env:{...process.env,QT_FORCE_STDERR_LOGGING:"1"}});
const [header,first,...rest]=await readSheet(fromNative);
assert.equal(rest.length,0);
assert.deepEqual(data[0].map(key=>first[header.indexOf(key)]),data[1]);
console.log("Excel interoperability passed in both directions");