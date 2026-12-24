import { Router, type Request, type Response } from "express";
import { createHmac, timingSafeEqual } from "node:crypto";
import nodemailer from "nodemailer";
import { z } from "zod";
import { database, query, transaction, audit } from "./db";
import { checkPassword, digest, protect, reveal } from "./crypto";
import { limited } from "./security";
import { configFor } from "./provider-config";
import { deliveryState } from "./dispatch";
import { fileFor } from "./integrations";

export const delivery = Router();
delivery.use((_, res, next) => {
  const u = res.locals.user;
  if (
    u.role !== "owner" ||
    u.support ||
    (u.department || "all") !== "all" ||
    u.event_id
  )
    throw Error("Permission denied");
  next();
});
const id = z.string().regex(/^\d{5,25}$/);
const secret = z
  .string()
  .min(12)
  .max(3000)
  .regex(/^[!-~]+$/);
const settings = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("WhatsApp"),
      phone: id,
      business: id,
      token: secret,
      template: z
        .string()
        .regex(/^[a-z0-9_]{1,160}$/)
        .optional(),
      language: z
        .string()
        .regex(/^[a-z]{2,3}(_[A-Z]{2})?$/)
        .optional(),
      appSecret: secret.optional(),
      verify: secret.optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("Email"),
      host: z.enum(["smtp.gmail.com", "smtp.zoho.in", "smtp.zoho.com"]),
      address: z.string().email().max(240),
      appPassword: secret,
    })
    .strict(),
]);
type Keys = Record<string, string | undefined>;
async function meta(path: string, token: string) {
  const r = await fetch("https://graph.facebook.com/v22.0/" + path, {
    headers: { Authorization: "Bearer " + token },
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  });
  if (!r.ok) throw Error();
  return (await r.json()) as any;
}
async function verify(kind: string, keys: Keys) {
  if (kind === "Email") {
    if (
      !keys.SMTP_URL ||
      !keys.MAIL_FROM ||
      !keys.SMTP_URL.startsWith("smtps://")
    )
      throw Error("Configure an SMTPS sender first.");
    try {
      const transport = nodemailer.createTransport(keys.SMTP_URL);
      try {
        await transport.verify();
      } finally {
        transport.close();
      }
      return "SMTPS login verified. No mail sent.";
    } catch {
      throw Error(
        "Could not verify SMTPS. Check app password and sender permissions.",
      );
    }
  }
  if (!keys.WA_PHONE_ID || !keys.WA_TOKEN)
    throw Error("Configure WhatsApp Business first.");
  const token = keys.WA_TOKEN,
    phone = keys.WA_PHONE_ID;
  try {
    const data = await meta(phone + "?fields=id,verified_name", token);
    if (data.id !== phone) throw Error();
    if (keys.WA_BUSINESS) {
      const phones = await meta(
        keys.WA_BUSINESS + "/phone_numbers?fields=id&limit=100",
        token,
      );
      if (!phones.data?.some((p: any) => p.id === phone)) throw Error();
    }
  } catch {
    throw Error(
      "Check the Meta business account, phone number ID, token and permissions.",
    );
  }
  if (keys.WA_TEMPLATE) {
    try {
      const list = await meta(
        keys.WA_BUSINESS +
          "/message_templates?name=" +
          encodeURIComponent(keys.WA_TEMPLATE) +
          "&fields=name,status,language,components",
        token,
      );
      const match = list.data?.find(
        (t: any) =>
          t.name === keys.WA_TEMPLATE &&
          t.status === "APPROVED" &&
          t.language === keys.WA_LANGUAGE,
      );
      const body = match?.components?.find((v: any) => v.type === "BODY")?.text;
      if (
        !match?.components?.some(
          (v: any) => v.type === "HEADER" && v.format === "DOCUMENT",
        ) ||
        !body?.includes("{{1}}") ||
        body.replace("{{1}}", "").includes("{{") ||
        match.components.some((v: any) => v.type === "BUTTONS")
      )
        throw Error();
    } catch {
      throw Error(
        "Choose an approved document template with one body field {{1}}, no buttons and the matching language.",
      );
    }
  }
  return "WhatsApp Business verified. No message sent.";
}

