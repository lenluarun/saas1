import { Router } from "express";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { audit, transaction } from "./db";

export function agreements() {
  const r = Router();
  r.use((_req, res, next) => {
    const { user } = res.locals;
    if (
      user.role !== "owner" ||
      user.support ||
      (user.department || "all") !== "all"
    )
      return res.status(403).json({ error: "Owner access required" });
    next();
  });
  const fields =
    "id title state version author created_at updated_at accepted_at hasPdf";
  r.get("/", async (_req, res) => {
    const { tenant, platformActor } = res.locals;
    res.json(
      await transaction(tenant.id, (q) =>
        q.find(
          "agreements",
          {
            state: { $ne: "deleted" },
            $or: [
              { state: { $ne: "draft" } },
              { author: platformActor ? "platform" : "organizer" },
            ],
          },
          { updated_at: -1 },
          fields,
        ),
      ),
    );
  });
  r.get("/:id", async (req, res) => {
    const { tenant, platformActor } = res.locals;
    const [row] = await transaction(tenant.id, (q) =>
      q.find("agreements", {
        id: z.string().uuid().parse(req.params.id),
        state: { $ne: "deleted" },
      }),
    );
    if (
      !row ||
      (row.state === "draft" &&
        row.author !== (platformActor ? "platform" : "organizer"))
    )
      return res.sendStatus(404);
    if (req.query.pdf === "1") {
      if (!row.pdf) return res.sendStatus(404);
      return res
        .attachment("agreement-" + row.id + ".pdf")
        .type("application/pdf")
        .send(Buffer.from(row.pdf, "base64"));
    }
    const { pdf, history, ...details } = row;
    const party = platformActor ? "platform" : "organizer";
    res.json({
      ...details,
      history: (history || []).filter(
        (entry: any) => entry.state !== "draft" || row.author === party,
      ),
    });
  });
  r.post("/", async (req, res) => {
    const { tenant, user, platformActor } = res.locals;
    const actor = platformActor ? "platform" : "organizer";
    const v = z
      .object({
        id: z.string().uuid().optional(),
        version: z.number().int().nonnegative(),
        action: z.enum(["save", "share", "accept", "archive", "delete", "request", "revise"]),
        reason: z.string().trim().min(3).max(1200).optional(),
        title: z.string().trim().min(1).max(160).optional(),
        text: z.string().trim().max(30000).optional(),
        pdf: z
          .string()
          .max(1450000)
          .regex(/^[A-Za-z0-9+/]+=*$/)
          .nullable()
          .optional(),
      })
      .parse(req.body);
    if (v.pdf) {
      const bytes = Buffer.from(v.pdf, "base64");
      if (
        bytes.length > 1048576 ||
        bytes.subarray(0, 5).toString() !== "%PDF-" ||
        !bytes.subarray(-1024).includes("%%EOF")
      )
        throw Error("Choose a PDF up to 1 MB");
    }
    const id = v.id || randomUUID();
    const revision = randomUUID();
    await transaction(tenant.id, async (q) => {
      const [prev] = await q.find("agreements", { id, version: v.version });
      if (v.id && !prev) throw Error("Refresh to see the latest version");
      const now = new Date();
      const change: Record<string, unknown> = { updated_at: now };
      if (v.action === "save") {
        if (prev && (prev.author !== actor || prev.state !== "draft"))
          throw Error("Only your draft can be edited");
        const pdf = v.pdf === undefined ? prev?.pdf : v.pdf;
        if (!v.title || (!v.text && !pdf))
          throw Error("Add a title and terms or a PDF");
        Object.assign(change, {
          title: v.title,
          text: v.text || "",
          pdf: pdf || null,
          hasPdf: !!pdf,
          state: "draft",
          author: actor,
        });
      } else {
        if (!prev || prev.state === "deleted" || prev.state === "archived")
          throw Error("Agreement unavailable");
        if (v.action === "request") {
          if (prev.author === actor || prev.state !== "shared" || !v.reason)
            throw Error("The receiving party must explain the requested changes");
          Object.assign(change, { state: "revision_requested", feedback: v.reason });
        } else if (v.action === "revise") {
          if (prev.author !== actor || prev.state !== "revision_requested")
            throw Error("Only the original author can prepare the revision");
          change.state = "archived";
          await q.insert("agreements", {
            tenant_id: tenant.id, id: revision, replaces: id,
            created_at: now, updated_at: now, version: 1, state: "draft",
            author: actor, title: prev.title, text: prev.text, pdf: prev.pdf || null,
            hasPdf: !!prev.pdf, requestedChanges: prev.feedback,
            history: [{ version: 1, state: "draft", party: actor, at: now }],
          });
          await audit(q, tenant.id, user.id, "agreement.draft", revision);
        } else if (v.action === "accept") {
          if (prev.author === actor || prev.state !== "shared")
            throw Error("Only the other party can accept");
          Object.assign(change, {
            state: "accepted",
            accepted_at: now,
            accepted_by: user.id,
          });
        } else if (v.action === "archive") {
          if (
            prev.state === "draft" ||
            (!platformActor && prev.author !== actor)
          )
            throw Error("Permission denied");
          change.state = "archived";
        } else {
          if (prev.state !== "draft" || prev.author !== actor)
            throw Error("Permission denied");
          if (v.action === "delete")
            Object.assign(change, {
              state: "deleted",
              text: "",
              pdf: null,
              hasPdf: false,
            });
          else change.state = "shared";
        }
      }
      // Preserve the state transitions separately from private text and PDFs.
      // No past agreement content or credentials are exposed to the other party.
      change.history = [
        ...(prev?.history || []),
        { version: v.version + 1, state: change.state, party: actor, at: now },
      ];
      if (prev)
        await q.change(
          "agreements",
          { id, version: v.version },
          { $set: change, $inc: { version: 1 } },
        );
      else
        await q.insert("agreements", {
          tenant_id: tenant.id,
          id,
          created_at: now,
          version: 1,
          ...change,
        });
      await audit(q, tenant.id, user.id, "agreement." + v.action, id);
    });
    res.json({ id: v.action === "revise" ? revision : id });
  });
  return r;
}
