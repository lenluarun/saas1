import "dotenv/config";
import { MongoClient } from "mongodb";
import { databaseFailure } from "../server/installation";
import { databaseReport } from "./database-report";

let client: MongoClient | undefined;
try {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("Set MONGODB_URI");
  client = new MongoClient(uri, {
    appName: "lenlu-bm-readiness",
    serverSelectionTimeoutMS: 8000,
  });
  const report = await databaseReport(
    client.db(process.env.MONGODB_DB || "lenlu_bm"),
  );
  console.log(JSON.stringify(report, null, 2));
  if (!report.ready) process.exitCode = 1;
} catch (error) {
  console.error(
    JSON.stringify({
      ready: false,
      reason: process.env.MONGODB_URI ? databaseFailure(error) : "missing_uri",
    }),
  );
  process.exitCode = 1;
} finally {
  await client?.close();
}
