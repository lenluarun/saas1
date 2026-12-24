import { DurableObject } from "cloudflare:workers";
import { handleAsNodeRequest } from "cloudflare:node";
import { createDatabaseScope, database } from "../server/db";
import { prepareDatabase } from "../server/installation";
import { app } from "../server/index";
import { dispatchJobs } from "../server/integrations";
import { billMaintenance } from "../server/digital";

interface Env {
  API: DurableObjectNamespace<Application>;
  MEDIA?: R2Bucket;
  INITIAL_OWNER_ID?: string;
  ATLAS_PASSWORD?: string;
  EDGE_LOCAL?: string;
  MONGODB_URI: string;
  JOBS: Queue;
}
app.listen(3001);
// Keep the driver and its TCP connections inside one Durable Object context.
export class Application extends DurableObject<Env> {
  private readonly withDatabase = createDatabaseScope();
  private ready?: Promise<void>;
  private retryAt = 0;
  private ensureReady() {
    if (this.env.EDGE_LOCAL === "1") return;
    if (
      this.env.INITIAL_OWNER_ID &&
      !this.env.ATLAS_PASSWORD &&
      !new URL(this.env.MONGODB_URI).password
    )
      throw Error("Atlas credentials missing");
    if (Date.now() < this.retryAt) throw Error("Database unavailable");
    return (this.ready ??= prepareDatabase(
      database(),
      this.env.INITIAL_OWNER_ID,
    ).catch((e) => {
      this.ready = undefined;
      this.retryAt = Date.now() + 15000;
      console.error("Database startup failed", e.name, e.code);
      throw e;
    }));
  }
  async fetch(request: Request) {
    return this.withDatabase(() => this.handle(request));
  }
  private async handle(request: Request) {
    if (
      request.method === "GET" &&
      new URL(request.url).pathname === "/api/data" &&
      !request.headers.get("cookie")?.includes("tm_session=")
    ) {
      return handleAsNodeRequest(3001, request);
    }
    try {
      await this.ensureReady();
    } catch {
      return unavailable(request);
    }
    app.locals.media = this.env.MEDIA;
    return handleAsNodeRequest(3001, request);
  }
  async runJobs() {
    return this.withDatabase(async () => {
      await this.ensureReady();
      await dispatchJobs();
      await billMaintenance();
    });
  }
}
function unavailable(request: Request) {
  const headers = { "cache-control": "no-store", "retry-after": "15" };
  if (request.method === "GET" && new URL(request.url).pathname === "/api/mode")
    return Response.json(
      { demo: false, setup: false, brand: null, available: false },
      { headers },
    );
  return Response.json(
    {
      error:
        "The workspace is temporarily unavailable. Please try again shortly.",
    },
    { status: 503, headers },
  );
}
const api = (env: Env) => env.API.getByName("lenlu", { locationHint: "apac" });
// Return a retryable outage even when the Durable Object stops responding.
// Only startup reads have deadlines here. Never race a sale or a live stream.
const startupDeadlines = new Map([
  ["/health/ready", 10000],
  ["/api/mode", 7000],
  ["/api/data", 11000],
  ["/api/portal/programme", 10000],
  ["/api/portal/account", 10000],
  ["/api/owner/overview", 18000],
]);
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/media/")) {
      if (!env.MEDIA) return new Response(null, { status: 404 });
      const key = url.pathname.slice(7);
      if (!/^[0-9a-f-]{36}\.(png|jpg|webp)$/.test(key))
        return new Response(null, { status: 404 });
      const cache = await caches.open("lenlu-media-v1");
      const hit = await cache.match(url.href);
      if (hit) return hit;
      const file = await env.MEDIA.get(key);
      if (!file) return new Response(null, { status: 404 });
      const response = new Response(file.body, {
        headers: {
          "content-type":
            file.httpMetadata?.contentType || "application/octet-stream",
          "cache-control": "public,max-age=86400,immutable",
          "x-content-type-options": "nosniff",
        },
      });
      await cache.put(url.href, response.clone());
      return response;
    }
    const headers = new Headers(request.headers);
    headers.set(
      "x-client-ip",
      request.headers.get("cf-connecting-ip") || "unknown",
    );
    const upstream = new Request(request, { headers });
    const deadline =
      request.method === "GET" && startupDeadlines.get(url.pathname);
    if (!deadline) return api(env).fetch(upstream);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        api(env).fetch(upstream),
        new Promise<Response>((resolve) => {
          timer = setTimeout(() => {
            console.error("Startup request timed out", url.pathname);
            resolve(unavailable(request));
          }, deadline);
        }),
      ]);
    } catch {
      console.error("Startup request failed", url.pathname);
      return unavailable(request);
    } finally {
      clearTimeout(timer);
    }
  },
  async scheduled(_controller, env) {
    await env.JOBS.send({ type: "maintenance" });
  },
  async queue(_batch, env) {
    await api(env).runJobs();
  },
} satisfies ExportedHandler<Env>;