delivery.get("/", async (req, res) => {
  const t = res.locals.tenant.id,
    keys = await configFor(t);
  const page = z.coerce
    .number()
    .int()
    .min(0)
    .max(10000)
    .default(0)
    .parse(req.query.page);
  const rows = await database()
    .collection("outbox")
    .find(
      {
        tenant_id: t,
        kind: { $in: ["Email", "WhatsApp"] },
        "payload.filename": { $exists: true },
      },
      {
        projection: {
          _id: 0,
          id: 1,
          kind: 1,
          state: 1,
          providerStatus: 1,
          attempts: 1,
          created_at: 1,
          sent_at: 1,
          problem: 1,
          "payload.subject": 1,
          "payload.to": 1,
          "payload.message": 1,
          "payload.filename": 1,
        },
      },
    )
    .sort({ created_at: -1, _id: -1 })
    .skip(page * 25)
    .limit(26)
    .toArray();
  res.json({
    phone: keys.WA_PHONE_ID,
    business: keys.WA_BUSINESS,
    template: keys.WA_TEMPLATE,
    language: keys.WA_LANGUAGE,
    webhook: !!(keys.WA_APP_SECRET && keys.WA_VERIFY_HASH),
    smtp: !!keys.SMTP_URL,
    google: keys.GOOGLE_MAIL === "1",
    sender: keys.MAIL_FROM,
    more: rows.length > 25,
    rows: rows.slice(0, 25),
  });
});
delivery.post("/connect", async (req, res) => {
  const { tenant: t, user: u } = res.locals;
  const a = z
    .object({
      action: z.enum(["check", "save"]),
      kind: z.enum(["Email", "WhatsApp"]),
      password: z.string().min(1).max(128),
      settings: settings.optional(),
    })
    .strict()
    .parse(req.body);
  if (await limited("delivery/" + t.id, 12))
    throw Error("Please wait 15 minutes before trying again.");
  const [who] = await query.find("staff", { tenant_id: t.id, id: u.id });
  if (!who || !(await checkPassword(a.password, who.password)))
    throw Error("Check your password");
  if (a.action === "check")
    return res.json({ message: await verify(a.kind, await configFor(t.id)) });
  const s = a.settings;
  if (!s || s.kind !== a.kind) throw Error("Check provider details");
  let keys: Keys;
  if (s.kind === "WhatsApp") {
    if (Boolean(s.verify) !== Boolean(s.appSecret))
      throw Error("Provide both webhook credentials or leave both empty.");
    keys = {
      WA_BUSINESS: s.business,
      WA_PHONE_ID: s.phone,
      WA_TOKEN: s.token,
      WA_LANGUAGE: s.template ? s.language || "en_US" : "",
      WA_TEMPLATE: s.template || "",
      WA_APP_SECRET: s.appSecret || "",
      WA_VERIFY_HASH: s.verify ? digest(s.verify) : "",
    };
  } else {
    const url = new URL("smtps://" + s.host + ":465");
    url.username = s.address;
    url.password = s.appPassword;
    keys = { SMTP_URL: url.href, MAIL_FROM: s.address };
  }
  const message = await verify(a.kind, keys);
  await transaction(t.id, async (q) => {
    const [previous] = await q.find("integrations");
    const data = previous?.encrypted
      ? JSON.parse(reveal(previous.encrypted))
      : { tenant: t.id, keys: {} };
    if (data.tenant !== t.id) throw Error("Check provider settings");
    const encrypted = protect(
      JSON.stringify({ tenant: t.id, keys: { ...data.keys, ...keys } }),
    );
    await q.change("integrations", {}, { $set: { encrypted } }, true);
    await audit(q, t.id, u.id, "delivery.settings", a.kind);
  });
  res.json({ message: message + " Settings saved." });
});
delivery.post("/retry", async (req, res) => {
  const { tenant: t, user: u } = res.locals;
  const { id } = z
    .object({ id: z.string().uuid(), confirmed: z.literal(true) })
    .strict()
    .parse(req.body);
  if (await limited("deliveryRetry/" + t.id, 60))
    throw Error("Try again later");
  const filter = { id, state: "failed", kind: { $in: ["Email", "WhatsApp"] } };
  const [r] = await query.find("outbox", { tenant_id: t.id, ...filter });
  if (!r || !r.payload.to || !r.payload.filename || !(await fileFor(r)))
    throw Error("This delivery is unavailable or has already been retried.");
  await transaction(t.id, async (q) => {
    const state = await deliveryState(q, t.id, r.kind);
    const [changed] = await q.change(
      "outbox",
      { ...filter, "payload.to": r.payload.to },
      {
        $set: {
          state,
          attempts: 0,
          next_attempt: new Date(),
          updated_at: new Date(),
        },
        $inc: { retries: 1 },
        $unset: {
          problem: "",
          providerStatus: "",
          providerId: "",
          lease: "",
          leaseUntil: "",
          googleSender: "",
          googleTried: "",
          sent_at: "",
        },
      },
    );
    if (!changed) throw Error("Already retried");
    await audit(q, t.id, u.id, "delivery.retry", id);
  });
  res.json({ ok: true });
});

