// Public GETs only. Never sign in, follow a redirect or send a cookie.
const origin = new URL(process.env.PUBLIC_BASE_URL || "https://bm.lenlu.me");
if (
  origin.username ||
  origin.password ||
  origin.href !== origin.origin + "/" ||
  (origin.protocol !== "https:" && origin.hostname !== "127.0.0.1")
)
  throw Error("Expected an HTTPS site origin");
const args = process.argv.slice(2);
const publicOnly = args.length === 1 && args[0] === "--public";
if (args.length && !publicOnly)
  throw Error("Usage: npm run site:check [-- --public]");
if (publicOnly)
  console.log(
    "Public checks only. Staff sign-in and full readiness are excluded.",
  );
const scripts = new Set();
async function check(path, expected, validate) {
  let status;
  try {
    const response = await fetch(new URL(path, origin), {
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(20000),
    });
    status = response.status;
    if (status !== expected || !(await validate(response))) throw Error();
    console.log("OK", path, status);
  } catch {
    console.error("FAILED", path, status ?? "connection failed");
    process.exitCode = 1;
  }
}
const isReady = async (r) => (await r.text()).trim() === "OK";
for (const scope of publicOnly
  ? ["database", "public"]
  : ["database", "public", "ready"])
  await check("/health/" + scope, 200, isReady);
for (const path of [
  "/",
  "/owner",
  "/owner/users",
  "/staff",
  "/events",
  "/pricing/monthly",
  "/pricing/yearly",
]) {
  await check(path, 200, async (r) => {
    const html = await r.text();
    const script = html.match(
      /<script [^>]*src="(\/assets\/[\w.-]+\.js)"/,
    )?.[1];
    if (!script || !html.includes('id="root"')) return false;
    scripts.add(script);
    return true;
  });
}
for (const path of scripts)
  await check(path, 200, (r) =>
    r.headers.get("content-type")?.includes("javascript"),
  );
await check("/api/mode", 200, async (r) => {
  const m = await r.json();
  return (
    m.demo === false &&
    m.setup === false &&
    (publicOnly || m.available !== false)
  );
});
await check(
  "/api/data?view=owner",
  401,
  async (r) => typeof (await r.json()).error === "string",
);
await check(
  "/api/data",
  401,
  async (r) => typeof (await r.json()).error === "string",
);
await check("/api/public/plans", 200, async (r) =>
  Array.isArray(await r.json()),
);
await check("/api/portal/programme", 200, async (r) =>
  Array.isArray((await r.json()).events),
);
