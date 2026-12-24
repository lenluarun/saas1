import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { buildServiceWorker } from "./server/build-sw.ts";

export default defineConfig(async () => {
  // The Cloudflare dashboard invokes cf build directly. The CLI supplies
  // this flag when it delegates the build to Vite.
  const worker =
    process.env.CLOUDFLARE_VITE_FORCE_BUILD_OUTPUT === "true" ||
    process.env.CLOUDFLARE_PREVIEW_BUILD === "true" ||
    process.env.EDGE_BUILD === "1";
  return {
    plugins: [
      react(),
      ...(worker
        ? [(await import("@cloudflare/vite-plugin")).cloudflare()]
        : []),
      {
        name: "lenlu-offline-cache",
        apply: "build",
        async writeBundle(output, bundle) {
          if (output.dir && bundle["index.html"]) {
            await buildServiceWorker(output.dir);
          }
        },
      } satisfies Plugin,
    ],
    build: { chunkSizeWarningLimit: 700 },
  };
});
