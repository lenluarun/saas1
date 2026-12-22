import {
  defineConfig,
  bindings,
  exports as workerExports,
  triggers,
} from "cf/config";
const name = "lenlu-bm";
export default defineConfig(({ mode }) => ({
  worker: {
    name,
    compatibilityDate: "2026-11-01",
    entrypoint: "./edge/worker.ts",
    workersDev: true,
    assets: {
      notFoundHandling: "single-page-application",
      runWorkerFirst: ["/api/*", "/webhooks/*", "/health/*", "/media/*"],
    },
    observability: {
      enabled: true,
      redactQueryString: true,
      logs: { enabled: true, invocationLogs: false },
    },
    exports: {
      Application: workerExports.durableObject({ storage: "sqlite" }),
    },
    env: {
      API: bindings.durableObject({ worker: name, exportName: "Application" }),
      MEDIA: bindings.r2({ name: "lenlu-bm-media" }),
      JOBS: bindings.queue({ name: "lenlu-bm-jobs" }),
      EDGE_RUNTIME: bindings.text("1"),
      EDGE_LOCAL: bindings.text(mode === "localtest" ? "1" : "0"),
      MONGODB_URI: bindings.secret(),
      QR_SECRET: bindings.secret(),
      PUBLIC_BASE_URL: bindings.text(
        process.env.PUBLIC_BASE_URL ||
          "https://lenlu-bm.arunesh12307.workers.dev",
      ),
      MONGODB_DB: bindings.text("lenlu_bm"),
      RELEASE: bindings.text(process.env.GITHUB_SHA || "local"),
    },
    triggers: [
      triggers.scheduled({ schedule: "* * * * *" }),
      triggers.queue({
        name: "lenlu-bm-jobs",
        maxBatchSize: 5,
        maxRetries: 3,
        maxConcurrency: 1,
      }),
    ],
  },
}));
