import "dotenv/config";
import { MongoClient } from "mongodb";
import { randomBytes } from "node:crypto";
import { readFile, stat, writeFile } from "node:fs/promises";
import { hashPassword } from "../server/passwords";
import { RecoveryError, recoveryPlan, installOwners } from "./recovery";
import { databaseReport } from "./database-report";

async function recover() {
  const {
    MONGODB_URI,
    MONGODB_DB,
    INITIAL_OWNER_ID,
    RECOVERY_ROSTER,
    OWNER_FILE,
  } = process.env;
  if (!MONGODB_URI || !MONGODB_DB || !INITIAL_OWNER_ID || !RECOVERY_ROSTER)
    throw new RecoveryError(
      "Set the database, original owner ID and private roster",
    );
  const info = await stat(RECOVERY_ROSTER);
  if (!info.isFile() || info.mode & 0o077)
    throw new RecoveryError("Recovery roster must be private");
  const input: unknown = JSON.parse(await readFile(RECOVERY_ROSTER, "utf8"));
  const client = new MongoClient(MONGODB_URI);
  try {
    const db = client.db(MONGODB_DB);
    const owners = await recoveryPlan(db, INITIAL_OWNER_ID, input);
    console.log("Verified owner roster size", owners.length);
    if (process.argv.slice(2).join(" ") !== "--apply") {
      console.log("Read-only rehearsal. No credentials issued.");
      return;
    }
    if (!OWNER_FILE) throw new RecoveryError("Specify a private output file");
    const report = await databaseReport(db);
    if (!report.replica || !report.verified || report.missingIndexes.length)
      throw new RecoveryError("Review database preflight before applying");
    const credentials = owners.map(({ tenant_id, email }) => ({
      tenant_id,
      email,
      password: randomBytes(36).toString("base64url"),
    }));
    const hashes = [];
    for (const row of credentials)
      hashes.push(await hashPassword(row.password));
    // Save first so a filesystem error can never strand the new accounts.
    await writeFile(OWNER_FILE, JSON.stringify(credentials, null, 2), {
      flag: "wx",
      mode: 0o600,
    });
    await installOwners(db, INITIAL_OWNER_ID, input, hashes);
    console.log(
      "Owner accounts issued. Verify access before distributing individual credentials.",
    );
  } finally {
    await client.close();
  }
}
recover().catch((error: unknown) => {
  // Avoid printing names, file contents, driver documents or connection strings.
  console.error(
    error instanceof RecoveryError
      ? error.message
      : "Owner recovery failed. Check the preflight and private inputs.",
  );
  process.exitCode = 1;
});
