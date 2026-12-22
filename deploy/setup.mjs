import { randomBytes } from "node:crypto";
import { writeFile } from "node:fs/promises";

const url = new URL(process.argv[2] || "https://localhost");
if (url.protocol !== "https:" || url.href !== url.origin + "/")
  throw Error(
    "Enter only the HTTPS origin, for example https://billing.example.com",
  );

const secret = () => randomBytes(32).toString("hex");
const config = [
  "PUBLIC_BASE_URL=" + url.origin,
  "SETUP_TOKEN=" + randomBytes(24).toString("base64url"),
  "QR_SECRET=" + secret(),
  "POSTGRES_PASSWORD=" + secret(),
  "MONGO_ROOT_PASSWORD=" + secret(),
  "MONGO_PASSWORD=" + secret(),
];
try {
  await writeFile(".env", config.join("\n") + "\n", {
    flag: "wx",
    mode: 0o600,
  });
  console.log(
    "Saved .env. Keep a private backup and use SETUP_TOKEN at /owner.",
  );
} catch (error) {
  if (error.code !== "EEXIST") throw error;
  console.error(
    "Kept your existing .env. See the Docker instructions in README.md.",
  );
  process.exitCode = 1;
}
