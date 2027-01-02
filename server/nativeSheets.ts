import { edition, openCloud } from "./nativeEdition";
import type { RequestHandler } from "express";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { googleAllowance } from "../shared/workspacePlans";
import { database, connection, withControl } from "./db";
import { protect, reveal, digest } from "./crypto";
import { billingOwner } from "./native";
import { SheetStore, sheetScope, type Tables } from "./sheetStore";

const address = z.string().max(240).regex(/^https:\/\/script\.google\.com\/macros\/s\/[a-zA-Z0-9_-]{20,}\/exec$/);
const credentials = z.object({url:address, key:z.string().regex(/^[a-f0-9]{64}$/)}).strict();
type Pair = z.infer<typeof credentials>;
class SyncFailure extends Error {}

export const directoryUnavailable = (res: import("express").Response) =>
  res.set({"Cache-Control":"no-store","Retry-After":"15"}).status(503)
    .json({error:"The OGD workspace directory is unavailable. Please try again shortly."});

// Match OGD's first-business gate. An empty directory requires the platform
// owner, while a disabled or inconsistent directory requires service recovery.
export async function nativeDirectoryBlocked(res: import("express").Response) {
  if (!connection().control) return directoryUnavailable(res);
  for (const table of ["staff", "tenants", "audit"]) {
    const record = await database().collection(table).findOne({}, {
      projection: {_id: 1}, maxTimeMS: 3000,
    });
    if (record) return directoryUnavailable(res);
  }
  return res.set("Cache-Control", "no-store").status(409).json({
    code: "BM_SETUP_REQUIRED",
    error: "The OGD owner must create the first BM workspace before private sign-in.",
  });
}

// Readiness checks directory health. A suspended business still has a working
// directory. Login checks access after authentication, even for a single tenant.
export async function nativeStaffAvailable() {
  if (!connection().control) return false;
  const match = await database().collection("staff").aggregate([
    {$match:{disabled:{$ne:true},agency:{$ne:true},tenant_id:{$type:"string"},
      email:{$type:"string"},password:{$type:"string",$ne:""}}},
    {$project:{tenant_id:1}},
    {$lookup:{from:"tenants",localField:"tenant_id",foreignField:"id",
      pipeline:[{$match:{status:{$in:["active","suspended"]}}},{$project:{_id:1}}],as:"business"}},
    {$match:{"business.0":{$exists:true}}},
    {$limit:1},
    {$project:{_id:1}}
  ],{maxTimeMS:3000}).toArray();
  return match.length > 0;
}

export const nativeControl: RequestHandler = (req,res,next) => {
  if (req.get("X-BM-Client") !== "native") return next();
  if (process.env.NODE_ENV !== "production" && !process.env.BM_CONTROL_URI && !process.env.BM_CONTROL_DB)
    return next(); // local UI fixture
  if (!process.env.BM_CONTROL_URI || !process.env.BM_CONTROL_DB) return directoryUnavailable(res);
  if (!/^\/(?:login|logout|auth|native|data|action|studio|team|security|register|settings|lots|passlist|tokens|verify-ticket|loyalty|barcode)(?:\/|$)/.test(req.path))
    return res.status(404).json({error:"Unavailable in the private workspace"});
  const mode = req.get("X-BM-Edition");
  if (mode && mode !== "local" && mode !== "cloud")
    return res.status(400).json({error:"Unknown workspace edition"});
  if (mode === "local" && !/^\/(?:login|logout|security(?:\/(?:enroll|verify|password|revoke))?|native\/(?:ready|manifest|resume|auth\/(?:forgot|reset)|(?:packages|resources)\/[a-z]{1,24}))$/.test(req.path))
    return res.status(403).json({error:"Use device storage for this workspace"});
  try {
    return withControl(next);
  } catch {
    // Invalid connection strings can include credentials in parser errors.
    return directoryUnavailable(res);
  }
};

