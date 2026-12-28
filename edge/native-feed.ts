import { windowsUpdate, runtime, type Published } from "../shared/nativeFeed";
const repo = "lenluarun/saas1";

export async function nativeFeed(request: Request) {
  if (request.method !== "GET") return new Response(null, { status: 405 });
  const url = new URL(request.url);
  const feed = new URL("/native/releases.json", url).href;
  const cache = await caches.open("native-releases-v1");
  try {
    let manifest = await cache.match(feed);
    if (!manifest) {
      const response = await fetch(
        "https://api.github.com/repos/" + repo + "/releases?per_page=100",
        {
          headers: {
            "User-Agent": "LenluBM-updates",
            Accept: "application/vnd.github+json",
          },
          redirect: "error",
          signal: AbortSignal.timeout(8000),
        },
      );
      if (!response.ok) throw Error("Release list unavailable");
      const releases: Published[] = await response.json();
      manifest = Response.json(windowsUpdate(releases), {
        headers: { "Cache-Control": "public,max-age=300" },
      });
      await cache.put(feed, manifest.clone());
    }
    if (url.pathname === "/native/releases.json") return manifest;
    const { windows } = await manifest.json<{
      windows?: { version: string };
    }>();
    if (
      !windows ||
      url.pathname !== "/native/windows/" + windows.version + ".zip"
    )
      return new Response(null, { status: 404 });
    // Build the URL from a validated numeric version, never a caller-supplied host.
    const download = await fetch(
      "https://github.com/" +
        repo +
        "/releases/download/v" +
        windows.version +
        "/" +
        runtime,
    );
    if (download.status !== 200 || !download.body)
      throw Error("Release unavailable");
    return new Response(download.body, {
      headers: {
        "Content-Type": "application/zip",
        "Cache-Control": "no-store",
      },
    });
  } catch {
    return new Response(null, {
      status: 503,
      headers: { "Cache-Control": "no-store" },
    });
  }
}
