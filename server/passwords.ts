import { randomBytes, timingSafeEqual, scrypt as derive } from "node:crypto";
import { promisify } from "node:util";
const scrypt = promisify(derive);
export async function hashPassword(p: string) {
  const s = randomBytes(16).toString("hex");
  return s + ":" + ((await scrypt(p, s, 64)) as Buffer).toString("hex");
}
export async function checkPassword(p: string, h: string) {
  const [s, k] = h.split(":");
  return timingSafeEqual(
    (await scrypt(p, s, 64)) as Buffer,
    Buffer.from(k, "hex"),
  );
}
