import { platformOwner } from "./installation";
import { Router, type Response } from "express";
import { randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import { audit, connection, query, transaction } from "./db";
import { ip, limited } from "./security";
import { digest, hashPassword } from "./crypto";
import { allow } from "./operations";
import { createTenant } from "./seed";
import { installCatalog } from "./catalog";
import { sessions } from "./sessions";

const name = z.string().trim().min(1).max(80);
const email = z.string().trim().email().max(250).toLowerCase();
const credentials = z.object({
  owner: name,
  email,
  password: z.string().min(12).max(128),
});
const business = credentials.extend({
  name,
  starter: z.boolean().default(false),
});

export function enrollment(login: (res: Response, row: any) => Promise<void>) {
  const routes = Router();
  routes.post(["/signup", "/native/join"], async (req, res) => {
    const privateJoin = req.path.toLowerCase().startsWith("/native/");
    // A private invitation can only create a staff record in the OGD directory.
    // Never register a business, fall back to the website, or issue a site cookie.
    if (privateJoin !== connection().control ||
        (privateJoin && (req.get("X-BM-Client") !== "native" || !req.body?.invite)))
      return res.status(400).json({error:"Open the Private Sheets invitation from your business owner."});
    if (await limited("enroll/" + ip(req), 12))
      return res.status(429).json({ error: "Try again in 15 minutes." });
    if (
      !privateJoin && !(await query.find("staff", { agency: true, role: "owner" }, {}, "id", 1))
        .length
    )
      throw Error("Platform setup required");
    const id = randomUUID();
    if (req.body.invite) {
      const a = credentials
        .extend({ invite: z.string().regex(/^[a-f0-9]{48}$/) })
        .parse(req.body);
      const [invite] = await query.find("invites", {
        hash: digest(a.invite),
        email: a.email,
        expires: { $gt: new Date() },
        used: false,
      });
      if (!invite) throw Error("Check the invitation, email and expiry.");
      const tenant_id = invite.tenant_id;
      const password = await hashPassword(a.password);
      await transaction(null, async (all) => {
        const q = all.scoped(tenant_id);
        const [used] = await q.change(
          "invites",
          {
            id: invite.id,
            hash: digest(a.invite),
            email: a.email,
            role: invite.role,
            used: false,
            expires: { $gt: new Date() },
          },
          { $set: { used: true } },
        );
        if (!used) throw Error("Invitation expired or already used");
        const grant = used.role === "owner";
        let issuerTenant = tenant_id;
        if (grant) {
          issuerTenant = used.issuer_tenant;
          if (
            !issuerTenant ||
            issuerTenant === tenant_id ||
            used.department !== "all" ||
            used.event_id
          )
            throw Error("Invalid business owner invitation");
          const [platform] = await all.find("tenants", {
            id: issuerTenant,
            status: "active",
          });
          if (!platform || (platform.expires && platform.expires <= new Date()))
            throw Error("Invitation unavailable");
        }
        const [owner] = await all.find("staff", {
          tenant_id: issuerTenant,
          id: used.issuer,
          ...(grant ? platformOwner : { role: "owner" }),
        });
        const [tenant] = await all.find("tenants", {
          id: tenant_id,
          status: "active",
        });
        if (
          !owner ||
          owner.disabled ||
          !tenant ||
          (tenant.expires && tenant.expires <= new Date())
        )
          throw Error("Invitation unavailable");
        if (privateJoin) {
          const scopes:Record<string,string> = {
            cashier:"grocery", floor:"grocery", gate:"events", packer:"business", manager:"all"
          };
          const feature = ({grocery:"retail",events:"events",business:"commerce"} as Record<string,string>)[used.department];
          const [plan] = await all.find("plans",{name:tenant.plan});
          if (owner.agency || owner.platform_role || (owner.department ?? "all") !== "all" ||
              !Object.hasOwn(scopes,used.role) || scopes[used.role] !== used.department ||
              used.event_id || !plan ||
              (feature && (!tenant.features?.[feature] || !plan.features?.[feature])))
            throw Error("Invitation unavailable");
        }
        await q.insert("staff", {
          tenant_id,
          id,
          email: a.email,
          name: a.owner,
          password,
          role: used.role,
          agency: false,
          department: used.department,
          event_id: used.event_id,
        });
        await audit(q, tenant_id, id, "invite.accepted", invite.id);
      });
      if (privateJoin) return res.status(201).json({ok:true});
      return login(res, { tenant_id, id });
    }
    const a = business.parse(req.body);
    await transaction(null, async (q) => {
      await createTenant(
        q,
        id,
        a.name,
        "store-" + id,
        a.owner,
        a.email,
        a.password,
      );
      if (a.starter) await installCatalog(q.scoped(id), id);
      await audit(q, id, "owner", "business.signup", id);
    });
    await login(res, { tenant_id: id, id: "owner" });
  });
  return routes;
}

export const team = Router();
team.use((_req, res, next) => {
  allow(res.locals.user, ["owner"]);
  if (res.locals.user.department && res.locals.user.department !== "all")
    throw Error("Permission denied");
  next();
});
team.post("/member", async (req, res) => {
  const { tenant, user } = res.locals;
  if (user.agency || user.event_id || user.support) throw Error("Permission denied");
  const input = z.discriminatedUnion("action", [
    z.object({action:z.literal("remove"), id:z.string().min(1), confirm:z.literal(true)}).strict(),
    z.object({action:z.literal("edit"), id:z.string().min(1), name,
      role:z.enum(["manager","cashier","gate","packer","floor"]),
      department:z.enum(["all","events","grocery","business"])}).strict()
  ]).parse(req.body);
  if (input.id === user.id) throw Error("Cannot change your own access");
  await transaction(tenant.id, async q => {
    const [staff] = await q.find("staff",{id:input.id});
    if (!staff || staff.agency || staff.platform_role || staff.role==="owner" ||
        staff.event_id || staff.disabled) throw Error("This account cannot be changed here");
    if(input.action==="edit") {
      const required:Record<string,string>={cashier:"grocery",floor:"grocery",packer:"business",gate:"events"};
      if(input.department!=="all" && required[input.role] && required[input.role]!==input.department)
        throw Error("Choose the workspace for this role");
    }
    const changes = input.action==="remove" ? {disabled:true,disabled_at:new Date()} :
      {role:input.role, name:input.name,department:input.department};
    await q.change("staff",{id:input.id},{$set:changes});
    await audit(q,tenant.id,user.id,"staff."+input.action,input.id);
  });
  await sessions().deleteMany({kind:"staff",tenant:tenant.id,user:input.id});
  res.json({ok:true});
});

team.post("/invite", async (req, res) => {
  const { tenant, user } = res.locals;
  const a = z
    .object({
      email,
      role: z.enum(["manager", "cashier", "floor", "gate", "packer"]),
      event_id: z.string().max(100).optional(),
      department: z
        .enum(["all", "events", "grocery", "business"])
        .default("all"),
    })
    .parse(req.body);
  const department =
    a.role === "manager"
      ? a.department
      : a.role === "gate"
        ? "events"
        : a.role === "packer"
          ? "business"
          : "grocery";
  if (
    (department === "grocery" && !tenant.features.retail) ||
    (department === "events" && !tenant.features.events) ||
    (department === "business" && !tenant.features.commerce)
  )
    throw Error("Department unavailable");
  if (await limited("invite/" + tenant.id, 60))
    throw Error("Too many invitations");
  const token = randomBytes(24).toString("hex"),
    id = randomUUID();
  await transaction(tenant.id, async (q) => {
    if (
      a.event_id &&
      (a.role !== "gate" ||
        !(await q.find("events", { id: a.event_id })).length)
    )
      throw Error("Event unavailable");
    await q.insert("invites", {
      tenant_id: tenant.id,
      id,
      issuer: user.id,
      email: a.email,
      role: a.role,
      department,
      event_id: a.event_id || undefined,
      hash: digest(token),
      used: false,
      expires: new Date(Date.now() + 86400000),
    });
    await audit(q, tenant.id, user.id, "invite.created", id);
  });
  res.json({ token });
});
team.get("/branches", async (_req, res) => {
  res.json(
    await transaction(res.locals.tenant.id, (q) =>
      q.find("branches", {}, { name: 1 }, "id name address workspace"),
    ),
  );
});
team.post("/branches", async (req, res) => {
  const { tenant, user } = res.locals;
  if (tenant.parent_id) throw Error("Create branches from the main workspace");
  const a = business
    .extend({ address: z.string().trim().max(180) })
    .parse(req.body);
  const id = randomUUID();
  await transaction(null, async (q) => {
    await q.scoped(tenant.id).insert("branches", {
      tenant_id: tenant.id,
      id,
      name: a.name,
      address: a.address,
      workspace: id,
    });
    await createTenant(
      q,
      id,
      a.name,
      "branch-" + id,
      a.owner,
      a.email,
      a.password,
    );
    await q.change(
      "tenants",
      { id },
      {
        $set: {
          parent_id: tenant.id,
          "brand.address": a.address,
          features: tenant.features,
        },
      },
    );
    if (a.starter) await installCatalog(q.scoped(id), id);
    await audit(q, tenant.id, user.id, "branch.provisioned", id);
  });
  res.json({ id });
});
