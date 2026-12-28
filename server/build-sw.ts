import { readdir, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
export async function buildServiceWorker(dist: string) {
  const assets = (await readdir(dist + "/assets")).map((n) => "/assets/" + n);
  const products = (await readdir(dist + "/products")).map(
    (n) => "/products/" + n,
  );
  const list = [
    "/",
    "/mark.svg",
    "/brand/lenlu-groups-lockup.svg",
    "/manifest.webmanifest",
    "/icon-192.png",
    "/icon-512.png",
    ...assets,
    ...products,
  ];
  const version = createHash("sha256")
    .update(JSON.stringify(list))
    .digest("hex")
    .slice(0, 14);
  const sw = `
const CACHE='tillmark-${version}', FILES=${JSON.stringify(list)};
self.addEventListener('install',e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(FILES)).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('tillmark-')&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{
 const u=new URL(e.request.url);
 if(e.request.method!=='GET'||u.origin!==self.location.origin||u.pathname.startsWith('/api/')||u.pathname.startsWith('/download/'))return;
 if(e.request.mode==='navigate'){e.respondWith(fetch(e.request).catch(()=>caches.match('/')));return}
 if(FILES.includes(u.pathname))e.respondWith(caches.match(e.request).then(hit=>hit||fetch(e.request)));
});`;
  await writeFile(dist + "/sw.js", sw);
}
