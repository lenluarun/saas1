import { AsyncLocalStorage } from "node:async_hooks";
import { aggregate, Query as Match, updateOne } from "mingo";
import type { Document } from "mongodb";
import { keys } from "./schema";

export const businessTables = new Set([
  "products", "customers", "sales", "sale_lines", "payments", "orders", "events",
  "tickets", "holds", "returns", "operations", "audit", "outbox", "invoice_counters",
  "gateway_sessions", "lots", "stock_movements", "event_listings", "bookings",
  "pass_claims", "bills", "bill_archive", "branches",
]);
export type Tables = Record<string, Document[]>;
export const sheetScope = new AsyncLocalStorage<SheetStore>();

// Each request has a private copy. Only a successful business transaction can
// publish its changes. Readers cannot specify a query, table, tenant or script.
export class SheetStore {
  private dirty = false;
  constructor(
    readonly tenant: string,
    private tables: Tables,
    private commit: (tables: Tables) => Promise<void>,
  ) {
    if (!tables || typeof tables !== "object" || Array.isArray(tables)) throw Error("Invalid workspace");
    for (const name of Object.keys(tables)) {
      for (const row of this.rows(name))
        for (const key of Object.keys(row))
          if (/(?:_at|^next_attempt)$/.test(key) && typeof row[key] === "string" &&
              /^\d{4}-\d\d-\d\dT/.test(row[key])) row[key] = new Date(row[key]);
    }
    this.validate();
  }
  private rows = (name: string) => {
    if (!businessTables.has(name)) throw Error("Invalid workspace table");
    const rows = this.tables[name] ??= [];
    if (!Array.isArray(rows)) throw Error("Invalid workspace rows");
    return rows;
  };
  private validate() {
    for (const name of Object.keys(this.tables)) {
      const indexes = keys[name].map(k => ({ fields: k.split(" "), seen: new Set<string>() }));
      for (const row of this.rows(name)) {
        if (row.tenant_id !== this.tenant) throw Error("Workspace mismatch");
        for (const {fields, seen} of indexes) {
          const value = JSON.stringify(fields.map(f => row[f]));
          if (fields.some(f => row[f] === undefined) || seen.has(value))
            throw Error("Missing or duplicate " + name + " key");
          seen.add(value);
        }
        for (const key of ["stock","quantity","qty","total","price","amount","wallet","next_value"])
          if (row[key] != null && (!Number.isFinite(row[key]) || row[key] < 0))
            throw Error("Invalid workspace amount");
      }
    }
  }
  async publish() {
    if (!this.dirty) return;
    this.validate();
    await this.commit(this.tables);
    this.dirty = false;
  }
  collection(name: string) {
    const rows = this.rows(name);
    const options = { scriptEnabled: false, collectionResolver: this.rows };
    // Mingo 7.2.8 runs a combined $lookup pipeline on the entire foreign
    // collection when any key matches. Join by key first, then project or
    // group only the matched rows with the parent document's let bindings.
    const run = (pipeline: Document[]) => {
      let input = rows, start = 0;
      for (const [index, stage] of pipeline.entries()) {
        const lookup = stage.$lookup;
        if (!lookup?.localField || !lookup.foreignField || !lookup.pipeline?.length) continue;
        const { pipeline: inner, let: bindings = {}, ...join } = lookup;
        const { as } = join;
        const joined = aggregate(input, [
          ...pipeline.slice(start, index),
          { $lookup: join },
          { $set: { [as]: { matches: "$" + as, variables: bindings } } },
        ], options);
        input = joined.map((row: Document) => {
          const { matches, variables } = row[as];
          return { ...row, [as]: aggregate(matches, inner, { ...options, variables }) };
        });
        start = index + 1;
      }
      return aggregate(input, pipeline.slice(start), options);
    };
    const cursor = (pipeline: Document[]) => ({
      toArray: async () => structuredClone(run(pipeline)),
    });
    const search = (filter: Document, opts: Document = {}) => cursor([
      {$match: filter},
      ...(Object.keys(opts.sort || {}).length ? [{$sort: opts.sort}] : []),
      ...(opts.limit ? [{$limit:opts.limit}] : []),
      ...(opts.projection ? [{$project:opts.projection}] : []),
    ]);
    const insert = (record: Document) => {
      this.dirty = true;
      rows.push(structuredClone(record));
    };
    const locate = (filter: Document) => {
      const matcher = new Match(filter, options);
      return rows.findIndex(row => matcher.test(row));
    };
    const modify = (filter: Document, patch: any, opts: Document = {}) => {
      let index = locate(filter);
      const fresh = index === -1;
      if (fresh) {
        if (!opts.upsert) return {upsertedCount:0, doc:null};
        const seed = Object.fromEntries(Object.entries(filter).filter(([k,v]) =>
          !k.startsWith("$") && (v === null || typeof v !== "object")));
        index = rows.length;
        insert({...seed,...patch.$setOnInsert});
      }
      const changes = Array.isArray(patch) ? patch : {...patch};
      delete changes.$setOnInsert;
      if (Object.keys(changes).length) {
        const one = [rows[index]];
        updateOne(one, {}, changes, {}, options);
        rows[index] = one[0];
        this.dirty = true;
      }
      return {upsertedCount:fresh ? 1 : 0, doc:structuredClone(rows[index])};
    };
    return {
      find: search, aggregate:cursor,
      findOne: async (filter: Document, opts: Document) => (await search(filter, opts).toArray())[0] ?? null,
      countDocuments: async (filter: Document) => (await search(filter).toArray()).length,
      insertOne: async (row: Document) => insert(row),
      insertMany: async (docs: Document[]) => docs.forEach(insert),
      updateOne: modify,
      findOneAndUpdate: async (...params: Parameters<typeof modify>) => modify(...params).doc,
      updateMany: async (filter: Document, patch: any) => {
        const matches = await search(filter).toArray();
        for (const doc of matches) modify({tenant_id: this.tenant, id:doc.id}, patch);
      },
      findOneAndDelete: async (filter: Document) => {
        const index = locate(filter);
        if (index < 0) return null;
        this.dirty = true;
        return rows.splice(index,1)[0];
      },
    };
  }
}
