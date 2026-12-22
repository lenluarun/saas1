import { DurableObject } from "cloudflare:workers";
import { handleAsNodeRequest } from "cloudflare:node";
import { app } from "../server/index";
import { dispatchJobs } from "../server/integrations";
import { billMaintenance } from "../server/digital";

interface Env {
  API: DurableObjectNamespace<Application>;
  MEDIA: R2Bucket;
  JOBS: Queue;
}
app.listen(3001);
// Keep the driver and its TCP connections inside one Durable Object context.
export class Application extends DurableObject<Env> {
  async fetch(request: Request) {
    app.locals.media = this.env.MEDIA;
    return handleAsNodeRequest(3001, request);
  }
  async runJobs() {
    await dispatchJobs();
    await billMaintenance();
  }
}
const api = (env: Env) => env.API.getByName("lenlu", { locationHint: "apac" });
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/media/")) {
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
    return api(env).fetch(new Request(request, { headers }));
  },
  async scheduled(_controller, env) {
    await env.JOBS.send({ type: "maintenance" });
  },
  async queue(_batch, env) {
    await api(env).runJobs();
  },
} satisfies ExportedHandler<Env>;
