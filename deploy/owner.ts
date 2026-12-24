import "dotenv/config";
import { randomBytes } from "node:crypto";
import { writeFile, chmod } from "node:fs/promises";
import { connection, query, transaction, audit } from "../server/db";
import { createTenant } from "../server/seed";
const { client, db } = connection();
const email = process.env.OWNER_EMAIL?.toLowerCase(),
  name = process.env.OWNER_NAME,
  username = process.env.OWNER_USERNAME;
const output = process.env.OWNER_FILE;
try {
  if (
    !email ||
    !username ||
    !name ||
    !output ||
    !process.env.PUBLIC_BASE_URL?.startsWith("https://")
  )
    throw Error("Missing private owner settings");
  if (!(await db.collection("migration").findOne({ state: "verified" })))
    throw Error("Complete migration verification first");
  if (
    (
      await query.find("staff", {
        $or: [{ agency: true }, { email }, { username }],
      })
    ).length
  )
    throw Error(
      "An owner or account already exists. Review it before proceeding.",
    );
  const password = randomBytes(36).toString("base64url");
  const url = new URL("/owner", process.env.PUBLIC_BASE_URL);
  await writeFile(
    output,
    [
      "Lenlu BM",
      "Lenlu Groups",
      name,
      email,
      username,
      "SUPER_ADMIN",
      url.href,
      password,
    ].join("\n"),
    { mode: 0o600, flag: "wx" },
  );
  await chmod(output, 0o600);
  await transaction(null, async (q) => {
    await createTenant(
      q,
      "platform",
      "Lenlu Groups",
      "lenlu-groups",
      name,
      email,
      password,
      true,
    );
    await q.change(
      "staff",
      { tenant_id: "platform", id: "owner" },
      { $set: { username } },
    );
    await audit(q, "platform", "owner", "platform.initialized", "platform");
  });
  console.log(
    "Owner initialized. Verify sign-in separately before releasing the private file.",
  );
} finally {
  await client.close();
}
