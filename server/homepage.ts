import express from "express";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { audit, query, transaction } from "./db";
import { storePoster } from "./listing";

const projection = "id title href position placement active mime version startsAt endsAt";
const destination = z.union([z.literal(""), z.string().url().max(1500).refine(value=>{
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch { return false; }
})]);
function visible(now = new Date()) {
  return {
    active:true, deleted_at:null,
    $and:[
      {$or:[{startsAt:null},{startsAt:{$lte:now}}]},
      {$or:[{endsAt:null},{endsAt:{$gt:now}}]},
    ],
  };
}
export async function homepage(publicOnly = true) {
  const [[content], promotions] = await Promise.all([
    query.find("homepage", { id: "home" }),
    query.find(
      "promotions",
      publicOnly ? visible() : { deleted_at: null },
      { position: 1, id: 1 },
      projection,
    ),
  ]);
  const page = content || {};
  if (publicOnly && !page.featured) return { content: page, promotions };
  const events = (await query.programme(true, true)).map(
    ({ slug, name, organizer }) => ({ slug, name, organizer }),
  );
  if (publicOnly) {
    // A withdrawn or expired organizer listing must disappear from the hero too.
    if (!events.some((e) => e.slug === page.featured)) delete page.featured;
    return { content: page, promotions };
  }
  return { content: page, promotions, events };
}
export const media = express.Router();
media.get("/:id", async (req, res) => {
  const [ad] = await query.find("promotions", {
    id: z.string().uuid().parse(req.params.id),
    ...visible(),
  });
  if (!ad) return res.sendStatus(404);
  const data = Buffer.from(ad.data, "base64");
  res.type(ad.mime).set("Accept-Ranges", "bytes").set("Cache-Control","private, no-store");
  const ranges = req.range(data.length);
  if (Array.isArray(ranges) && ranges.type === "bytes" && ranges.length === 1) {
    const { start, end } = ranges[0];
    return res
      .status(206)
      .set("Content-Range", "bytes " + start + "-" + end + "/" + data.length)
      .send(data.subarray(start, end + 1));
  }
  if (ranges === -1)
    return res
      .status(416)
      .set("Content-Range", "bytes */" + data.length)
      .end();
  res.send(data);
});
export const editor = express.Router();
editor.get("/homepage", async (_req, res) => res.json(await homepage(false)));
editor.post("/homepage", async (req, res) => {
  const input = z
    .object({
      title: z.string().trim().max(54),
      revision: z.number().int().nonnegative().optional(),
      notice: z.string().trim().max(150).optional(),
      noticeHref: destination.optional(),
      cta: z.string().trim().max(32).optional(),
      defaultService: z.enum(["retail","events","commerce"]).optional(),
      featured: z
        .string()
        .max(60)
        .regex(/^[a-z0-9-]*$/)
        .optional(),
      intro: z.string().trim().max(240),
      label: z.string().trim().max(60),
      accent: z.string().regex(/^#[0-9a-f]{6}$/i),
      hero: z
        .string()
        .max(950000)
        .regex(
          /^$|^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$|^\/media\/[0-9a-f-]{36}\.(png|jpg|webp)$/,
        ),
    })
    .parse(req.body);
  if (
    input.featured &&
    !(await query.programme(true, true)).some((e) => e.slug === input.featured)
  )
    throw Error("Choose a published event or use automatic selection");
  if (input.hero)
    input.hero = await storePoster(input.hero, req.app.locals.media);
  await transaction(null, async (q) => {
    const {revision,...content} = input;
    const [current] = await q.find("homepage",{id:"home"},{},"revision");
    if (revision !== undefined && revision !== (current?.revision || 0))
      throw Error("The homepage changed in another tab. Reload before saving.");
    await q.change("homepage", { id: "home" }, { $set: content, $inc:{revision:1} }, true);
    await audit(
      q,
      res.locals.tenant.id,
      res.locals.user.id,
      "homepage.edited",
      "home",
    );
  });
  res.json({ ok: true });
});
editor.post(
  "/promotions",
  express.json({ limit: "12mb" }),
  async (req, res) => {
    const v = z
      .object({
        id: z.string().uuid().optional(),
        version: z.number().int().nonnegative().default(0),
        title: z.string().trim().min(1).max(140),
        placement: z.enum(["top", "programme", "bottom"]),
        position: z.number().int().min(0).max(9999),
        href: destination,
        startsAt: z.string().datetime().nullable().optional(),
        endsAt: z.string().datetime().nullable().optional(),
        active: z.boolean(),
        remove: z.boolean().optional(),
        upload: z.string().optional(),
      })
      .parse(req.body);
    const { id = randomUUID(), version, remove, upload, ...fields } = v;
    const update: Record<string, unknown> = { ...fields };
    // Older editors can toggle active without overwriting a saved schedule.
    if (fields.startsAt !== undefined || fields.endsAt !== undefined) {
      if (fields.startsAt === undefined || fields.endsAt === undefined)
        throw Error("Submit both schedule fields. Use a blank date for no limit.");
      const starts = fields.startsAt ? new Date(fields.startsAt) : null;
      const ends = fields.endsAt ? new Date(fields.endsAt) : null;
      if (starts && ends && starts >= ends)
        throw Error("Choose an end time after the start time");
      update.startsAt = starts;
      update.endsAt = ends;
    }
    if (remove)
      Object.assign(update, {
        active: false,
        deleted_at: new Date(),
        data: "",
      });
    else if (upload) {
      const parts =
        /^data:(image\/(?:jpeg|webp|png)|video\/(?:mp4|webm));base64,([A-Za-z0-9+/]+=*)$/.exec(
          upload,
        );
      if (!parts) throw Error("Choose a JPEG, PNG, WebP, MP4 or WebM");
      const [, mime, data] = parts,
        bytes = Buffer.from(data, "base64");
      if (bytes.length > 8 * 1024 * 1024 || bytes.length < 16)
        throw Error("Invalid media size");
      if (mime.startsWith("image/")) await storePoster(upload);
      else if (
        mime === "video/mp4"
          ? bytes.subarray(4, 8).toString() !== "ftyp"
          : bytes.subarray(0, 4).toString("hex") !== "1a45dfa3"
      )
        throw Error("Invalid video");
      Object.assign(update, { mime, data });
    }
    await transaction(null, async (q) => {
      if (v.id) {
        if (
          !(
            await q.change(
              "promotions",
              { id, version, deleted_at: null },
              { $set: update, $inc: { version: 1 } },
            )
          ).length
        )
          throw Error("Refresh to see the latest promotion");
      } else {
        if (!upload || remove) throw Error("Upload a banner or video");
        await q.insert("promotions", { id, ...update, version: 1 });
      }
      await audit(
        q,
        res.locals.tenant.id,
        res.locals.user.id,
        remove ? "promotion.deleted" : "promotion.saved",
        id,
      );
    });
    res.json({ id });
  },
);