// Credentials go only to the owner-specified Apps Script HTTPS origin. Never
// forward the POST body to a redirect target, or return the connector key.
export async function call(pair: Pair, tenant: string, name: string, args: object = {}) {
  const id = randomUUID();
  const body = JSON.stringify({jsonrpc:"2.0",id,method:"tools/call",
    params:{name,arguments:{tenant,...args},_meta:{key:pair.key}}});
  if (Buffer.byteLength(body)>8*1024*1024) throw new SyncFailure();
  const signal = AbortSignal.timeout(17000);
  try {
    let response = await fetch(address.parse(pair.url), {
      method:"POST",redirect:"manual",signal,headers:{"Content-Type":"application/json"}, body,
    });
    if ([302,303].includes(response.status)) {
      const dest = new URL(response.headers.get("location") || "");
      if (dest.origin !== "https://script.googleusercontent.com" || dest.username || dest.password) throw Error();
      response = await fetch(dest,{redirect:"error",signal});
    }
    if (!response.ok || !response.body) throw Error();
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      if ((bytes += part.value.length) > 10*1024*1024) {await reader.cancel(); throw Error();}
      chunks.push(part.value);
    }
    const envelope = JSON.parse(Buffer.concat(chunks).toString());
    const result = envelope.result?.structuredContent;
    if (envelope.id !== id || envelope.error || result?.tenant !== tenant ||
        !Number.isSafeInteger(result.revision) || result.revision < 0) throw Error();
    return result;
  } catch {throw new SyncFailure();}
}

export async function openSheet(pair: Pair, tenant: string) {
  const snapshot = await call(pair,tenant,"workspace_read");
  let revision:number = snapshot.revision;
  // The sheet is owner-readable. Detect incomplete writes and edits outside
  // the role-checked workspace APIs before using any record as source data.
  const proof = (rev:number, payload:string) => JSON.stringify([tenant,rev,digest(payload)]);
  try {
    if (revision === 0 ? snapshot.payload !== "{}" :
        reveal(snapshot.stamp) !== proof(revision,snapshot.payload)) throw Error();
    const tables: Tables = JSON.parse(snapshot.payload);
    return new SheetStore(tenant,tables,async next => {
      const payload = JSON.stringify(next);
      const ack = await call(pair,tenant,"workspace_commit",{
        revision,payload,stamp:protect(proof(revision+1,payload)),
      });
      if (ack.revision !== revision + 1) throw new SyncFailure();
      revision++;
    });
  } catch {throw new SyncFailure();}
}
const unavailable = {error:"Workspace sync unavailable. Check pairing or retry after the other device finishes."};
export const pairSheet: RequestHandler = async (req,res) => {
  const {tenant:t,user:u} = res.locals;
  if (!connection().control || !billingOwner(u) || googleAllowance(t.plan,t.google_extras) === 0)
    throw Error("Permission denied");
  const pair = credentials.parse(req.body);
  const filter = {tenant_id:t.id};
  const bindings = database().collection("integrations");
  const previous = (await bindings.findOne(filter))?.nativeSheet;
  if (previous) throw Error("Workspace already paired. Contact the owner before migrating.");
  try {
    await call(pair,t.id,"workspace_pair");
    await openSheet(pair,t.id);
  } catch {return res.status(503).json(unavailable);}
  const encrypted = protect(JSON.stringify({tenant:t.id,pair}));
  await bindings.updateOne({...filter,nativeSheet:{$exists:false}},{$set:{nativeSheet:encrypted}},{upsert:true});
  res.json({ok:true});
};
export const nativeBusiness: RequestHandler = async (req,res,next) => {
  if (!connection().control || !/^\/(?:data|action|lots|native\/(?:quote|hsn|report-history|return-quote|document)|studio|register|passlist|tokens|verify-ticket|loyalty|barcode)(?:\/|$)/.test(req.path) ||
      req.path.toLowerCase() === "/action/staff") return next();
  const {tenant:t,user:u} = res.locals;
  if (edition(req) === "cloud") {
    try {
      const store = await openCloud(t.id);
      res.locals.sheetStore = true;
      return sheetScope.run(store,next);
    } catch {
      return res.status(503).json({error:"Cloud workspace unavailable. Keep local changes and retry."});
    }
  }
  const binding = (await database().collection("integrations").findOne({tenant_id:t.id}))?.nativeSheet;
  const enabled = googleAllowance(t.plan,t.google_extras) !== 0;
  if (!binding || !enabled) {
    if (req.path !== "/data" || !billingOwner(u))
      return res.status(409).json({error:enabled?"Ask the owner to pair a spreadsheet.":"Google Workspace plan required."});
    return sheetScope.run(new SheetStore(t.id,{},async ()=>{throw new SyncFailure();}),next);
  }
  try {
    const stored = JSON.parse(reveal(binding));
    if (stored.tenant !== t.id) throw Error();
    const store = await openSheet(credentials.parse(stored.pair), t.id);
    res.locals.sheetStore = true;
    return sheetScope.run(store,next);
  } catch {return res.status(503).json(unavailable);}
};
export const isSheetFailure = (err:unknown) => err instanceof SyncFailure;
