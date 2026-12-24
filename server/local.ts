import "dotenv/config";
import path from "node:path";
import { existsSync } from "node:fs";
import express from "express";
import { app } from "./index";
import { seed, demo } from "./seed";
import { startWorker } from "./integrations";
import { maintainBills } from "./digital";
import { listenDatabase } from "./live";
import { initialize } from "./schema";
import { connection } from "./db";
const { db } = connection();
if (process.env.NODE_ENV !== "production") {
  await initialize(db);
  await seed();
}
const production = process.argv.includes("--production");
if (production) {
  if (!existsSync("dist/index.html")) throw Error("Run npm run build first");
  app.use(express.static("dist"));
  app.get("/{*path}", (_req, res) =>
    res.sendFile(path.resolve("dist/index.html")),
  );
} else {
  const { createServer } = await import("vite");
  const vite = await createServer({
    server: { middlewareMode: true, allowedHosts: true },
    appType: "spa",
  });
  app.use(vite.middlewares);
}
const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || (demo ? "127.0.0.1" : "0.0.0.0");
app.listen(port, host, () =>
  console.log("Lenlu BM is ready at http://" + host + ":" + port),
);
startWorker();
maintainBills();
listenDatabase();