// Only signed delivery receipts for this business and its configured number.
export async function whatsappWebhook(req: Request, res: Response) {
  const tenant_id = String(req.params.tenant);
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(tenant_id)) return res.sendStatus(404);
  const keys = await configFor(tenant_id);
  if (!keys.WA_APP_SECRET || !keys.WA_VERIFY_HASH) return res.sendStatus(404);
  if (req.method === "GET") {
    const challenge = req.query["hub.challenge"],
      token = req.query["hub.verify_token"];
    if (
      req.query["hub.mode"] !== "subscribe" ||
      typeof challenge !== "string" ||
      !/^\d{1,64}$/.test(challenge) ||
      typeof token !== "string" ||
      digest(token) !== keys.WA_VERIFY_HASH
    )
      return res.sendStatus(403);
    return res.type("text").send(challenge);
  }
  const sig = req.get("x-hub-signature-256") || "";
  if (
    !Buffer.isBuffer(req.body) ||
    !/^sha256=[a-f0-9]{64}$/.test(sig) ||
    !timingSafeEqual(
      Buffer.from(sig.slice(7), "hex"),
      createHmac("sha256", keys.WA_APP_SECRET).update(req.body).digest(),
    )
  )
    return res.sendStatus(403);
  const input = JSON.parse(req.body.toString("utf8"));
  if (input.object !== "whatsapp_business_account") return res.sendStatus(400);
  for (const entry of input.entry || []) {
    if (entry.id !== keys.WA_BUSINESS) continue;
    for (const change of entry.changes || []) {
      const v = change.value;
      if (v?.metadata?.phone_number_id !== keys.WA_PHONE_ID) continue;
      for (const s of v.statuses || []) {
        if (
          typeof s.id !== "string" ||
          !s.id ||
          !["sent", "delivered", "read", "failed"].includes(s.status)
        )
          continue;
        const previous =
          s.status === "read" ? [null, "sent", "delivered"] : [null, "sent"];
        await query.change(
          "outbox",
          {
            tenant_id,
            kind: "WhatsApp",
            state: "sent",
            providerId: s.id,
            providerStatus: { $in: previous },
          },
          {
            $set: {
              providerStatus: s.status,
              ...(s.status === "failed"
                ? {
                    state: "failed",
                    problem:
                      "WhatsApp could not deliver. Check recipient and template.",
                  }
                : {}),
            },
          },
        );
      }
    }
  }
  return res.sendStatus(200);
}
