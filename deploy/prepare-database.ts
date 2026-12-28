import "dotenv/config";
import { MongoClient } from "mongodb";
import { prepareDatabase } from "../server/installation";

// Explicit, administrator-only provisioning of a new installation. Never
// run this automatically during a build, deployment or readiness probe.
const { MONGODB_URI, MONGODB_DB, INITIAL_OWNER_ID } = process.env;
if (!MONGODB_URI || !INITIAL_OWNER_ID)
  throw Error("Set MONGODB_URI and INITIAL_OWNER_ID for a new installation");
const client = new MongoClient(MONGODB_URI);
try {
  await prepareDatabase(client.db(MONGODB_DB || "lenlu_bm"), INITIAL_OWNER_ID);
} finally {
  await client.close();
}
