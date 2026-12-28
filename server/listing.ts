import { randomUUID } from "node:crypto";
import { z } from "zod";

// Creation and later edits share exactly the same limits and URL namespace.
export const pageFields = z.object({
  sales: z.object({
    opens: z.string().datetime().nullable(),
    closes: z.string().datetime().nullable(),
    limit: z.number().int().min(1).max(20),
  }).strict().optional(),
  info: z.object({
    agenda: z.string().trim().max(2400),
    access: z.string().trim().max(1200),
    refunds: z.string().trim().max(1200),
    contact: z.union([z.literal(""),z.string().trim().email().max(250)]),
  }).strict().optional(),
  theme: z.enum(["classic", "ocean", "orchid", "forest"]).optional(),
  category: z.string().trim().min(1).max(160),
  description: z.string().max(2400),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .min(3)
    .max(60)
    .regex(
      /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
      "Use letters, digits and single hyphens",
    )
    .optional(),
  banner: z
    .string()
    .max(950000)
    .regex(
      /^$|^\/media\/[0-9a-f-]{36}\.(png|webp|jpg)$|^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/,
    )
    .optional(),
  cover: z
    .string()
    .max(950000)
    .refine(
      (v) =>
        ["hall", "market", "design", "music"].includes(v) ||
        /^\/media\/[0-9a-f-]{36}\.(png|webp|jpg)$/.test(v) ||
        /^https:\/\//.test(v) ||
        /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(v),
      "Invalid event poster",
    ),
});

export async function storePoster(
  cover: string,
  bucket?: {
    put: (key: string, data: Buffer, options: object) => Promise<unknown>;
  },
) {
  if (!cover.startsWith("data:")) return cover;
  const [header, body] = cover.split(",");
  const bytes = Buffer.from(body, "base64");
  const kind =
    bytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a"
      ? "png"
      : bytes.subarray(0, 3).toString("hex") === "ffd8ff"
        ? "jpeg"
        : bytes.subarray(0, 4).toString() === "RIFF" &&
            bytes.subarray(8, 12).toString() === "WEBP"
          ? "webp"
          : null;
  if (
    !kind ||
    header !== "data:image/" + kind + ";base64" ||
    bytes.length > 665600 ||
    bytes.length < 16
  )
    throw Error("Select a valid PNG, JPEG or WebP under 650 KB");
  if (!bucket) return cover;
  const key = randomUUID() + "." + (kind === "jpeg" ? "jpg" : kind);
  await bucket.put(key, bytes, {
    httpMetadata: { contentType: "image/" + kind },
  });
  return "/media/" + key;
}
