import { nativeFeed } from "./native-feed";
import { bookingInspection, inspectBookingIndexes, bookingUpgrade, upgradeBookings } from "../deploy/booking-upgrade";
import { DurableObject } from "cloudflare:workers";
import { handleAsNodeRequest } from "cloudflare:node";
import { createDatabaseScope, database } from "../server/db";
import {
  connectVerifiedDatabase,
  databaseFailure,
} from "../server/installation";
import { withResetMail, type ResetMail } from "../server/nativeReset";
import { app } from "../server/index";
import { dispatchJobs } from "../server/integrations";
import { billMaintenance } from "../server/digital";

import type { eventMetadata } from "../shared/eventPage";
interface Env {
  ASSETS: Fetcher;
  API: DurableObjectNamespace<Application>;
  MEDIA?: R2Bucket;
  OGD_RESET_MAIL?: ResetMail;
  JOBS: Queue;
}
app.listen(3001);
// Keep the driver and its TCP connections inside one Durable Object context.
export class Application extends DurableObject<Env> {
  private readonly withDatabase = createDatabaseScope();
  private ready?: Promise<void>;
  private retryAt = 0;
  private delay = 1000;
  private ensureReady() {
    // Share one connection attempt across HTTP and scheduled jobs. Start
    // with a short recovery window and back off during sustained outages.
    if (Date.now() < this.retryAt) throw Error("Database unavailable");
    return (this.ready ??= connectVerifiedDatabase(database()).catch((e) => {
      this.ready = undefined;
      this.retryAt = Date.now() + this.delay;
      this.delay = Math.min(this.delay * 2, 15000);
      console.error("Database startup failed", databaseFailure(e));
      throw Error("Database unavailable");
    }));
  }
  async fetch(request: Request) {
    const mail = this.env.OGD_RESET_MAIL;
    const handle = () => this.withDatabase(() => this.handle(request));
    return mail ? withResetMail({mail, waitUntil: job => this.ctx.waitUntil(job)}, handle) : handle();
  }
  private async handle(request: Request) {
    const path = new URL(request.url).pathname;
    if (
      request.method === "GET" &&
      (path === "/health/database" ||
        (path === "/api/data" &&
          !request.headers.get("cookie")?.includes("tm_session=")))
    ) {
      return handleAsNodeRequest(3001, request);
    }
    try {
      await this.ensureReady();
    } catch {
      return unavailable(
        request,
        Math.max(1, Math.ceil((this.retryAt - Date.now()) / 1000)),
      );
    }
    app.locals.media = this.env.MEDIA;
    return handleAsNodeRequest(3001, request);
  }
  async inspectBookingIndexes(release: string) {
    if (!release || release !== process.env.RELEASE) return null;
    return this.withDatabase(async () => {
      await this.ensureReady();
      return inspectBookingIndexes(database());
    });
  }
  async upgradeBookings(release: string) {
    // An existing Durable Object can briefly lag behind its queue consumer.
    if (!release || release !== process.env.RELEASE)
      return { stage: "deployment", reason: "release_mismatch", code: 0 };
    return this.withDatabase(async () => {
      let stage = "connect";
      try {
        await this.ensureReady();
        await upgradeBookings(database(), (name) => {
          stage = name;
        });
      } catch (error) {
        // Driver properties are lost at the RPC boundary. Never forward
        // messages, stack traces, connection strings or duplicate key values.
        const code = (error as { code?: unknown })?.code;
        return {
          stage,
          reason: databaseFailure(error),
          code: typeof code === "number" ? code : 0,
        };
      }
    });
  }
  async runJobs() {
    return this.withDatabase(async () => {
      await this.ensureReady();
      await dispatchJobs();
      await billMaintenance();
    });
  }
}
function unavailable(request: Request, retryAfter = 2) {
  const headers = {
    "cache-control": "no-store",
    "retry-after": String(retryAfter),
  };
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
  ["/health/database", 10000],
  ["/health/public", 10000],
  // Allow the driver its eight-second server selection window before the
  // sign-in form declares an outage.
  ["/api/mode", 11000],
  ["/api/data", 11000],
  ["/api/portal/programme", 10000],
  ["/api/portal/account", 10000],
  ["/api/owner/overview", 18000],
  ["/api/owner/records/staff", 11000],
]);
const escapeMeta=(value:string)=>value.replaceAll("&","&amp;").replaceAll('"',"&quot;")
  .replaceAll("<","&lt;").replaceAll(">","&gt;");

