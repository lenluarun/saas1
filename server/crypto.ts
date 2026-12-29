import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  createHash,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { dataDir } from "./db";
async function secret() {
  if (process.env.QR_SECRET) {
    if (Buffer.byteLength(process.env.QR_SECRET) < 32)
      throw Error("QR_SECRET needs at least 32 bytes");
    return process.env.QR_SECRET;
  }
  if (process.env.NODE_ENV === "production")
    throw Error("Configure QR_SECRET for production");
  await mkdir(dataDir, { recursive: true });
  const f = path.join(dataDir, "secret");
  try {
    return await readFile(f, "utf8");
  } catch {
    const k = randomBytes(48).toString("hex");
    try {
      await writeFile(f, k, { flag: "wx", mode: 0o600 });
      return k;
    } catch {
      return readFile(f, "utf8");
    }
  }
}
const master = await secret();
const key = (purpose: string) =>
  createHmac("sha256", master).update(purpose).digest();
// Only delivered over the authenticated native session. Domain separation
// keeps this device journal key independent of ticket and receipt secrets.
export const journalKey = (tenant: string, actor: string, edition?: string) =>
  key("native-journal/v1/" + JSON.stringify(edition ? [tenant, actor, edition] : [tenant, actor])).toString("hex");
export const resetCodeHash = (email: string, code: string) =>
  createHmac("sha256", key("native-reset/v1")).update(JSON.stringify([email, code])).digest("hex");
export const digest = (s: string) =>
  createHash("sha256").update(s).digest("hex");
export type Pass = {
  t: string;
  id: string;
  p: "entry" | "receipt" | "order" | "loyalty" | "bill";
  exp: number;
};
export function seal(value: Pass) {
  const iv = randomBytes(12),
    c = createCipheriv("aes-256-gcm", key("encryption/v1"), iv);
  const data = Buffer.concat([
    c.update(Buffer.from(JSON.stringify(value), "utf8")),
    c.final(),
  ]);
  const body = Buffer.concat([iv, c.getAuthTag(), data]).toString("base64url");
  return (
    "tm1." +
    body +
    "." +
    createHmac("sha256", key("signature/v1")).update(body).digest("base64url")
  );
}
export function open(token: string, p: Pass["p"]): Pass {
  try {
    const [v, body, s, ...extra] = token.split(".");
    const mac = createHmac("sha256", key("signature/v1")).update(body).digest();
    const got = Buffer.from(s, "base64url");
    if (
      v !== "tm1" ||
      extra.length ||
      got.length !== mac.length ||
      !timingSafeEqual(got, mac)
    )
      throw Error();
    const b = Buffer.from(body, "base64url"),
      c = createDecipheriv(
        "aes-256-gcm",
        key("encryption/v1"),
        b.subarray(0, 12),
      );
    c.setAuthTag(b.subarray(12, 28));
    const value = JSON.parse(
      Buffer.concat([c.update(b.subarray(28)), c.final()]).toString(),
    );
    if (value.p !== p || !value.t || !value.id || !(value.exp > Date.now()))
      throw Error();
    return value;
  } catch {
    throw Error("Invalid or expired code");
  }
}
export { checkPassword, hashPassword } from "./passwords";
export function protect(value: string) {
  const iv = randomBytes(12),
    cipher = createCipheriv("aes-256-gcm", key("account/v1"), iv);
  const data = Buffer.concat([
    cipher.update(Buffer.from(value, "utf8")),
    cipher.final(),
  ]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64url");
}
export function reveal(value: string) {
  const b = Buffer.from(value, "base64url"),
    cipher = createDecipheriv(
      "aes-256-gcm",
      key("account/v1"),
      b.subarray(0, 12),
    );
  cipher.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([
    cipher.update(b.subarray(28)),
    cipher.final(),
  ]).toString();
}
