// Local-only native staging. No .env loading, external URI or production data.
import { randomBytes,randomUUID } from "node:crypto";
import { readFileSync,writeFileSync,existsSync,mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { isIP } from "node:net";
import { once } from "node:events";
import { hashPassword } from "../server/passwords";

const uri="mongodb://127.0.0.1:37481/?replicaSet=bmtest";
const password=process.env.BM_STAGE_PASSWORD;
if(!password || password.length<12)throw Error("Set BM_STAGE_PASSWORD to a temporary test password of 12 or more characters");
delete process.env.BM_STAGE_PASSWORD;
const simulation=process.argv.includes("--simulate-sheets");
const directory=simulation?"lenlu_bm_control_simtest":"lenlu_bm_control_localtest";
const dir=resolve(process.env.BM_STAGE_DIR || (simulation?"../local-bm-simulation":"../local-bm-stage"));
mkdirSync(dir,{recursive:true});
const secret=resolve(dir,"stage.secret");
if(!existsSync(secret))writeFileSync(secret,randomBytes(48).toString("hex"),{flag:"wx",mode:0o600});
Object.assign(process.env,{NODE_ENV:"test",MONGODB_TEST_URI:uri,BM_CONTROL_URI:uri,
  BM_CONTROL_DB:directory,EDGE_RUNTIME:"0",QR_SECRET:readFileSync(secret,"utf8"),
  PUBLIC_BASE_URL:"http://127.0.0.1:37128",ADMIN_EMAIL:"staging@example.invalid",ADMIN_PASSWORD:randomUUID()});
const {app}=await import("../server/index");
const {connection,withControl}=await import("../server/db");
const {initialize}=await import("../server/schema");
const control=withControl(()=>connection()),site=connection();
const db=control.db;
if(db.databaseName!==directory || (await db.admin().command({hello:1})).setName!=="bmtest")
  throw Error("Start an isolated local bmtest replica set");
await initialize(db,true);
const tenant="stage-shop";
const features={retail:true,events:true,commerce:true};
for(const name of ["Free","Starter","Growth","Professional","Enterprise","Custom"])
  await db.collection("plans").updateOne({name},{$setOnInsert:{features,limits:{staff:25,products:500,invoices:2000}}},{upsert:true});
await db.collection("tenants").updateOne({id:tenant},{$setOnInsert:{id:tenant,slug:tenant,name:"Lenlu Test Shop",
  status:"active",plan:"Starter",features,brand:{currency:"INR",primary:"#ffdc34",secondary:"#20221e"}}},{upsert:true});
for(const role of ["owner","cashier","floor"]){
  await db.collection("staff").updateOne({tenant_id:tenant,id:role},{$setOnInsert:{
    email:role+"@example.invalid",name:"Test "+role,role,agency:false,department:"all",
    native_setup:{next:"",deferred:true}},$set:{password:await hashPassword(password)}},{upsert:true});
}
await db.collection("sessions").deleteMany({tenant,kind:"staff"});
const bind=simulation?(await import("./stage-sheets")).simulateSheet(dir):undefined;
const server=app.listen(37128,"127.0.0.1");
server.on("connection",socket=>{if(!isIP(socket.remoteAddress||"")||socket.remoteAddress!=="127.0.0.1")socket.destroy();});
async function stop(){
  server.close();
  if(site.db.databaseName.startsWith("lenlu_test_"))await site.db.dropDatabase();
  await site.client.close();await control.client.close();
}
process.once("SIGINT",stop);
process.once("SIGTERM",stop);
await once(server,"listening");
if(bind){
  const existing=await db.collection("integrations").findOne({tenant_id:tenant,nativeSheet:{$exists:true}});
  if(!existing)await bind(password);
  console.log("SIMULATED Sheets only. Synthetic records stay on this PC.");
}
if(simulation&&process.env.BM_STAGE_CONSOLE==="pipe"){
  process.stdin.once("data",async()=>{
    process.stdin.pause();
    await stop();
    process.exit(0);
  });
}
console.log("Local test workspace ready on port 37128. Use owner, cashier or floor @example.invalid.");