// Retain the original application shell and its security headers. Metadata is
// derived only from public listings, without relaying the visitor's credentials.
async function eventPage(env:Env,url:URL,slug:string){
  const [shell,details]=await Promise.all([
    env.ASSETS.fetch(new URL("/",url).href),
    api(env).fetch(new Request(new URL("/api/portal/event-meta/"+slug,url).href,
      {signal:AbortSignal.timeout(6000)})).catch(()=>null),
  ]);
  const headers=new Headers(shell.headers);
  headers.set("Cache-Control","no-store");
  headers.delete("ETag");
  headers.delete("Content-Length");
  const page=new Response(shell.body,{headers,status:shell.status});
  if(!details?.ok){
    if(details?.status===404)page.headers.set("X-Robots-Tag","noindex");
    if(details?.body)await details.body.cancel().catch(()=>{});
    return page;
  }
  const meta=await details.json<ReturnType<typeof eventMetadata>>().catch(()=>null);
  if(!meta?.title||!meta.url||!meta.json)return page;
  const fields={"og:title":meta.title,"og:type":"website","og:url":meta.url,
    "og:description":meta.description,...(meta.image?{"og:image":meta.image}:{})};
  const tags=Object.entries(fields).map(([key,value])=>
    '<meta property="'+key+'" content="'+escapeMeta(value)+'">').join("");
  return new HTMLRewriter()
    .on("title",{element(el){el.setInnerContent(meta.title)}})
    .on('meta[name="description"]',{element(el){el.setAttribute("content",meta.description)}})
    .on("head",{element(el){
      el.append(tags+'<link data-event-head rel="canonical" href="'+escapeMeta(meta.url)+'">'+
        '<script data-event-head type="application/ld+json">'+meta.json.replaceAll("<","\\u003c")+'</script>',{html:true});
    }}).transform(page);
}
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const listing=/^\/e\/([a-z0-9-]{3,100})\/?$/.exec(url.pathname);
    if(listing&&request.method==="GET")return eventPage(env,url,listing[1]);
    if(url.pathname.startsWith("/e/"))return env.ASSETS.fetch(request);
    if (url.pathname === "/native/releases.json" || url.pathname.startsWith("/native/windows/"))
      return nativeFeed(request);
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
  async queue(batch, env) {
    // Only an explicit private queue message for this deployed release can
    // run the bounded migration. No HTTP, startup or scheduled trigger.
    let maintenance = false;
    for (const message of batch.messages) {
      const job = message.body as { type?: string; release?: string } | null;
      if (job?.type === bookingInspection) {
        if (!job.release || job.release !== process.env.RELEASE) {
          message.ack();
          continue;
        }
        try {
          const report = await api(env).inspectBookingIndexes(job.release);
          if (!report) {
            message.retry({delaySeconds:30});
            continue;
          }
          console.log("Booking index inspection", "checked", report.checked,
            "missing", report.missing, "businesses without owners", report.ownerless);
          message.ack();
        } catch {
          console.error("Booking index inspection unavailable");
          message.retry({delaySeconds:30});
        }
        continue;
      }
      if (job?.type !== bookingUpgrade) {
        maintenance = true;
        continue;
      }
      if (job.release && job.release === process.env.RELEASE) {
        try {
          const failure = await api(env).upgradeBookings(job.release);
          if (failure) {
            console.error(
              "Booking upgrade stopped",
              failure.stage,
              failure.reason,
              failure.code,
            );
            message.retry({ delaySeconds: 15 });
            continue;
          }
          console.log("Booking upgrade completed");
        } catch (error) {
          const detail = error instanceof Error ? error.message : "";
          const reason = /CPU time/i.test(detail)
            ? "cpu"
            : /overload/i.test(detail)
              ? "overload"
              : /method|implement/i.test(detail)
                ? "rpc"
                : /disconnected|reset|restart/i.test(detail)
                  ? "connection"
                  : /subrequest/i.test(detail)
                    ? "subrequests"
                    : databaseFailure(error);
          console.error("Booking upgrade failed", reason);
          message.retry({ delaySeconds: 15 });
          continue;
        }
      }
      message.ack();
    }
    if (maintenance) await api(env).runJobs();
  },
} satisfies ExportedHandler<Env>;
