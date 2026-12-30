import {
  defineConfig,
  bindings,
  exports as workerExports,
  triggers,
} from "cf/config";
const name = "lenlu-bm";
const assets = {
  notFoundHandling: "single-page-application" as const,
  runWorkerFirst: ["/api/*", "/webhooks/*", "/health/*", "/media/*", "/native/releases.json", "/native/windows/*"],
};
const compatibilityDate = "2026-11-01";
export default defineConfig(({ mode, isPreview }) => ({
  // Pull requests have no credentials, queue consumers or scheduled jobs.
  worker: isPreview
    ? { name, compatibilityDate, assets, entrypoint: "./edge/preview.ts" }
    : {
        name,
        compatibilityDate,
        entrypoint: "./edge/worker.ts",
        workersDev: true,
        assets: {...assets,runWorkerFirst:[...assets.runWorkerFirst,"/e/*"]},
        observability: {
          enabled: true,
          redactQueryString: true,
          logs: { enabled: true, invocationLogs: false },
        },
        exports: {
          Application: workerExports.durableObject({ storage: "sqlite" }),
        },
        env: {
          ASSETS: bindings.assets(),
          API: bindings.durableObject({
            worker: name,
            exportName: "Application",
          }),
          ...(process.env.ENABLE_R2 === "1"
            ? { MEDIA: bindings.r2({ name: "lenlu-bm-media" }) }
            : {}),
          ...(mode !== "localtest" ? {
            OGD_RESET_MAIL: bindings.worker({worker: "ogd", exportName: "BmResetMail"}),
          } : {}),
          JOBS: bindings.queue({ name: "lenlu-bm-jobs" }),
          NODE_ENV: bindings.text(
            mode === "localtest" ? "development" : "production",
          ),
          EDGE_RUNTIME: bindings.text("1"),
          EDGE_LOCAL: bindings.text(mode === "localtest" ? "1" : "0"),
          MONGODB_URI: bindings.secret(),
          // The desktop/mobile directory lives alongside OGD. Never build
          // its credentials into the bundle or reuse the website connection.
          ...(mode !== "localtest" ? {
            BM_CONTROL_URI: bindings.secret(),
            BM_CONTROL_DB: bindings.text("lenlu_bm_control"),
            // Reuse only the private BM connection. Never route records to the site or account directory.
            BM_CLOUD_DB: bindings.text(process.env.BM_CLOUD_DB ?? "lenlu_bm_cloud"),
          } : {}),
          QR_SECRET: bindings.secret(),
          // The hosted database URI contains only a username. Both native
          // builds and GitHub Actions can leave this build variable unset.
          ...(mode !== "localtest" && process.env.SPLIT_ATLAS_SECRET !== "0"
            ? { ATLAS_PASSWORD: bindings.secret() }
            : {}),
          PUBLIC_BASE_URL: bindings.text(
            process.env.PUBLIC_BASE_URL || "https://bm.lenlu.me",
          ),
          MONGODB_DB: bindings.text("lenlu_bm"),
          RELEASE: bindings.text(
            process.env.WORKERS_CI_COMMIT_SHA || process.env.GITHUB_SHA || "local",
          ),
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
